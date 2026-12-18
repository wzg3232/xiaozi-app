import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {WebSocket} from 'ws';

const temporary=mkdtempSync(join(tmpdir(),'xiaozi-admin-console-test-'));
const password='TestOnlyPassword2026!';
const tick=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const fixture={
  database:join(temporary,'admin-console.sqlite'),
  base:'',
  child:null,
  async start(){
    const port=await new Promise((accept,reject)=>{
      const server=net.createServer();
      server.once('error',reject);
      server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>accept(port));});
    });
    this.base='http://127.0.0.1:'+port;
    this.child=spawn(process.execPath,[resolve('server/index.mjs')],{
      env:{...process.env,PORT:String(port),HOST:'127.0.0.1',DB_PATH:this.database,MEDIA_DIR:join(temporary,'uploads'),ICHAT_DEMO:'0',XIAOZI_LLM_API_KEY:'',XIAOZI_LLM_BASE_URL:'',XIAOZI_LLM_MODEL:'',XIAOZI_ENTERPRISE_CONFIG:'',XIAOZI_ALLOW_HTTP_LOOPBACK:'1'},
      windowsHide:true,stdio:['ignore','ignore','ignore']
    });
    const deadline=Date.now()+12000;
    while(Date.now()<deadline){
      if(this.child.exitCode!==null)throw Error('Server exited during startup');
      try{const response=await fetch(this.base+'/api/health');if(response.ok)return;}catch{}
      await tick(50);
    }
    throw Error('Startup timeout');
  },
  async stop(){
    const child=this.child;if(!child||child.exitCode!==null)return;
    await new Promise(acceptCase=>{
      const timer=setTimeout(()=>{if(child.exitCode===null)child.kill('SIGKILL');acceptCase();},3000);
      child.once('exit',()=>{clearTimeout(timer);acceptCase();});
      child.kill();
    });
  },
  async request(route,{method='GET',token,body}={}){
    const response=await fetch(this.base+route,{method,body:body===undefined?undefined:JSON.stringify(body),headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})}});
    return {status:response.status,data:await response.json()};
  },
  async register(prefix){
    const name=prefix+'_'+Math.random().toString(36).slice(2,10);
    const response=await fetch(this.base+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:name,displayName:name,password})});
    assert.equal(response.status,201);
    return response.json();
  },
  async login(identifier){
    return this.request('/api/login',{method:'POST',body:{identifier,password}});
  },
  promote(username){
    const result=spawnSync(process.execPath,[resolve('scripts/make-admin.mjs'),username],{
      cwd:resolve('.'),env:{...process.env,DB_PATH:this.database},windowsHide:true,stdio:'ignore'
    });
    assert.equal(result.status,0,'make-admin script failed');
  }
};

let admin,bob,carol,dave,erin,direct,group,directMessageId;

before(async()=>{
  await fixture.start();
  admin=await fixture.register('adm');
  bob=await fixture.register('bob');
  carol=await fixture.register('car');
  dave=await fixture.register('dav');
  erin=await fixture.register('eri');

  assert.equal((await fixture.request('/api/admin/me',{token:admin.token})).status,403);
  fixture.promote(admin.user.username);
  assert.equal((await fixture.request('/api/admin/me',{token:admin.token})).status,200);

  const request=await fixture.request('/api/friend-requests',{method:'POST',token:bob.token,body:{identifier:carol.user.username}});
  assert.equal(request.status,201);
  const accepted=await fixture.request('/api/friend-requests/'+request.data.request.id+'/respond',{method:'POST',token:carol.token,body:{action:'accept'}});
  assert.equal(accepted.status,200);

  const created=await fixture.request('/api/conversations',{method:'POST',token:bob.token,body:{userId:carol.user.id}});
  assert.equal(created.status,200);
  direct=created.data.conversation.id;
  const directMessage=await fixture.request('/api/conversations/'+direct+'/messages',{method:'POST',token:bob.token,body:{clientId:'console-direct-msg-1234',kind:'text',body:'管理员查看消息测试'}});
  assert.equal(directMessage.status,201);
  directMessageId=directMessage.data.message.id;

  const createdGroup=await fixture.request('/api/groups',{method:'POST',token:bob.token,body:{name:'管理测试群',userIds:[carol.user.id]}});
  assert.equal(createdGroup.status,201);
  group=createdGroup.data.conversation.id;
  const groupMessage=await fixture.request('/api/conversations/'+group+'/messages',{method:'POST',token:bob.token,body:{clientId:'console-group-msg-1234',kind:'text',body:'群聊消息测试'}});
  assert.equal(groupMessage.status,201);
});

