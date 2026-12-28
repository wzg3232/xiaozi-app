import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {WebSocket} from 'ws';
import {createHuaweiProvider,sendWithRetries} from '../server/push.mjs';

const folder=mkdtempSync(join(tmpdir(),'ichat-push-test-')),database=join(folder,'chat.sqlite'),password='Push-Integration-2026!';
let processChild,base,stderr='',a,b,ab;
const sockets=new Set();

function dbRows(sql,...params){const db=new DatabaseSync(database,{readOnly:true});try{return db.prepare(sql).all(...params);}finally{db.close();}}
async function waitFor(predicate,{timeout=2500}={}){const until=Date.now()+timeout;while(Date.now()<until){const value=predicate();if(value)return value;await new Promise(r=>setTimeout(r,25));}throw Error('condition not met');}

async function start(){
  processChild=spawn(process.execPath,[resolve('server/index.mjs')],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',DB_PATH:database,MEDIA_DIR:join(folder,'uploads'),ICHAT_DEMO:'0',ICHAT_HUAWEI_APP_ID:'',ICHAT_HUAWEI_APP_SECRET:''},windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  await new Promise((accept,reject)=>{
    const timer=setTimeout(()=>reject(Error('Start timeout '+stderr)),10000);
    processChild.stderr.on('data',chunk=>stderr+=chunk);
    processChild.stdout.on('data',chunk=>{const match=chunk.toString().match(/listening on (http:\/\/[^\s]+)/);if(match){base=match[1];clearTimeout(timer);accept();}});
    processChild.once('exit',code=>{clearTimeout(timer);reject(Error('Start failed '+code+' '+stderr));});
  });
}
async function stop(){
  for(const s of sockets)s.terminate();sockets.clear();
  if(!processChild||processChild.exitCode!==null)return;
  await new Promise(accept=>{const timer=setTimeout(()=>{processChild.kill();accept();},4000);processChild.once('exit',()=>{clearTimeout(timer);accept();});processChild.send('shutdown');});
}
async function call(path,user,{method='GET',body}={}){
  const response=await fetch(base+path,{method,headers:{...(user?{Authorization:'Bearer '+user.token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  let data;try{data=JSON.parse(await response.text());}catch{}
  return {status:response.status,data};
}
const post=(path,user,body={})=>call(path,user,{method:'POST',body});
async function register(username){const r=await post('/api/register',null,{username,displayName:username,password,deviceName:'Push test '+username});assert.equal(r.status,201,JSON.stringify(r.data));return r.data;}
async function befriend(x,y){const request=await post('/api/friend-requests',x,{identifier:y.user.username});assert.equal(request.status,201);assert.equal((await post(`/api/friend-requests/${request.data.request.id}/respond`,y,{action:'accept'})).status,200);}
async function message(user,id,body){return post(`/api/conversations/${id}/messages`,user,{body,clientId:randomUUID()});}
async function socket(user,{messageAck=false}={}){
  const sock=new WebSocket(base.replace('http','ws')+'/ws'+(messageAck?'?ack=1':''),['ichat.v1',user.token]),events=[];
  sockets.add(sock);
  sock.on('message',data=>events.push(JSON.parse(data)));
  sock.on('close',()=>sockets.delete(sock));
  await new Promise((accept,reject)=>{sock.once('open',accept);sock.once('error',reject);});
  return {sock,events,async wait(predicate,{timeout=3000}={}){const until=Date.now()+timeout;while(Date.now()<until){const index=events.findIndex(predicate);if(index>=0)return events.splice(index,1)[0];await new Promise(r=>setTimeout(r,10));}throw Error('Missing event '+JSON.stringify(events));}};
}
const countDeliveries=userId=>dbRows('SELECT count(*) AS n FROM push_deliveries WHERE user_id=?',userId)[0].n;

before(async()=>{
  await start();
  a=await register('push_alice');b=await register('push_bob');
  await befriend(a,b);
  ab=(await post('/api/conversations',a,{userId:b.user.id})).data.conversation.id;
});
after(async()=>{
  await stop();
  const target=resolve(folder);
  assert.ok(target.startsWith(resolve(tmpdir())+sep)&&target.includes('ichat-push-test-'));
  rmSync(target,{recursive:true,force:true});
});

test('push token registration validates input, rebinds a device to the latest user and supports unregistration',async()=>{
  assert.equal((await post('/api/push/register',null,{brand:'huawei',token:'0123456789abcdef'})).status,401);
  assert.equal((await post('/api/push/register',a,{brand:'unknown',token:'0123456789abcdef'})).status,400);
  assert.equal((await post('/api/push/register',a,{brand:'huawei',token:'short'})).status,400);
  assert.equal((await post('/api/push/register',a,{brand:'huawei',token:'0123456789abcdef',deviceName:'Test A'})).status,200);
  assert.equal((await post('/api/push/register',b,{brand:'huawei',token:'0123456789abcdef'})).status,200);
  const bound=dbRows('SELECT user_id FROM push_tokens WHERE brand=? AND token=?','huawei','0123456789abcdef');
  assert.equal(bound.length,1);
  assert.equal(bound[0].user_id,b.user.id);
  assert.equal((await post('/api/push/unregister',b,{brand:'huawei',token:'0123456789abcdef'})).status,200);
  assert.equal(dbRows('SELECT 1 FROM push_tokens WHERE brand=? AND token=?','huawei','0123456789abcdef').length,0);
  assert.equal((await post('/api/push/register',b,{brand:'huawei',token:'prompt-capability-token-0001',chatPromptSound:true})).status,200);
  assert.equal(dbRows('SELECT chat_prompt_sound FROM push_tokens WHERE token=?','prompt-capability-token-0001')[0].chat_prompt_sound,1);
  assert.equal((await post('/api/push/register',b,{brand:'huawei',token:'prompt-capability-token-0002',chatPromptSound:false})).status,200);
  assert.equal(dbRows('SELECT chat_prompt_sound FROM push_tokens WHERE token=?','prompt-capability-token-0002')[0].chat_prompt_sound,0);
  assert.equal((await post('/api/push/register',b,{brand:'huawei',token:'prompt-capability-token-0003',chatPromptSound:'yes'})).status,400);
  assert.equal((await post('/api/push/unregister',b,{brand:'huawei',token:'prompt-capability-token-0001'})).status,200);
  assert.equal((await post('/api/push/unregister',b,{brand:'huawei',token:'prompt-capability-token-0002'})).status,200);
});

test('an offline recipient message creates a push delivery record',async()=>{
  assert.equal((await post('/api/push/register',b,{brand:'huawei',token:'bob-offline-token-0001',deviceName:'Bob phone'})).status,200);
  const sent=await message(a,ab,'hello offline');
  assert.equal(sent.status,201,JSON.stringify(sent.data));
  const row=await waitFor(()=>dbRows('SELECT * FROM push_deliveries WHERE user_id=? ORDER BY seq DESC LIMIT 1',b.user.id)[0]);
  assert.equal(row.title,'push_alice');
  assert.equal(row.body,'hello offline');
  assert.equal(row.status,'unconfigured');
  const data=JSON.parse(row.data_json);
  assert.equal(data.type,'message');
  assert.equal(data.conversationId,ab);
  assert.equal(data.messageId,sent.data.message.id);
});

test('online recipients and muted conversations do not receive push',async()=>{
  const connect=await socket(b);
  await new Promise(r=>setTimeout(r,80));
  const before=countDeliveries(b.user.id);
  assert.equal((await message(a,ab,'online hello')).status,201);
  await connect.wait(event=>event.type==='message'&&event.message?.body==='online hello');
  await new Promise(r=>setTimeout(r,120));
  assert.equal(countDeliveries(b.user.id),before);
  connect.sock.close();
  await new Promise(r=>setTimeout(r,200));
  assert.equal((await post(`/api/conversations/${ab}/settings`,b,{muted:true})).status,200);
  assert.equal((await message(a,ab,'muted hello')).status,201);
  await new Promise(r=>setTimeout(r,200));
  assert.equal(countDeliveries(b.user.id),before);
  assert.equal((await post(`/api/conversations/${ab}/settings`,b,{muted:false})).status,200);
});

test('online message retries stop after client acknowledgement',async()=>{
  const connect=await socket(b,{messageAck:true});
  await new Promise(r=>setTimeout(r,80));
  const sent=await message(a,ab,'online ack');
  assert.equal(sent.status,201);
  const id=sent.data.message.id;
  await connect.wait(event=>event.type==='message'&&event.message?.id===id);
  connect.sock.send(JSON.stringify({type:'message-ack',messageId:id}));
  await new Promise(r=>setTimeout(r,1400));
  assert.equal(connect.events.filter(event=>event.type==='message'&&event.message?.id===id).length,0);
  connect.sock.close();
  await new Promise(r=>setTimeout(r,200));
});

test('online message retries up to three total attempts without acknowledgement',async()=>{
  const connect=await socket(b,{messageAck:true});
  await new Promise(r=>setTimeout(r,80));
  const sent=await message(a,ab,'online retry');
  assert.equal(sent.status,201);
  const id=sent.data.message.id;
  await connect.wait(event=>event.type==='message'&&event.message?.id===id,{timeout:4000});
  await connect.wait(event=>event.type==='message'&&event.message?.id===id,{timeout:4000});
  await connect.wait(event=>event.type==='message'&&event.message?.id===id,{timeout:4000});
  await new Promise(r=>setTimeout(r,1300));
  assert.equal(connect.events.filter(event=>event.type==='message'&&event.message?.id===id).length,0);
  connect.sock.close();
  await new Promise(r=>setTimeout(r,200));
});

test('unregistered tokens stop receiving push',async()=>{
  assert.equal((await post('/api/push/unregister',b,{brand:'huawei',token:'bob-offline-token-0001'})).status,200);
  const before=countDeliveries(b.user.id);
  assert.equal((await message(a,ab,'after unregister')).status,201);
  await new Promise(r=>setTimeout(r,200));
  assert.equal(countDeliveries(b.user.id),before);
});

test('a new token replaces older tokens for the same device and keeps other devices',async()=>{
  const owner=await register('push_device_owner'),other=await register('push_device_other');
  const registerToken=(user,body)=>post('/api/push/register',user,body);
  assert.equal((await registerToken(owner,{brand:'huawei',token:'device-a-old-token-0001',deviceName:'P30',deviceId:'device-a-00000001'})).status,200);
  assert.equal((await registerToken(owner,{brand:'huawei',token:'device-a-new-token-0002',deviceName:'P30',deviceId:'device-a-00000001'})).status,200);
  let rows=dbRows('SELECT token,user_id,device_id FROM push_tokens WHERE device_id=? ORDER BY token','device-a-00000001');
  assert.deepEqual(rows.map(r=>r.token),['device-a-new-token-0002']);
  assert.equal(rows[0].user_id,owner.user.id);
  assert.equal(rows[0].device_id,'device-a-00000001');
  assert.equal((await registerToken(owner,{brand:'huawei',token:'device-b-token-0003',deviceName:'P40',deviceId:'device-b-00000002'})).status,200);
  rows=dbRows('SELECT token FROM push_tokens WHERE user_id=? ORDER BY token',owner.user.id);
  assert.deepEqual(rows.map(r=>r.token),['device-a-new-token-0002','device-b-token-0003']);
  assert.equal((await registerToken(other,{brand:'huawei',token:'device-a-other-user-0004',deviceName:'P30',deviceId:'device-a-00000001'})).status,200);
  rows=dbRows('SELECT token,user_id FROM push_tokens WHERE device_id=?','device-a-00000001');
  assert.equal(rows.length,1);
  assert.equal(rows[0].token,'device-a-other-user-0004');
  assert.equal(rows[0].user_id,other.user.id);
  assert.equal((await registerToken(owner,{brand:'huawei',token:'invalid-device-token-0005',deviceId:'bad id'})).status,400);
  assert.equal((await registerToken(owner,{brand:'huawei',token:'invalid-device-token-0006',deviceId:'short'})).status,400);
});

test('the Huawei provider requests an OAuth token, sends a notification message and caches the token',async()=>{
  const calls=[];
  const fetchImpl=async(url,options)=>{
    calls.push({url:String(url),options});
    if(String(url).includes('oauth-login.cloud.huawei.com'))return new Response(JSON.stringify({access_token:'hw-token',expires_in:3600}),{status:200});
    return new Response('{"code":"80000000","msg":"Success"}',{status:200});
  };
  const provider=createHuaweiProvider({appId:'app-id',appSecret:'app-secret',fetchImpl});
  assert.equal(provider.configured,true);
  const result=await provider.send(['device-token-1'],{title:'Title',body:'Body',data:{conversationId:'c1'},notifyId:42,sound:'/raw/ichat_prompt'});
  assert.equal(result.ok,true);
  const oauth=calls.find(c=>c.url.includes('oauth-login'));
  assert.ok(oauth);
  assert.match(String(oauth.options.body),/grant_type=client_credentials/);
  const push=calls.find(c=>c.url.includes('/messages:send'));
  assert.ok(push);
  assert.match(push.options.headers.Authorization,/^Bearer hw-token$/);
  const payload=JSON.parse(push.options.body);
  assert.deepEqual(payload.message.token,['device-token-1']);
  assert.equal(payload.message.android.category,'IM');
  assert.equal(payload.message.android.notification.title,'Title');
  assert.equal(payload.message.android.notification.body,'Body');
  assert.deepEqual(payload.message.android.notification.click_action,{type:3});
  assert.equal(payload.message.android.notification.notify_id,42);
  assert.equal(payload.message.android.notification.sound,'/raw/ichat_prompt');
  assert.equal(payload.message.android.notification.default_sound,false);
  assert.deepEqual(JSON.parse(payload.message.android.data),{conversationId:'c1'});
  await provider.send(['device-token-2'],{title:'T2',body:'B2',data:{}});
  assert.equal(calls.filter(c=>c.url.includes('oauth-login')).length,1);
});

test('Huawei push retries stop after success and cap at three total attempts',async()=>{
  let calls=0;
  const ok=await sendWithRetries(async()=>{calls++;if(calls<2)throw Error('temporary');},{attempts:3,delayMs:1});
  assert.deepEqual(ok,{ok:true,attempt:2});
  let failures=0;
  const failed=await sendWithRetries(async()=>{failures++;throw Error('down');},{attempts:3,delayMs:1});
  assert.equal(failures,3);
  assert.equal(failed.ok,false);
});

test('the Huawei provider rejects non-success business codes returned with HTTP 200',async()=>{
  const fetchImpl=async(url)=>{
    if(String(url).includes('oauth-login.cloud.huawei.com'))return new Response(JSON.stringify({access_token:'hw-token',expires_in:3600}),{status:200});
    return new Response('{"code":"80100003","msg":"Illegal payload","requestId":"r1"}',{status:200});
  };
  const provider=createHuaweiProvider({appId:'app-id',appSecret:'app-secret',fetchImpl});
  await assert.rejects(()=>provider.send(['device-token-1'],{title:'Title',body:'Body'}),/Huawei Push 80100003/);
});
