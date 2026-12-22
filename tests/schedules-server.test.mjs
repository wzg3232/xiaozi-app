import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {WebSocket} from 'ws';

const folder=mkdtempSync(join(tmpdir(),'ichat-schedule-test-')),database=join(folder,'chat.sqlite'),password='Schedule-Integration-2026!';
let processChild,base,stderr='',alice,bob,huaweiServer,huaweiBase='';
const sockets=new Set(),pushRequests=[];

function dbRows(sql,...params){const db=new DatabaseSync(database,{readOnly:true});try{return db.prepare(sql).all(...params);}finally{db.close();}}
async function waitFor(predicate,{timeout=6000}={}){const until=Date.now()+timeout;while(Date.now()<until){const value=predicate();if(value)return value;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('condition not met');}
const future=ms=>new Date(Date.now()+ms).toISOString();

async function startHuaweiMock(){
  huaweiServer=http.createServer((req,res)=>{
    let body='';req.on('data',chunk=>{body+=chunk;});req.on('end',()=>{
      res.setHeader('Content-Type','application/json');
      if(String(req.url).startsWith('/oauth')){res.end(JSON.stringify({access_token:'schedule-test-token',expires_in:3600}));return;}
      let payload=null;try{payload=JSON.parse(body);}catch{}
      pushRequests.push({url:req.url,payload});
      res.end(JSON.stringify({code:'80000000',requestId:'mock-request'}));
    });
  });
  await new Promise((resolve,reject)=>{huaweiServer.once('error',reject);huaweiServer.listen(0,'127.0.0.1',resolve);});
  huaweiBase=`http://127.0.0.1:${huaweiServer.address().port}`;
}

async function start(){
  processChild=spawn(process.execPath,[resolve('server/index.mjs')],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',DB_PATH:database,MEDIA_DIR:join(folder,'uploads'),ICHAT_DEMO:'0',ICHAT_HUAWEI_APP_ID:'schedule-test-app',ICHAT_HUAWEI_APP_SECRET:'schedule-test-secret',ICHAT_HUAWEI_OAUTH_URL:huaweiBase+'/oauth',ICHAT_HUAWEI_PUSH_BASE:huaweiBase,SCHEDULE_SCAN_INTERVAL_MS:'100'},windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Start timeout '+stderr)),10000);
    processChild.stderr.on('data',chunk=>{stderr+=chunk;});
    processChild.stdout.on('data',chunk=>{const match=chunk.toString().match(/listening on (http:\/\/[^\s]+)/);if(match){base=match[1];clearTimeout(timer);resolve();}});
    processChild.once('exit',code=>{clearTimeout(timer);reject(Error('Start failed '+code+' '+stderr));});
  });
}

async function stop(){
  for(const socket of sockets)socket.terminate();sockets.clear();
  if(processChild&&processChild.exitCode===null){
    await new Promise(resolve=>{const timer=setTimeout(()=>{processChild.kill();resolve();},4000);processChild.once('exit',()=>{clearTimeout(timer);resolve();});processChild.send('shutdown');});
  }
  if(huaweiServer)await new Promise(resolve=>huaweiServer.close(()=>resolve()));
}