after(async()=>{await fixture.stop();rmSync(temporary,{recursive:true,force:true});});

test('management console requires an administrator and returns sanitized user data',async()=>{
  assert.equal((await fixture.request('/api/admin/me')).status,401);
  assert.equal((await fixture.request('/api/admin/me',{token:bob.token})).status,403);
  assert.equal((await fixture.request('/api/admin/users',{token:bob.token})).status,403);

  const me=await fixture.request('/api/admin/me',{token:admin.token});
  assert.equal(me.status,200);
  assert.equal(me.data.admin.username,admin.user.username);

  const list=await fixture.request('/api/admin/users',{token:admin.token});
  assert.equal(list.status,200);
  assert.ok(list.data.total>=5);
  const adminRow=list.data.items.find(item=>item.id===admin.user.id);
  assert.equal(adminRow.isAdmin,true);
  assert.equal(adminRow.disabled,false);
  assert.equal('password_hash' in adminRow,false);
  assert.equal('salt' in adminRow,false);
  assert.equal(JSON.stringify(list.data).includes(password),false);

  const search=await fixture.request('/api/admin/users?keyword='+encodeURIComponent(admin.user.username),{token:admin.token});
  assert.equal(search.status,200);
  assert.equal(search.data.total,1);
  assert.equal(search.data.items[0].id,admin.user.id);

  const detail=await fixture.request('/api/admin/users/'+dave.user.id,{token:admin.token});
  assert.equal(detail.status,200);
  assert.equal(detail.data.isAdmin,false);
  assert.equal('password_hash' in detail.data,false);

  const overview=await fixture.request('/api/admin/overview',{token:admin.token});
  assert.equal(overview.status,200);
  assert.ok(overview.data.userCount>=5);
  assert.equal(typeof overview.data.disabledUserCount,'number');
  assert.equal('error' in overview.data,false);

  assert.equal((await fixture.request('/api/admin/users?keyword='+'x'.repeat(81),{token:admin.token})).status,400);
});

test('administrators can disable, enable and force users offline',async()=>{
  assert.equal((await fixture.request('/api/admin/users/'+dave.user.id+'/disable',{method:'POST'})).status,401);
  assert.equal((await fixture.request('/api/admin/users/'+dave.user.id+'/disable',{method:'POST',token:bob.token})).status,403);
  assert.equal((await fixture.request('/api/admin/users/'+admin.user.id+'/disable',{method:'POST',token:admin.token})).status,400);
  assert.equal((await fixture.request('/api/admin/users/'+admin.user.id+'/logout',{method:'POST',token:admin.token})).status,400);
  assert.equal((await fixture.request('/api/admin/users/'+'0'.repeat(36)+'/disable',{method:'POST',token:admin.token})).status,404);

  const disabled=await fixture.request('/api/admin/users/'+dave.user.id+'/disable',{method:'POST',token:admin.token});
  assert.equal(disabled.status,200);
  assert.equal(disabled.data.disabled,true);
  assert.equal((await fixture.request('/api/me',{token:dave.token})).status,401);
  assert.equal((await fixture.login(dave.user.username)).status,403);
  const list=await fixture.request('/api/admin/users?keyword='+encodeURIComponent(dave.user.username),{token:admin.token});
  const inList=list.data.items[0];
  assert.equal(inList.disabled,true);
  assert.equal(inList.activeSessionCount,0);

  const enabled=await fixture.request('/api/admin/users/'+dave.user.id+'/enable',{method:'POST',token:admin.token});
  assert.equal(enabled.status,200);
  const login=await fixture.login(dave.user.username);
  assert.equal(login.status,200);
  assert.equal((await fixture.request('/api/me',{token:login.data.token})).status,200);

  const socket=new WebSocket(fixture.base.replace('http','ws')+'/ws',['ichat.v1',erin.token]);
  const socketClosed=new Promise(acceptCase=>socket.once('close',(code,reason)=>acceptCase({code,reason:String(reason)})));
  await new Promise((acceptCase,rejectCase)=>{socket.once('open',acceptCase);socket.once('error',rejectCase);});
  const loggedOut=await fixture.request('/api/admin/users/'+erin.user.id+'/logout',{method:'POST',token:admin.token});
  assert.equal(loggedOut.status,200);
  let wsTimer;
  const closed=await Promise.race([socketClosed,new Promise((_,rejectCase)=>{wsTimer=setTimeout(()=>rejectCase(new Error('WebSocket did not close')),3000);})]);
  clearTimeout(wsTimer);
  assert.equal(closed.code,1000);
  assert.equal((await fixture.request('/api/me',{token:erin.token})).status,401);
  assert.equal((await fixture.login(erin.user.username)).status,200);

  assert.equal((await fixture.request('/api/admin/users/'+erin.user.id+'/disable',{method:'GET',token:admin.token})).status,405);
});

