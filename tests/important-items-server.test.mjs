import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {WebSocket} from 'ws';
import {IMPORTANT_REMINDER_ACTION} from '../server/important-items.mjs';

const folder=mkdtempSync(join(tmpdir(),'ichat-important-test-')),database=join(folder,'chat.sqlite'),password='Important-Integration-2026!';
let processChild,base,stderr='',alice,bob,carol,ab,huaweiServer,huaweiBase='';
const sockets=new Set(),pushRequests=[];

function dbRows(sql,...params){const db=new DatabaseSync(database,{readOnly:true});try{return db.prepare(sql).all(...params);}finally{db.close();}}
async function waitFor(predicate,{timeout=6000}={}){const until=Date.now()+timeout;while(Date.now()<until){const value=predicate();if(value)return value;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('condition not met');}
const future=ms=>new Date(Date.now()+ms).toISOString();

async function startHuaweiMock(){
  huaweiServer=http.createServer((req,res)=>{
    let body='';req.on('data',chunk=>{body+=chunk;});req.on('end',()=>{
      res.setHeader('Content-Type','application/json');
      if(String(req.url).startsWith('/oauth')){res.end(JSON.stringify({access_token:'important-test-token',expires_in:3600}));return;}
      let payload=null;try{payload=JSON.parse(body);}catch{}
      pushRequests.push({url:req.url,payload});
      res.end(JSON.stringify({code:'80000000',requestId:'mock-request'}));
    });
  });
  await new Promise((resolve,reject)=>{huaweiServer.once('error',reject);huaweiServer.listen(0,'127.0.0.1',resolve);});
  huaweiBase=`http://127.0.0.1:${huaweiServer.address().port}`;
}

async function start(){
  processChild=spawn(process.execPath,[resolve('server/index.mjs')],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',DB_PATH:database,MEDIA_DIR:join(folder,'uploads'),ICHAT_DEMO:'0',ICHAT_HUAWEI_APP_ID:'important-test-app',ICHAT_HUAWEI_APP_SECRET:'important-test-secret',ICHAT_HUAWEI_OAUTH_URL:huaweiBase+'/oauth',ICHAT_HUAWEI_PUSH_BASE:huaweiBase,IMPORTANT_SCAN_INTERVAL_MS:'100'},windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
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

async function call(path,user,{method='GET',body,bytes,headers={}}={}){
  const response=await fetch(base+path,{method,headers:{...(user?{Authorization:'Bearer '+user.token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:bytes??(body===undefined?undefined:JSON.stringify(body))});
  let data;try{data=JSON.parse(await response.text());}catch{}
  return {status:response.status,data};
}
const post=(path,user,body={})=>call(path,user,{method:'POST',body});
async function register(username){const result=await post('/api/register',null,{username,displayName:username,password,deviceName:'Important test '+username});assert.equal(result.status,201,JSON.stringify(result.data));return result.data;}
async function befriend(x,y){const request=await post('/api/friend-requests',x,{identifier:y.user.username});assert.equal(request.status,201,JSON.stringify(request.data));assert.equal((await post(`/api/friend-requests/${request.data.request.id}/respond`,y,{action:'accept'})).status,200);}
async function message(user,id,body,extra={}){return post(`/api/conversations/${id}/messages`,user,{body,clientId:randomUUID(),...extra});}
async function upload(user,purpose,bytes,mime,filename){return call('/api/media?purpose='+purpose,user,{method:'POST',bytes,headers:{'Content-Type':mime,...(filename?{'X-File-Name':encodeURIComponent(filename)}:{})}});}
async function socket(user){
  const ws=new WebSocket(base.replace('http','ws')+'/ws',['ichat.v1',user.token]),events=[];
  sockets.add(ws);ws.on('message',data=>events.push(JSON.parse(data)));ws.on('close',()=>sockets.delete(ws));
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
  return {ws,events,async wait(predicate,{timeout=4000}={}){const until=Date.now()+timeout;while(Date.now()<until){const index=events.findIndex(predicate);if(index>=0)return events.splice(index,1)[0];await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Missing event '+JSON.stringify(events));}};
}
const deleteItem=(user,id)=>post(`/api/important-items/${id}/delete`,user,{});
const reminderRows=itemId=>dbRows('SELECT * FROM important_item_notifications WHERE item_id=? ORDER BY seq',itemId);

before(async()=>{
  await startHuaweiMock();await start();
  alice=await register('important_alice');bob=await register('important_bob');carol=await register('important_carol');
  await befriend(alice,bob);
  ab=(await post('/api/conversations',alice,{userId:bob.user.id})).data.conversation.id;
  assert.equal((await post('/api/push/register',alice,{brand:'huawei',token:'alice-important-token-0001',deviceName:'Alice important phone'})).status,200);
});
after(async()=>{
  await stop();
  const target=resolve(folder);
  assert.ok(target.startsWith(resolve(tmpdir())+sep)&&target.includes('ichat-important-test-'));
  rmSync(target,{recursive:true,force:true});
});

test('personal items validate manual CRUD, reminder time, completion and deletion',async()=>{
  const remindAt=future(3*3600*1000);
  const created=await post('/api/important-items',alice,{title:'给客户回电话',notes:'确认报价单',remindAt});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.item.id;
  assert.equal(created.data.item.title,'给客户回电话');
  assert.equal(created.data.item.remindAt,remindAt);
  assert.equal(created.data.item.status,'open');
  assert.equal(created.data.item.source,null);

  assert.equal((await post('/api/important-items',alice,{title:'',remindAt:future(3600000)})).status,400);
  assert.equal((await post('/api/important-items',alice,{title:'过去时间',remindAt:future(-3600000)})).status,400);
  assert.equal((await post('/api/important-items',alice,{title:'错误时间',remindAt:'not-a-time'})).status,400);

  const list=await call('/api/important-items',alice);
  assert.equal(list.status,200);
  assert.ok(list.data.items.some(item=>item.id===id));
  assert.equal(list.data.unreadCount,0);

  const updated=await post(`/api/important-items/${id}`,alice,{title:'给客户回电话（已确认）',notes:'已经联系过',remindAt:future(4*3600*1000)});
  assert.equal(updated.status,200,JSON.stringify(updated.data));
  assert.equal(updated.data.item.title,'给客户回电话（已确认）');
  assert.equal(updated.data.item.notes,'已经联系过');

  const done=await post(`/api/important-items/${id}/status`,alice,{status:'done'});
  assert.equal(done.status,200,JSON.stringify(done.data));
  assert.equal(done.data.item.status,'done');
  assert.ok(done.data.item.completedAt);
  const reopened=await post(`/api/important-items/${id}/status`,alice,{status:'open'});
  assert.equal(reopened.data.item.status,'open');
  assert.equal(reopened.data.item.completedAt,null);

  assert.equal((await deleteItem(alice,id)).status,200);
  assert.equal(dbRows('SELECT 1 FROM important_items WHERE id=?',id).length,0);
  assert.equal(reminderRows(id).length,0);
});

test('chat message and file sources are validated, stored with a backlink and can become unavailable',async()=>{
  const sent=await message(bob,ab,'周五前提交报价单');
  assert.equal(sent.status,201,JSON.stringify(sent.data));
  const source=sent.data.message;
  const created=await post('/api/important-items',alice,{title:'',notes:'来自聊天',remindAt:future(3*3600*1000),sourceConversationId:ab,sourceMessageId:source.id});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.item.id;
  assert.equal(created.data.item.title,'周五前提交报价单');
  assert.equal(created.data.item.source.kind,'message');
  assert.equal(created.data.item.source.conversationId,ab);
  assert.equal(created.data.item.source.messageId,source.id);
  assert.equal(created.data.item.source.messageSeq,source.seq);
  assert.equal(created.data.item.source.preview,'周五前提交报价单');
  assert.equal(created.data.item.source.senderName,'important_bob');
  assert.equal(created.data.item.source.available,true);

  const detail=await call(`/api/important-items/${id}`,alice);
  assert.equal(detail.status,200);
  assert.equal(detail.data.item.source.available,true);

  assert.equal((await post('/api/important-items',alice,{title:'缺来源',remindAt:future(3600000),sourceMessageId:source.id})).status,400);
  assert.equal((await post('/api/important-items',carol,{title:'越权来源',remindAt:future(3600000),sourceConversationId:ab,sourceMessageId:source.id})).status,403);

  const uploaded=await upload(bob,'file',Buffer.from('报价单内容'),'application/octet-stream','报价单.pdf');
  assert.equal(uploaded.status,201,JSON.stringify(uploaded.data));
  const fileMessage=await message(bob,ab,undefined,{kind:'file',mediaId:uploaded.data.media.id});
  assert.equal(fileMessage.status,201,JSON.stringify(fileMessage.data));
  const fromFile=await post('/api/important-items',alice,{title:'',remindAt:future(3*3600*1000),sourceConversationId:ab,sourceMessageId:fileMessage.data.message.id});
  assert.equal(fromFile.status,201,JSON.stringify(fromFile.data));
  assert.equal(fromFile.data.item.title,'报价单.pdf');
  assert.equal(fromFile.data.item.source.kind,'file');
  assert.equal(fromFile.data.item.source.preview,'报价单.pdf');

  assert.equal((await post(`/api/messages/${source.id}/hide`,alice,{})).status,200);
  const hidden=await call(`/api/important-items/${id}`,alice);
  assert.equal(hidden.data.item.source.available,false);

  assert.equal((await deleteItem(alice,id)).status,200);
  assert.equal((await deleteItem(alice,fromFile.data.item.id)).status,200);
});

test('a due item sends a WORK push with its deep link action and remains unread until marked read',async()=>{
  pushRequests.length=0;
  const created=await post('/api/important-items',alice,{title:'到点重要事项测试',remindAt:future(800)});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.item.id;
  const record=await waitFor(()=>reminderRows(id)[0]);
  assert.equal(record.title,'到点重要事项测试');
  assert.equal(record.body,'重要事项提醒');
  assert.equal(record.read_at,null);
  assert.ok(dbRows('SELECT reminded_at FROM important_items WHERE id=?',id)[0].reminded_at);

  const request=await waitFor(()=>pushRequests.find(item=>{
    try{const data=JSON.parse(item.payload.message.android.data);return data.type==='important-item-reminder'&&data.itemId===id;}catch{return false;}
  }));
  const android=request.payload.message.android;
  assert.equal(android.category,'WORK');
  assert.equal(android.notification.title,'到点重要事项测试');
  assert.equal(android.notification.body,'重要事项提醒');
  assert.deepEqual(android.notification.click_action,{type:1,action:IMPORTANT_REMINDER_ACTION});
  assert.ok(Number(android.notification.notify_id)>=2000000000);
  const delivery=await waitFor(()=>pushRequests.length&&dbRows('SELECT * FROM push_deliveries WHERE user_id=? ORDER BY seq DESC LIMIT 1',alice.user.id)[0]);
  assert.equal(delivery.status,'sent');

  const center=await call('/api/important-items/reminders',alice);
  assert.equal(center.status,200);
  assert.equal(center.data.unreadCount,1);
  assert.equal(center.data.reminders[0].id,record.id);
  const list=await call('/api/important-items',alice);
  assert.equal(list.data.unreadCount,1);
  const read=await post(`/api/important-items/reminders/${record.id}/read`,alice);
  assert.equal(read.status,200);
  assert.equal(read.data.unreadCount,0);
  assert.ok(read.data.reminder.readAt);

  assert.equal((await deleteItem(alice,id)).status,200);
  assert.equal(reminderRows(id).length,0);
});

test('an online recipient gets the important reminder over WebSocket instead of push',async()=>{
  pushRequests.length=0;
  const connection=await socket(alice);
  await new Promise(resolve=>setTimeout(resolve,80));
  const beforeCount=dbRows('SELECT count(*) AS n FROM push_deliveries WHERE user_id=?',alice.user.id)[0].n;
  const created=await post('/api/important-items',alice,{title:'在线重要事项测试',remindAt:future(800)});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.item.id;
  const event=await connection.wait(item=>item.type==='important-item-reminder'&&item.reminder?.itemId===id);
  assert.equal(event.reminder.title,'在线重要事项测试');
  assert.equal(event.reminder.body,'重要事项提醒');
  assert.equal(event.item.status,'open');
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(pushRequests.some(item=>{
    try{const data=JSON.parse(item.payload.message.android.data);return data.type==='important-item-reminder'&&data.itemId===id;}catch{return false;}
  }),false);
  assert.equal(dbRows('SELECT count(*) AS n FROM push_deliveries WHERE user_id=?',alice.user.id)[0].n,beforeCount);
  const unread=await call('/api/important-items/reminders',alice);
  assert.ok(unread.data.reminders.some(item=>item.itemId===id&&item.readAt===null));
  const readAll=await post('/api/important-items/reminders/read-all',alice);
  assert.equal(readAll.status,200);
  assert.equal(readAll.data.unreadCount,0);
  connection.ws.close();
  assert.equal((await deleteItem(alice,id)).status,200);
});

test('another user cannot read, modify, complete or delete a personal important item',async()=>{
  const created=await post('/api/important-items',alice,{title:'只属于我',remindAt:future(3*3600*1000)});
  assert.equal(created.status,201);
  const id=created.data.item.id;
  const list=await call('/api/important-items',bob);
  assert.equal(list.status,200);
  assert.equal(list.data.items.some(item=>item.id===id),false);
  assert.equal((await call(`/api/important-items/${id}`,bob)).status,404);
  assert.equal((await post(`/api/important-items/${id}`,bob,{title:'越权修改',remindAt:future(4*3600*1000)})).status,404);
  assert.equal((await post(`/api/important-items/${id}/status`,bob,{status:'done'})).status,404);
  assert.equal((await deleteItem(bob,id)).status,404);
  assert.equal((await deleteItem(alice,id)).status,200);
});
