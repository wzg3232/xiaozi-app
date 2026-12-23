import {randomUUID} from 'node:crypto';

const MAX_ITEMS=2000;
const MAX_REMINDERS_PER_SCAN=100;
const REMINDER_LIST_LIMIT=200;
const NOTIFICATION_ID_BASE=2_000_000_000;
const SCAN_INTERVAL_MS=Math.max(100,Number(process.env.IMPORTANT_SCAN_INTERVAL_MS||process.env.SCHEDULE_SCAN_INTERVAL_MS||15000)||15000);
const REMINDER_CATEGORY=(process.env.ICHAT_HUAWEI_REMINDER_CATEGORY||'WORK').trim()||'WORK';
export const IMPORTANT_REMINDER_ACTION='com.ichat.studio.action.OPEN_IMPORTANT_ITEM';

export function migrateImportantItems(db,transaction){transaction(()=>db.exec(`
  CREATE TABLE IF NOT EXISTS important_items(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    remind_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done')),
    source_kind TEXT NOT NULL DEFAULT 'manual',
    source_conversation_id TEXT,
    source_message_id TEXT,
    source_message_seq INTEGER,
    source_preview TEXT NOT NULL DEFAULT '',
    source_sender_name TEXT NOT NULL DEFAULT '',
    reminded_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS important_item_user ON important_items(user_id,status,remind_at);
  CREATE INDEX IF NOT EXISTS important_item_due ON important_items(remind_at,reminded_at,status);
  CREATE TABLE IF NOT EXISTS important_item_notifications(
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    item_id TEXT NOT NULL REFERENCES important_items(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    remind_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT,
    UNIQUE(item_id,remind_at)
  );
  CREATE INDEX IF NOT EXISTS important_notification_user ON important_item_notifications(user_id,seq);
  CREATE INDEX IF NOT EXISTS important_notification_unread ON important_item_notifications(user_id,read_at);
`));}

const tidy=value=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').trim();

function previewForMessage(row){
  if(!row)return '';
  if(row.kind==='file')return tidy(row.original_filename||row.body||'文件').slice(0,200);
  if(row.kind==='image')return '[图片]';
  if(row.kind==='voice')return '[语音]';
  if(row.kind==='location')return tidy(row.body||'位置消息').slice(0,200);
  if(row.kind==='contact')return tidy(row.body||'联系人名片').slice(0,200);
  return tidy(row.body||'').slice(0,200);
}

function defaultTitleForMessage(row){
  if(!row)return '';
  if(row.kind==='file')return tidy(row.original_filename||row.body||'文件').slice(0,80);
  if(row.kind==='image')return '查看图片';
  if(row.kind==='voice')return '查看语音';
  if(row.kind==='location')return tidy(row.body||'位置消息').slice(0,80);
  if(row.kind==='contact')return tidy(row.body||'联系人名片').slice(0,80);
  return tidy(row.body||'消息提醒').slice(0,80);
}

