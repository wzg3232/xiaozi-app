import {randomUUID} from 'node:crypto';

export const SCHEDULE_OFFSETS=[0,60,1440];
const DEFAULT_OFFSETS=[0,60,1440];
const MAX_EVENTS=2000;
const MAX_REMINDERS_PER_SCAN=100;
const REMINDER_LIST_LIMIT=200;
const NOTIFICATION_ID_BASE=1_000_000_000;
const SCAN_INTERVAL_MS=Math.max(100,Number(process.env.SCHEDULE_SCAN_INTERVAL_MS||15000)||15000);
const REMINDER_CATEGORY=(process.env.ICHAT_HUAWEI_REMINDER_CATEGORY||'WORK').trim()||'WORK';

export function migrateSchedules(db,transaction){transaction(()=>db.exec(`
  CREATE TABLE IF NOT EXISTS schedule_events(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    ends_at TEXT,
    location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    reminder_offsets TEXT NOT NULL DEFAULT '[0,60,1440]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS schedule_event_user ON schedule_events(user_id,starts_at);
  CREATE TABLE IF NOT EXISTS schedule_reminders(
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES schedule_events(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    offset_minutes INTEGER NOT NULL CHECK(offset_minutes IN (0,60,1440)),
    fire_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(event_id,offset_minutes)
  );
  CREATE INDEX IF NOT EXISTS schedule_reminder_fire ON schedule_reminders(fire_at);
  CREATE INDEX IF NOT EXISTS schedule_reminder_event ON schedule_reminders(event_id);
  CREATE TABLE IF NOT EXISTS schedule_notifications(
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    event_id TEXT NOT NULL REFERENCES schedule_events(id) ON DELETE CASCADE,
    reminder_id TEXT NOT NULL,
    offset_minutes INTEGER NOT NULL,
    event_starts_at TEXT NOT NULL,
    fire_at TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT,
    UNIQUE(reminder_id)
  );
  CREATE INDEX IF NOT EXISTS schedule_notification_user ON schedule_notifications(user_id,seq);
  CREATE INDEX IF NOT EXISTS schedule_notification_unread ON schedule_notifications(user_id,read_at);
`));}

function storedOffsets(row){
  try{
    const value=JSON.parse(row?.reminder_offsets||'[]');
    return Array.isArray(value)?SCHEDULE_OFFSETS.filter(offset=>value.includes(offset)):[];
  }catch{return [];}
}

