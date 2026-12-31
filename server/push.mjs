import {randomUUID} from 'node:crypto';

export function migratePush(db,transaction){transaction(()=>{
  db.exec(`CREATE TABLE IF NOT EXISTS push_tokens(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    brand TEXT NOT NULL,
    token TEXT NOT NULL,
    device_name TEXT NOT NULL DEFAULT '',
    device_id TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    UNIQUE(brand, token)
  );
  CREATE INDEX IF NOT EXISTS push_tokens_user ON push_tokens(user_id);`);
  const columns=db.prepare('PRAGMA table_info(push_tokens)').all();
  if(!columns.some(column=>column.name==='device_id'))db.exec('ALTER TABLE push_tokens ADD COLUMN device_id TEXT');
  if(!columns.some(column=>column.name==='chat_prompt_sound'))db.exec('ALTER TABLE push_tokens ADD COLUMN chat_prompt_sound INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE INDEX IF NOT EXISTS push_tokens_device ON push_tokens(brand,device_id);
  CREATE TABLE IF NOT EXISTS push_deliveries(
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    brand TEXT NOT NULL,
    token TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS push_delivery_user ON push_deliveries(user_id,seq);`);
});}

const BRANDS=['huawei'];
const CHAT_PROMPT_SOUND='/raw/ichat_prompt';
const PUSH_RETRY_LIMIT=3;
const PUSH_RETRY_DELAY_MS=500;
export const ANNOUNCEMENT_PUSH_ACTION='com.ichat.studio.action.OPEN_ANNOUNCEMENT';
const ANNOUNCEMENT_NOTIFICATION_BASE=500_000_000;
const ANNOUNCEMENT_NOTIFICATION_RANGE=499_999_999;
export async function sendWithRetries(send,{attempts=PUSH_RETRY_LIMIT,delayMs=PUSH_RETRY_DELAY_MS}={}){
  let lastError;
  for(let attempt=1;attempt<=attempts;attempt++){
    try{await send();return {ok:true,attempt};}
    catch(error){lastError=error;if(attempt<attempts)await new Promise(resolve=>setTimeout(resolve,delayMs));}
  }
  return {ok:false,attempts,error:lastError};
}

export function createHuaweiProvider({appId,appSecret,oauthUrl='https://oauth-login.cloud.huawei.com/oauth2/v3/token',pushBase='https://push-api.cloud.huawei.com',fetchImpl=fetch}){
  const configured=!!(appId&&appSecret);
  let cached={token:'',expiresAt:0};
  async function accessToken(){
    if(!configured)throw Error('Huawei Push is not configured');
    if(cached.token&&Date.now()<cached.expiresAt-60000)return cached.token;
    const response=await fetchImpl(oauthUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'client_credentials',client_id:appId,client_secret:appSecret}).toString()});
    if(!response.ok)throw Error('Huawei OAuth HTTP '+response.status);
    const data=await response.json();
    if(!data.access_token)throw Error('Huawei OAuth response missing access_token');
    cached={token:data.access_token,expiresAt:Date.now()+(Number(data.expires_in)||3600)*1000};
    return cached.token;
  }
  async function send(tokens,payload){
    const access=await accessToken();
    // Chat uses the approved IM self-classification. Callers can set a scenario
    // category (schedule reminders use WORK) instead of inheriting the default.
    const clickAction=payload.clickAction&&typeof payload.clickAction==='object'?payload.clickAction:{type:3};
    const notification={title:payload.title,body:payload.body,click_action:clickAction};
    if(Number.isInteger(payload.notifyId)&&payload.notifyId>=0&&payload.notifyId<=2147483647)notification.notify_id=payload.notifyId;
    if(typeof payload.sound==='string'&&payload.sound.trim()){notification.sound=payload.sound.trim();notification.default_sound=false;}
    const category=typeof payload.category==='string'&&payload.category.trim()?payload.category.trim():'IM';
    const body={validate_only:false,message:{token:tokens,android:{category,notification,data:JSON.stringify(payload.data||{})}}};
    const response=await fetchImpl(String(pushBase).replace(/\/$/,'')+'/v1/'+encodeURIComponent(appId)+'/messages:send',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const text=await response.text();
    if(!response.ok)throw Error('Huawei Push HTTP '+response.status+' '+text.slice(0,200));
    let result={};try{result=JSON.parse(text);}catch{}
    if(result.code&&String(result.code)!=='80000000')throw Error('Huawei Push '+result.code+': '+(result.msg||'unknown error'));
    return {ok:true,status:response.status,requestId:result.requestId||''};
  }
  return {configured,send};
}

export function createPush(c){
  const {db,transaction,body,json,requireSession,rateLimit,fail,string,nowISO,membership,conversationMembers,conversationView,isOnline,isDnd=()=>false}=c;
  const huawei=createHuaweiProvider({
    appId:(process.env.ICHAT_HUAWEI_APP_ID||'').trim(),
    appSecret:(process.env.ICHAT_HUAWEI_APP_SECRET||'').trim(),
    oauthUrl:(process.env.ICHAT_HUAWEI_OAUTH_URL||'https://oauth-login.cloud.huawei.com/oauth2/v3/token').trim(),
    pushBase:(process.env.ICHAT_HUAWEI_PUSH_BASE||'https://push-api.cloud.huawei.com').trim()
  });
  const announcementCategory=(process.env.ICHAT_HUAWEI_ANNOUNCEMENT_CATEGORY||'IM').trim()||'IM';

  function previewBody(row){
    const kind=row.kind||'text';
    if(kind==='text')return String(row.body||'').slice(0,200)||'新消息';
    if(kind==='image')return '[图片]';
    if(kind==='voice')return '[语音]';
    if(kind==='file')return '[文件]';
    if(kind==='location')return '[位置]';
    if(kind==='contact')return '[联系人]';
    if(kind==='call')return '[通话]';
    return '新消息';
  }

  function recordDelivery({userId,token,payload,status,error=''}){
    db.prepare('INSERT INTO push_deliveries(id,user_id,brand,token,title,body,data_json,status,error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(),userId,'huawei',token,payload.title,payload.body,JSON.stringify(payload.data||{}),status,error,nowISO());
  }

  async function notifyUser(userId,payload,capablePayload=null){
    const rows=db.prepare('SELECT token,chat_prompt_sound FROM push_tokens WHERE user_id=? AND brand=?').all(userId,'huawei');
    for(const row of rows){
      const token=row.token,selected=capablePayload&&row.chat_prompt_sound?capablePayload:payload;
      if(!huawei.configured){recordDelivery({userId,token,payload:selected,status:'unconfigured'});continue;}
      const result=await sendWithRetries(()=>huawei.send([token],selected));
      if(result.ok)recordDelivery({userId,token,payload:selected,status:'sent'});
      else{
        const message=String(result.error?.message||result.error);
        recordDelivery({userId,token,payload:selected,status:'failed',error:message.slice(0,300)});
        console.error('[push] Huawei send failed after',result.attempts,'attempts:',message);
      }
    }
  }

  async function notifyMessage(row){
    for(const userId of conversationMembers(row.conversation_id)){
      if(userId===row.sender_id)continue;
      const member=membership(row.conversation_id,userId);
      if(!member||member.muted||row.seq<member.history_from_seq)continue;
      if(row.kind!=='call'&&isDnd(userId))continue;
      if(isOnline(userId))continue;
      const conversation=conversationView(row.conversation_id,userId);
      const payload={
        title:String(conversation?.title||'小紫在').slice(0,80),
        body:previewBody(row),
        data:{type:'message',conversationId:row.conversation_id,messageId:row.id,kind:row.kind||'text'}
      };
      if(Number.isSafeInteger(row.seq)&&row.seq>=0&&row.seq<=2147483647)payload.notifyId=row.seq;
      const capablePayload={...payload,sound:CHAT_PROMPT_SOUND};
      await notifyUser(userId,payload,capablePayload);
    }
  }

  function announcementText(value,max){
    const text=String(value||'').replace(/\s+/g,' ').trim();
    const characters=Array.from(text);
    return characters.length>max?characters.slice(0,max).join('')+'…':characters.join('');
  }

  function announcementNotifyId(id){
    let hash=2166136261;
    const text=String(id||'');
    for(let index=0;index<text.length;index++){hash^=text.charCodeAt(index);hash=Math.imul(hash,16777619);}
    return ANNOUNCEMENT_NOTIFICATION_BASE+((hash>>>0)%ANNOUNCEMENT_NOTIFICATION_RANGE);
  }

  async function notifyAnnouncement(announcement){
    if(!announcement?.id)return;
    const publisherId=announcement.publisher?.id||'';
    const recipients=db.prepare(`SELECT DISTINCT p.user_id FROM push_tokens p
      JOIN users u ON u.id=p.user_id
      LEFT JOIN announcement_preferences ap ON ap.user_id=p.user_id
      WHERE p.brand='huawei' AND u.disabled_at IS NULL AND p.user_id<>?
        AND coalesce(ap.push_notifications_enabled,1)=1`).all(publisherId);
    if(!recipients.length)return;
    const title=announcementText('企业公告',80);
    const body=announcementText(`${announcement.title||''}：${announcement.body||''}`,220);
    const payload={
      title,
      body,
      data:{type:'announcement',announcementId:announcement.id},
      category:announcementCategory,
      clickAction:{type:1,action:ANNOUNCEMENT_PUSH_ACTION},
      notifyId:announcementNotifyId(announcement.id)
    };
    const capablePayload={...payload,sound:CHAT_PROMPT_SOUND};
    for(const recipient of recipients){
      // Online clients receive the announcement through WebSocket and play the
      // same in-app prompt sound as chat; Huawei push remains for offline devices.
      if(isOnline(recipient.user_id))continue;
      await notifyUser(recipient.user_id,payload,capablePayload);
    }
  }

  async function handle(req,res,url,user,token){
    const method=req.method,route=url.pathname;
    if(route==='/api/push/register'&&method==='POST'){
      rateLimit(req,'push-register',30,60000,user.id);
      const data=await body(req,4096);
      user=requireSession(token);
      const brand=string(data.brand).trim().toLowerCase();
      if(!BRANDS.includes(brand))throw fail(400,'不支持的推送品牌');
      const value=string(data.token).trim();
      if(value.length<8||value.length>512||/[\u0000-\u001f\u007f]/.test(value))throw fail(400,'设备推送标识不正确');
      const deviceId=string(data.deviceId).trim();
      if(deviceId&&(deviceId.length<8||deviceId.length>128||!/^[A-Za-z0-9._:-]+$/.test(deviceId)))throw fail(400,'设备标识不正确');
      const deviceName=string(data.deviceName).replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,80);
      if(data.chatPromptSound!==undefined&&typeof data.chatPromptSound!=='boolean')throw fail(400,'提示音能力格式不正确');
      const chatPromptSound=data.chatPromptSound===true;
      const now=nowISO();
      transaction(()=>{
        db.prepare('DELETE FROM push_tokens WHERE brand=? AND token=?').run(brand,value);
        db.prepare('INSERT INTO push_tokens(id,user_id,brand,token,device_name,device_id,chat_prompt_sound,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),user.id,brand,value,deviceName,deviceId||null,chatPromptSound?1:0,now,now);
        if(deviceId)db.prepare('DELETE FROM push_tokens WHERE brand=? AND device_id=? AND NOT (user_id=? AND token=?)').run(brand,deviceId,user.id,value);
      });
      json(res,200,{ok:true});return true;
    }
    if(route==='/api/push/unregister'&&method==='POST'){
      rateLimit(req,'push-unregister',30,60000,user.id);
      const data=await body(req,4096);
      user=requireSession(token);
      const brand=string(data.brand).trim().toLowerCase();
      const value=string(data.token).trim();
      db.prepare('DELETE FROM push_tokens WHERE user_id=? AND brand=? AND token=?').run(user.id,brand,value);
      json(res,200,{ok:true});return true;
    }
    return false;
  }

  return {handle,notifyMessage,notifyUser,notifyAnnouncement};
}