export function createImportantItems({db,transaction,body,json,fail,rateLimit,requireSession,nowISO,sendTo,isOnline,push}){
  let timer=null,running=false;

  const cleanText=(value,max,label,{required=false,multiline=false}={})=>{
    let text=typeof value==='string'?value:'';
    text=multiline?text.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,''):text.replace(/[\u0000-\u001f\u007f]/g,'');
    text=text.trim();
    if(required&&!text)throw fail(400,`请填写${label}`);
    if(text.length>max)throw fail(400,`${label}最多 ${max} 个字`);
    return text;
  };

  const parseTime=(value,label,required=false)=>{
    if(value===undefined||value===null||value===''){
      if(required)throw fail(400,`请选择${label}`);
      return null;
    }
    if(typeof value!=='string'||value.length>40)throw fail(400,`${label}不正确`);
    const ms=Date.parse(value);
    if(!Number.isFinite(ms))throw fail(400,`${label}不正确`);
    return new Date(ms).toISOString();
  };

  const unreadCount=userId=>db.prepare('SELECT count(*) AS n FROM important_item_notifications WHERE user_id=? AND read_at IS NULL').get(userId).n;

  const sourceSql=`SELECT m.*,c.archived,mem.history_from_seq,u.display_name AS sender_name,md.original_filename
    FROM messages m
    JOIN conversations c ON c.id=m.conversation_id
    JOIN members mem ON mem.conversation_id=m.conversation_id AND mem.user_id=?
    JOIN users u ON u.id=m.sender_id
    LEFT JOIN media md ON md.id=m.media_id
    WHERE m.id=? AND m.conversation_id=?`;
  function sourceRow(conversationId,messageId,userId){
    if(!conversationId||!messageId)return null;
    return db.prepare(sourceSql).get(userId,messageId,conversationId);
  }
  function sourceVisible(row,userId){
    if(!row||row.archived||row.withdrawn_at||['system','call','withdrawn'].includes(row.kind))return false;
    if(Number(row.seq)<Number(row.history_from_seq||0))return false;
    return !db.prepare('SELECT 1 FROM hidden_messages WHERE user_id=? AND message_id=?').get(userId,row.id);
  }
  function sourceView(row,{available}={}){
    if(!row||row.source_kind==='manual')return null;
    return {
      kind:row.source_kind==='file'?'file':'message',
      conversationId:row.source_conversation_id,
      messageId:row.source_message_id,
      messageSeq:Number.isFinite(Number(row.source_message_seq))?Number(row.source_message_seq):null,
      preview:row.source_preview||'',
      senderName:row.source_sender_name||'',
      ...(available===undefined?{}:{available})
    };
  }
  function viewItem(row,{available}={}){
    return {
      id:row.id,
      title:row.title,
      notes:row.notes||'',
      remindAt:row.remind_at,
      status:row.status,
      source:sourceView(row,{available}),
      remindedAt:row.reminded_at||null,
      completedAt:row.completed_at||null,
      createdAt:row.created_at,
      updatedAt:row.updated_at
    };
  }
  function viewReminder(row){
    return {
      id:row.id,
      seq:row.seq,
      itemId:row.item_id,
      title:row.title,
      body:row.body,
      remindAt:row.remind_at,
      createdAt:row.created_at,
      readAt:row.read_at||null
    };
  }

  function parseItem(input,existing=null,source=null,userId=null){
    let title;
    if(input.title===undefined||(input.title===''&&source)){
      title=source?cleanText(defaultTitleForMessage(source),80,'重要事项标题',{required:true}):cleanText(existing?.title||'',80,'重要事项标题',{required:true});
    }else{
      title=cleanText(input.title,80,'重要事项标题',{required:true});
    }
    const notes=cleanText(input.notes===undefined?(existing?.notes||''):input.notes,2000,'备注',{multiline:true});
    const rawRemindAt=input.remindAt===undefined?existing?.remind_at:input.remindAt;
    const remindAt=parseTime(rawRemindAt,'提醒时间',true);
    return {title,notes,remindAt};
  }

  function sourceFields(source){
    if(!source)return {kind:'manual',conversationId:null,messageId:null,seq:null,preview:'',senderName:''};
    return {
      kind:source.kind==='file'?'file':'message',
      conversationId:source.conversation_id,
      messageId:source.id,
      seq:source.seq,
      preview:previewForMessage(source),
      senderName:source.sender_name||''
    };
  }

  async function fireReminders(){
    const now=nowISO();
    const due=db.prepare(`SELECT i.*,u.disabled_at AS user_disabled_at
      FROM important_items i JOIN users u ON u.id=i.user_id
      WHERE i.remind_at<=? AND i.reminded_at IS NULL AND i.status='open'
      ORDER BY i.remind_at LIMIT ?`).all(now,MAX_REMINDERS_PER_SCAN);
    if(!due.length)return 0;
    const fired=[];
    transaction(()=>{
      for(const item of due){
        if(item.user_disabled_at){
          db.prepare('UPDATE important_items SET reminded_at=? WHERE id=? AND reminded_at IS NULL').run(nowISO(),item.id);
          continue;
        }
        const claim=db.prepare("UPDATE important_items SET reminded_at=? WHERE id=? AND reminded_at IS NULL AND status='open'").run(nowISO(),item.id);
        if(!claim.changes)continue;
        const id=randomUUID(),createdAt=nowISO(),notificationBody='重要事项提醒';
        db.prepare('INSERT INTO important_item_notifications(id,user_id,item_id,title,body,remind_at,created_at,read_at) VALUES(?,?,?,?,?,?,?,NULL)')
          .run(id,item.user_id,item.id,item.title,notificationBody,item.remind_at,createdAt);
        fired.push({item:db.prepare('SELECT * FROM important_items WHERE id=?').get(item.id),notification:db.prepare('SELECT * FROM important_item_notifications WHERE id=?').get(id)});
      }
    });
    await Promise.allSettled(fired.map(async ({item,notification})=>{
      try{
        if(isOnline(item.user_id)){
          sendTo(item.user_id,{type:'important-item-reminder',reminder:viewReminder(notification),item:viewItem(item),unreadCount:unreadCount(item.user_id)});
          return;
        }
        const payload={
          title:notification.title,
          body:notification.body,
          data:{type:'important-item-reminder',notificationId:notification.id,itemId:item.id},
          category:REMINDER_CATEGORY,
          clickAction:{type:1,action:IMPORTANT_REMINDER_ACTION},
          notifyId:NOTIFICATION_ID_BASE+Number(notification.seq)
        };
        if(payload.notifyId>2147483647)delete payload.notifyId;
        await push.notifyUser(item.user_id,payload);
      }catch(error){
        console.error('[important-items] reminder delivery failed:',error?.message||error);
      }
    }));
    return fired.length;
  }

  async function processDue(){
    if(running)return;
    running=true;
    try{while(await fireReminders()>0){}}
    catch(error){console.error('[important-items] scan failed:',error?.message||error);}
    finally{running=false;}
  }

  async function handle(req,res,url,user,token){
    const method=req.method,route=url.pathname;

    if(route==='/api/important-items'&&method==='GET'){
      const rows=db.prepare("SELECT * FROM important_items WHERE user_id=? ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END,remind_at ASC,created_at DESC LIMIT ?").all(user.id,MAX_ITEMS);
      json(res,200,{items:rows.map(row=>viewItem(row)),unreadCount:unreadCount(user.id),serverTime:nowISO()});
      return true;
    }

    if(route==='/api/important-items'&&method==='POST'){
      rateLimit(req,'important-create',30,60000,user.id);
      const input=await body(req);
      user=requireSession(token);
      const conversationId=typeof input.sourceConversationId==='string'?input.sourceConversationId.trim():'';
      const messageId=typeof input.sourceMessageId==='string'?input.sourceMessageId.trim():'';
      if((conversationId||messageId)&&!(conversationId&&messageId))throw fail(400,'来源信息不完整');
      let source=null;
      if(conversationId&&messageId){
        source=sourceRow(conversationId,messageId,user.id);
        if(!sourceVisible(source,user.id))throw fail(403,'你无法访问这条消息');
      }
      const parsed=parseItem(input,null,source,user.id);
      if(Date.parse(parsed.remindAt)<=Date.now())throw fail(400,'请选择将来的提醒时间');
      if(db.prepare('SELECT count(*) AS n FROM important_items WHERE user_id=?').get(user.id).n>=MAX_ITEMS)throw fail(429,'重要事项数量已达上限');
      const id=randomUUID(),now=nowISO(),fields=sourceFields(source);
      transaction(()=>{
        db.prepare(`INSERT INTO important_items(id,user_id,title,notes,remind_at,status,source_kind,source_conversation_id,source_message_id,source_message_seq,source_preview,source_sender_name,reminded_at,completed_at,created_at,updated_at)
          VALUES(?,?,?,?,?,'open',?,?,?,?,?,?,NULL,NULL,?,?)`).run(id,user.id,parsed.title,parsed.notes,parsed.remindAt,fields.kind,fields.conversationId,fields.messageId,fields.seq,fields.preview,fields.senderName,now,now);
      });
      const saved=db.prepare('SELECT * FROM important_items WHERE id=? AND user_id=?').get(id,user.id);
      json(res,201,{item:viewItem(saved,{available:source?sourceVisible(source,user.id):undefined})});
      return true;
    }

    if(route==='/api/important-items/reminders'&&method==='GET'){
      const reminders=db.prepare('SELECT * FROM important_item_notifications WHERE user_id=? ORDER BY seq DESC LIMIT ?').all(user.id,REMINDER_LIST_LIMIT);
      json(res,200,{unreadCount:unreadCount(user.id),reminders:reminders.map(viewReminder),serverTime:nowISO()});
      return true;
    }

    if(route==='/api/important-items/reminders/read-all'&&method==='POST'){
      rateLimit(req,'important-read',120,60000,user.id);
      user=requireSession(token);
      db.prepare('UPDATE important_item_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(nowISO(),user.id);
      json(res,200,{ok:true,unreadCount:0});
      return true;
    }

    const readMatch=route.match(/^\/api\/important-items\/reminders\/([^/]+)\/read$/);
    if(readMatch&&method==='POST'){
      rateLimit(req,'important-read',120,60000,user.id);
      user=requireSession(token);
      const reminder=db.prepare('SELECT * FROM important_item_notifications WHERE id=? AND user_id=?').get(readMatch[1],user.id);
      if(!reminder)throw fail(404,'提醒不存在');
      if(!reminder.read_at)db.prepare('UPDATE important_item_notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL').run(nowISO(),reminder.id,user.id);
      const updated=db.prepare('SELECT * FROM important_item_notifications WHERE id=?').get(reminder.id);
      json(res,200,{reminder:viewReminder(updated),unreadCount:unreadCount(user.id)});
      return true;
    }

    const itemMatch=route.match(/^\/api\/important-items\/([^/]+)(?:\/(status|delete))?$/);
    if(itemMatch){
      const [,itemId,operation]=itemMatch;
      if(!operation&&method==='GET'){
        const existing=db.prepare('SELECT * FROM important_items WHERE id=? AND user_id=?').get(itemId,user.id);
        if(!existing)throw fail(404,'重要事项不存在');
        const sourceAvailable=existing.source_kind==='manual'?undefined:sourceVisible(sourceRow(existing.source_conversation_id,existing.source_message_id,user.id),user.id);
        json(res,200,{item:viewItem(existing,{available:sourceAvailable}),serverTime:nowISO()});
        return true;
      }
      if(!operation&&method==='POST'){
        rateLimit(req,'important-update',60,60000,user.id);
        const input=await body(req);
        user=requireSession(token);
        const existing=db.prepare('SELECT * FROM important_items WHERE id=? AND user_id=?').get(itemId,user.id);
        if(!existing)throw fail(404,'重要事项不存在');
        const parsed=parseItem(input,existing);
        if(parsed.remindAt!==existing.remind_at&&Date.parse(parsed.remindAt)<=Date.now())throw fail(400,'请选择将来的提醒时间');
        const reminderChanged=parsed.remindAt!==existing.remind_at;
        db.prepare(`UPDATE important_items SET title=?,notes=?,remind_at=?,${reminderChanged?'reminded_at=NULL,':''}updated_at=? WHERE id=? AND user_id=?`)
          .run(parsed.title,parsed.notes,parsed.remindAt,nowISO(),itemId,user.id);
        const saved=db.prepare('SELECT * FROM important_items WHERE id=? AND user_id=?').get(itemId,user.id);
        json(res,200,{item:viewItem(saved,{available:saved.source_kind==='manual'?undefined:sourceVisible(sourceRow(saved.source_conversation_id,saved.source_message_id,user.id),user.id)})});
        return true;
      }
      if(operation==='status'&&method==='POST'){
        rateLimit(req,'important-status',60,60000,user.id);
        const input=await body(req);
        user=requireSession(token);
        if(!['open','done'].includes(input.status))throw fail(400,'事项状态不正确');
        const existing=db.prepare('SELECT * FROM important_items WHERE id=? AND user_id=?').get(itemId,user.id);
        if(!existing)throw fail(404,'重要事项不存在');
        const now=nowISO();
        transaction(()=>{
          if(input.status==='done'){
            db.prepare("UPDATE important_items SET status='done',completed_at=?,reminded_at=COALESCE(reminded_at,?),updated_at=? WHERE id=? AND user_id=?").run(now,now,now,itemId,user.id);
          }else{
            db.prepare("UPDATE important_items SET status='open',completed_at=NULL,updated_at=? WHERE id=? AND user_id=?").run(now,itemId,user.id);
          }
        });
        const saved=db.prepare('SELECT * FROM important_items WHERE id=? AND user_id=?').get(itemId,user.id);
        json(res,200,{item:viewItem(saved,{available:saved.source_kind==='manual'?undefined:sourceVisible(sourceRow(saved.source_conversation_id,saved.source_message_id,user.id),user.id)})});
        return true;
      }
      if(operation==='delete'&&method==='POST'){
        requireSession(token);
        const existing=db.prepare('SELECT 1 FROM important_items WHERE id=? AND user_id=?').get(itemId,user.id);
        if(!existing)throw fail(404,'重要事项不存在');
        db.prepare('DELETE FROM important_items WHERE id=? AND user_id=?').run(itemId,user.id);
        json(res,200,{ok:true});
        return true;
      }
    }

    return false;
  }

  function start(){
    if(timer)return;
    processDue();
    timer=setInterval(processDue,SCAN_INTERVAL_MS);
    timer.unref?.();
  }
  function close(){if(timer){clearInterval(timer);timer=null;}}

  return {handle,processDue,start,close};
}
