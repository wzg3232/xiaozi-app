import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {WebSocket} from 'ws';

const folder=mkdtempSync(join(tmpdir(),'ichat-dnd-test-')),database=join(folder,'chat.sqlite'),password='DndStatus2026!';
let processChild,base,stderr='';
const sockets=new Set();
async function start(){
  processChild=spawn(process.execPath,[resolve('server/index.mjs')],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',DB_PATH:database,MEDIA_DIR:join(folder,'uploads'),ICHAT_DEMO:'0'},windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  await new Promise((accept,reject)=>{const timer=setTimeout(()=>reject(Error('Start timeout '+stderr)),10000);processChild.stderr.on('data',chunk=>stderr+=chunk);processChild.stdout.on('data',chunk=>{const match=chunk.toString().match(/listening on (http:\/\/[^\s]+)/);if(match){base=match[1];clearTimeout(timer);accept();}});processChild.once('exit',code=>{clearTimeout(timer);reject(Error('Start failed '+code+' '+stderr));});});
}
async function stop(){
  for(const socket of sockets)socket.terminate();sockets.clear();
  if(!processChild||processChild.exitCode!==null)return;
  await new Promise(accept=>{const timer=setTimeout(()=>{processChild.kill();accept();},4000);processChild.once('exit',()=>{clearTimeout(timer);accept();});processChild.send('shutdown');});
}
async function call(path,user,{method='GET',body}={}){
  const response=await fetch(base+path,{method,headers:{...(user?{Authorization:'Bearer '+user.token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const raw=Buffer.from(await response.arrayBuffer());let data;try{data=JSON.parse(raw);}catch{}
  return {status:response.status,data};
}
const post=(path,user,body={})=>call(path,user,{method:'POST',body});
async function register(username,displayName=username){const response=await post('/api/register',null,{username,displayName,password});assert.equal(response.status,201,JSON.stringify(response.data));return response.data;}
async function befriend(a,b){const request=await post('/api/friend-requests',a,{identifier:b.user.username});assert.equal(request.status,201);assert.equal((await post(`/api/friend-requests/${request.data.request.id}/respond`,b,{action:'accept'})).status,200);}
async function message(user,id,body){return post(`/api/conversations/${id}/messages`,user,{body,clientId:randomUUID()});}
async function socket(user){
  const ws=new WebSocket(base.replace('http','ws')+'/ws',['ichat.v1',user.token]),events=[];
  sockets.add(ws);ws.on('message',data=>events.push(JSON.parse(data)));ws.on('close',()=>sockets.delete(ws));
  await new Promise((accept,reject)=>{ws.once('open',accept);ws.once('error',reject);});
  return {ws,events,async wait(predicate){const until=Date.now()+3000;while(Date.now()<until){const index=events.findIndex(predicate);if(index>=0)return events.splice(index,1)[0];await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Missing event '+JSON.stringify(events));}};
}
before(()=>start());
after(async()=>{await stop();const target=resolve(folder);assert.ok(target.startsWith(resolve(tmpdir())+sep)&&target.includes('ichat-dnd-test-'));rmSync(target,{recursive:true,force:true});});

test('勿扰状态仅好友可见，随列表下发、通过事件同步，且不会被单会话免打扰触发',async()=>{
  const alice=await register('dnd_alice','小林'),bob=await register('dnd_bob','陈序'),outsider=await register('dnd_outsider','访客');
  await befriend(alice,bob);
  const conversation=(await post('/api/conversations',alice,{userId:bob.user.id})).data.conversation;
  const group=(await post('/api/groups',alice,{name:'勿扰可见性群',userIds:[bob.user.id]})).data.conversation;
  assert.equal((await call('/api/settings/dnd',alice)).data.enabled,false);
  assert.equal((await call('/api/me',alice)).data.user.dnd,false);
  assert.equal((await post('/api/settings/dnd',alice,{enabled:'yes'})).status,400);
  assert.equal((await call('/api/settings/dnd')).status,401);

  await post(`/api/conversations/${conversation.id}/settings`,bob,{muted:true});
  assert.equal((await call('/api/me',bob)).data.user.dnd,false);
  assert.equal((await call('/api/contacts',alice)).data.users.find(user=>user.id===bob.user.id).status,null);
  await post(`/api/conversations/${conversation.id}/settings`,bob,{muted:false});

  const bobSockets=await socket(bob),outsiderSocket=await socket(outsider),aliceSocket=await socket(alice);
  const enabled=await post('/api/settings/dnd',alice,{enabled:true});assert.equal(enabled.status,200);assert.equal(enabled.data.enabled,true);assert.ok(enabled.data.updatedAt);
  const event=await bobSockets.wait(item=>item.type==='status'&&item.userId===alice.user.id);assert.equal(event.status,'dnd');
  await aliceSocket.wait(item=>item.type==='status'&&item.userId===alice.user.id&&item.status==='dnd');
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.ok(!outsiderSocket.events.some(item=>item.type==='status'&&item.userId===alice.user.id));

  const me=(await call('/api/me',alice)).data.user;assert.equal(me.dnd,true);assert.equal(typeof me.dndUpdatedAt,'string');
  const contacts=(await call('/api/contacts',bob)).data.users;assert.equal(contacts.find(user=>user.id===alice.user.id).status,'dnd');
  const conversations=(await call('/api/conversations',bob)).data.conversations;
  assert.equal(conversations.find(row=>row.id===conversation.id).partner.status,'dnd');
  assert.equal(conversations.find(row=>row.id===group.id).partner.status,undefined);
  const groupInfo=(await call(`/api/groups/${group.id}`,bob)).data;
  assert.ok(groupInfo.members.every(member=>member.status===undefined));

  const detail=(await call(`/api/contacts/${alice.user.id}`,bob)).data;assert.equal(detail.status,undefined);assert.equal(detail.user.status,undefined);
  const found=(await call('/api/users/search?q=dnd_alice',bob)).data.users[0];assert.equal(found.status,undefined);
  assert.deepEqual((await call('/api/contacts',outsider)).data.users,[]);

  await post(`/api/contacts/${bob.user.id}/settings`,alice,{blocked:true});
  assert.equal((await call('/api/contacts',bob)).data.users.find(user=>user.id===alice.user.id).status,null);
  assert.equal((await call('/api/conversations',bob)).data.conversations.find(row=>row.id===conversation.id).partner.status,null);
  await post(`/api/contacts/${bob.user.id}/settings`,alice,{blocked:false});

  const disabled=await post('/api/settings/dnd',alice,{enabled:false});assert.equal(disabled.status,200);assert.equal(disabled.data.enabled,false);
  assert.equal((await bobSockets.wait(item=>item.type==='status'&&item.userId===alice.user.id)).status,null);
  assert.equal((await call('/api/contacts',bob)).data.users.find(user=>user.id===alice.user.id).status,null);
});

test('勿扰只静音消息通知，消息照常送达，来电通知和时间线不受影响',async()=>{
  const carol=await register('dnd_carol','卡罗尔'),dave=await register('dnd_dave','戴夫');await befriend(carol,dave);
  const conversation=(await post('/api/conversations',carol,{userId:dave.user.id})).data.conversation;
  const carolSocket=await socket(carol),daveSocket=await socket(dave);
  const baseline=(await call('/api/notifications',dave)).data;
  assert.equal((await post('/api/settings/dnd',dave,{enabled:true})).status,200);

  assert.equal((await message(carol,conversation.id,'勿扰时仍会送达')).status,201);
  await daveSocket.wait(item=>item.type==='message'&&item.message.body==='勿扰时仍会送达');
  const history=(await call(`/api/conversations/${conversation.id}/messages`,dave)).data.messages;
  assert.ok(history.some(row=>row.body==='勿扰时仍会送达'));
  assert.ok((await call('/api/conversations',dave)).data.conversations.find(row=>row.id===conversation.id).unread>=1);

  carolSocket.ws.send(JSON.stringify({type:'call-start',peerId:dave.user.id,mode:'audio',clientId:randomUUID()}));
  const ringing=await daveSocket.wait(item=>item.type==='call-state'&&item.call.state==='ringing');
  carolSocket.ws.send(JSON.stringify({type:'call-end',callId:ringing.call.id}));
  await carolSocket.wait(item=>item.type==='call-state'&&item.call.state==='ended');
  await daveSocket.wait(item=>item.type==='message'&&item.message.kind==='call');

  const delivered=(await call('/api/notifications?after='+baseline.cursor,dave)).data.notifications;
  assert.equal(delivered.length,1);
  assert.equal(delivered[0].kind,'call');
  assert.ok(!delivered.some(item=>item.kind==='message'));
});

test('勿扰状态按账号保存，退出登录和离线都不会清除',async()=>{
  const erin=await register('dnd_erin','艾琳'),frank=await register('dnd_frank','弗兰克');await befriend(erin,frank);
  assert.equal((await post('/api/settings/dnd',erin,{enabled:true})).status,200);
  assert.equal((await post('/api/logout',erin,{})).status,200);
  assert.equal((await call('/api/me',erin)).status,401);
  const second=(await post('/api/login',null,{identifier:'dnd_erin',password})).data;
  assert.equal((await call('/api/me',second)).data.user.dnd,true);
  assert.equal((await call('/api/settings/dnd',second)).data.enabled,true);
  assert.equal((await call('/api/contacts',frank)).data.users.find(user=>user.id===erin.user.id).status,'dnd');
  await stop();await start();
  assert.equal((await call('/api/me',second)).data.user.dnd,true);
  assert.equal((await call('/api/contacts',frank)).data.users.find(user=>user.id===erin.user.id).status,'dnd');
});