test('administrators can inspect conversations, groups and messages',async()=>{
  assert.equal((await fixture.request('/api/admin/conversations',{token:bob.token})).status,403);

  const list=await fixture.request('/api/admin/conversations',{token:admin.token});
  assert.equal(list.status,200);
  assert.ok(list.data.total>=2);
  const directRow=list.data.items.find(item=>item.id===direct);
  const groupRow=list.data.items.find(item=>item.id===group);
  assert.equal(directRow.kind,'direct');
  assert.deepEqual(new Set(directRow.label.split('、')),new Set([bob.user.username,carol.user.username]));
  assert.equal(directRow.lastMessagePreview,'管理员查看消息测试');
  assert.equal(groupRow.kind,'group');
  assert.equal(groupRow.label,'管理测试群');
  assert.equal(groupRow.archived,false);
  assert.equal(JSON.stringify(list.data).includes(password),false);

  const groups=await fixture.request('/api/admin/conversations?kind=group',{token:admin.token});
  assert.equal(groups.status,200);
  assert.ok(groups.data.items.length>=1);
  assert.ok(groups.data.items.every(item=>item.kind==='group'));

  const searched=await fixture.request('/api/admin/conversations?keyword='+encodeURIComponent('管理测试群'),{token:admin.token});
  assert.equal(searched.status,200);
  assert.equal(searched.data.total,1);
  assert.equal(searched.data.items[0].id,group);
  assert.equal((await fixture.request('/api/admin/conversations?kind=unknown',{token:admin.token})).status,400);
  assert.equal((await fixture.request('/api/admin/conversations?keyword='+'x'.repeat(81),{token:admin.token})).status,400);

  const detail=await fixture.request('/api/admin/conversations/'+group,{token:admin.token});
  assert.equal(detail.status,200);
  assert.equal(detail.data.conversation.kind,'group');
  assert.equal(detail.data.members.length,2);
  assert.ok(detail.data.members.some(member=>member.role==='owner'));
  assert.ok(detail.data.members.some(member=>member.username===carol.user.username));

  const messages=await fixture.request('/api/admin/conversations/'+direct+'/messages?page=1&size=20',{token:admin.token});
  assert.equal(messages.status,200);
  assert.ok(messages.data.total>=1);
  assert.equal(messages.data.items[0].kind,'text');
  assert.equal(messages.data.items[0].body,'管理员查看消息测试');
  assert.equal(messages.data.items[0].sender.username,bob.user.username);
  assert.equal(JSON.stringify(messages.data).includes(password),false);

  assert.equal((await fixture.request('/api/admin/conversations/'+'0'.repeat(36),{token:admin.token})).status,404);
  assert.equal((await fixture.request('/api/admin/conversations',{method:'POST',token:admin.token})).status,405);

  assert.equal((await fixture.request('/api/admin/messages/'+directMessageId+'/withdraw',{method:'POST',token:bob.token})).status,403);
  const withdrawn=await fixture.request('/api/admin/messages/'+directMessageId+'/withdraw',{method:'POST',token:admin.token});
  assert.equal(withdrawn.status,200);
  const directAfter=await fixture.request('/api/admin/conversations/'+direct+'/messages',{token:admin.token});
  const withdrawnRow=directAfter.data.items.find(item=>item.id===directMessageId);
  assert.equal(withdrawnRow.kind,'withdrawn');
  assert.equal(withdrawnRow.body,'[消息已撤回]');
  assert.ok(withdrawnRow.withdrawnAt);
  const groupMessages=await fixture.request('/api/admin/conversations/'+group+'/messages',{token:admin.token});
  const systemMessage=groupMessages.data.items.find(item=>item.kind==='system');
  assert.ok(systemMessage);
  assert.equal((await fixture.request('/api/admin/messages/'+systemMessage.id+'/withdraw',{method:'POST',token:admin.token})).status,400);
  assert.equal((await fixture.request('/api/admin/messages/'+'0'.repeat(36)+'/withdraw',{method:'POST',token:admin.token})).status,404);
  assert.equal((await fixture.request('/api/admin/messages/'+directMessageId+'/withdraw',{method:'GET',token:admin.token})).status,405);
});