export function createSchedules({db,transaction,body,json,fail,rateLimit,requireSession,nowISO,sendTo,isOnline,push}){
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

  const normalizeOffsets=(value,fallback)=>{
    if(value===undefined)return SCHEDULE_OFFSETS.filter(offset=>fallback.includes(offset));
    if(!Array.isArray(value)||value.length>3)throw fail(400,'提醒设置不正确');
    const selected=new Set();
    for(const raw of value){
      const offset=Number(raw);
      if(!SCHEDULE_OFFSETS.includes(offset))throw fail(400,'提醒设置不正确');
      selected.add(offset);
    }
    return SCHEDULE_OFFSETS.filter(offset=>selected.has(offset));
  };

  const viewEvent=row=>({
    id:row.id,
    title:row.title,
    startsAt:row.starts_at,
    endsAt:row.ends_at||null,
    location:row.location||'',
    notes:row.notes||'',
    reminderOffsets:storedOffsets(row),
    createdAt:row.created_at,
    updatedAt:row.updated_at
  });

  const viewReminder=row=>({
    id:row.id,
    seq:row.seq,
    eventId:row.event_id,
    title:row.title,
    body:row.body,
    offsetMinutes:row.offset_minutes,
    eventStartsAt:row.event_starts_at,
    fireAt:row.fire_at,
    createdAt:row.created_at,
    readAt:row.read_at||null
  });

  const unreadCount=userId=>db.prepare('SELECT count(*) AS n FROM schedule_notifications WHERE user_id=? AND read_at IS NULL').get(userId).n;

  const parseEvent=(input,existing=null)=>{
    const title=cleanText(input.title===undefined?existing?.title:input.title,80,'日程标题',{required:true});
    const startsAt=parseTime(input.startsAt===undefined?existing?.starts_at:input.startsAt,'开始时间',true);
    const endsAt=parseTime(input.endsAt===undefined?existing?.ends_at:input.endsAt,'结束时间');
    if(endsAt&&endsAt<=startsAt)throw fail(400,'结束时间需要晚于开始时间');
    const location=cleanText(input.location===undefined?existing?.location:input.location,120,'地点');
    const notes=cleanText(input.notes===undefined?existing?.notes:input.notes,2000,'备注',{multiline:true});
    const reminderOffsets=normalizeOffsets(input.reminderOffsets,existing?storedOffsets(existing):DEFAULT_OFFSETS);
    return {title,startsAt,endsAt,location,notes,reminderOffsets};
  };

  function replaceReminders(eventId,userId,startsAt,offsets,nowMs){
    db.prepare('DELETE FROM schedule_reminders WHERE event_id=?').run(eventId);
    const insert=db.prepare('INSERT INTO schedule_reminders(id,event_id,user_id,offset_minutes,fire_at,created_at) VALUES(?,?,?,?,?,?)');
    const startMs=Date.parse(startsAt),createdAt=nowISO();
    for(const offset of offsets){
      const fireMs=startMs-offset*60000;
      if(fireMs<=nowMs)continue;
      insert.run(randomUUID(),eventId,userId,offset,new Date(fireMs).toISOString(),createdAt);
    }
  }

  const reminderBody=offset=>offset===0?'现在开始':offset===60?'将在 1 小时后开始':'将在 1 天后开始';

  async function fireReminders(){
    const now=nowISO();
    const due=db.prepare(`SELECT r.*,e.title AS event_title,e.starts_at AS event_starts_at,u.disabled_at AS user_disabled_at
      FROM schedule_reminders r
      JOIN schedule_events e ON e.id=r.event_id
      JOIN users u ON u.id=r.user_id
      WHERE r.fire_at<=?
      ORDER BY r.fire_at
      LIMIT ?`).all(now,MAX_REMINDERS_PER_SCAN);
    if(!due.length)return 0;
    const fired=[];
    transaction(()=>{
      for(const reminder of due){
        if(reminder.user_disabled_at){db.prepare('DELETE FROM schedule_reminders WHERE id=?').run(reminder.id);continue;}
        const id=randomUUID();
        db.prepare('INSERT INTO schedule_notifications(id,user_id,event_id,reminder_id,offset_minutes,event_starts_at,fire_at,title,body,created_at,read_at) VALUES(?,?,?,?,?,?,?,?,?,?,NULL)')
          .run(id,reminder.user_id,reminder.event_id,reminder.id,reminder.offset_minutes,reminder.event_starts_at,reminder.fire_at,reminder.event_title,reminderBody(reminder.offset_minutes),nowISO());
        db.prepare('DELETE FROM schedule_reminders WHERE id=?').run(reminder.id);
        fired.push(db.prepare('SELECT * FROM schedule_notifications WHERE id=?').get(id));
      }
    });
    await Promise.allSettled(fired.map(async notification=>{
      try{
        if(isOnline(notification.user_id)){
          sendTo(notification.user_id,{type:'schedule-reminder',reminder:viewReminder(notification),unreadCount:unreadCount(notification.user_id)});
          return;
        }
        const payload={
          title:notification.title,
          body:'日程提醒 · '+notification.body,
          data:{type:'schedule-reminder',notificationId:notification.id,eventId:notification.event_id,offsetMinutes:notification.offset_minutes},
          category:REMINDER_CATEGORY,
          notifyId:NOTIFICATION_ID_BASE+Number(notification.seq)
        };
        if(payload.notifyId>2147483647)delete payload.notifyId;
        await push.notifyUser(notification.user_id,payload);
      }catch(error){
        console.error('[schedule] reminder delivery failed:',error?.message||error);
      }
    }));
    return fired.length;
  }

  async function processDue(){
    if(running)return;
    running=true;
    try{
      while(await fireReminders()>0){}
    }catch(error){
      console.error('[schedule] scan failed:',error?.message||error);
    }finally{
      running=false;
    }
  }

  async function handle(req,res,url,user,token){
    const method=req.method,route=url.pathname;

    if(route==='/api/schedules'&&method==='GET'){
      const events=db.prepare('SELECT * FROM schedule_events WHERE user_id=? ORDER BY starts_at ASC LIMIT 1000').all(user.id);
      json(res,200,{events:events.map(viewEvent),unreadCount:unreadCount(user.id),serverTime:nowISO()});
      return true;
    }

    if(route==='/api/schedules'&&method==='POST'){
      rateLimit(req,'schedule-create',30,60000,user.id);
      const input=await body(req);
      user=requireSession(token);
      const event=parseEvent(input);
      if(Date.parse(event.startsAt)<=Date.now())throw fail(400,'请选择将来的开始时间');
      if(db.prepare('SELECT count(*) AS n FROM schedule_events WHERE user_id=?').get(user.id).n>=MAX_EVENTS)throw fail(429,'日程数量已达上限');
      const id=randomUUID(),now=nowISO();
      transaction(()=>{
        db.prepare('INSERT INTO schedule_events(id,user_id,title,starts_at,ends_at,location,notes,reminder_offsets,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(id,user.id,event.title,event.startsAt,event.endsAt,event.location,event.notes,JSON.stringify(event.reminderOffsets),now,now);
        replaceReminders(id,user.id,event.startsAt,event.reminderOffsets,Date.now());
      });
      const saved=db.prepare('SELECT * FROM schedule_events WHERE id=?').get(id);
      json(res,201,{event:viewEvent(saved)});
      return true;
    }

    if(route==='/api/schedules/reminders'&&method==='GET'){
      const reminders=db.prepare('SELECT * FROM schedule_notifications WHERE user_id=? ORDER BY seq DESC LIMIT ?').all(user.id,REMINDER_LIST_LIMIT);
      json(res,200,{unreadCount:unreadCount(user.id),reminders:reminders.map(viewReminder),serverTime:nowISO()});
      return true;
    }

    if(route==='/api/schedules/reminders/read-all'&&method==='POST'){
      rateLimit(req,'schedule-read',120,60000,user.id);
      user=requireSession(token);
      db.prepare('UPDATE schedule_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(nowISO(),user.id);
      json(res,200,{ok:true,unreadCount:0});
      return true;
    }

    const readMatch=route.match(/^\/api\/schedules\/reminders\/([^/]+)\/read$/);
    if(readMatch&&method==='POST'){
      rateLimit(req,'schedule-read',120,60000,user.id);
      user=requireSession(token);
      const reminder=db.prepare('SELECT * FROM schedule_notifications WHERE id=? AND user_id=?').get(readMatch[1],user.id);
      if(!reminder)throw fail(404,'提醒不存在');
      if(!reminder.read_at)db.prepare('UPDATE schedule_notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL').run(nowISO(),reminder.id,user.id);
      const updated=db.prepare('SELECT * FROM schedule_notifications WHERE id=?').get(reminder.id);
      json(res,200,{reminder:viewReminder(updated),unreadCount:unreadCount(user.id)});
      return true;
    }

    const eventMatch=route.match(/^\/api\/schedules\/([^/]+)(?:\/(delete))?$/);
    if(eventMatch){
      const [,eventId,operation]=eventMatch;
      if(!operation&&method==='POST'){
        rateLimit(req,'schedule-update',60,60000,user.id);
        const input=await body(req);
        user=requireSession(token);
        const existing=db.prepare('SELECT * FROM schedule_events WHERE id=? AND user_id=?').get(eventId,user.id);
        if(!existing)throw fail(404,'日程不存在');
        const event=parseEvent(input,existing);
        if(event.startsAt!==existing.starts_at&&Date.parse(event.startsAt)<=Date.now())throw fail(400,'请选择将来的开始时间');
        transaction(()=>{
          db.prepare('UPDATE schedule_events SET title=?,starts_at=?,ends_at=?,location=?,notes=?,reminder_offsets=?,updated_at=? WHERE id=? AND user_id=?')
            .run(event.title,event.startsAt,event.endsAt,event.location,event.notes,JSON.stringify(event.reminderOffsets),nowISO(),eventId,user.id);
          replaceReminders(eventId,user.id,event.startsAt,event.reminderOffsets,Date.now());
        });
        const saved=db.prepare('SELECT * FROM schedule_events WHERE id=? AND user_id=?').get(eventId,user.id);
        json(res,200,{event:viewEvent(saved)});
        return true;
      }
      if(operation==='delete'&&method==='POST'){
        requireSession(token);
        const existing=db.prepare('SELECT 1 FROM schedule_events WHERE id=? AND user_id=?').get(eventId,user.id);
        if(!existing)throw fail(404,'日程不存在');
        db.prepare('DELETE FROM schedule_events WHERE id=? AND user_id=?').run(eventId,user.id);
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