async function call(path,user,{method='GET',body}={}){
  const response=await fetch(base+path,{method,headers:{...(user?{Authorization:'Bearer '+user.token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  let data;try{data=JSON.parse(await response.text());}catch{}
  return {status:response.status,data};
}
const post=(path,user,body={})=>call(path,user,{method:'POST',body});
async function register(username){const result=await post('/api/register',null,{username,displayName:username,password,deviceName:'Schedule test '+username});assert.equal(result.status,201,JSON.stringify(result.data));return result.data;}
async function socket(user){
  const ws=new WebSocket(base.replace('http','ws')+'/ws',['ichat.v1',user.token]),events=[];
  sockets.add(ws);ws.on('message',data=>events.push(JSON.parse(data)));ws.on('close',()=>sockets.delete(ws));
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
  return {ws,events,async wait(predicate,{timeout=4000}={}){const until=Date.now()+timeout;while(Date.now()<until){const index=events.findIndex(predicate);if(index>=0)return events.splice(index,1)[0];await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Missing event '+JSON.stringify(events));}};
}
const deleteEvent=(user,id)=>post(`/api/schedules/${id}/delete`,user,{});
const reminderRows=eventId=>dbRows('SELECT * FROM schedule_reminders WHERE event_id=? ORDER BY offset_minutes',eventId);

before(async()=>{
  await startHuaweiMock();
  await start();
  alice=await register('schedule_alice');bob=await register('schedule_bob');
  assert.equal((await post('/api/push/register',alice,{brand:'huawei',token:'alice-schedule-token-0001',deviceName:'Alice schedule phone'})).status,200);
});
after(async()=>{
  await stop();
  const target=resolve(folder);
  assert.ok(target.startsWith(resolve(tmpdir())+sep)&&target.includes('ichat-schedule-test-'));
  rmSync(target,{recursive:true,force:true});
});

test('personal schedules validate input, rebuild reminders on update and delete their pending rows',async()=>{
  const start=future(2*3600*1000),end=future(3*3600*1000);
  const created=await post('/api/schedules',alice,{title:'项目周会',startsAt:start,endsAt:end,location:'会议室 A',notes:'带资料',reminderOffsets:[0,60,1440]});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.event.id;
  assert.deepEqual(created.data.event.reminderOffsets,[0,60,1440]);
  let rows=reminderRows(id);
  assert.deepEqual(rows.map(row=>row.offset_minutes),[0,60]);
  assert.equal(rows.find(row=>row.offset_minutes===0).fire_at,start);
  assert.equal(rows.find(row=>row.offset_minutes===60).fire_at,new Date(Date.parse(start)-3600000).toISOString());

  assert.equal((await post('/api/schedules',alice,{title:'',startsAt:future(3600000)})).status,400);
  assert.equal((await post('/api/schedules',alice,{title:'过去',startsAt:future(-3600000)})).status,400);
  assert.equal((await post('/api/schedules',alice,{title:'错误提醒',startsAt:future(3600000),reminderOffsets:[30]})).status,400);
  assert.equal((await post('/api/schedules',alice,{title:'错误结束',startsAt:future(7200000),endsAt:future(3600000)})).status,400);

  const list=await call('/api/schedules',alice);assert.equal(list.status,200);assert.ok(list.data.events.some(event=>event.id===id));assert.equal(typeof list.data.unreadCount,'number');

  const updated=await post(`/api/schedules/${id}`,alice,{title:'项目周会（已调整）',startsAt:future(25*3600*1000),endsAt:null,reminderOffsets:[0,1440]});
  assert.equal(updated.status,200,JSON.stringify(updated.data));
  assert.deepEqual(updated.data.event.reminderOffsets,[0,1440]);
  rows=reminderRows(id);
  assert.deepEqual(rows.map(row=>row.offset_minutes),[0,1440]);

  assert.equal((await deleteEvent(alice,id)).status,200);
  assert.equal(dbRows('SELECT 1 FROM schedule_events WHERE id=?',id).length,0);
  assert.equal(reminderRows(id).length,0);
});

test('a due reminder sends a WORK-classified push, stays unread in the center and can be marked read',async()=>{
  pushRequests.length=0;
  const created=await post('/api/schedules',alice,{title:'到点提醒测试',startsAt:future(2000),reminderOffsets:[0]});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.event.id;
  const record=await waitFor(()=>dbRows('SELECT * FROM schedule_notifications WHERE event_id=? AND user_id=?',id,alice.user.id)[0]);
  assert.equal(record.title,'到点提醒测试');
  assert.equal(record.body,'现在开始');
  assert.equal(record.read_at,null);
  assert.equal(reminderRows(id).length,0);

  const request=await waitFor(()=>pushRequests.find(item=>{
    try{return JSON.parse(item.payload.message.android.data).type==='schedule-reminder'&&JSON.parse(item.payload.message.android.data).eventId===id;}catch{return false;}
  }));
  assert.equal(request.payload.message.android.category,'WORK');
  assert.equal(request.payload.message.android.notification.title,'到点提醒测试');
  assert.equal(request.payload.message.android.notification.body,'日程提醒 · 现在开始');
  assert.ok(Number(request.payload.message.android.notification.notify_id)>=1000000000);

  const delivery=await waitFor(()=>dbRows('SELECT * FROM push_deliveries WHERE user_id=? ORDER BY seq DESC LIMIT 1',alice.user.id)[0]);
  assert.equal(delivery.status,'sent');
  assert.equal(JSON.parse(delivery.data_json).type,'schedule-reminder');

  const center=await call('/api/schedules/reminders',alice);
  assert.equal(center.status,200);
  assert.equal(center.data.unreadCount,1);
  assert.equal(center.data.reminders[0].id,record.id);
  const read=await post(`/api/schedules/reminders/${record.id}/read`,alice);
  assert.equal(read.status,200);
  assert.equal(read.data.unreadCount,0);
  assert.ok(read.data.reminder.readAt);
  assert.equal((await deleteEvent(alice,id)).status,200);
  assert.equal(dbRows('SELECT 1 FROM schedule_notifications WHERE event_id=?',id).length,0);
});

test('an online recipient receives the reminder over WebSocket instead of push',async()=>{
  pushRequests.length=0;
  const connection=await socket(alice);
  await new Promise(resolve=>setTimeout(resolve,80));
  const before=dbRows('SELECT count(*) AS n FROM push_deliveries WHERE user_id=?',alice.user.id)[0].n;
  const created=await post('/api/schedules',alice,{title:'在线提醒测试',startsAt:future(2000),reminderOffsets:[0]});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.event.id;
  const event=await connection.wait(item=>item.type==='schedule-reminder'&&item.reminder?.eventId===id);
  assert.equal(event.reminder.title,'在线提醒测试');
  assert.equal(event.reminder.body,'现在开始');
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(pushRequests.some(item=>{
    try{return JSON.parse(item.payload.message.android.data).eventId===id;}catch{return false;}
  }),false);
  assert.equal(dbRows('SELECT count(*) AS n FROM push_deliveries WHERE user_id=?',alice.user.id)[0].n,before);
  const unread=await call('/api/schedules/reminders',alice);
  assert.ok(unread.data.reminders.some(item=>item.eventId===id&&item.readAt===null));
  const readAll=await post('/api/schedules/reminders/read-all',alice);
  assert.equal(readAll.status,200);assert.equal(readAll.data.unreadCount,0);
  connection.ws.close();
  assert.equal((await deleteEvent(alice,id)).status,200);
});

test('another user cannot see, update or delete a personal schedule',async()=>{
  const created=await post('/api/schedules',alice,{title:'只属于我',startsAt:future(3*3600*1000),reminderOffsets:[0]});
  assert.equal(created.status,201);
  const id=created.data.event.id;
  const list=await call('/api/schedules',bob);assert.equal(list.status,200);assert.equal(list.data.events.some(event=>event.id===id),false);
  assert.equal((await post(`/api/schedules/${id}`,bob,{title:'越权修改',startsAt:future(4*3600*1000),reminderOffsets:[0]})).status,404);
  assert.equal((await deleteEvent(bob,id)).status,404);
  assert.equal((await call('/api/schedules/reminders',bob)).data.unreadCount,0);
  assert.equal((await deleteEvent(alice,id)).status,200);
});

test('the default reminder set is applied and already-past fire times are skipped',async()=>{
  const id=(await post('/api/schedules',alice,{title:'默认提醒',startsAt:future(25*3600*1000)})).data.event.id;
  assert.deepEqual(reminderRows(id).map(row=>row.offset_minutes),[0,60,1440]);
  const updated=await post(`/api/schedules/${id}`,alice,{title:'默认提醒（临近）',startsAt:future(2*3600*1000),reminderOffsets:[0,60,1440]});
  assert.equal(updated.status,200);
  assert.deepEqual(reminderRows(id).map(row=>row.offset_minutes),[0,60]);
  assert.equal((await deleteEvent(alice,id)).status,200);
});
