import {createEnterprisePage} from './enterprise.js';
import {paths} from './icons.js';
import {createCallController} from './calls.js';
import {attachChatViewport} from './chat-viewport.js';
import * as nativeTools from './native.js';
import * as reminderTools from './reminders.js';
import {showMyCode,scanCode,closeQr} from './qr.js';

Object.assign(paths,{
  photo:'M3 3h18v18H3zM3 16l5-5 5 5 3-3 5 5M16 7h.01',
  edit:'m16 3 5 5-12 12-6 1 1-6ZM14 5l5 5',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  close:'m6 6 12 12M6 18 18 6',
  check:'m5 12 4 4L19 6',
  bell:'M18 8a6 6 0 0 0-12 0v8l-2 2h16l-2-2ZM10 22h4',
  bellOff:'M18 8a6 6 0 0 0-9.33-4.99M6 9v7l-2 2h15M10 22h4M3 3l18 18',
  megaphone:'M3 11 21 6v12L3 14v-3ZM11.6 16.8a3 3 0 1 1-5.8-1.6',
  spark:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z',
  workspace:'M3 21h18M5 21V3h10v18M15 8h4v13M8 7h4M8 11h4M8 15h4'
});
const root=document.querySelector('#app');
let chatViewport=null,enterprisePage=null,pendingImportantItemId=null,pendingAnnouncementId=null,sessionReady=false;
function localDateTimeValue(value){const date=new Date(value);if(!Number.isFinite(date.getTime()))return '';const pad=number=>String(number).padStart(2,'0');return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;}
function disposeEnterprise(){enterprisePage?.destroy();enterprisePage=null;document.querySelector('.app-shell')?.classList.remove('enterprise-mode');}
function renderEnterprise(tab){
  const shell=document.querySelector('.app-shell');shell?.classList.add('enterprise-mode');
  if(enterprisePage?.tab===tab&&enterprisePage.page.isConnected)return;
  enterprisePage?.destroy();chatViewport?.destroy();chatViewport=null;const ticket=sessionTicket();
  enterprisePage=createEnterprisePage({host:document.querySelector('.workspace'),tab,api,post,notify,openCollaboration:name=>{if(!closeFeature())return;if(name==='moments')loadMoments().catch(error=>notify(error.message));else if(name==='favorites')favoritesPage().catch(error=>notify(error.message));else if(name==='my-code')showMyCode(state.user,{notify});else if(name==='scan-code'){const scanTicket=sessionTicket();scanCode({notify,onUser:username=>{if(sameSession(scanTicket))addFriendDialog(username);}}).catch(error=>notify(error.message));}},getSession:()=>({base:apiBase,token:state.token,user:state.user}),isCurrent:()=>sameSession(ticket)});
}
const query=new URLSearchParams(location.search);
const demoIdentity=['lin','chen'].includes(query.get('demo'))?query.get('demo'):null;
const sessionKey='ichat.session'+(demoIdentity?'.demo.'+demoIdentity:'');
const native=nativeTools.isNative===true||!!window.Capacitor?.isNativePlatform?.()||query.get('native')==='1';
if(native)document.documentElement.classList.add('native-phone');
const configuredServer=native?(window.ICHAT_CONFIG?.serverUrl||''):'';
const fixedServer=(native&&!!configuredServer&&window.ICHAT_CONFIG?.lockServer!==false)||(!native&&location.protocol==='https:');
let apiBase=(!native&&location.protocol==='https:')?location.origin:configuredServer||localStorage.getItem('ichat.server')||(!native&&/^https?:$/.test(location.protocol)?location.origin:'');
if(fixedServer)document.documentElement.classList.add('fixed-server');
const state={token:null,user:null,tab:'chats',conversations:[],contacts:[],requests:{incoming:[],outgoing:[]},messages:[],activeId:null,hasMore:false,query:'',authMode:'login',online:new Set(),socket:null,connected:false,demo:false,sending:false,pendingDraft:null,pendingPhoto:null,uploading:false,drafts:new Map(),replyTo:null,pendingRich:null,page:null,historyJump:false,favorites:[],moments:[],hasMoreMoments:false,momentDraft:null,announcement:null,announcementNewCount:0,announcementItems:[],announcementDetailId:null,announcementPushEnabled:true,announcementPinned:false,notificationsEnabled:false};
const mediaCache=new Map();
const reminderSeen=new Set(),scheduleReminderSeen=new Set(),importantReminderSeen=new Set(),deliveredMessageIds=new Set();let reminderTimer,scheduleNoticeTimer,importantNoticeTimer;
const messageNotice=document.createElement('div');messageNotice.id='message-notice';messageNotice.className='message-notice';messageNotice.hidden=true;messageNotice.setAttribute('role','status');messageNotice.setAttribute('aria-live','polite');document.body.append(messageNotice);
const scheduleNotice=document.createElement('div');scheduleNotice.id='schedule-notice';scheduleNotice.className='message-notice schedule-notice';scheduleNotice.hidden=true;scheduleNotice.setAttribute('role','status');scheduleNotice.setAttribute('aria-live','polite');document.body.append(scheduleNotice);
const importantNotice=document.createElement('div');importantNotice.id='important-notice';importantNotice.className='message-notice important-notice';importantNotice.hidden=true;importantNotice.setAttribute('role','status');importantNotice.setAttribute('aria-live','polite');document.body.append(importantNotice);
function clearMessageNotice(){clearTimeout(reminderTimer);messageNotice.hidden=true;messageNotice.replaceChildren();}
function clearScheduleNotice(){clearTimeout(scheduleNoticeTimer);scheduleNotice.hidden=true;scheduleNotice.replaceChildren();}
function clearImportantNotice(){clearTimeout(importantNoticeTimer);importantNotice.hidden=true;importantNotice.replaceChildren();}
function clearReminders(){clearMessageNotice();clearScheduleNotice();clearImportantNotice();reminderSeen.clear();scheduleReminderSeen.clear();importantReminderSeen.clear();}
function showMessageReminder(data){
  if(state.user?.dnd)return;
  const pane=document.querySelector('#chat-pane');
  if(!reminderTools.shouldAlert(data,{userId:state.user?.id,visible:document.visibilityState==='visible',activeId:state.activeId,page:state.page,chatVisible:!!pane?.getClientRects().length})||reminderSeen.has(data.message.id))return;
  reminderSeen.add(data.message.id);if(reminderSeen.size>200)reminderSeen.delete(reminderSeen.values().next().value);
  const settings=reminderTools.readSettings(state.user.id);reminderTools.play(settings);
  if(!settings.banner)return;const ticket=sessionTicket();clearMessageNotice();
  const open=document.createElement('button');open.type='button';open.className='message-notice-open';open.setAttribute('aria-label','查看 '+chatTitle(data.conversation)+' 的新消息');
  const title=document.createElement('b'),preview=document.createElement('span');title.textContent=chatTitle(data.conversation);preview.textContent=messageSummary(data.message);open.append(title,preview);
  open.addEventListener('click',async()=>{if(!sameSession(ticket)||!closeFeature())return;clearMessageNotice();try{await openConversation(data.message.conversationId);}catch(error){notify(error.message);}});
  const close=document.createElement('button');close.type='button';close.className='message-notice-close';close.setAttribute('aria-label','关闭新消息提醒');close.textContent='×';close.onclick=clearMessageNotice;
  messageNotice.append(open,close);messageNotice.hidden=false;reminderTimer=setTimeout(clearMessageNotice,6000);
}
function showScheduleReminder(reminder){
  if(!reminder?.id||!state.user||scheduleReminderSeen.has(reminder.id))return;
  scheduleReminderSeen.add(reminder.id);if(scheduleReminderSeen.size>200)scheduleReminderSeen.delete(scheduleReminderSeen.values().next().value);
  const ticket=sessionTicket();clearScheduleNotice();
  const open=document.createElement('button');open.type='button';open.className='message-notice-open';open.setAttribute('aria-label','打开日程提醒中心');
  const title=document.createElement('b'),preview=document.createElement('span');title.textContent='日程提醒';preview.textContent=`${reminder.title||'日程'} · ${reminder.body||'到时间了'}`;open.append(title,preview);
  open.addEventListener('click',()=>{if(!sameSession(ticket))return;clearScheduleNotice();openScheduleFromReminder();});
  const close=document.createElement('button');close.type='button';close.className='message-notice-close';close.setAttribute('aria-label','关闭日程提醒');close.textContent='×';close.onclick=clearScheduleNotice;
  scheduleNotice.append(open,close);scheduleNotice.hidden=false;scheduleNoticeTimer=setTimeout(clearScheduleNotice,10000);
}
function openScheduleFromReminder(){
  if(!state.token||!closeFeature())return;
  clearScheduleNotice();
  dialogEpoch++;pageEpoch++;saveComposerDraft();
  state.tab='manage';state.query='';state.page=null;state.activeId=null;state.messages=[];state.replyTo=null;
  document.querySelector('.app-shell')?.classList.remove('chat-open');
  renderSidebar();
  enterprisePage?.openSchedule?.('reminders');
}
function showImportantReminder(data){
  const reminder=data?.reminder;
  if(!reminder?.id||!reminder?.itemId||!state.user||importantReminderSeen.has(reminder.id))return;
  importantReminderSeen.add(reminder.id);if(importantReminderSeen.size>200)importantReminderSeen.delete(importantReminderSeen.values().next().value);
  const ticket=sessionTicket();clearImportantNotice();
  const open=document.createElement('button');open.type='button';open.className='message-notice-open';open.setAttribute('aria-label','打开重要事项提醒');
  const title=document.createElement('b'),preview=document.createElement('span');title.textContent='重要事项提醒';preview.textContent=reminder.title||reminder.body||'到时间了';open.append(title,preview);
  open.addEventListener('click',()=>{if(!sameSession(ticket))return;clearImportantNotice();openImportantItemFromAnywhere(reminder.itemId).catch(error=>notify(error.message||'暂时无法打开重要事项'));});
  const close=document.createElement('button');close.type='button';close.className='message-notice-close';close.setAttribute('aria-label','关闭重要事项提醒');close.textContent='×';close.onclick=clearImportantNotice;
  importantNotice.append(open,close);importantNotice.hidden=false;importantNoticeTimer=setTimeout(clearImportantNotice,10000);
}
async function openImportantItemFromAnywhere(itemId){
  if(!itemId)return;
  if(!state.token||!sessionReady){pendingImportantItemId=itemId;return;}
  if(voiceSession?.recording){notify('请先完成当前录音');return;}
  if(!closeFeature())return;
  if(imageDialog.open)imageDialog.close();
  dialogEpoch++;pageEpoch++;saveComposerDraft();
  state.tab='manage';state.query='';state.page=null;state.activeId=null;state.messages=[];state.replyTo=null;
  document.querySelector('.app-shell')?.classList.remove('chat-open');
  renderSidebar();
  enterprisePage?.openImportantItem?.(itemId);
}
function openAnnouncementHistoryFromAnywhere(){
  if(!state.token||!closeFeature())return;
  if(imageDialog.open)imageDialog.close();
  dialogEpoch++;pageEpoch++;saveComposerDraft();
  state.tab='manage';state.query='';state.page=null;state.activeId=null;state.messages=[];state.replyTo=null;
  document.querySelector('.app-shell')?.classList.remove('chat-open');
  renderSidebar();
  enterprisePage?.openAnnouncementHistory?.();
}
async function openAnnouncementFromAnywhere(announcementId){
  if(typeof announcementId!=='string'||!announcementId)return;
  if(!state.token||!sessionReady){pendingAnnouncementId=announcementId;return;}
  if(voiceSession?.recording){notify('请先完成当前录音');return;}
  if(!closeFeature())return;
  if(imageDialog.open)imageDialog.close();
  dialogEpoch++;pageEpoch++;saveComposerDraft();
  state.tab='manage';state.query='';state.page=null;state.activeId=null;state.messages=[];state.replyTo=null;
  document.querySelector('.app-shell')?.classList.remove('chat-open');
  renderSidebar();
  enterprisePage?.openAnnouncementHistory?.(announcementId);
}
document.addEventListener('pointerdown',()=>{if(state.user&&reminderTools.readSettings(state.user.id).sound)reminderTools.unlockAudio();},{capture:true});
document.addEventListener('keydown',()=>{if(state.user&&reminderTools.readSettings(state.user.id).sound)reminderTools.unlockAudio();},{capture:true});
let sessionEpoch=0,dialogEpoch=0,mediaEpoch=0;
const sessionTicket=()=>({token:state.token,epoch:sessionEpoch});
const sameSession=ticket=>ticket.token===state.token&&ticket.epoch===sessionEpoch;
function assertSession(ticket){if(!sameSession(ticket))throw Error('登录状态已变化，请重新操作');}
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.chat}"/></svg>`;
const statusBadge=user=>user?.status==='dnd'?`<span class="status-badge" title="对方已开启勿扰模式">${icon('bellOff')}<span>勿扰</span></span>`:'';
const uid=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(24)),v=>v.toString(16).padStart(2,'0')).join('');
const active=()=>state.conversations.find(c=>c.id===state.activeId);
const chatTitle=c=>c?.kind==='group'?(c?.title||'群聊'):(displayContact(c?.partner)||c?.title||'聊天');
const isGroup=c=>c?.kind==='group';
const time=v=>v?new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v)):'';
function day(v){const d=new Date(v);return d.toDateString()===new Date().toDateString()?'今天':new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric'}).format(d);}
function avatar(user,extra=''){
  let hash=0;for(const c of user?.username||user?.id||'i')hash=(hash+c.charCodeAt(0))%5;
  return `<span class="avatar color-${hash} ${extra}" aria-hidden="true"><span>${esc(Array.from(user?.displayName||'群')[0])}</span>${user?.avatarId?`<img data-media="${esc(user.avatarId)}" alt="" hidden>`:''}</span>`;
}
function chatAvatar(c){return avatar(isGroup(c)?{id:c.id,username:'group',displayName:'群',avatarId:c.avatarId}:c.partner);}
function topOpenDialog(){
  const dialogs=[...document.querySelectorAll('dialog[open]')];if(!dialogs.length)return null;
  const width=window.innerWidth||document.documentElement.clientWidth,height=window.innerHeight||document.documentElement.clientHeight,points=[[width/2,height/2],...dialogs.map(dialog=>{const r=dialog.getBoundingClientRect();return [Math.max(0,Math.min(width-1,r.left+r.width/2)),Math.max(0,Math.min(height-1,r.top+r.height/2))];})];
  for(const [x,y]of points){const top=document.elementFromPoint?.(x,y)?.closest?.('dialog[open]');if(dialogs.includes(top))return top;}
  const focused=document.activeElement?.closest?.('dialog[open]');return dialogs.includes(focused)?focused:dialogs[dialogs.length-1];
}
function notify(message){
  const toast=document.querySelector('#toast');if(toast){toast.textContent=message;toast.classList.add('visible');clearTimeout(notify.timer);notify.timer=setTimeout(()=>toast.classList.remove('visible'),4000);}
  notify.layerCleanup?.();const dialog=topOpenDialog();if(!dialog)return;
  const notice=document.createElement('div');notice.className='dialog-toast';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');notice.setAttribute('aria-atomic','true');notice.textContent=message;let timer;
  const onClose=()=>{if(!dialog.open||!notice.isConnected)cleanup();},cleanup=()=>{clearTimeout(timer);observer.disconnect();dialog.removeEventListener('close',onClose);notice.remove();if(notify.layerCleanup===cleanup)notify.layerCleanup=null;};
  const observer=new MutationObserver(()=>{if(!dialog.isConnected||!dialog.open||!notice.isConnected)cleanup();});notify.layerCleanup=cleanup;dialog.addEventListener('close',onClose);dialog.append(notice);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});timer=setTimeout(cleanup,4000);
}
async function fetchWithin(url,options={},ms=15000){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),ms);try{return await fetch(url,{...options,signal:controller.signal});}finally{clearTimeout(timer);}}
async function api(path,options={}){
  if(!apiBase)throw Error('请先填写服务器地址');let response;const ticket=sessionTicket();
  try{response=await fetchWithin(apiBase+path,{...options,headers:{'Content-Type':'application/json',...(ticket.token?{Authorization:'Bearer '+ticket.token}:{}),...options.headers}},path.startsWith('/api/media?')?120000:15000);}catch{assertSession(ticket);throw Error('暂时连不上服务器，请检查网络后重试');}
  let data;try{data=await response.json();}catch{throw Error('服务器返回格式不正确，请稍后重试');}
  assertSession(ticket);if(!response.ok){const error=Error(data.error||'操作失败，请重试');error.status=response.status;error.code=data.code;if(response.status===401&&ticket.token){if(data.code==='SESSION_REPLACED')handleSessionReplaced();else logoutLocally();}throw error;}return data;
}
const post=(path,data={})=>api(path,{method:'POST',body:JSON.stringify(data)});
function saveSession(session){
  if(state.token!==session.token||state.user?.id!==session.user.id){
    clearReminders();
    sessionReady=false;
    const priorToken=state.token;closeQr();calls.reset();disposeVoice();if(priorToken)nativeTools.stopNotifications().catch(()=>{});sessionEpoch++;dialogEpoch++;
    const socket=state.socket;state.socket=null;socket?.close();state.drafts.clear();searchMessages.clear();photoTarget=fileTarget=momentTarget=null;momentUpload=false;dialogSubmitting=false;
    Object.assign(state,{activeId:null,messages:[],conversations:[],contacts:[],requests:{incoming:[],outgoing:[]},connected:false,online:new Set(),pendingDraft:null,pendingPhoto:null,pendingRich:null,sending:false,uploading:false,replyTo:null,page:null,favorites:[],moments:[],momentDraft:null,notificationsEnabled:false});
    if(featureDialog.open)featureDialog.close();if(imageDialog.open)imageDialog.close();imageDialog.querySelector('img')?.removeAttribute('src');clearMedia();
  }
  state.token=session.token;state.user=session.user;localStorage.setItem(sessionKey,JSON.stringify(session));
}
function clearMedia(){mediaEpoch++;for(const value of mediaCache.values())value.then(url=>{if(url)URL.revokeObjectURL(url)}).catch(()=>{});mediaCache.clear();for(const item of document.querySelectorAll('img[data-media],audio[data-media]')){item.dataset.loading='';if(item.tagName==='AUDIO'){item.pause();item.removeAttribute('src');item.load();}else{item.removeAttribute('src');item.hidden=true;}}}
function logoutLocally(){
  clearReminders();
  sessionReady=false;
  closeQr();calls.reset();disposeVoice();dialogSubmitting=false;nativeTools.stopNotifications().catch(()=>{});sessionEpoch++;dialogEpoch++;
  Object.assign(state,{token:null,user:null,activeId:null,messages:[],conversations:[],contacts:[],requests:{incoming:[],outgoing:[]},connected:false,online:new Set(),pendingDraft:null,pendingPhoto:null,pendingRich:null,sending:false,uploading:false,replyTo:null,page:null,favorites:[],moments:[],momentDraft:null,notificationsEnabled:false});
  state.drafts.clear();searchMessages.clear();photoTarget=null;fileTarget=null;momentTarget=null;momentUpload=false;const socket=state.socket;state.socket=null;socket?.close();localStorage.removeItem(sessionKey);clearMedia();document.querySelectorAll('dialog[open]').forEach(d=>d.close());renderLogin();
}
function showSessionWarning(){
  if(!state.sessionWarningPending)return;
  state.sessionWarningPending=false;
  openDialog('账号安全提醒',`<p>您的账号已在其他设备登录。</p><p class="hint">请注意，如果不是本人登录，很可能账户已被盗用，请立即登录并修改密码。</p><button type="button" class="button full-width" data-action="close-modal">我知道了</button>`);
}
function handleSessionReplaced(){
  if(!state.token)return;
  logoutLocally();
  state.sessionWarningPending=true;
  if(document.visibilityState==='visible')showSessionWarning();
}
async function mediaUrl(id){
  if(!id)return null;
  if(!mediaCache.has(id)){const ticket=sessionTicket(),generation=mediaEpoch;const promise=(async()=>{const res=await fetchWithin(apiBase+'/api/media/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+ticket.token}},120000);if(!res.ok)throw Error('附件暂时无法读取');const blob=await res.blob();if(!sameSession(ticket)||generation!==mediaEpoch)return null;return URL.createObjectURL(blob);})();mediaCache.set(id,promise);promise.catch(()=>{if(mediaCache.get(id)===promise)mediaCache.delete(id);});}
  return mediaCache.get(id);
}
function hydrateMedia(scope=document){
  for(const item of scope.querySelectorAll('img[data-media],audio[data-media]')){
    if(item.dataset.loading)continue;item.dataset.loading='1';const id=item.dataset.media,ticket=sessionTicket(),generation=mediaEpoch;
    mediaUrl(id).then(url=>{if(!url||!item.isConnected||!sameSession(ticket)||generation!==mediaEpoch)return;const messages=item.closest('#messages'),atBottom=messages&&messages.scrollHeight-messages.scrollTop-messages.clientHeight<150;if(item.tagName==='IMG')item.onload=()=>{if(atBottom&&messages.isConnected)messages.scrollTop=messages.scrollHeight;};item.src=url;item.hidden=false;item.closest('.photo-bubble')?.classList.add('loaded');}).catch(()=>{if(item.isConnected){item.dataset.loading='';item.closest('.photo-bubble')?.classList.add('failed');if(item.tagName==='IMG')item.alt='图片加载失败，点按重试';else item.insertAdjacentHTML('afterend','<small>语音暂时无法读取</small>');}});
  }
}
function renderLogin(){
  disposeEnterprise();
  chatViewport?.destroy();chatViewport=null;
  const registration=state.authMode==='register';
  root.innerHTML=`<main class="auth-page"><section class="auth-story"><div class="auth-orbit"></div><div class="auth-brand-lockup"><div class="auth-brand"><span class="brand-mark" aria-hidden="true"><img src="./assets/brand-flower.png" alt="" width="51" height="51"></span><span class="wordmark">小紫在</span></div><p class="auth-tagline">小紫在，好友就在</p></div><div class="auth-hero"><div class="eyebrow">小紫在 · 每天都在</div><h1>小紫在，<br>好友就在。</h1><p>分享此刻，接住每一句问候。<br>和在意的人，把日常聊成陪伴。</p><div class="quote-card"><img class="brand-mascot" src="./assets/brand-mascot.jpg" alt="小紫向你招手" width="110" height="110"><p>小紫在这里，<br>等你和朋友聊聊今天。</p></div></div><div class="auth-footer">一点紫色，一份陪伴。</div></section><section class="auth-panel"><div class="auth-card"><div class="eyebrow">${registration?'NICE TO MEET YOU':'HELLO, AGAIN'}</div><h2>${registration?'认识一下，新朋友':'好久不见，欢迎回来'}</h2><p class="auth-subtitle">${registration?'用手机号创建账号，开始分享日常。':'使用手机号或小紫在账号登录。'}</p><div class="auth-tabs"><button type="button" data-action="auth-mode" data-mode="login" class="${registration?'':'selected'}">手机号 / 账号登录</button><button type="button" data-action="auth-mode" data-mode="register" class="${registration?'selected':''}">创建账号</button></div><form class="auth-form" id="auth-form">${registration?`<label>你的昵称<input name="displayName" aria-label="你的昵称" placeholder="朋友怎么称呼你？" maxlength="24" required autocomplete="nickname"></label><label>手机号<input name="phone" aria-label="手机号" type="tel" placeholder="11 位手机号，或 +国家码号码" maxlength="20" required autocomplete="tel"></label><label>小紫在 账号 <small>可选</small><input name="username" aria-label="小紫在 账号" placeholder="字母、数字或下划线，留空自动生成" minlength="3" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false" pattern="[a-zA-Z0-9_]{3,20}"></label>`:`<label>手机号或账号<input name="identifier" aria-label="手机号或账号" placeholder="手机号 / 小紫在 账号" maxlength="30" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>`}<label>密码<input name="password" aria-label="密码" placeholder="至少 8 位，记得保管好" type="password" minlength="8" maxlength="128" required autocomplete="${registration?'new-password':'current-password'}"></label>${registration?'<p class="field-note">使用手机号和密码登录，当前不发送短信验证码。</p>':''}<p class="form-error" id="auth-error" role="alert"></p><button class="button" id="auth-submit" type="submit">${registration?'创建账号':'登录 小紫在'} ${icon('arrow')}</button></form><div class="auth-meta"><span>分享文字、照片和群聊</span><button type="button" class="text-button" data-action="connection">连接服务器</button></div>${state.demo?'<div class="demo-options">快捷登录<div><button data-action="demo" data-identity="lin">我是小林</button><button data-action="demo" data-identity="chen">我是陈序</button></div></div>':''}</div></section></main>`;
  document.querySelector('#auth-form').addEventListener('submit',async event=>{event.preventDefault();const button=document.querySelector('#auth-submit');button.disabled=true;try{saveSession(await post(registration?'/api/register':'/api/login',{...Object.fromEntries(new FormData(event.currentTarget)),deviceName:deviceLabel()}));await startSession();}catch(error){const target=document.querySelector('#auth-error');if(target)target.textContent=error.message;else notify(error.message);}finally{if(button.isConnected)button.disabled=false;}});
}
async function relationships(){const ticket=sessionTicket();const [contacts,requests]=await Promise.all([api('/api/contacts'),api('/api/friend-requests')]);assertSession(ticket);state.contacts=contacts.users;state.requests=requests;if(state.tab==='contacts')renderList();updateBadges();}
function updateBadges(){const n=state.requests.incoming.length;for(const item of document.querySelectorAll('.friend-badge')){item.textContent=n?String(n):'';item.hidden=!n;}const unread=state.conversations.filter(c=>!c.muted).reduce((sum,c)=>sum+(c.unread||Number(!!c.markedUnread)),0);for(const item of document.querySelectorAll('.message-badge')){item.textContent=unread>99?'99+':String(unread);item.hidden=!unread;}}
function renderShell(){disposeEnterprise();root.innerHTML=`<div class="app-shell"><nav class="rail" aria-label="主导航"><span class="brand-mark" aria-hidden="true"><img src="./assets/brand-flower.png" alt="" width="51" height="51"></span><div class="rail-nav">${[['chats','chat','消息'],['contacts','users','联系人'],['xiaozi','spark','小紫'],['manage','workspace','管理'],['me','user','我']].map(([tab,name,label])=>`<button type="button" class="rail-button ${state.tab===tab?'active':''}" data-action="nav" data-tab="${tab}" aria-label="${label}">${icon(name)}<span>${label}</span>${tab==='chats'?'<b class="message-badge" hidden></b>':''}${tab==='contacts'?'<b class="friend-badge" hidden></b>':''}</button>`).join('')}</div><div class="rail-bottom"><button class="icon-button" data-action="connection" aria-label="连接服务器">${icon('settings')}</button><button class="icon-button" data-action="nav" data-tab="me" aria-label="我的账号">${avatar(state.user)}</button></div></nav><main class="workspace"><section class="sidebar" aria-label="会话与联系人"><div id="sidebar-top"></div><div class="sidebar-scroll" id="sidebar-feed"></div><div class="sidebar-foot">小紫在，好友就在</div></section><section class="chat-pane empty" aria-label="聊天内容" id="chat-pane"></section></main></div>`;renderSidebar();renderEmpty();}
function renderSidebar(){
  for(const button of document.querySelectorAll('.rail-button'))button.classList.toggle('active',button.dataset.tab===state.tab);
  if(state.tab==='manage'&&['moments','favorites'].includes(state.page)){disposeEnterprise();document.querySelector('.app-shell')?.classList.add('management-feature');updateBadges();return;}
  document.querySelector('.app-shell')?.classList.remove('management-feature');
  if(['xiaozi','manage'].includes(state.tab)){renderEnterprise(state.tab);updateBadges();return;}
  disposeEnterprise();
  const title={chats:'消息',contacts:'联系人',discover:'发现',me:'我的小紫在'}[state.tab],searchable=['chats','contacts'].includes(state.tab);
  document.querySelector('#sidebar-top').innerHTML=state.tab==='me'?'':`<div class="sidebar-top"><div class="section-title"><h1>${title}</h1><div class="sidebar-actions">${state.tab==='chats'?`<button type="button" class="icon-button reminder-entry" data-action="reminder-settings" aria-label="消息提醒">${icon('bell')}</button>`:''}${state.tab==='me'?'':`<button type="button" class="icon-button" data-action="new-menu" aria-label="添加好友或发起群聊">${icon('plus')}</button>`}</div></div><p class="subtitle">${{chats:'小紫在，好友就在',contacts:'和朋友一起，分享此刻',discover:'把生活分享给熟悉的人',me:'很高兴，在这里遇见你'}[state.tab]}</p>${searchable?`<label class="search-box">${icon('search')}<input id="search-input" type="search" maxlength="100" aria-label="${state.tab==='contacts'?'搜索好友':'搜索会话'}" placeholder="${state.tab==='contacts'?'搜索好友、账号或备注':'搜索会话或消息'}" value="${esc(state.query)}"></label>`:''}</div>`;
  document.querySelector('#search-input')?.addEventListener('input',e=>{state.query=e.target.value;scheduleMessageSearch();renderList();});renderList();updateBadges();
function scheduleMessageSearch(){clearTimeout(searchTimer);const q=state.query.trim();if(state.tab!=='chats'||!q){searchResults=[];return;}const seq=++searchSeq;searchTimer=setTimeout(async()=>{try{const result=await api('/api/messages/search?q='+encodeURIComponent(q));if(seq!==searchSeq)return;searchResults=Array.isArray(result.messages)?result.messages:[];searchMessages.clear();for(const m of searchResults)searchMessages.set(m.id,m);renderList();}catch(error){if(seq!==searchSeq)return;searchResults=[];renderList();}},250);}
}
async function loadAnnouncement(){
  const ticket=sessionTicket();
  try{
    const [result,settings]=await Promise.all([
      api('/api/announcement'),
      api('/api/announcements/settings').catch(()=>null)
    ]);
    if(!sameSession(ticket))return;
    state.announcement=result.announcement||null;
    state.announcementNewCount=Number(result.newCount)||0;
    if(settings){
      state.announcementPushEnabled=settings.pushNotificationsEnabled!==false;
      state.announcementPinned=!!settings.pinned;
    }
    if(state.tab==='chats')renderList();
  }catch{}
}
function announcementConversationHtml(){
  const announcement=state.announcement;
  if(!announcement||!announcement.title)return null;
  const fresh=Number(state.announcementNewCount)||0;
  const muted=state.announcementPushEnabled===false;
  const pinned=state.announcementPinned===true;
  const count=fresh>0?`<small class="announcement-unread-label${muted?' muted':''}">[${fresh>99?'99+':fresh}条未读]</small>`:'';
  const label=`查看企业公告${fresh>0?`，${fresh}条未读`:''}${muted?'，已开启免打扰':''}，最新：${announcement.title}`;
  const preview=`${muted?'[免打扰] ':''}${esc(announcement.title)}`;
  return {
    html:`<div class="conversation-row announcement-row ${pinned?'pinned-row':''}"><button type="button" class="conversation" data-action="open-announcement" aria-label="${esc(label)}"><span class="avatar announcement-avatar">${icon('megaphone')}</span><span class="conversation-body"><span class="conversation-line"><span class="conversation-name">企业公告${pinned?'<small class="quiet-icon">置顶</small>':''}${count}</span><span class="conversation-time">${time(announcement.publishedAt)}</span></span><span class="conversation-line"><span class="conversation-preview">${preview}</span></span></span></button><button type="button" class="icon-button row-more" data-action="announcement-actions" aria-label="企业公告操作">${icon('more')}</button></div>`,
    at:Number(Date.parse(announcement.publishedAt))||0,
    pinned
  };
}
function conversationRowHtml(c){
  return `<div class="conversation-row ${c.pinned?'pinned-row':''}"><button type="button" class="conversation ${state.activeId===c.id?'active':''}" data-action="open-chat" data-id="${esc(c.id)}" aria-label="与${esc(chatTitle(c))}${!isGroup(c)&&c.partner?.status==='dnd'?'（勿扰）':''}聊天">${chatAvatar(c)}<span class="conversation-body"><span class="conversation-line"><span class="conversation-name">${esc(chatTitle(c))}${isGroup(c)?'<small class="group-tag">群聊</small>':statusBadge(c.partner)}${c.pinned?'<small class="quiet-icon">置顶</small>':''}</span><span class="conversation-time">${time(c.lastMessage?.createdAt)}</span></span><span class="conversation-line"><span class="conversation-preview">${c.muted?'[免打扰] ':''}${c.lastMessage?.senderId===state.user.id?'我：':''}${esc(c.lastMessage?.body||'打个招呼，开始聊天吧')}</span>${c.unread||c.markedUnread?`<span class="unread ${c.muted?'muted-unread':''}">${c.unread?(c.unread>99?'99+':c.unread):'•'}</span>`:''}</span></span></button><button class="icon-button row-more" data-action="chat-settings" data-id="${esc(c.id)}" aria-label="${esc(chatTitle(c))}的会话设置">${icon('more')}</button></div>`;
}
function announcementActions(){
  const ticket=sessionTicket();
  openDialog('企业公告',`<form><label class="toggle-row"><span>置顶聊天</span><input type="checkbox" name="pinned" ${state.announcementPinned?'checked':''}></label><label class="toggle-row"><span>消息免打扰</span><input type="checkbox" name="muted" ${state.announcementPushEnabled===false?'checked':''}></label><button type="button" class="setting-link" data-action="open-announcement-history"><span>查看全部公告</span>${icon('arrow')}</button>${dialogActions('保存设置')}</form><button type="button" class="text-button danger-text full-width" data-action="dismiss-announcement">清除提醒</button>`);
  formHandler(async data=>{
    const result=await post('/api/announcements/settings',{pinned:data.has('pinned'),pushNotificationsEnabled:!data.has('muted')});assertSession(ticket);
    state.announcementPinned=!!result.pinned;
    state.announcementPushEnabled=result.pushNotificationsEnabled!==false;
    featureDialog.close();
    if(state.tab==='chats')renderList();
    notify('企业公告设置已保存');
  });
}
function renderList(){
  const feed=document.querySelector('#sidebar-feed');if(!feed||!state.user)return;const needle=state.query.toLowerCase().trim();
  if(state.tab==='chats'){
    const rows=state.conversations.filter(c=>(chatTitle(c)+' '+(c.partner?.username||'')).toLowerCase().includes(needle)).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
    const announcement=(!needle||('企业公告 '+String(state.announcement?.title||'')).toLowerCase().includes(needle))?announcementConversationHtml():null;
    const pinned=rows.filter(c=>c.pinned),normal=rows.filter(c=>!c.pinned);
    let items=[...pinned.map(c=>({kind:'chat',c})),...normal.map(c=>({kind:'chat',c}))];
    if(announcement){
      const group=announcement.pinned?pinned:normal;
      const index=group.findIndex(c=>(Number(Date.parse(c.lastMessage?.createdAt))||0)<announcement.at);
      const insertAt=index<0?group.length:index;
      const withAnnouncement=[...group.slice(0,insertAt).map(c=>({kind:'chat',c})),{kind:'announcement'},...group.slice(insertAt).map(c=>({kind:'chat',c}))];
      items=announcement.pinned
        ?[...withAnnouncement,...normal.map(c=>({kind:'chat',c}))]
        :[...pinned.map(c=>({kind:'chat',c})),...withAnnouncement];
    }
    const rowsHtml=items.map(item=>item.kind==='announcement'?announcement.html:conversationRowHtml(item.c)).join('');
    feed.innerHTML=`${items.length?'<div class="list-label">最近会话</div>':''}${rowsHtml}${searchHitHtml(needle,items.length)}`;
  }else if(state.tab==='contacts'){
    const contacts=state.contacts.filter(u=>!u.blocked&&(displayContact(u)+' '+u.displayName+' '+u.username).toLowerCase().includes(needle)).sort((a,b)=>Number(!!b.starred)-Number(!!a.starred)||displayContact(a).localeCompare(displayContact(b),'zh-CN'));
    feed.innerHTML=`<div class="contact-shortcuts"><button data-action="friend-requests">${icon('bell')}新的朋友 <b class="friend-badge" ${state.requests.incoming.length?'':'hidden'}>${state.requests.incoming.length||''}</b>${icon('arrow')}</button><button data-action="add-friend">${icon('plus')}添加好友${icon('arrow')}</button><button data-action="create-group">${icon('users')}发起群聊${icon('arrow')}</button><button data-action="blocked-list">${icon('shield')}黑名单${icon('arrow')}</button></div><div class="list-label">${contacts.length} 位好友</div>${contacts.map(u=>`<button class="conversation" data-action="contact-details" data-id="${esc(u.id)}" aria-label="查看${esc(displayContact(u))}${u.status==='dnd'?'（勿扰）':''}的资料">${avatar(u)}<span class="conversation-body"><span class="conversation-name">${esc(displayContact(u))}${u.starred?'<small class="star-mark">★</small>':''}${statusBadge(u)}</span><span class="conversation-preview">@${esc(u.username)}</span></span>${icon('arrow')}</button>`).join('')||'<div class="empty-list"><b>把朋友加进来</b>通过账号或手机号添加好友，对方接受后会显示在这里。</div>'}`;
  }else if(state.tab==='discover'){
    feed.innerHTML=`<div class="discover-card"><span class="eyebrow">生活里的小事</span><h2>日常，也值得分享。</h2><p>照片、心情与想记住的小事。</p></div><div class="contact-shortcuts feature-shortcuts"><button data-action="moments">${icon('photo')}朋友圈${icon('arrow')}</button><button data-action="favorites">${icon('star')}我的收藏${icon('arrow')}</button><button data-action="scan-code">${icon('scan')}扫一扫${icon('arrow')}</button><button data-action="my-code">${icon('qr')}我的二维码${icon('arrow')}</button></div>`;
  }else{
    const u=state.user,dnd=!!u?.dnd;
    feed.innerHTML=`<div class="profile">
      <header class="profile-page-head"><h1>我的小紫在</h1><p>很高兴，在这里遇见你</p></header>
      <div class="profile-card">
        <div class="profile-header">
          <div class="profile-avatar-wrap">
            <button type="button" class="profile-avatar-button" data-action="avatar-photo" aria-label="更换头像">${avatar(u,'big')}</button>
          </div>
          <div class="profile-identity">
            <h2>${esc(u.displayName)}${dnd?`<span class="status-badge" title="勿扰模式已开启" aria-label="勿扰模式已开启">${icon('bellOff')}<span>勿扰</span></span>`:''}</h2>
            <p>@${esc(u.username)}</p>
            <p class="profile-about">${esc(u.about||'写一句话，介绍此刻的自己。')}</p>
            <div class="profile-pills">
              <button type="button" class="profile-pill">更换状态</button>
              <button type="button" class="profile-pill" data-action="my-code">我的二维码</button>
            </div>
          </div>
        </div>
      </div>
      <div class="profile-card profile-info">
        <div class="profile-line"><span>连接状态</span><strong class="pill connection-status ${state.connected?'connected':'connecting'}">${state.connected?'实时连接中':'正在重连'}</strong></div>
        <div class="profile-line"><span>手机号</span><strong>${esc(u.phone||'尚未设置')}</strong></div>
      </div>
      <p class="field-note">手机号用于密码登录，尚未进行短信验证。</p>
      <div class="profile-group-label">资料与内容</div>
      <div class="profile-menu">
        <button data-action="edit-profile"><span class="profile-icon">${icon('edit')}</span>编辑个人资料${icon('arrow')}</button>
        <button data-action="favorites"><span class="profile-icon">${icon('star')}</span>我的收藏${icon('arrow')}</button>
      </div>
      <div class="profile-group-label">安全与通知</div>
      <div class="profile-menu">
        <button data-action="devices"><span class="profile-icon">${icon('device')}</span>登录设备${icon('arrow')}</button>
        <button data-action="reminder-settings"><span class="profile-icon">${icon('bell')}</span>消息提醒${icon('arrow')}</button>
        <button data-action="permissions"><span class="profile-icon">${icon('shield')}</span>权限与消息提醒${icon('arrow')}</button>
        <button data-action="change-password"><span class="profile-icon">${icon('settings')}</span>修改密码${icon('arrow')}</button>
        <button data-action="connection"><span class="profile-icon">${icon('workspace')}</span>更换服务器${icon('arrow')}</button>
      </div>
      <div class="profile-actions">
        <button type="button" class="profile-pill profile-pill-danger" data-action="logout">退出登录</button>
      </div>
    </div>`;
  }
  hydrateMedia(feed);updateBadges();
}
function searchTerms(q){return String(q||'').trim().split(/\s+/).filter(Boolean).slice(0,5).map(t=>t.toLowerCase()).sort((a,b)=>b.length-a.length);}
function highlightText(text,needle){
  const source=String(text||''),terms=Array.isArray(needle)?needle.map(t=>String(t).toLowerCase()).filter(Boolean):searchTerms(needle);
  if(!terms.length)return esc(source);
  const haystack=source.toLowerCase();
  let out='',cursor=0;
  for(;;){
    let bestAt=-1,bestLen=0;
    for(const term of terms){
      const at=haystack.indexOf(term,cursor);
      if(at<0)continue;
      if(bestAt<0||at<bestAt||(at===bestAt&&term.length>bestLen)){bestAt=at;bestLen=term.length;}
    }
    if(bestAt<0){out+=esc(source.slice(cursor));break;}
    out+=esc(source.slice(cursor,bestAt))+'<mark class="search-hit-mark">'+esc(source.slice(bestAt,bestAt+bestLen))+'</mark>';
    cursor=bestAt+bestLen;
  }
  return out;
}
function searchHitHtml(needle,convCount){
  if(!needle)return convCount?'':'<div class="empty-list"><b>对话从这里开始</b>添加一位好友，或发起一个群聊。</div>';
  const hits=searchResults.length?searchResults:[];
  if(hits.length){
    return `<div class="list-label">匹配的消息（${hits.length}）</div>`+hits.map(m=>{
      const conv=state.conversations.find(c=>c.id===m.conversationId),title=conv?chatTitle(conv):'会话';
      return `<button type="button" class="conversation" data-action="search-result" data-id="${esc(m.id)}" data-conversation="${esc(m.conversationId)}" aria-label="跳转到匹配的消息"><span class="conversation-body"><span class="conversation-line"><span class="conversation-name">${esc(title)}</span><span class="conversation-time">${time(m.createdAt)}</span></span><span class="conversation-line"><span class="conversation-preview">${m.matchType==='fuzzy'||m.matchType==='loose'?'<span class="search-fuzzy-tag" title="模糊匹配">≈</span> ':''}${highlightText(messageSummary(m),needle)}</span></span></span></button>`;
    }).join('');
  }
  if(!convCount)return '<div class="empty-list"><b>没有找到匹配内容</b>可以试试会话名称、对方账号，或消息里的关键词。</div>';
  return '';
}
function renderEmpty(){chatViewport?.destroy();chatViewport=null;const pane=document.querySelector('#chat-pane');if(!pane)return;pane.className='chat-pane empty';pane.innerHTML=`<div class="empty-chat"><span class="brand-mark" aria-hidden="true"><img src="./assets/brand-flower.png" alt="" width="51" height="51"></span><h2>小紫在，好友就在</h2><p>发段文字、分享照片，或和大家一起聊。</p><button class="button secondary" data-action="add-friend">${icon('plus')} 添加一位朋友</button></div>`;}
function renderChat(){
  chatViewport?.destroy();chatViewport=null;
  const c=active();if(!c)return;state.page=null;const pane=document.querySelector('#chat-pane');pane.className='chat-pane';const draft=state.drafts.get(c.id);
  pane.innerHTML=`<header class="chat-top"><button class="icon-button back-button" data-action="back" aria-label="返回会话">${icon('back')}</button>${chatAvatar(c)}<div class="chat-heading"><h2>${esc(chatTitle(c))}</h2><span class="partner-state"></span></div><div class="top-right"><span class="pill connection-status ${state.connected?'connected':'connecting'}">${state.connected?'已连接':'重连中'}</span>${!isGroup(c)?`<button class="icon-button" data-action="call-audio" aria-label="语音通话">${icon('phone')}</button><button class="icon-button" data-action="call-video" aria-label="视频通话">${icon('video')}</button>`:''}<button class="icon-button" data-action="chat-menu" aria-label="聊天设置与资料">${icon('more')}</button></div></header><div class="messages" id="messages" aria-label="历史消息"><div class="day-label">正在加载对话</div></div><form class="composer" id="composer"><div id="reply-composer"></div><div class="photo-retry" ${state.pendingPhoto?.conversationId===c.id?'':'hidden'}>上次图片未发出 <button type="button" data-action="retry-photo">重试发送</button></div><div class="attachment-retry" ${state.pendingRich?.conversationId===c.id?'':'hidden'}>附件尚未发出 <button type="button" data-action="retry-attachment">重试</button><button type="button" data-action="cancel-attachment">取消</button></div><textarea id="message-input" aria-label="输入消息" placeholder="聊点什么吧…" maxlength="2000" rows="2">${esc(draft?.body||'')}</textarea><div id="emoji-picker" class="emoji-picker" hidden></div><div class="composer-bottom"><div class="composer-tools"><button type="button" class="icon-button" data-action="emoji" aria-label="选择表情">${icon('smile')}</button><button type="button" class="icon-button" data-action="send-photo" aria-label="发送照片">${icon('photo')}</button><button type="button" class="icon-button" data-action="record-voice" aria-label="录制语音消息">${icon('mic')}</button><button type="button" class="icon-button" data-action="attachment-menu" aria-label="文件、位置与名片">${icon('plus')}</button></div><button class="button send-button" id="send-button" type="submit">发送 ${icon('send')}</button></div></form>`;
  document.querySelector('.app-shell').classList.add('chat-open');document.querySelector('#composer').addEventListener('submit',sendMessage);
  const input=document.querySelector('#message-input');input.addEventListener('input',saveComposerDraft);input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();document.querySelector('#composer').requestSubmit();}});renderReplyComposer();updateConnection();hydrateMedia(pane);
  chatViewport=attachChatViewport({shell:document.querySelector('.app-shell'),messages:document.querySelector('#messages'),input,sendButton:document.querySelector('#send-button')});
}
function refreshChatUI(){
  if(!active()||state.page)return;saveComposerDraft();const shell=document.querySelector('.app-shell'),wasOpen=shell?.classList.contains('chat-open'),input=document.querySelector('#message-input'),focused=document.activeElement===input,selection=input?[input.selectionStart,input.selectionEnd]:null,scroll=document.querySelector('#messages')?.scrollTop||0;
  renderChat();renderMessages(false);const next=document.querySelector('#message-input');if(!wasOpen)shell?.classList.remove('chat-open');const messages=document.querySelector('#messages');if(messages)messages.scrollTop=scroll;chatViewport?.rememberPosition();if(focused){next.focus();if(selection)next.setSelectionRange(...selection);}
}
function renderMessages(scroll=true){
  const container=document.querySelector('#messages');if(!container||state.page)return;const c=active(),playing=new Map([...container.querySelectorAll('audio[data-media]')].map(a=>[a.closest('[data-message-id]')?.dataset.messageId,a]));let previousDay='';let html=state.hasMore?'<button class="load-older" data-action="older">查看更早的消息</button>':'';
  for(const m of state.messages){const currentDay=day(m.createdAt);if(currentDay!==previousDay){html+=`<div class="day-label">${esc(currentDay)}</div>`;previousDay=currentDay;}if(m.kind==='system'||m.kind==='withdrawn'||m.withdrawn){html+=`<div class="system-message" data-message-id="${esc(m.id)}">${esc(m.body||'这条消息已撤回')}</div>`;continue;}const mine=m.senderId===state.user.id,sender=mine?state.user:m.sender||c?.partner;
    html+=`<article class="message ${mine?'mine':''}" data-message-id="${esc(m.id)}">${avatar(sender,'small')}<div class="message-content">${isGroup(c)&&!mine?`<span class="sender-name">${esc(m.groupAlias||sender?.displayName||'群成员')}</span>`:''}${m.replyTo?`<button class="reply-quote" data-action="jump-reply" data-id="${esc(m.replyTo.id)}"><b>${esc(m.replyTo.sender?.displayName||'消息')}</b><span>${esc(messageSummary(m.replyTo))}</span></button>`:''}${messageBody(m)}<div class="message-meta"><small>${time(m.createdAt)}${mine?' · 已发送':''}</small><button class="message-more" data-action="message-actions" data-id="${esc(m.id)}" aria-label="消息操作">${icon('more')}</button></div></div></article>`;
  }
  if(state.historyJump)html+='<button class="load-older latest-button" data-action="latest">返回最新消息</button>';container.innerHTML=html||'<div class="day-label">打个招呼，开始你们的对话吧</div>';
  for(const [id,audio] of playing){const replacement=container.querySelector(`[data-message-id="${CSS.escape(id||'')}"] audio[data-media]`);if(replacement?.dataset.media===audio.dataset.media)replacement.replaceWith(audio);else audio.pause();}
  hydrateMedia(container);if(scroll){if(chatViewport)chatViewport.followLatest();else container.scrollTop=container.scrollHeight;}else chatViewport?.rememberPosition();
}
function mergeMessages(messages){const map=new Map(state.messages.map(m=>[m.id,m]));for(const m of messages)map.set(m.id,m);state.messages=[...map.values()].sort((a,b)=>a.seq-b.seq);}
async function markRead(id){try{await post(`/api/conversations/${id}/read`);const c=state.conversations.find(row=>row.id===id);if(c){c.unread=0;c.markedUnread=false;}if(state.tab==='chats')renderList();}catch{}}
async function refreshConversations(){const ticket=sessionTicket(),result=await api('/api/conversations');assertSession(ticket);state.conversations=result.conversations;if(state.activeId&&!active()){state.activeId=null;state.messages=[];document.querySelector('.app-shell')?.classList.remove('chat-open');renderEmpty();}if(state.tab==='chats')renderList();}
async function openConversation(id){
  dialogEpoch++;pageEpoch++;saveComposerDraft();if(state.tab!=='chats'){state.tab='chats';state.query='';renderSidebar();}const ticket=sessionTicket();state.activeId=id;state.page=null;state.messages=[];state.hasMore=false;state.historyJump=false;state.replyTo=state.drafts.get(id)?.replyTo||null;renderChat();renderList();
  try{const result=await api(`/api/conversations/${id}/messages`);assertSession(ticket);if(state.activeId!==id||state.page)return;state.messages=result.messages;state.hasMore=result.hasMore;renderMessages();await markRead(id);}catch(error){if(sameSession(ticket))notify(error.message);}
}
async function openContact(id){try{const {conversation}=await post('/api/conversations',{userId:id});await refreshConversations();state.tab='chats';state.query='';renderSidebar();await openConversation(conversation.id);}catch(error){notify(error.message);}}
async function sendMessage(event){
  event.preventDefault();const input=document.querySelector('#message-input'),text=input?.value.trim(),id=state.activeId;if(!text||!id||state.sending)return;const replyToId=state.replyTo?.id;
  const ticket=sessionTicket(),pending=state.pendingDraft?.body===text&&state.pendingDraft?.conversationId===id&&state.pendingDraft?.replyToId===replyToId?state.pendingDraft:{clientId:uid(),body:text,conversationId:id,replyToId};state.pendingDraft=pending;state.sending=true;const button=document.querySelector('#send-button');button.disabled=true;
  try{const {message}=await post(`/api/conversations/${id}/messages`,{body:text,clientId:pending.clientId,...(replyToId?{replyToId}: {})});assertSession(ticket);state.pendingDraft=null;if(state.activeId===id){mergeMessages([message]);renderMessages();const currentInput=document.querySelector('#message-input');if(currentInput?.value.trim()===text)currentInput.value='';if(state.replyTo?.id===replyToId)state.replyTo=null;saveComposerDraft();renderReplyComposer();await markRead(id);}else{const saved=state.drafts.get(id);if(saved?.body.trim()===text&&saved.replyTo?.id===replyToId)state.drafts.delete(id);}await refreshConversations();}catch(error){if(sameSession(ticket))notify(error.message);}finally{if(sameSession(ticket))state.sending=false;if(button.isConnected)button.disabled=false;}
}
async function loadOlder(){if(!state.hasMore||!state.messages.length)return;const id=state.activeId,container=document.querySelector('#messages'),height=container.scrollHeight;try{const data=await api(`/api/conversations/${id}/messages?before=${state.messages[0].seq}`);if(id!==state.activeId)return;mergeMessages(data.messages);state.hasMore=data.hasMore;renderMessages(false);const current=document.querySelector('#messages');if(current)current.scrollTop=current.scrollHeight-height;chatViewport?.rememberPosition();}catch(error){notify(error.message);}}

const featureDialog=document.createElement('dialog');featureDialog.id='feature-dialog';document.body.append(featureDialog);
const imageDialog=document.createElement('dialog');imageDialog.id='image-dialog';imageDialog.innerHTML='<button class="image-close icon-button" data-action="close-image" aria-label="关闭照片">'+icon('close')+'</button><img alt="聊天照片">';document.body.append(imageDialog);
function openDialog(title,html,wide=false){
  if(featureDialog.open&&!dialogSubmitting&&dialogIsDirty()&&!window.confirm('内容尚未保存，确认放弃这次编辑？'))throw Error('已保留未保存的内容');
  disposeVoice();dialogSubmitting=false;featureDialog.dataset.section='';dialogEpoch++;featureDialog.classList.toggle('wide-dialog',wide);featureDialog.innerHTML=`<div class="modal-heading"><h2>${esc(title)}</h2><button class="icon-button" data-action="close-modal" aria-label="关闭">${icon('close')}</button></div>${html}`;if(!featureDialog.open)featureDialog.showModal();hydrateMedia(featureDialog);return dialogEpoch;
}
function formHandler(action){
  const form=featureDialog.querySelector('form');if(!form)return;form.dataset.initial=formSnapshot(form);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(form.dataset.busy==='1')return;const blocking=!form.dataset.transient;if(blocking&&dialogSubmitting)return;
    const button=form.querySelector('[type=submit]'),ticket=sessionTicket(),stamp=dialogEpoch;form.dataset.busy='1';if(button)button.disabled=true;if(blocking)dialogSubmitting=true;
    const error=form.querySelector('.form-error');if(error)error.textContent='';
    try{await action(new FormData(form));assertSession(ticket);if(form.isConnected&&stamp===dialogEpoch)form.dataset.initial=formSnapshot(form);}
    catch(err){if(!sameSession(ticket)||stamp!==dialogEpoch)return;if(error?.isConnected)error.textContent=err.message;else notify(err.message);}
    finally{form.dataset.busy='';if(sameSession(ticket)&&stamp===dialogEpoch&&blocking)dialogSubmitting=false;if(button?.isConnected)button.disabled=false;}
  });
}
function dialogActions(label){return `<p class="form-error" role="alert"></p><div class="dialog-actions"><button type="button" class="button secondary" data-action="close-modal">取消</button><button type="submit" class="button">${label}</button></div>`;}
function newMenu(){openDialog('开始一段新对话',`<div class="action-menu"><button data-action="add-friend">${icon('plus')}添加好友<span>通过账号或手机号找到朋友</span></button><button data-action="scan-code">${icon('scan')}扫一扫<span>扫描朋友的 小紫在 二维码</span></button>${nativeTools.isNative||navigator.contacts?.select?`<button data-action="phone-contact">${icon('user')}选择手机联系人<span>选择一个联系人，通过手机号查找</span></button>`:''}<button data-action="friend-requests">${icon('bell')}新的朋友<span>查看和处理好友申请</span></button><button data-action="create-group">${icon('users')}发起群聊<span>选择好友，一起聊聊</span></button></div>`);}
function addFriendDialog(initial=''){
  openDialog('添加好友',`<form id="friend-search-form" data-transient="true"><label>账号或手机号<input name="identifier" aria-label="搜索账号或手机号" placeholder="输入完整小紫在账号或手机号" maxlength="30" required autocapitalize="none"></label><p class="form-error" role="alert"></p><button type="submit" class="button full-width">${icon('search')} 查找朋友</button></form><div id="friend-search-result"></div>`);
  formHandler(async data=>{const stamp=dialogEpoch,identifier=String(data.get('identifier')).trim();const result=await api('/api/users/search?q='+encodeURIComponent(identifier));if(!sameDialog(stamp))return;const u=result.users[0],container=document.querySelector('#friend-search-result');if(!container)return;if(!u){container.innerHTML='<p class="hint">没有找到这个账号，请确认后再试。</p>';return;}
    if(!container)return;const rel=result.relationship||'none';container.innerHTML=`<div class="found-friend">${avatar(u)}<div><b>${esc(u.displayName)}</b><p>@${esc(u.username)}</p><p>${esc(u.about||'')}</p></div></div>${rel==='friend'?`<button class="button full-width" data-action="open-contact" data-id="${esc(u.id)}">发消息</button>`:rel==='self'?'<p class="hint">这是你自己的账号。</p>':rel==='outgoing'?'<p class="hint">好友申请已发送，等待对方接受。</p>':rel==='incoming'?'<button class="button full-width" data-action="friend-requests">对方已申请，去查看</button>':`<button class="button full-width" id="send-friend-request">发送好友申请</button>`}`;hydrateMedia(container);
    document.querySelector('#send-friend-request')?.addEventListener('click',async e=>{e.currentTarget.disabled=true;try{await post('/api/friend-requests',{identifier:u.username,message:'我是 '+state.user.displayName});notify('好友申请已发送');await relationships();container.insertAdjacentHTML('beforeend','<p class="hint">等待对方接受后，就可以聊天了。</p>');}catch(error){notify(error.message);e.target.disabled=false;}});
  });if(initial){const input=featureDialog.querySelector('[name=identifier]');input.value=initial;featureDialog.querySelector('form').requestSubmit();}
}
async function requestsDialog(){const stamp=dialogEpoch;await relationships();if(stamp!==dialogEpoch)return;const r=state.requests;openDialog('新的朋友',`<div class="request-section"><h3>收到的申请</h3>${r.incoming.map(x=>`<div class="friend-request">${avatar(x.user)}<div class="request-copy"><b>${esc(x.user.displayName)}</b><small>@${esc(x.user.username)}</small>${x.message?`<p>${esc(x.message)}</p>`:''}<div class="request-actions"><button class="button small-button" data-action="respond-friend" data-id="${esc(x.id)}" data-answer="accept">接受</button><button class="text-button" data-action="respond-friend" data-id="${esc(x.id)}" data-answer="reject">拒绝</button></div></div></div>`).join('')||'<p class="hint">暂时没有新的好友申请。</p>'}</div><div class="request-section"><h3>已发送</h3>${r.outgoing.map(x=>`<div class="friend-request">${avatar(x.user)}<div class="request-copy"><b>${esc(x.user.displayName)}</b><small>@${esc(x.user.username)}</small><p>${esc({pending:'等待对方接受',accepted:'已成为好友',rejected:'对方未接受'}[x.status]||x.status||'等待对方接受')}</p></div></div>`).join('')||'<p class="hint">通过账号或手机号找到朋友，发送第一条申请吧。</p>'}</div><button class="button secondary full-width" data-action="add-friend">添加好友</button>`);}
async function contactInfo(){const u=active()?.partner;if(u)await contactDetails(u.id);}
function profileDialog(){
  const u=state.user;openDialog('编辑个人资料',`<div class="profile-avatar-editor">${avatar(u,'big')}<button class="button secondary small-button" data-action="avatar-photo">更换头像</button></div><form id="profile-form"><label>昵称<input name="displayName" aria-label="昵称" value="${esc(u.displayName)}" maxlength="24" required></label><label>小紫在 账号<input name="username" aria-label="小紫在 账号" value="${esc(u.username)}" minlength="3" maxlength="20" required pattern="[a-zA-Z0-9_]{3,20}" autocapitalize="none"></label><label>个人简介<textarea name="about" aria-label="个人简介" placeholder="写一句话介绍自己" maxlength="160" rows="3">${esc(u.about||'')}</textarea></label><label>手机号<input name="phone" aria-label="手机号" type="tel" value="${esc(u.phone||'')}" placeholder="11 位手机号或 +国家码号码" maxlength="20"></label><p class="field-note">修改手机号需输入当前密码；手机号尚未通过短信验证。</p><label>当前密码<input name="currentPassword" aria-label="当前密码" type="password" placeholder="仅修改手机号时填写" autocomplete="current-password" maxlength="128"></label>${dialogActions('保存资料')}</form>`);
  formHandler(async data=>{const ticket=sessionTicket();const {user}=await post('/api/me',Object.fromEntries(data));assertSession(ticket);saveSession({token:ticket.token,user});featureDialog.close();renderSidebar();refreshChatUI();notify('个人资料已更新');});
}
function passwordDialog(){openDialog('修改密码',`<form><label>当前密码<input name="currentPassword" type="password" aria-label="当前密码" required autocomplete="current-password" maxlength="128"></label><label>新密码<input name="newPassword" type="password" aria-label="新密码" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="至少 8 位"></label><p class="hint">修改后，其他设备需要使用新密码重新登录。</p>${dialogActions('修改密码')}</form>`);formHandler(async data=>{await post('/api/password',Object.fromEntries(data));featureDialog.close();notify('密码已更新');});}
function friendChoices(users){return `<div class="friend-choices">${users.map(u=>`<label class="friend-choice"><input type="checkbox" name="userIds" value="${esc(u.id)}" aria-label="选择${esc(u.displayName)}">${avatar(u)}<span><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></span></label>`).join('')||'<p class="hint">还没有可选择的好友，先添加朋友吧。</p>'}</div>`;}
async function createGroupDialog(){const stamp=dialogEpoch;await relationships();if(stamp!==dialogEpoch)return;openDialog('发起群聊',`<form><label>群名称<input name="name" aria-label="群名称" placeholder="给大家的聊天起个名字" maxlength="40" required></label><p class="hint">至少选择一位好友，最多 100 位群成员。</p>${friendChoices(state.contacts.filter(u=>!u.blocked))}${dialogActions('创建群聊')}</form>`,true);formHandler(async data=>{const userIds=data.getAll('userIds');if(!userIds.length)throw Error('请至少选择一位好友');const {conversation}=await post('/api/groups',{name:data.get('name'),userIds});featureDialog.close();await refreshConversations();state.tab='chats';state.query='';renderSidebar();await openConversation(conversation.id);notify('群聊已创建');});}
async function groupInfo(id=state.activeId){
  const ticket=sessionTicket(),stamp=dialogEpoch,info=await api('/api/groups/'+id);assertSession(ticket);if(stamp!==dialogEpoch)return;const c=info.conversation,owner=c.ownerId===state.user.id,myRole=info.members.find(u=>u.id===state.user.id)?.role,manager=owner||myRole==='admin';
  openDialog('群聊资料',`<div class="group-summary">${chatAvatar(c)}<h3>${esc(chatTitle(c))}</h3><p>${info.members.length} 位成员</p></div><section class="group-announcement"><b>群公告</b><p>${esc(info.announcement||c.announcement||'还没有群公告')}</p></section><div class="group-members enhanced-members">${info.members.map(u=>`<div>${avatar(u)}<span>${esc(u.groupAlias||u.displayName)}</span>${u.groupAlias?`<small>${esc(u.displayName)}</small>`:''}<small>${{owner:'群主',admin:'管理员',member:''}[u.role]||''}</small>${owner&&u.id!==state.user.id?`<button class="text-button" data-action="group-admin" data-group="${esc(id)}" data-id="${esc(u.id)}" data-enabled="${u.role==='admin'?'false':'true'}">${u.role==='admin'?'取消管理':'设为管理'}</button><button class="text-button" data-action="group-transfer" data-group="${esc(id)}" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">转让群主</button>`:''}${u.id!==state.user.id&&u.role!=='owner'&&(owner||(manager&&u.role!=='admin'))?`<button class="text-button danger-text" data-action="remove-member" data-group="${esc(id)}" data-id="${esc(u.id)}" data-name="${esc(u.displayName)}">移出</button>`:''}</div>`).join('')}</div><div class="group-actions"><button class="button secondary" data-action="invite-members" data-group="${esc(id)}">${icon('plus')} 邀请好友</button><button class="button secondary" data-action="group-alias" data-group="${esc(id)}">群内昵称</button>${manager?`<button class="button secondary" data-action="edit-group" data-group="${esc(id)}">${icon('edit')} 群资料与公告</button>`:''}<button class="text-button danger-text" data-action="leave-group" data-group="${esc(id)}">退出群聊</button>${owner?`<button class="text-button danger-text" data-action="dissolve-group" data-group="${esc(id)}">解散群聊</button>`:''}</div>`,true);
}
async function inviteDialog(id){const stamp=dialogEpoch;const [{members},contacts]=await Promise.all([api('/api/groups/'+id),api('/api/contacts')]);if(stamp!==dialogEpoch)return;const existing=new Set(members.map(u=>u.id));openDialog('邀请好友入群',`<form>${friendChoices(contacts.users.filter(u=>!u.blocked&&!existing.has(u.id)))}${dialogActions('邀请入群')}</form>`,true);formHandler(async data=>{const userIds=data.getAll('userIds');if(!userIds.length)throw Error('请选择要邀请的好友');await post('/api/groups/'+id+'/members',{userIds});await refreshConversations();await groupInfo(id);notify('好友已加入群聊');});}
async function editGroupDialog(id){const ticket=sessionTicket(),stamp=dialogEpoch,info=await api('/api/groups/'+id);assertSession(ticket);if(stamp!==dialogEpoch)return;const c=info.conversation;openDialog('群资料与公告',`<div class="profile-avatar-editor">${chatAvatar(c)}<button class="button secondary small-button" data-action="group-avatar" data-group="${esc(id)}">更换群头像</button></div><form><label>群名称<input name="name" aria-label="群名称" value="${esc(chatTitle(c))}" maxlength="40" required></label><label>群公告<textarea name="announcement" aria-label="群公告" maxlength="1000" rows="5" placeholder="让大家了解群内的新消息">${esc(info.announcement||c.announcement||'')}</textarea></label>${dialogActions('保存')}</form>`);formHandler(async data=>{await post('/api/groups/'+id,{name:data.get('name'),announcement:data.get('announcement')});await refreshConversations();featureDialog.close();refreshChatUI();notify('群资料已更新');});}
function confirmDialog(title,text,callback){const stamp=openDialog(title,`<p>${esc(text)}</p><form>${dialogActions('确认')}</form>`);formHandler(async()=>{await callback();if(featureDialog.open&&stamp===dialogEpoch)featureDialog.close();});}

const photoInput=document.createElement('input');photoInput.type='file';photoInput.accept='image/jpeg,image/png,image/webp';photoInput.id='photo-file';photoInput.hidden=true;document.body.append(photoInput);let photoTarget=null;
function pickPhoto(purpose,conversationId=null,groupId=null,camera=false){photoInput.removeAttribute('capture');if(camera)photoInput.setAttribute('capture','environment');if(purpose==='message'&&!conversationId){notify('请先打开一个会话');return;}if(state.uploading){notify('上一张照片正在上传，请稍候');return;}photoTarget={purpose,conversationId,groupId,ticket:sessionTicket(),dialogEpoch,replyToId:state.replyTo?.id};photoInput.value='';photoInput.click();}
async function compressPhoto(file){
  if(file.size>20*1024*1024)throw Error('照片太大，请选择 20 MB 以内的图片');
  const url=URL.createObjectURL(file);try{const image=await new Promise((accept,reject)=>{const img=new Image();img.onload=()=>accept(img);img.onerror=()=>reject(Error('无法读取照片，请选择 JPEG、PNG 或 WebP 图片'));img.src=url;});const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));if(!scale||!image.naturalWidth)throw Error('图片内容无法读取');const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.84));if(!blob||blob.size>3*1024*1024)throw Error('照片压缩后仍然太大，请选择较小的图片');return blob;}finally{URL.revokeObjectURL(url);}
}
photoInput.addEventListener('change',async()=>{
  const file=photoInput.files?.[0],target=photoTarget;if(!file||!target||!sameSession(target.ticket))return;state.uploading=true;notify('正在处理并上传照片…');
  const updateAvatar=html=>{if(featureDialog.open&&target.dialogEpoch===dialogEpoch){const current=featureDialog.querySelector('.profile-avatar-editor .avatar');if(current){current.outerHTML=html;hydrateMedia(featureDialog);}}};
  try{const blob=await compressPhoto(file);assertSession(target.ticket);const {media}=await api('/api/media?purpose='+encodeURIComponent(target.purpose==='message'?'message':'avatar'),{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob});assertSession(target.ticket);
    if(target.purpose==='message'){state.pendingPhoto={conversationId:target.conversationId,mediaId:media.id,clientId:uid(),ticket:target.ticket,replyToId:target.replyToId};await sendPendingPhoto();}
    else if(target.purpose==='group'){await post('/api/groups/'+target.groupId,{avatarId:media.id});assertSession(target.ticket);await refreshConversations();assertSession(target.ticket);const c=state.conversations.find(c=>c.id===target.groupId);if(c)updateAvatar(chatAvatar(c));if(state.activeId===target.groupId)refreshChatUI();notify('群头像已更新');}
    else{const {user}=await post('/api/me',{avatarId:media.id});assertSession(target.ticket);saveSession({token:target.ticket.token,user});renderSidebar();updateAvatar(avatar(user,'big'));notify('头像已更新');}
  }catch(error){if(sameSession(target.ticket)){notify(error.message);const retry=document.querySelector('.photo-retry');if(retry)retry.hidden=state.pendingPhoto?.conversationId!==state.activeId;}}finally{if(sameSession(target.ticket))state.uploading=false;}
});
async function sendPendingPhoto(){const p=state.pendingPhoto;if(!p)return;assertSession(p.ticket);try{const {message}=await post('/api/conversations/'+p.conversationId+'/messages',{kind:'image',mediaId:p.mediaId,clientId:p.clientId,...(p.replyToId?{replyToId:p.replyToId}:{})});assertSession(p.ticket);state.pendingPhoto=null;if(state.replyTo?.id===p.replyToId){state.replyTo=null;renderReplyComposer();saveComposerDraft();}if(state.activeId===p.conversationId){mergeMessages([message]);renderMessages();const retry=document.querySelector('.photo-retry');if(retry)retry.hidden=true;await markRead(p.conversationId);}await refreshConversations();notify('照片已发送');}catch(error){if(sameSession(p.ticket)){const retry=document.querySelector('.photo-retry');if(retry)retry.hidden=p.conversationId!==state.activeId;}throw error;}}
async function viewPhoto(id){try{const url=await mediaUrl(id);if(!url)return;imageDialog.querySelector('img').src=url;if(!imageDialog.open)imageDialog.showModal();}catch(error){notify(error.message);}}

function updateConnection(){for(const label of document.querySelectorAll('.connection-status')){label.classList.toggle('connected',state.connected);label.classList.toggle('connecting',!state.connected);label.textContent=state.connected?'已连接':'重连中';}const c=active(),status=document.querySelector('.partner-state');if(c&&status)status.textContent=isGroup(c)?`${c.memberCount||''} 位成员`:(state.online.has(c.partner?.id)?'在线，聊一聊吧':'消息会在对方上线后送达');}
async function syncSession(){const ticket=sessionTicket();await Promise.all([refreshConversations(),relationships(),loadAnnouncement()]);assertSession(ticket);if(state.activeId&&!state.historyJump){const id=state.activeId;const result=await api('/api/conversations/'+id+'/messages');if(id===state.activeId&&!state.page){state.messages=result.messages;state.hasMore=result.hasMore;renderMessages(false);}}}
// Android calls these from MainActivity.onPause/onResume. Closing the socket makes
// the server treat this device as offline so Huawei Push delivers notifications.
let appSuspended=false;
function acknowledgeMessageDelivery(socket,messageId){try{if(state.socket===socket&&socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'message-ack',messageId}));}catch{}}
function connectSocket(attempt=0){
  if(!state.token||appSuspended)return;const token=state.token,ticket=sessionTicket(),url=new URL(apiBase);url.protocol=url.protocol==='https:'?'wss:':'ws:';url.pathname='/ws';url.search='?ack=1';const socket=new WebSocket(url,['ichat.v1',token]);state.socket=socket;
  socket.addEventListener('open',()=>{if(state.socket!==socket||!sameSession(ticket))return;state.connected=true;updateConnection();syncSession().catch(()=>{});api('/api/calls/current').then(({call})=>{if(state.socket===socket&&sameSession(ticket)&&call)calls.restore(call);}).catch(()=>{});});
  socket.addEventListener('message',event=>{if(state.socket!==socket||!sameSession(ticket))return;try{const data=JSON.parse(event.data);
    if(data.type==='session-replaced'){handleSessionReplaced();return;}
    if(data.type==='announcement-settings'){
      state.announcementPushEnabled=data.pushNotificationsEnabled!==false;
      if(data.pinned!==undefined)state.announcementPinned=!!data.pinned;
      const mute=featureDialog.querySelector('[name="muted"]');
      if(mute)mute.checked=!state.announcementPushEnabled;
      const pin=featureDialog.querySelector('[name="pinned"]');
      if(pin)pin.checked=state.announcementPinned;
      if(state.tab==='chats')renderList();
      return;
    }
    if(data.type==='announcement-published'){
      if(data.announcement?.id){
        const settings=reminderTools.readSettings(state.user.id);
        if(state.announcementPushEnabled!==false&&document.visibilityState==='visible'&&settings.sound)reminderTools.play({...settings,vibration:false});
        loadAnnouncement().catch(()=>{});
      }
      return;
    }
    if(data.type==='schedule-reminder'){window.dispatchEvent(new CustomEvent('ichat-schedule-reminder',{detail:data.reminder}));showScheduleReminder(data.reminder);return;}
    if(data.type==='important-item-reminder'){window.dispatchEvent(new CustomEvent('ichat-important-item-reminder',{detail:data}));showImportantReminder(data);return;}
    if(data.type?.startsWith('call-')){if(data.type==='call-state'&&data.call?.state!=='ended'&&voiceSession?.recording)stopVoiceRecording();calls.handleEvent(data);}
    else if(data.type==='presence'){state.online=new Set(data.userIds);updateConnection();}
    else if(data.type==='status'){const dnd=data.status==='dnd',own=data.userId===state.user?.id;if(own){state.user={...state.user,dnd};saveSession({token:state.token,user:state.user});const toggle=document.querySelector('#dnd-toggle');if(toggle)toggle.checked=dnd;if(dnd)clearMessageNotice();syncDndReminderControls();}else{for(const c of state.conversations)if(!isGroup(c)&&c.partner?.id===data.userId)c.partner={...c.partner,status:data.status};state.contacts=state.contacts.map(u=>u.id===data.userId?{...u,status:data.status}:u);if(state.tab==='chats'||state.tab==='contacts')renderList();}}
    else if(data.type==='message'){const deliveredId=data.message.id;if(deliveredMessageIds.has(deliveredId)){acknowledgeMessageDelivery(socket,deliveredId);return;}const index=state.conversations.findIndex(c=>c.id===data.conversation.id);if(index>=0)state.conversations.splice(index,1);state.conversations.unshift(data.conversation);if(state.activeId===data.message.conversationId&&!state.page){const container=document.querySelector('#messages'),nearBottom=!container||container.scrollHeight-container.scrollTop-container.clientHeight<140;mergeMessages([data.message]);renderMessages(!state.historyJump&&(nearBottom||data.message.senderId===state.user.id));if(document.visibilityState==='visible')markRead(state.activeId);}if(state.tab==='chats')renderList();showMessageReminder(data);showBrowserNotification(data);updateConnection();deliveredMessageIds.add(deliveredId);if(deliveredMessageIds.size>500)deliveredMessageIds.delete(deliveredMessageIds.values().next().value);acknowledgeMessageDelivery(socket,deliveredId);}
    else if(data.type==='message-updated'){if(state.messages.some(m=>m.id===data.message.id)){mergeMessages([data.message]);renderMessages(false);}if(state.replyTo?.id===data.message.id){state.replyTo=null;renderReplyComposer();saveComposerDraft();}clearMedia();hydrateMedia();refreshConversations().catch(()=>{});}
    else if(data.type==='message-hidden'){state.messages=state.messages.filter(m=>m.id!==data.messageId);renderMessages(false);refreshConversations().catch(()=>{});}
    else if(data.type==='read'){const c=state.conversations.find(row=>row.id===data.conversationId);if(c){c.unread=0;c.markedUnread=false;}if(state.tab==='chats')renderList();}
    else if(data.type==='relationship'){relationships().catch(()=>{});refreshConversations().catch(()=>{});}
    else if(data.type==='conversation'){refreshConversations().then(()=>{assertSession(ticket);refreshChatUI();}).catch(()=>{});}
    else if(data.type==='conversation-removed'){state.conversations=state.conversations.filter(c=>c.id!==data.conversationId);state.drafts.delete(data.conversationId);if(state.pendingRich?.conversationId===data.conversationId)state.pendingRich=null;if(state.pendingPhoto?.conversationId===data.conversationId)state.pendingPhoto=null;if(state.activeId===data.conversationId){state.activeId=null;state.messages=[];state.replyTo=null;document.querySelector('.app-shell')?.classList.remove('chat-open');renderEmpty();if(!dialogIsDirty()&&!dialogSubmitting&&!momentUpload&&!voiceSession?.sending)featureDialog.close();imageDialog.close();clearMedia();notify('这个群聊已无法访问');}renderList();}
    else if(data.type==='moments'){if(state.page==='moments'){state.momentsDirty=true;renderMoments();}}
    else if(data.type==='profile'){for(const c of state.conversations)if(c.partner?.id===data.user.id){c.partner=data.user;if(!isGroup(c))c.title=data.user.displayName;}state.contacts=state.contacts.map(u=>u.id===data.user.id?{...u,...data.user}:u);state.messages=state.messages.map(m=>m.senderId===data.user.id?{...m,sender:data.user}:m);if(data.user.id===state.user.id){api('/api/me').then(({user})=>{assertSession(ticket);state.user=user;saveSession({token:state.token,user});renderList();}).catch(()=>{});}else{renderList();refreshChatUI();}}
  }catch{}});
  socket.addEventListener('close',event=>{if(state.socket!==socket)return;if(event.code===4001){handleSessionReplaced();return;}state.connected=false;calls.connectionClosed();updateConnection();setTimeout(()=>{if(state.token===token&&state.socket===socket)connectSocket(Math.min(attempt+1,5));},Math.min(1000*2**attempt,15000));});socket.addEventListener('error',()=>{});
}
function suspendAppConnection(){
  if(appSuspended)return;
  appSuspended=true;
  const socket=state.socket;
  state.socket=null;
  if(socket){try{socket.close();}catch{}calls.connectionClosed();}
  state.connected=false;
  updateConnection();
}
function resumeAppConnection(){
  if(!appSuspended)return;
  appSuspended=false;
  if(state.sessionWarningPending)showSessionWarning();
  if(state.token){
    api('/api/me').then(({user})=>{if(state.token)state.user=user;}).catch(()=>{});
    if(!state.socket)connectSocket();else syncSession().catch(()=>{});
  }
}
window.iChatAppBackground=suspendAppConnection;
window.iChatAppForeground=resumeAppConnection;
async function startSession(){sessionReady=false;const ticket=sessionTicket();state.tab='chats';state.query='';state.page=null;state.announcement=null;state.announcementPushEnabled=true;state.announcementPinned=false;renderShell();await Promise.all([refreshConversations(),relationships(),loadAnnouncement()]);assertSession(ticket);connectSocket();state.notificationsEnabled=localStorage.getItem('ichat.notifications.'+state.user.id)==='1';if(nativeTools.isNative)syncNotificationState().catch(()=>{});if(demoIdentity&&state.conversations.length&&query.get('goto')!=='energy')await openConversation(state.conversations[0].id);if(query.get('add'))addFriendDialog(query.get('add'));if(state.pendingOpenId){const id=state.pendingOpenId;state.pendingOpenId=null;if(state.conversations.some(c=>c.id===id))await openConversation(id);}sessionReady=true;if(pendingImportantItemId){const id=pendingImportantItemId;pendingImportantItemId=null;await openImportantItemFromAnywhere(id);}if(pendingAnnouncementId){const id=pendingAnnouncementId;pendingAnnouncementId=null;await openAnnouncementFromAnywhere(id);}}
function showConnection(){if(fixedServer){notify('服务器已固定为 '+configuredServer+'，无法更换');return;}document.querySelector('#server-url').value=apiBase;document.querySelector('#connection-error').textContent='';document.querySelector('#connection-dialog').showModal();}
/* FEATURE_IMPLEMENTATION_V12 */
Object.assign(paths,{
  mic:'M12 15a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v7a3 3 0 0 0 3 3ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8',
  file:'M14 2H5v20h14V7ZM14 2v6h5M8 13h8M8 17h5',
  location:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  star:'m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
  phone:'m5 2 4 5-2 3a16 16 0 0 0 7 7l3-2 5 4-3 3C10 24 0 14 2 5Z',
  video:'M3 5h13v14H3ZM16 10l6-4v12l-6-4',
  camera:'M3 6h5l2-3h4l2 3h5v15H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  qr:'M3 3h6v6H3ZM15 3h6v6h-6ZM3 15h6v6H3ZM14 14h3v3h-3ZM18 18h3v3h-3M21 13v2M13 20v2',
  scan:'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5M3 12h18',
  compass:'M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0ZM16 8l-3 5-5 3 3-5Z',
  device:'M6 2h12v20H6ZM10 18h4',
  heart:'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z',
  reply:'m9 5-7 7 7 7M2 12h11a8 8 0 0 1 8 8',
  forward:'m15 5 7 7-7 7M22 12H11a8 8 0 0 0-8 8',
  download:'M12 2v13m-5-5 5 5 5-5M3 17v5h18v-5'
});
const calls=createCallController({getSession:()=>({token:state.token,user:state.user,apiBase}),getSocket:()=>state.socket,notify});
let dialogSubmitting=false,voiceSession=null,fileTarget=null,momentUpload=false,pageEpoch=0,momentRequest=0;
const nativeFeatureClose=featureDialog.close.bind(featureDialog);
featureDialog.close=function(value){if(featureDialog.open){dialogEpoch++;dialogSubmitting=false;disposeVoice();featureDialog.dataset.section='';}nativeFeatureClose(value);};
const sameDialog=stamp=>featureDialog.open&&stamp===dialogEpoch;
const searchMessages=new Map();let searchResults=[],searchTimer=null,searchSeq=0;
function displayContact(user){if(!user)return '';return state.contacts.find(u=>u.id===user.id)?.remark||user.remark||user.displayName||user.username||'朋友';}
function deviceLabel(){if(nativeTools.isNative)return 'Android 手机';if(window.Capacitor?.getPlatform?.()==='ios')return 'iPhone / iPad';const ua=navigator.userAgent||'';return /iPhone|iPad/i.test(ua)?'iPhone / iPad 浏览器':/Android/i.test(ua)?'安卓浏览器':/Windows/i.test(ua)?'Windows 浏览器':/Macintosh|Mac OS/i.test(ua)?'Mac 浏览器':'网页设备';}
function saveComposerDraft(){const input=document.querySelector('#message-input');if(state.activeId&&input)state.drafts.set(state.activeId,{body:input.value,replyTo:state.replyTo});}
function messageSummary(m){return m?.kind==='voice'?'[语音]':m?.kind==='file'?'[文件] '+(m.media?.filename||m.body||''):m?.kind==='image'?'[照片]':m?.kind==='location'?'[位置] '+(m.location?.label||'当前位置'):m?.kind==='contact'?'[名片] '+(m.contact?.displayName||'朋友'):m?.kind==='withdrawn'?'这条消息已撤回':String(m?.body||'').slice(0,180);}
function renderReplyComposer(){const bar=document.querySelector('#reply-composer');if(!bar)return;bar.innerHTML=state.replyTo?`<div class="reply-draft"><span>回复 ${esc(state.replyTo.sender?.displayName||'消息')}<small>${esc(messageSummary(state.replyTo))}</small></span><button type="button" class="icon-button" data-action="cancel-reply" aria-label="取消回复">${icon('close')}</button></div>`:'';}
function bytesLabel(size){return size>=1048576?(size/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(size/1024))+' KB';}
function messageBody(m){
  const mediaId=m.media?.id||m.mediaId;
  if(m.kind==='image'&&mediaId)return `<button class="photo-bubble" data-action="view-photo" data-id="${esc(mediaId)}" aria-label="查看聊天照片"><span>正在加载照片…</span><img data-media="${esc(mediaId)}" alt="聊天照片" hidden></button>`;
  if(m.kind==='voice'&&mediaId)return `<div class="voice-bubble">${icon('mic')}<span>${Math.max(1,Math.round((m.durationMs||1000)/1000))} 秒</span><audio controls preload="none" data-media="${esc(mediaId)}" aria-label="播放语音消息"></audio></div>`;
  if(m.kind==='file'&&mediaId)return `<button class="file-bubble" data-action="download-file" data-id="${esc(mediaId)}" data-name="${esc(m.media?.filename||m.body||'文件')}">${icon('file')}<span><b>${esc(m.media?.filename||m.body||'文件')}</b><small>${bytesLabel(m.media?.size||0)} · 点击保存</small></span>${icon('download')}</button>`;
  if(m.kind==='location'&&m.location)return `<button class="location-bubble" data-action="view-location" data-lat="${esc(m.location.latitude)}" data-lon="${esc(m.location.longitude)}" data-label="${esc(m.location.label||'当前位置')}"><span class="map-tile">${icon('location')}</span><b>${esc(m.location.label||'当前位置')}</b><small>点按查看位置</small></button>`;
  if(m.kind==='contact'&&m.contact)return `<button class="contact-bubble" data-action="contact-details" data-id="${esc(m.contact.id)}">${avatar(m.contact)}<span><b>${esc(m.contact.displayName)}</b><small>@${esc(m.contact.username)}</small><em>小紫在 名片</em></span></button>`;
  if(m.kind==='call')return `<p class="call-summary">${icon('phone')}${esc(m.body||'通话记录')}</p>`;
  return `<p>${esc(m.body)}</p>`;
}
function formSnapshot(form){return JSON.stringify([...new FormData(form)].map(([k,v])=>[k,typeof v==='string'?v:[v.name,v.size]]));}
function dialogIsDirty(){const form=featureDialog.querySelector('form');return !!(voiceSession?.recording||voiceSession?.blob||(form&&!form.dataset.transient&&form.dataset.initial!==undefined&&formSnapshot(form)!==form.dataset.initial));}
function closeFeature(force=false){if(!featureDialog.open)return true;if(!force&&(dialogSubmitting||voiceSession?.sending)){notify('正在保存，请稍候');return false;}if(!force&&momentUpload){notify('照片正在上传，请稍候');return false;}if(!force&&dialogIsDirty()&&!window.confirm('内容尚未保存，确认放弃这次编辑？'))return false;featureDialog.close();return true;}
featureDialog.addEventListener('cancel',event=>{event.preventDefault();closeFeature();});
featureDialog.addEventListener('close',()=>{if(!featureDialog.open){disposeVoice();dialogSubmitting=false;}});
function returnManagement(){dialogEpoch++;pageEpoch++;state.activeId=null;state.page=null;state.messages=[];state.replyTo=null;const shell=document.querySelector('.app-shell');shell?.classList.remove('chat-open','management-feature');state.tab='manage';renderSidebar();renderEmpty();}
function backToList(){if(state.tab==='manage'&&['moments','favorites'].includes(state.page)){returnManagement();return;}dialogEpoch++;pageEpoch++;saveComposerDraft();state.activeId=null;state.page=null;state.announcementDetailId=null;state.messages=[];state.replyTo=null;document.querySelector('.app-shell')?.classList.remove('chat-open');renderEmpty();renderList();}
function handleBack(){if(imageDialog.open){imageDialog.close();return true;}if(featureDialog.open){closeFeature();return true;}if(state.page==='announcement'&&state.announcementDetailId){showAnnouncementList();return true;}if(state.activeId||state.page){backToList();return true;}return false;}
window.addEventListener('ichat-back',event=>{if(event.defaultPrevented)return;if(handleBack())event.preventDefault();});
try{history.pushState({ichatUI:true},'',location.href);window.addEventListener('popstate',()=>{if(handleBack())history.pushState({ichatUI:true},'',location.href);});}catch{}
async function openConversationAtMessage(conversationId,messageId=null,messageSeq=null){
  await openConversation(conversationId);
  let element=messageId?document.querySelector(`#messages [data-message-id="${CSS.escape(messageId)}"]`):null;
  if(!element&&messageId&&Number.isInteger(Number(messageSeq))&&Number(messageSeq)>0){
    const ticket=sessionTicket(),result=await api(`/api/conversations/${conversationId}/messages?before=${Number(messageSeq)+1}`);
    assertSession(ticket);if(state.activeId!==conversationId)return;
    state.messages=result.messages;state.hasMore=result.hasMore;state.historyJump=true;renderMessages(false);
    element=document.querySelector(`#messages [data-message-id="${CSS.escape(messageId)}"]`);
  }
  if(element){element.scrollIntoView({block:'center',behavior:'smooth'});element.classList.add('message-highlight');setTimeout(()=>element.classList.remove('message-highlight'),2200);}
  else if(messageId)notify('这条消息当前无法访问或已被隐藏');
}
window.addEventListener('ichat-open-conversation',async event=>{const id=event.detail?.conversationId;if(!id)return;if(!state.token){state.pendingOpenId=id;return;}if(voiceSession?.recording){notify('请先完成当前录音');return;}const ticket=sessionTicket();try{await refreshConversations();assertSession(ticket);if(!state.conversations.some(c=>c.id===id)){notify('这段对话当前无法访问');return;}if(!closeFeature())return;await openConversationAtMessage(id,event.detail?.messageId||null,event.detail?.messageSeq??event.detail?.seq??null);}catch(error){if(sameSession(ticket))notify(error.message);}});
window.addEventListener('ichat-open-important-item',event=>{const id=event.detail?.itemId;if(id&&typeof window.iChatOpenImportantItem==='function')window.iChatOpenImportantItem(id);});
window.iChatOpenImportantItem=id=>{if(typeof id!=='string'||!id)return false;openImportantItemFromAnywhere(id).catch(error=>notify(error.message||'暂时无法打开重要事项'));return true;};
window.addEventListener('ichat-open-announcement',event=>{const id=event.detail?.announcementId;if(id&&typeof window.iChatOpenAnnouncement==='function')window.iChatOpenAnnouncement(id);});
window.iChatOpenAnnouncement=id=>{if(typeof id!=='string'||!id)return false;openAnnouncementFromAnywhere(id).catch(error=>notify(error.message||'暂时无法打开企业公告'));return true;};

function chatMenu(){const c=active();if(!c)return;openDialog('聊天',`<div class="action-menu"><button data-action="${isGroup(c)?'group-info':'contact-info'}">${icon(isGroup(c)?'users':'user')}${isGroup(c)?'群聊资料':'好友资料'}<span>${esc(chatTitle(c))}</span></button><button data-action="chat-search" data-id="${esc(c.id)}">${icon('search')}搜索聊天记录<span>查找这段对话中的内容</span></button><button data-action="chat-settings" data-id="${esc(c.id)}">${icon('settings')}会话设置<span>置顶、免打扰与清空记录</span></button></div>`);}
async function chatSettings(id){const c=state.conversations.find(c=>c.id===id);if(!c)return;openDialog('会话设置',`<p class="setting-title">${esc(chatTitle(c))}</p><form><label class="toggle-row"><span>置顶聊天</span><input type="checkbox" name="pinned" ${c.pinned?'checked':''}></label><label class="toggle-row"><span>消息免打扰</span><input type="checkbox" name="muted" ${c.muted?'checked':''}></label><label class="toggle-row"><span>标记为未读</span><input type="checkbox" name="markedUnread" ${c.markedUnread?'checked':''}></label>${dialogActions('保存设置')}</form><button class="text-button danger-text full-width" data-action="clear-history" data-id="${esc(id)}">清空我的聊天记录</button>`);formHandler(async data=>{const markedUnread=data.has('markedUnread');await post('/api/conversations/'+id+'/settings',{pinned:data.has('pinned'),muted:data.has('muted'),markedUnread});await refreshConversations();featureDialog.close();if(markedUnread&&state.activeId===id)backToList();notify('会话设置已保存');});}
function sourceMessage(id){return state.messages.find(m=>m.id===id)||searchMessages.get(id);}
function messageActions(id){const m=sourceMessage(id);if(!m)return;const canRecall=m.senderId===state.user.id&&Date.now()-Date.parse(m.createdAt)<120000&&m.kind!=='call',normal=!['system','withdrawn'].includes(m.kind)&&!m.withdrawn,remindable=normal&&m.kind!=='call';openDialog('消息操作',`<div class="message-action-preview">${esc(messageSummary(m))}</div><div class="message-action-grid">${remindable?`<button data-action="remind-message" data-id="${esc(id)}">${icon('bell')}提醒我</button>`:''}${normal?`<button data-action="reply-message" data-id="${esc(id)}">${icon('reply')}回复</button>${m.kind!=='call'?`<button data-action="forward-message" data-id="${esc(id)}">${icon('forward')}转发</button>`:''}<button data-action="favorite-message" data-id="${esc(id)}">${icon('star')}收藏</button>`:''}${canRecall&&normal?`<button data-action="recall-message" data-id="${esc(id)}">${icon('back')}撤回</button>`:''}<button data-action="hide-message" data-id="${esc(id)}">${icon('close')}从我的记录隐藏</button></div>`);}
function reminderTitleForMessage(m){
  if(m.kind==='file')return String(m.media?.filename||m.body||'文件').replace(/^\[文件\]\s*/,'').trim().slice(0,80)||'文件';
  if(m.kind==='image')return '查看图片';
  if(m.kind==='voice')return '查看语音';
  return String(m.body||'消息提醒').replace(/\s+/g,' ').trim().slice(0,80)||'消息提醒';
}
function remindMessage(id){
  const m=sourceMessage(id);if(!m)return;
  const remindAt=new Date(Date.now()+3600000);remindAt.setSeconds(0,0);
  openDialog('设为重要事项',`<div class="message-action-preview">${esc(messageSummary(m))}</div><form>
    <label>事项标题<input name="title" maxlength="80" required value="${esc(reminderTitleForMessage(m))}" autocomplete="off"></label>
    <label>提醒时间<input name="remindAt" type="datetime-local" required value="${esc(localDateTimeValue(remindAt))}"></label>
    <label>备注 <small>选填</small><textarea name="notes" maxlength="2000" rows="3" placeholder="补充需要记住的内容"></textarea></label>
    <p class="hint">提醒只发送给你自己，不会通知聊天对方。到点后可在“管理 → 个人事务 → 重要事项”查看，并可回到这条消息。</p>
    ${dialogActions('设置提醒')}
  </form>`);
  formHandler(async data=>{
    const title=String(data.get('title')||'').trim(),remindText=String(data.get('remindAt')||'');
    if(!title)throw Error('请填写事项标题');
    if(!remindText)throw Error('请选择提醒时间');
    const parsed=new Date(remindText);if(!Number.isFinite(parsed.getTime()))throw Error('提醒时间不正确');
    await post('/api/important-items',{title,notes:String(data.get('notes')||'').trim(),remindAt:parsed.toISOString(),sourceConversationId:m.conversationId,sourceMessageId:m.id});
    closeFeature(true);notify('已设为重要事项');
  });
}
let messagePressTimer=null,messagePressPointer=null,messagePressStartX=0,messagePressStartY=0,messagePressId=null,suppressMessageClickUntil=0;
function cancelMessagePress(){if(messagePressTimer){clearTimeout(messagePressTimer);messagePressTimer=null;}messagePressPointer=null;messagePressId=null;}
document.addEventListener('pointerdown',event=>{
  if(featureDialog.open||event.isPrimary===false||event.target.closest?.('audio, input, textarea, [contenteditable="true"]'))return;
  if(event.pointerType==='mouse'&&event.button!==0)return;
  const article=event.target.closest?.('.message[data-message-id]');if(!article||!article.closest('#messages'))return;
  const id=article.dataset.messageId;if(!sourceMessage(id))return;
  cancelMessagePress();messagePressPointer=event.pointerId;messagePressStartX=event.clientX;messagePressStartY=event.clientY;messagePressId=id;
  messagePressTimer=setTimeout(()=>{
    messagePressTimer=null;const target=messagePressId;if(!target||featureDialog.open)return;
    suppressMessageClickUntil=Date.now()+900;cancelMessagePress();messageActions(target);
  },500);
});
document.addEventListener('pointermove',event=>{if(messagePressPointer!==null&&event.pointerId===messagePressPointer&&Math.hypot(event.clientX-messagePressStartX,event.clientY-messagePressStartY)>12)cancelMessagePress();});
document.addEventListener('pointerup',event=>{if(event.pointerId===messagePressPointer)cancelMessagePress();});
document.addEventListener('pointercancel',event=>{if(event.pointerId===messagePressPointer)cancelMessagePress();});
document.addEventListener('contextmenu',event=>{const article=event.target.closest?.('.message[data-message-id]');if(!article)return;event.preventDefault();if(featureDialog.open)return;cancelMessagePress();suppressMessageClickUntil=Date.now()+900;messageActions(article.dataset.messageId);});
document.addEventListener('click',event=>{if(Date.now()>=suppressMessageClickUntil||!event.target.closest?.('.message[data-message-id]'))return;suppressMessageClickUntil=0;event.preventDefault();event.stopPropagation();},true);
function forwardDialog(id){const m=sourceMessage(id);if(!m)return;const clientId=uid();openDialog('转发给',`<form><p class="hint">${esc(messageSummary(m))}</p><p class="hint">最多选择 9 个会话。</p><div class="friend-choices">${state.conversations.map(c=>`<label class="friend-choice"><input type="checkbox" name="conversationIds" value="${esc(c.id)}">${chatAvatar(c)}<span><b>${esc(chatTitle(c))}</b><small>${isGroup(c)?'群聊':'好友'}</small></span></label>`).join('')||'<p class="hint">先和好友开始一段对话吧。</p>'}</div>${dialogActions('转发')}</form>`,true);formHandler(async data=>{const conversationIds=data.getAll('conversationIds');if(!conversationIds.length||conversationIds.length>9)throw Error('请选择 1 到 9 个会话');await post('/api/messages/'+id+'/forward',{conversationIds,clientId});await refreshConversations();featureDialog.close();notify('已转发');});}
function chatSearch(id){openDialog('搜索聊天记录',`<form data-transient="true"><label>查找内容<input name="q" aria-label="搜索聊天记录" type="search" maxlength="100" required placeholder="输入文字或文件名"></label><p class="form-error" role="alert"></p><button class="button full-width" type="submit">搜索</button></form><div id="chat-search-results"></div>`,true);formHandler(async data=>{const stamp=dialogEpoch,{messages}=await api('/api/conversations/'+id+'/search?q='+encodeURIComponent(String(data.get('q')).trim()));if(stamp!==dialogEpoch)return;const box=featureDialog.querySelector('#chat-search-results');if(!box)return;searchMessages.clear();for(const m of messages)searchMessages.set(m.id,m);box.innerHTML=messages.map(m=>`<button class="search-result" data-action="search-result" data-id="${esc(m.id)}" data-conversation="${esc(id)}"><b>${esc(m.sender?.displayName||'朋友')}<small>${time(m.createdAt)}</small></b><span>${esc(messageSummary(m))}</span></button>`).join('')||'<p class="hint">没有找到匹配的记录。</p>';});}
async function jumpToMessage(id,conversationId=state.activeId){const m=sourceMessage(id);if(!m){notify('这条引用暂时无法定位，可以搜索聊天记录');return;}closeFeature(true);if(state.activeId!==conversationId)await openConversation(conversationId);let element=document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);if(!element){const ticket=sessionTicket(),result=await api('/api/conversations/'+conversationId+'/messages?before='+(m.seq+1));assertSession(ticket);if(state.activeId!==conversationId)return;state.messages=result.messages;state.hasMore=result.hasMore;state.historyJump=true;renderMessages(false);element=document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);}if(element){element.scrollIntoView({block:'center',behavior:'smooth'});element.classList.add('message-highlight');setTimeout(()=>element.classList.remove('message-highlight'),2200);}else notify('这条消息已不在可见记录中');}
async function latestMessages(){const ticket=sessionTicket(),id=state.activeId;if(!id)return;const result=await api('/api/conversations/'+id+'/messages');assertSession(ticket);if(state.activeId!==id)return;state.messages=result.messages;state.hasMore=result.hasMore;state.historyJump=false;renderMessages();await markRead(id);}

async function contactDetails(id){const ticket=sessionTicket(),stamp=dialogEpoch,data=await api('/api/contacts/'+id);assertSession(ticket);if(stamp!==dialogEpoch)return;const u=data.user,friend=data.isFriend||data.relationship==='friend',self=u.id===state.user.id,blocked=data.blocked??u.blocked,starred=data.starred??u.starred;openDialog(self?'我的名片':'朋友资料',`<div class="contact-profile">${avatar(u,'big')}<h3>${esc(data.remark||u.remark||u.displayName)}</h3>${data.remark||u.remark?`<p>昵称：${esc(u.displayName)}</p>`:''}<p>@${esc(u.username)}</p><p>${esc(u.about||'还没有填写个人简介')}</p>${blocked?'<p class="danger-text">已加入黑名单</p>':''}</div>${friend?`<div class="contact-settings"><button class="button full-width" data-action="open-contact" data-id="${esc(id)}" ${blocked?'disabled':''}>发消息</button><button class="button secondary full-width" data-action="edit-remark" data-id="${esc(id)}">修改备注</button><button class="text-button" data-action="contact-setting" data-id="${esc(id)}" data-key="starred" data-value="${starred?'false':'true'}">${starred?'取消星标':'设为星标好友'}</button><button class="text-button" data-action="contact-setting" data-id="${esc(id)}" data-key="blocked" data-value="${blocked?'false':'true'}">${blocked?'移出黑名单':'加入黑名单'}</button><button class="text-button danger-text" data-action="remove-friend" data-id="${esc(id)}" data-name="${esc(u.displayName)}">删除好友</button></div>`:self?'<p class="hint">朋友可以通过你的账号或二维码找到你。</p>':`<button class="button full-width" data-action="request-by-account" data-username="${esc(u.username)}">添加到联系人</button>`}`);}
async function remarkDialog(id){const stamp=dialogEpoch,{user,remark}=await api('/api/contacts/'+id);if(stamp!==dialogEpoch)return;openDialog('修改好友备注',`<form><label>备注名<input name="remark" aria-label="备注名" value="${esc(remark||user.remark||'')}" maxlength="24" placeholder="仅自己可见"></label>${dialogActions('保存')}</form>`);formHandler(async data=>{await post('/api/contacts/'+id+'/settings',{remark:data.get('remark')});await relationships();featureDialog.close();renderList();refreshChatUI();notify('备注已保存');});}
async function contactSetting(id,key,value){const stamp=dialogEpoch;if(!['starred','blocked'].includes(key))return;await post('/api/contacts/'+id+'/settings',{[key]:value});await Promise.all([relationships(),refreshConversations()]);if(sameDialog(stamp))await contactDetails(id);notify(key==='blocked'?(value?'已加入黑名单':'已移出黑名单'):(value?'已设为星标好友':'已取消星标'));}
async function blockedList(){const stamp=dialogEpoch,{users}=await api('/api/blocked');if(stamp!==dialogEpoch)return;openDialog('黑名单',`<p class="hint">加入黑名单后，双方无法发起新的私聊和通话。</p>${users.map(u=>`<div class="blocked-row">${avatar(u)}<span><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></span><button class="text-button" data-action="unblock-contact" data-id="${esc(u.id)}">移出</button></div>`).join('')||'<p class="hint">黑名单为空。</p>'}`);}
async function groupAliasDialog(id){const stamp=dialogEpoch,{myAlias,conversation}=await api('/api/groups/'+id);if(stamp!==dialogEpoch)return;openDialog('我的群内昵称',`<form><label>群内昵称<input name="alias" aria-label="群内昵称" maxlength="24" value="${esc(myAlias||conversation.myAlias||'')}" placeholder="留空时使用个人昵称"></label>${dialogActions('保存')}</form>`);formHandler(async data=>{await post('/api/groups/'+id+'/alias',{alias:data.get('alias')});await refreshConversations();featureDialog.close();await syncSession();notify('群内昵称已保存');});}

function attachmentMenu(){if(!active())return;openDialog('分享给朋友',`<div class="attachment-grid"><button data-action="send-camera">${icon('camera')}拍照</button><button data-action="send-photo">${icon('photo')}照片</button><button data-action="record-voice">${icon('mic')}语音消息</button><button data-action="send-file">${icon('file')}文件</button><button data-action="send-location">${icon('location')}当前位置</button><button data-action="send-contact">${icon('user')}好友名片</button></div>`);}
async function sendRich(kind,fields,options={}){const ticket=options.ticket||sessionTicket(),id=options.conversationId||state.activeId;if(!id)throw Error('请先打开一个会话');assertSession(ticket);if(!state.conversations.some(c=>c.id===id))throw Error('这段对话当前无法发送消息');const clientId=options.clientId||uid();if(state.pendingRich&&state.pendingRich.clientId!==clientId)throw Error('请先重试或取消上一份未发送的附件');const pending={kind,...fields,conversationId:id,clientId,ticket,replyToId:Object.hasOwn(options,'replyToId')?options.replyToId:state.replyTo?.id};state.pendingRich=pending;await sendPendingRich();}
async function sendPendingRich(){const p=state.pendingRich;if(!p)return;assertSession(p.ticket);const {conversationId,ticket,...payload}=p;try{const {message}=await post('/api/conversations/'+conversationId+'/messages',payload);assertSession(ticket);if(state.pendingRich?.clientId===p.clientId)state.pendingRich=null;if(state.activeId===conversationId){mergeMessages([message]);renderMessages();if(state.replyTo?.id===p.replyToId){state.replyTo=null;renderReplyComposer();saveComposerDraft();}const retry=document.querySelector('.attachment-retry');if(retry)retry.hidden=true;await markRead(conversationId);}await refreshConversations();}catch(error){if(sameSession(ticket)){const retry=document.querySelector('.attachment-retry');if(retry)retry.hidden=state.activeId!==conversationId;}throw error;}}
const fileInput=document.createElement('input');fileInput.type='file';fileInput.hidden=true;fileInput.id='attachment-file';document.body.append(fileInput);
function pickFile(){if(!state.activeId)return;if(state.uploading||state.pendingRich){notify('请先处理上一份附件');return;}fileTarget={ticket:sessionTicket(),conversationId:state.activeId,replyToId:state.replyTo?.id};fileInput.value='';fileInput.click();}
fileInput.addEventListener('change',async()=>{const file=fileInput.files?.[0],target=fileTarget;if(!file||!target||!sameSession(target.ticket))return;if(file.size===0||file.size>10*1024*1024){notify('请选择 10 MB 以内的非空文件');return;}state.uploading=true;try{notify('正在上传文件…');const {media}=await api('/api/media?purpose=file',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file});assertSession(target.ticket);await sendRich('file',{mediaId:media.id},target);notify('文件已发送');}catch(error){if(sameSession(target.ticket))notify(error.message);}finally{if(sameSession(target.ticket))state.uploading=false;}});
async function downloadFile(id,filename){const ticket=sessionTicket();if(nativeTools.isNative){await nativeTools.downloadMedia({base:apiBase,token:ticket.token,id,filename});assertSession(ticket);notify('文件已保存，请在下载中查看');return;}const url=await mediaUrl(id);assertSession(ticket);if(!url)return;const link=document.createElement('a');link.href=url;link.download=String(filename||'小紫在文件').replace(/[\\/\x00-\x1f]/g,'_');document.body.append(link);link.click();link.remove();notify('已开始保存文件');}
async function sendLocation(){const target={ticket:sessionTicket(),conversationId:state.activeId,replyToId:state.replyTo?.id},stamp=dialogEpoch;if(!target.conversationId)return;notify('正在获取当前位置…');const result=nativeTools.isNative?await nativeTools.getLocation():await new Promise((resolve,reject)=>{if(!navigator.geolocation)return reject(Error('当前设备不支持定位'));navigator.geolocation.getCurrentPosition(p=>resolve(p.coords),()=>reject(Error('未能获取位置，请在权限中允许定位后重试')),{enableHighAccuracy:true,timeout:15000,maximumAge:30000});});assertSession(target.ticket);if(stamp!==dialogEpoch)return;const latitude=Number(result.latitude??result.coords?.latitude),longitude=Number(result.longitude??result.coords?.longitude);if(!Number.isFinite(latitude)||!Number.isFinite(longitude))throw Error('暂时无法读取位置');openDialog('发送位置',`<div class="location-preview map-tile">${icon('location')}</div><p class="hint">${latitude.toFixed(5)}, ${longitude.toFixed(5)}</p><form><label>位置名称<input name="label" aria-label="位置名称" value="当前位置" maxlength="120" required></label>${dialogActions('发送位置')}</form>`);formHandler(async data=>{await sendRich('location',{latitude,longitude,label:data.get('label')},target);featureDialog.close();notify('位置已发送');});}
function viewLocation(latitude,longitude,label){const lat=Number(latitude),lon=Number(longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;openDialog('位置',`<div class="location-preview map-tile">${icon('location')}</div><h3>${esc(label||'当前位置')}</h3><p class="hint">${lat.toFixed(5)}, ${lon.toFixed(5)}</p><a class="button map-link" href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}" target="_blank" rel="noopener noreferrer">打开地图</a>`);}
function contactCardDialog(){const target={ticket:sessionTicket(),conversationId:state.activeId,replyToId:state.replyTo?.id};if(!target.conversationId)return;const users=[state.user,...state.contacts.filter(u=>!u.blocked)];openDialog('发送好友名片',`<form><div class="friend-choices">${users.map(u=>`<label class="friend-choice"><input type="radio" name="contactId" value="${esc(u.id)}" required>${avatar(u)}<span><b>${esc(displayContact(u))}${u.id===state.user.id?'（我）':''}</b><small>@${esc(u.username)}</small></span></label>`).join('')}</div>${dialogActions('发送名片')}</form>`,true);formHandler(async data=>{await sendRich('contact',{contactId:data.get('contactId')},target);featureDialog.close();notify('名片已发送');});}
function recordVoiceDialog(target={ticket:sessionTicket(),conversationId:state.activeId,replyToId:state.replyTo?.id}){
  if(!target.conversationId)return;if(calls.isActive?.()){notify('请先结束当前通话');return;}if(state.pendingRich){notify('请先处理上一份未发送的附件');return;}if(!window.isSecureContext){notify('请在安全连接或手机应用中使用语音');return;}if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){notify('当前设备暂不支持录音，请使用手机应用或更新浏览器');return;}
  const stamp=openDialog('语音消息','<div class="voice-panel"></div>');voiceSession={...target,stamp,clientId:uid(),recording:false,starting:false,sending:false,blob:null,url:null,durationMs:0,chunks:[],stream:null,recorder:null,timer:null};renderVoicePanel();
}
function renderVoicePanel(){const v=voiceSession,box=featureDialog.querySelector('.voice-panel');if(!v||!box||v.stamp!==dialogEpoch)return;box.innerHTML=`<div class="record-orb ${v.recording?'recording':''}">${icon('mic')}</div><p class="record-time">${v.recording?Math.floor((performance.now()-v.startedAt)/1000):Math.round(v.durationMs/1000)} 秒</p><p class="hint">${v.recording?'录音中，最长 60 秒':v.blob?'听听这段语音，再发送给朋友。':'准备好后点按开始录音，最长 60 秒。'}</p>${v.blob?`<audio class="voice-preview" controls src="${esc(v.url)}"></audio><div class="dialog-actions"><button class="button secondary" data-action="voice-redo" ${v.sending?'disabled':''}>重新录制</button><button class="button" data-action="voice-send" ${v.sending?'disabled':''}>${v.sending?'正在发送…':'发送语音'}</button></div>`:`<button class="button full-width" data-action="${v.recording?'voice-stop':'voice-start'}" ${v.starting?'disabled':''}>${v.recording?'结束录音':v.starting?'正在打开麦克风…':'开始录音'}</button>`}`;}
async function beginVoiceRecording(){const v=voiceSession;if(!v||v.starting||v.recording)return;v.starting=true;renderVoicePanel();try{if(nativeTools.isNative){const permission=await nativeTools.requestPermission('microphone');const micPermission=permissionValue(permission?.microphone);if(micPermission==='unsupported')throw Error('这台设备没有可用的麦克风');if(micPermission!=='granted')throw Error('麦克风未获允许，可以在权限中心重新设置');}assertSession(v.ticket);if(calls.isActive?.())throw Error('请先结束当前通话');if(voiceSession!==v||v.stamp!==dialogEpoch)return;const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});if(voiceSession!==v||!sameSession(v.ticket)||v.stamp!==dialogEpoch||calls.isActive?.()){stream.getTracks().forEach(t=>t.stop());return;}v.stream=stream;const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(type=>MediaRecorder.isTypeSupported(type));const recorder=new MediaRecorder(stream,mime?{mimeType:mime}:{});v.recorder=recorder;v.chunks=[];recorder.addEventListener('dataavailable',e=>{if(e.data.size)v.chunks.push(e.data);});recorder.addEventListener('error',()=>{if(voiceSession===v){disposeVoice();notify('录音暂时失败，请重试');closeFeature(true);}});recorder.addEventListener('stop',()=>{stream.getTracks().forEach(t=>t.stop());clearInterval(v.timer);if(voiceSession!==v||!sameSession(v.ticket)||v.stamp!==dialogEpoch)return;v.recording=false;v.durationMs=Math.min(60000,Math.round(performance.now()-v.startedAt));const type=(recorder.mimeType||v.chunks[0]?.type||'audio/webm').split(';')[0];const blob=new Blob(v.chunks,{type});if(v.durationMs<1000||!blob.size||blob.size>5*1024*1024){v.blob=null;v.durationMs=0;notify('请录制 1 到 60 秒的语音');}else{v.blob=blob;v.url=URL.createObjectURL(blob);}renderVoicePanel();});recorder.start(250);v.startedAt=performance.now();v.recording=true;v.timer=setInterval(()=>{if(voiceSession!==v)return;const elapsed=performance.now()-v.startedAt;const label=featureDialog.querySelector('.record-time');if(label)label.textContent=Math.floor(elapsed/1000)+' 秒';if(elapsed>=60000)stopVoiceRecording();},250);}catch(error){if(voiceSession===v){v.stream?.getTracks().forEach(t=>t.stop());const tips={NotAllowedError:'麦克风未获允许，仍可继续文字聊天',NotFoundError:'这台设备没有可用的麦克风',NotReadableError:'麦克风暂时无法使用，请检查是否被其他应用占用',NotSupportedError:'当前设备不支持录音，请更新浏览器或使用手机应用',SecurityError:'请在安全连接或手机应用中使用录音',AbortError:'录音启动已取消'};notify(tips[error.name]||error.message||'暂时无法打开麦克风');}}finally{if(voiceSession===v){v.starting=false;renderVoicePanel();}}}
function stopVoiceRecording(){const v=voiceSession;if(!v)return;clearInterval(v.timer);if(v.recorder?.state==='recording'){v.recording=false;v.recorder.stop();}}
function disposeVoice(){const v=voiceSession;if(!v)return;voiceSession=null;for(const audio of featureDialog.querySelectorAll('.voice-preview')){audio.pause();audio.removeAttribute('src');audio.load();}clearInterval(v.timer);if(v.recorder?.state==='recording')v.recorder.stop();v.stream?.getTracks().forEach(t=>t.stop());if(v.url)URL.revokeObjectURL(v.url);}
async function sendVoice(){const v=voiceSession;if(!v?.blob||v.sending)return;v.sending=true;renderVoicePanel();try{assertSession(v.ticket);if(!v.mediaId){const {media}=await api('/api/media?purpose=voice',{method:'POST',headers:{'Content-Type':v.blob.type},body:v.blob});assertSession(v.ticket);v.mediaId=media.id;}if(voiceSession!==v||v.stamp!==dialogEpoch)return;await sendRich('voice',{mediaId:v.mediaId,durationMs:v.durationMs},{ticket:v.ticket,conversationId:v.conversationId,replyToId:v.replyToId,clientId:v.clientId});closeFeature(true);notify('语音已发送');}catch(error){if(sameSession(v.ticket))notify(error.message);}finally{if(voiceSession===v){v.sending=false;renderVoicePanel();}}}

function announcementMeta(item){const publisher=item.publisher?.displayName||item.publisher?.username||'管理员';return `${publisher} · ${day(item.publishedAt)} ${time(item.publishedAt)}`;}
function renderAnnouncementList(){
  const box=document.querySelector('#feature-scroll');
  if(!box||state.page!=='announcement')return;
  const items=Array.isArray(state.announcementItems)?state.announcementItems:[];
  const fresh=Number(state.announcementNewCount)||0;
  box.innerHTML=`<div class="announcement-center announcement-center-inline">
    <div class="announcement-inline-summary"><span>当前通知</span><span>${fresh?`未读 ${fresh} 条 · `:''}共 ${items.length} 条</span></div>
    ${items.length?`<div class="announcement-center-list">${items.map(item=>`<button type="button" class="announcement-center-item" data-action="open-announcement-detail" data-id="${esc(item.id)}" aria-label="${esc(`${item.isRead?'':'未读，'}${item.isCurrent?'当前公告，':''}${item.title}`)}">
      <span class="announcement-center-icon">${icon('megaphone')}</span>
      <span class="announcement-center-copy">
        <b>${item.isRead?'':'<span class="announcement-unread-dot" aria-hidden="true"></span>'}${esc(item.title)}</b>
        <small>${esc(announcementMeta(item))}</small>
      </span>
      ${item.isCurrent?'<span class="announcement-center-badge">当前</span>':''}
      <span class="announcement-center-arrow">${icon('arrow')}</span>
    </button>`).join('')}</div>`:'<div class="management-unavailable announcement-center-empty"><span>'+icon('megaphone')+'</span><h2>暂时没有企业公告</h2><p>企业发布的公告会出现在这里。</p></div>'}
  </div>`;
}
async function openAnnouncementPage(){
  closeFeature(true);
  featurePage('announcement','企业公告');
  state.announcementItems=[];state.announcementDetailId=null;
  const ticket=sessionTicket(),page=pageEpoch,box=document.querySelector('#feature-scroll');
  try{
    const result=await api('/api/announcements/notifications');
    if(!sameSession(ticket)||state.page!=='announcement'||page!==pageEpoch)return;
    state.announcementItems=Array.isArray(result.announcements)?result.announcements:[];
    state.announcementNewCount=Number(result.newCount)||0;
    renderAnnouncementList();
  }catch(error){
    if(!sameSession(ticket)||state.page!=='announcement'||page!==pageEpoch)return;
    if(box)box.innerHTML=`<div class="announcement-center announcement-center-inline"><div class="management-unavailable"><span>${icon('megaphone')}</span><h2>暂时无法读取企业公告</h2><p>${esc(error.message||'请稍后重试')}</p></div></div>`;
  }
}
function openAnnouncementDetail(id){
  const item=state.announcementItems.find(row=>row.id===id);
  if(!item||state.page!=='announcement')return;
  state.announcementDetailId=id;
  const box=document.querySelector('#feature-scroll');
  if(!box)return;
  box.innerHTML=`<button type="button" class="text-button announcement-back-list" data-action="open-announcement-list">${icon('back')}返回公告列表</button><article class="announcement-detail"><span class="eyebrow">企业公告</span><h2>${esc(item.title)}</h2><p class="announcement-meta">${esc(announcementMeta(item))}</p><p class="announcement-body">${esc(item.body)}</p><button type="button" class="text-button announcement-history-link" data-action="open-announcement-history">查看历史公告</button></article>`;
  markAnnouncementRead(item);
}
async function markAnnouncementRead(item){
  if(!item||item.isRead)return;
  const ticket=sessionTicket();
  try{
    const result=await api('/api/announcements/'+encodeURIComponent(item.id)+'/read',{method:'POST'});
    if(!sameSession(ticket))return;
    item.isRead=true;
    state.announcementNewCount=Number(result.newCount)||0;
    if(state.tab==='chats')renderList();
    if(state.page==='announcement'&&!state.announcementDetailId)renderAnnouncementList();
  }catch(error){
    if(sameSession(ticket))notify(error.message||'暂时无法标记公告已读');
  }
}
function showAnnouncementList(){state.announcementDetailId=null;renderAnnouncementList();}
function featurePage(name,title,actions=''){const fromManagement=state.tab==='manage'&&['moments','favorites'].includes(name);if(fromManagement){disposeEnterprise();document.querySelector('.app-shell')?.classList.add('management-feature');}dialogEpoch++;pageEpoch++;saveComposerDraft();state.activeId=null;state.messages=[];state.replyTo=null;state.page=name;const pane=document.querySelector('#chat-pane');pane.className='chat-pane feature-page';pane.innerHTML=`<header class="chat-top"><button class="icon-button management-feature-back" data-action="back" aria-label="${fromManagement?'返回管理':'返回'}">${icon('back')}${fromManagement?'<span>返回管理</span>':''}</button><div class="chat-heading"><h2>${esc(title)}</h2></div><div class="top-right">${actions}</div></header><div class="feature-scroll" id="feature-scroll"><p class="hint">正在加载…</p></div>`;document.querySelector('.app-shell')?.classList.add('chat-open');renderList();}
async function favoritesPage(){closeFeature(true);featurePage('favorites','我的收藏');const ticket=sessionTicket(),page=pageEpoch,{favorites}=await api('/api/favorites');assertSession(ticket);if(state.page!=='favorites'||page!==pageEpoch)return;state.favorites=favorites;renderFavorites();}
function renderFavorites(){const box=document.querySelector('#feature-scroll');if(!box||state.page!=='favorites')return;box.innerHTML=`<div class="page-intro"><span class="eyebrow">好好收藏</span><h2>把喜欢的，好好收着。</h2><p>收藏仅自己可见。</p></div><div class="favorite-list">${state.favorites.map(f=>{const m=f.message||f.messageSnapshot||{};return `<article class="saved-card"><div class="saved-heading">${avatar(m.sender||state.user,'small')}<span><b>${esc(m.sender?.displayName||'收藏消息')}</b><small>${day(f.createdAt)} ${time(f.createdAt)}</small></span><button class="icon-button" data-action="remove-favorite" data-id="${esc(f.id)}" aria-label="移除收藏">${icon('close')}</button></div><div class="saved-content">${messageBody(m)}</div>${state.conversations.some(c=>c.id===m.conversationId)?`<button class="text-button" data-action="open-chat" data-id="${esc(m.conversationId)}">打开原会话</button>`:''}</article>`;}).join('')||'<div class="empty-list"><b>还没有收藏</b>点按聊天消息旁的更多按钮，将文字、照片或文件收藏起来。</div>'}</div>`;hydrateMedia(box);}
async function loadMoments(append=false){
  const ticket=sessionTicket();if(state.page!=='moments')featurePage('moments','朋友圈',`<button class="icon-button" data-action="compose-moment" aria-label="发布朋友圈">${icon('camera')}</button>`);
  const page=pageEpoch,request=++momentRequest,before=append?state.moments.at(-1)?.seq:null;
  const {posts,hasMore}=await api('/api/moments'+(before?'?before='+before:''));assertSession(ticket);
  if(state.page!=='moments'||page!==pageEpoch||request!==momentRequest)return;
  state.moments=append?[...state.moments,...posts.filter(post=>!state.moments.some(old=>old.id===post.id))]:posts;state.hasMoreMoments=hasMore;state.momentsDirty=false;renderMoments();
}
function renderMoments(){const box=document.querySelector('#feature-scroll');if(!box||state.page!=='moments')return;const scroll=box.scrollTop;box.innerHTML=`<div class="moments-cover"><span class="eyebrow">日常与朋友</span><h2>朋友的日常</h2><p>分享给彼此熟悉的人。</p>${avatar(state.user,'big')}</div>${state.momentsDirty?'<button class="moment-refresh" data-action="refresh-moments">有新的动态，点此刷新</button>':''}<div class="moment-feed">${state.moments.map(p=>`<article class="moment-post" data-post-id="${esc(p.id)}"><button class="moment-avatar" data-action="contact-details" data-id="${esc(p.user.id)}">${avatar(p.user)}</button><div class="moment-content"><b class="moment-author">${esc(displayContact(p.user))}</b>${p.body?`<p class="moment-body">${esc(p.body)}</p>`:''}${p.media?.length?`<div class="moment-photos count-${p.media.length}">${p.media.map(m=>`<button data-action="view-photo" data-id="${esc(m.id)}" aria-label="查看朋友圈照片"><img data-media="${esc(m.id)}" alt="朋友圈照片" hidden></button>`).join('')}</div>`:''}<div class="moment-meta"><small>${day(p.createdAt)} ${time(p.createdAt)}</small>${p.user.id===state.user.id?`<button class="text-button danger-text" data-action="delete-moment" data-id="${esc(p.id)}">删除</button>`:''}<button class="moment-like ${p.likedByMe?'liked':''}" data-action="like-moment" data-id="${esc(p.id)}" aria-label="${p.likedByMe?'取消点赞':'点赞'}">${icon('heart')}<span>${p.likeCount||''}</span></button><button class="icon-button" data-action="comment-moment" data-id="${esc(p.id)}" aria-label="评论">${icon('chat')}</button></div>${p.likes?.length||p.comments?.length?`<div class="moment-reactions">${p.likes?.length?`<p class="moment-likes">${icon('heart')}${esc(p.likes.map(u=>displayContact(u)).join('、'))}</p>`:''}${(p.comments||[]).map(c=>`<div class="moment-comment"><span><b>${esc(displayContact(c.user))}：</b>${esc(c.body)}</span>${c.user.id===state.user.id||p.user.id===state.user.id?`<button class="comment-delete" data-action="delete-comment" data-id="${esc(c.id)}" data-post="${esc(p.id)}" aria-label="删除评论">×</button>`:''}</div>`).join('')}</div>`:''}</div></article>`).join('')||'<div class="empty-list"><b>记录第一个日常</b>你的动态会分享给当前好友。</div>'}</div>${state.hasMoreMoments?'<button class="load-older" data-action="older-moments">查看更多动态</button>':''}`;hydrateMedia(box);box.scrollTop=scroll;}
function updateMoment(post){if(!post)return;const index=state.moments.findIndex(p=>p.id===post.id);if(index>=0)state.moments[index]=post;else state.moments.unshift(post);renderMoments();}
function momentComposer(){const stamp=openDialog('分享此刻',`<form id="moment-form"><label>这一刻，想说点什么？<textarea name="body" aria-label="朋友圈内容" maxlength="2000" rows="5" placeholder="分享你的日常…"></textarea></label><input type="hidden" name="mediaIds" value=""><div id="moment-draft-photos" class="moment-draft-photos"></div><button type="button" class="button secondary full-width" data-action="moment-add-photos">${icon('photo')} 添加照片</button><p class="hint">最多 9 张照片，仅自己和当前好友可见。</p>${dialogActions('发布')}</form>`,true);state.momentDraft={stamp,media:[]};formHandler(async data=>{if(momentUpload)throw Error('照片正在上传，请稍候');const body=String(data.get('body')||'').trim(),mediaIds=state.momentDraft?.media.map(m=>m.id)||[];if(!body&&!mediaIds.length)throw Error('写点文字，或选择一张照片');const {post:created}=await post('/api/moments',{body,mediaIds});featureDialog.close();state.momentDraft=null;if(state.page!=='moments')featurePage('moments','朋友圈',`<button class="icon-button" data-action="compose-moment" aria-label="发布朋友圈">${icon('camera')}</button>`);if(created)updateMoment(created);else await loadMoments();notify('已发布到朋友圈');});}
function renderMomentDraft(){const draft=state.momentDraft,box=featureDialog.querySelector('#moment-draft-photos');if(!draft||!box||draft.stamp!==dialogEpoch)return;box.innerHTML=draft.media.map(m=>`<div><img data-media="${esc(m.id)}" alt="待发布照片" hidden><button type="button" data-action="moment-remove-photo" data-id="${esc(m.id)}" aria-label="移除这张照片">×</button></div>`).join('');featureDialog.querySelector('[name=mediaIds]').value=draft.media.map(m=>m.id).join(',');hydrateMedia(box);}
const momentInput=document.createElement('input');momentInput.type='file';momentInput.accept='image/jpeg,image/png,image/webp';momentInput.multiple=true;momentInput.hidden=true;document.body.append(momentInput);let momentTarget=null;
function pickMomentPhotos(){if(momentUpload||state.uploading){notify('照片正在上传，请稍候');return;}if(!state.momentDraft||state.momentDraft.media.length>=9){notify('最多可以选择 9 张照片');return;}momentTarget={ticket:sessionTicket(),stamp:dialogEpoch,draft:state.momentDraft};momentInput.value='';momentInput.click();}
momentInput.addEventListener('change',async()=>{const target=momentTarget,files=[...momentInput.files||[]];if(!target||!sameSession(target.ticket)||target.stamp!==dialogEpoch||!files.length)return;if(files.length+target.draft.media.length>9){notify('最多可以选择 9 张照片');return;}momentUpload=true;state.uploading=true;const submit=featureDialog.querySelector('[type=submit]');if(submit)submit.disabled=true;try{for(let i=0;i<files.length;i++){assertSession(target.ticket);if(target.stamp!==dialogEpoch||state.momentDraft!==target.draft)return;notify(`正在上传第 ${i+1} 张照片…`);const blob=await compressPhoto(files[i]);assertSession(target.ticket);const {media}=await api('/api/media?purpose=moment',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob});assertSession(target.ticket);if(target.stamp!==dialogEpoch||state.momentDraft!==target.draft)return;target.draft.media.push(media);renderMomentDraft();}notify('照片已准备好');}catch(error){if(sameSession(target.ticket))notify(error.message);}finally{if(momentTarget===target){momentUpload=false;if(sameSession(target.ticket))state.uploading=false;}if(submit?.isConnected)submit.disabled=false;}});
function commentMoment(id){openDialog('写评论',`<form><label>评论<textarea name="body" aria-label="评论内容" maxlength="300" rows="3" placeholder="和朋友说点什么…" required></textarea></label>${dialogActions('发送评论')}</form>`);formHandler(async data=>{const {comment}=await post('/api/moments/'+id+'/comments',{body:String(data.get('body')).trim()});const item=state.moments.find(p=>p.id===id);if(item&&comment)item.comments=[...(item.comments||[]),comment];featureDialog.close();renderMoments();notify('评论已发送');});}

function syncDndReminderControls(){
  if(featureDialog.dataset.section!=='reminders')return;
  const dnd=!!state.user?.dnd,settings=reminderTools.readSettings(state.user.id);
  featureDialog.querySelectorAll('[data-reminder]').forEach(input=>{input.disabled=dnd;input.checked=dnd?false:!!settings[input.dataset.reminder];});
  const test=featureDialog.querySelector('[data-action="test-reminder"]');if(test)test.disabled=dnd;
  const note=featureDialog.querySelector('#dnd-reminder-hint');if(note)note.textContent=dnd?'勿扰模式已开启，以下三项已暂停并锁定；关闭勿扰后恢复原设置。':'有新消息时提醒你；正在阅读的会话、自己发送的消息和免打扰会话不打扰。以下三项只影响当前设备；勿扰模式开启时会暂停并锁定，关闭后恢复原设置。';
  const toggle=featureDialog.querySelector('#dnd-toggle');if(toggle)toggle.checked=dnd;
}
async function reminderSettingsDialog(){
  const ticket=sessionTicket(),stamp=dialogEpoch,permissions=await permissionStates();assertSession(ticket);if(stamp!==dialogEpoch)return;
  if(nativeTools.isNative)state.notificationsEnabled=permissions.notificationsActive===true;
  const settings=reminderTools.readSettings(state.user.id),allowed=permissionValue(permissions.notifications)==='granted';
  const dnd=!!state.user?.dnd;
  openDialog('消息提醒',`<label class="toggle-row dnd-setting"><span><b>勿扰模式</b><small>开启后，好友会在消息和联系人列表看到“勿扰”标识；消息提醒会静音，下面三项应用内提醒会暂停并锁定，来电仍会响铃。</small></span><input type="checkbox" id="dnd-toggle" ${state.user.dnd?'checked':''} aria-label="勿扰模式"></label><p class="hint">勿扰状态保存在账号中，会同步到其他设备；关闭后好友端标识消失，应用内提醒恢复原设置。</p><h3 class="setting-title">应用内提醒</h3><p class="hint" id="dnd-reminder-hint">有新消息时提醒你；正在阅读的会话、自己发送的消息和免打扰会话不打扰。以下三项只影响当前设备；勿扰模式开启时会暂停并锁定，关闭后恢复原设置。</p><div class="reminder-options">${[['banner','应用内横幅','点按横幅可进入对应聊天'],['sound','应用内提示音','遵循手机音量与勿扰设置'],['vibration','应用内振动','需设备支持振动']].map(([key,label,help])=>`<label class="toggle-row"><span><b>${label}</b><small>${help}</small></span><input type="checkbox" name="reminder-${key}" data-reminder="${key}" ${!dnd&&settings[key]?'checked':''} ${dnd?'disabled':''} aria-label="${label}"></label>`).join('')}</div><button class="button secondary full-width" data-action="test-reminder" ${dnd?'disabled':''}>试一下提醒</button><h3 class="setting-title">${nativeTools.isNative?'安卓后台通知':'网页通知'}</h3><p class="hint">通知权限：${allowed?'已允许':'尚未允许'} · ${state.notificationsEnabled?'提醒已开启':'提醒未开启'}</p><button class="button full-width" data-action="toggle-notifications" data-value="${state.notificationsEnabled?'false':'true'}">${state.notificationsEnabled?'关闭后台消息提醒':nativeTools.isNative?'开启后台消息提醒':'开启网页消息提醒'}</button>${nativeTools.isNative?`<button class="text-button reminder-system" data-action="system-settings">系统通知设置</button><p class="hint background-limit-note">开启后可在后台接收系统通知，后台提示音与振动由系统通知设置控制。每次最长 5 小时；Android 15 每 24 小时后台同步累计最多 6 小时，系统停止后需重新开启，省电和强行停止会影响提醒。</p>`:'<p class="hint">网页通知需要保持页面打开，关闭浏览器后无法提醒。</p>'}`);
  featureDialog.dataset.section='reminders';
  syncDndReminderControls();
  featureDialog.querySelector('#dnd-toggle').addEventListener('change',async event=>{
    const input=event.currentTarget;if(!sameSession(ticket))return;input.disabled=true;
    try{const result=await post('/api/settings/dnd',{enabled:input.checked});assertSession(ticket);state.user={...state.user,dnd:!!result.enabled,dndUpdatedAt:result.updatedAt||null};saveSession({token:state.token,user:state.user});if(result.enabled)clearMessageNotice();syncDndReminderControls();notify(result.enabled?'已开启勿扰，好友会看到勿扰标识':'已关闭勿扰模式');}
    catch(error){if(input.isConnected)input.checked=!input.checked;if(sameSession(ticket))notify(error.message);}
    finally{if(input.isConnected)input.disabled=false;}
  });
  featureDialog.querySelectorAll('[data-reminder]').forEach(input=>input.addEventListener('change',()=>{if(!sameSession(ticket)||state.user?.dnd)return;const next=reminderTools.readSettings(state.user.id);next[input.dataset.reminder]=input.checked;try{reminderTools.writeSettings(state.user.id,next);}catch{input.checked=!input.checked;notify('设置未能保存，请重试');}}));
}
function permissionValue(value){const v=value?.status??value?.state??value?.granted??value;if(v===true||['granted','authorized','allowed'].includes(v))return 'granted';if(v===false||['denied','blocked','restricted','never_ask_again'].includes(v))return 'denied';if(['unsupported','unavailable'].includes(v))return 'unsupported';return 'prompt';}
async function permissionStates(){if(nativeTools.isNative)return await nativeTools.getPermissionState();const result={camera:'prompt',microphone:'prompt',location:'prompt',notifications:window.Notification?Notification.permission:'unsupported'};for(const name of ['camera','microphone','geolocation']){try{result[name==='geolocation'?'location':name]=(await navigator.permissions.query({name})).state;}catch{}}return result;}
async function permissionsDialog(){const ticket=sessionTicket(),stamp=dialogEpoch,permissions=await permissionStates();assertSession(ticket);if(stamp!==dialogEpoch)return;if(nativeTools.isNative&&typeof permissions.notificationsActive==='boolean')state.notificationsEnabled=permissions.notificationsActive;const labels={camera:['相机','拍照、扫一扫和视频通话'],microphone:['麦克风','语音消息与语音通话'],location:['定位','分享当前位置'],notifications:['通知','接收新消息提醒']};openDialog('权限与消息提醒',`<p class="hint">在使用对应功能时才申请权限，拒绝后仍可文字聊天。</p><div class="permission-list">${Object.entries(labels).map(([name,[label,help]])=>{const status=permissionValue(permissions?.[name]);return `<div class="permission-row"><div><b>${label}</b><small>${help}</small></div><span class="permission-status ${status}">${{granted:'已允许',denied:'未允许',prompt:'尚未设置',unsupported:'不支持'}[status]}</span>${status!=='granted'&&status!=='unsupported'?`<button class="text-button" data-action="request-permission" data-name="${name}">允许</button>`:''}</div>`;}).join('')}</div><p class="hint">照片、文件与手机联系人会在你选择时读取。</p>${nativeTools.isNative?`<button class="button secondary full-width" data-action="system-settings">打开系统设置</button><button class="button full-width" data-action="toggle-notifications" data-value="${state.notificationsEnabled?'false':'true'}">${state.notificationsEnabled?'关闭后台消息提醒':'开启后台消息提醒'}</button><p class="hint background-limit-note">后台提醒有运行时限。Android 15 的后台同步（dataSync）每 24 小时累计最多 6 小时；小紫在 每次最长运行 5 小时，系统停止后需回到这里手动重新开启。省电或强行停止也会影响提醒。</p>`:`<button class="button secondary full-width" data-action="request-permission" data-name="notifications" ${!window.Notification?'disabled':''}>开启网页消息提醒</button><p class="hint">网页保持打开时可以显示提醒。</p>`}`);featureDialog.dataset.section='permissions';}
async function requestCapability(name){const ticket=sessionTicket(),stamp=dialogEpoch;if(!['camera','microphone','notifications','location'].includes(name))return;if(name==='notifications'){try{await setNotifications(true);}finally{if(sameSession(ticket)&&sameDialog(stamp))await permissionsDialog().catch(()=>{});}return;}if(nativeTools.isNative){await nativeTools.requestPermission(name);}else if(name==='camera'||name==='microphone'){if(!navigator.mediaDevices?.getUserMedia)throw Error('当前设备不支持这项能力');try{const stream=await navigator.mediaDevices.getUserMedia({audio:name==='microphone',video:name==='camera'});stream.getTracks().forEach(t=>t.stop());}catch{throw Error('权限未获允许，可在浏览器的站点设置中修改');}}else await new Promise((resolve,reject)=>navigator.geolocation?navigator.geolocation.getCurrentPosition(resolve,()=>reject(Error('定位未获允许或暂时无法取得')),{timeout:15000}):reject(Error('当前设备不支持定位')));assertSession(ticket);if(sameDialog(stamp))await permissionsDialog();}
async function syncNotificationState(){const ticket=sessionTicket();if(!nativeTools.isNative)return null;const permissions=await nativeTools.getPermissionState();assertSession(ticket);state.notificationsEnabled=permissions.notificationsActive===true;localStorage.setItem('ichat.notifications.'+state.user.id,state.notificationsEnabled?'1':'0');return permissions;}
async function setNotifications(enabled){
  const ticket=sessionTicket();if(nativeTools.isNative){
    if(enabled){const permission=await nativeTools.requestPermission('notifications');assertSession(ticket);if(permissionValue(permission?.notifications)!=='granted')throw Error('通知未获允许，请在系统设置中开启');const started=await nativeTools.startNotifications({base:apiBase,token:ticket.token});assertSession(ticket);if(started?.notificationsActive!==true)throw Error('后台提醒尚未开启，请在应用前台重试');}
    else await nativeTools.stopNotifications();
  }else{if(!window.Notification)throw Error('当前浏览器不支持消息提醒');if(enabled&&await Notification.requestPermission()!=='granted')throw Error('通知未获允许，仍可正常聊天');}
  assertSession(ticket);state.notificationsEnabled=enabled;localStorage.setItem('ichat.notifications.'+state.user.id,enabled?'1':'0');notify(enabled?(nativeTools.isNative?'后台提醒已开启，每次最长 5 小时':'网页消息提醒已开启'):'消息提醒已关闭');
}
function showBrowserNotification(data){if(nativeTools.isNative||state.user?.dnd||!state.notificationsEnabled||!window.Notification||Notification.permission!=='granted'||document.visibilityState==='visible'||data.conversation?.muted||data.message?.senderId===state.user?.id)return;try{const ticket=sessionTicket(),n=new Notification(chatTitle(data.conversation),{body:messageSummary(data.message),tag:data.conversation.id});n.onclick=()=>{window.focus();if(sameSession(ticket))openConversation(data.conversation.id);n.close();};}catch{}}
async function devicesDialog(){const ticket=sessionTicket(),stamp=dialogEpoch,{sessions}=await api('/api/sessions');assertSession(ticket);if(stamp!==dialogEpoch)return;openDialog('登录设备',`<p class="hint">当前同一账号仅允许一台设备在线；新设备登录会使本设备退出。</p><div class="device-list">${sessions.map(s=>`<div class="device-row">${icon('device')}<span><b>${esc(s.label||'小紫在 设备')}</b><small>${s.current?'当前设备 · ':''}最近使用 ${day(s.lastSeenAt||s.createdAt)} ${time(s.lastSeenAt||s.createdAt)}</small></span>${s.current?'<span class="pill">本机</span>':`<button class="text-button danger-text" data-action="revoke-device" data-id="${esc(s.id)}" data-name="${esc(s.label||'这台设备')}">退出</button>`}</div>`).join('')}</div>`);}
async function pickPhoneContact(){const ticket=sessionTicket(),stamp=dialogEpoch;let result;if(nativeTools.isNative)result=await nativeTools.pickContact();else if(navigator.contacts?.select){const selected=await navigator.contacts.select(['name','tel'],{multiple:false});result={name:selected[0]?.name?.[0],phone:selected[0]?.tel?.[0]};}else throw Error('请在手机应用中选择联系人，或手动输入手机号');assertSession(ticket);if(stamp!==dialogEpoch)return;const phone=result?.phone||result?.tel?.[0]||result?.phoneNumber;if(!phone)return;addFriendDialog(String(phone).replace(/[\s()-]/g,''));}
document.addEventListener('click',async event=>{
  const target=event.target.closest('[data-action]');if(!target||target.disabled)return;event.preventDefault();const action=target.dataset.action;
  try{
    if(action==='auth-mode'){state.authMode=target.dataset.mode;renderLogin();}
    else if(action==='connection')showConnection();
    else if(action==='demo'){saveSession(await post('/api/demo/login',{username:target.dataset.identity,deviceName:deviceLabel()}));await startSession();}
    else if(action==='nav'){if(!closeFeature())return;dialogEpoch++;pageEpoch++;saveComposerDraft();state.tab=target.dataset.tab;state.query='';state.page=null;state.activeId=null;state.messages=[];state.replyTo=null;document.querySelector('.app-shell')?.classList.remove('chat-open');if(state.tab==='contacts')await relationships();renderSidebar();renderEmpty();if(state.tab==='chats')loadAnnouncement();}
    else if(action==='open-announcement'){await openAnnouncementPage();}
    else if(action==='announcement-actions'){announcementActions();}
    else if(action==='open-announcement-detail'){openAnnouncementDetail(target.dataset.id);}
    else if(action==='open-announcement-list'){showAnnouncementList();}
    else if(action==='dismiss-announcement'){
      target.disabled=true;const ticket=sessionTicket();
      try{
        const result=await api('/api/announcements/dismiss',{method:'POST'});
        if(!sameSession(ticket))return;
        state.announcement=null;
        state.announcementNewCount=Number(result.newCount)||0;
        if(featureDialog.open)featureDialog.close();
        if(state.page==='announcement'){state.announcementItems=[];backToList();}
        else if(state.tab==='chats')renderList();
      }catch(error){if(sameSession(ticket))notify(error.message||'暂时无法清空公告通知');}
      finally{if(target.isConnected)target.disabled=false;}
    }
    else if(action==='open-announcement-history'){openAnnouncementHistoryFromAnywhere();}
    else if(action==='open-chat'){if(!closeFeature())return;await openConversation(target.dataset.id);}
    else if(action==='open-contact'){if(!closeFeature())return;await openContact(target.dataset.id);}
    else if(action==='back')handleBack();
    else if(action==='new-menu')newMenu();
    else if(action==='add-friend')addFriendDialog();
    else if(action==='request-by-account')addFriendDialog(target.dataset.username);
    else if(action==='phone-contact')await pickPhoneContact();
    else if(action==='friend-requests')await requestsDialog();
    else if(action==='respond-friend'){const stamp=dialogEpoch;target.disabled=true;await post('/api/friend-requests/'+target.dataset.id+'/respond',{action:target.dataset.answer});if(sameDialog(stamp))await requestsDialog();notify(target.dataset.answer==='accept'?'已成为好友':'已拒绝申请');}
    else if(action==='create-group')await createGroupDialog();
    else if(action==='group-info')await groupInfo();
    else if(action==='invite-members')await inviteDialog(target.dataset.group);
    else if(action==='edit-group')await editGroupDialog(target.dataset.group);
    else if(action==='group-alias')await groupAliasDialog(target.dataset.group);
    else if(action==='group-admin'){const stamp=dialogEpoch;target.disabled=true;await post('/api/groups/'+target.dataset.group+'/admin',{userId:target.dataset.id,enabled:target.dataset.enabled==='true'});await refreshConversations();if(sameDialog(stamp))await groupInfo(target.dataset.group);notify('管理员设置已更新');}
    else if(action==='group-transfer'){const group=target.dataset.group,id=target.dataset.id;confirmDialog('转让群主','确认把群主身份转让给 '+target.dataset.name+'？转让后你将成为普通成员。',async()=>{await post('/api/groups/'+group+'/transfer',{userId:id});await refreshConversations();notify('群主已转让');});}
    else if(action==='dissolve-group'){const id=target.dataset.group;confirmDialog('解散群聊','解散后，所有成员将无法继续访问这个群聊。确认解散？',async()=>{await post('/api/groups/'+id+'/dissolve');await refreshConversations();notify('群聊已解散');});}
    else if(action==='remove-member'){const group=target.dataset.group,id=target.dataset.id;confirmDialog('移出群成员','确认将 '+target.dataset.name+' 移出群聊？',async()=>{await post('/api/groups/'+group+'/remove',{userId:id});await refreshConversations();notify('成员已移出');});}
    else if(action==='leave-group'){const id=target.dataset.group;confirmDialog('退出群聊','退出后将不能继续读取本群消息；群主退出时会把群主身份转交给其他成员。',async()=>{await post('/api/groups/'+id+'/leave');await refreshConversations();notify('已退出群聊');});}
    else if(action==='contact-info')await contactInfo();
    else if(action==='contact-details')await contactDetails(target.dataset.id);
    else if(action==='edit-remark')await remarkDialog(target.dataset.id);
    else if(action==='contact-setting'){const id=target.dataset.id,key=target.dataset.key,value=target.dataset.value==='true';if(key==='blocked'&&value)confirmDialog('加入黑名单','加入后，双方将无法发起新的私聊和通话。',()=>contactSetting(id,key,value));else await contactSetting(id,key,value);}
    else if(action==='blocked-list')await blockedList();
    else if(action==='unblock-contact'){const stamp=dialogEpoch;target.disabled=true;await post('/api/contacts/'+target.dataset.id+'/settings',{blocked:false});await relationships();if(sameDialog(stamp))await blockedList();notify('已移出黑名单');}
    else if(action==='remove-friend'){const id=target.dataset.id;confirmDialog('删除好友','确认删除 '+target.dataset.name+'？以后需要重新通过好友申请才能聊天。',async()=>{await post('/api/friends/'+id+'/remove');await Promise.all([relationships(),refreshConversations()]);notify('好友已删除');});}
    else if(action==='edit-profile')profileDialog();
    else if(action==='change-password')passwordDialog();
    else if(action==='avatar-photo')pickPhoto('avatar');
    else if(action==='group-avatar')pickPhoto('group',null,target.dataset.group);
    else if(action==='send-photo'){closeFeature(true);pickPhoto('message',state.activeId);}
    else if(action==='send-camera'){closeFeature(true);pickPhoto('message',state.activeId,null,true);}
    else if(action==='retry-photo')await sendPendingPhoto();
    else if(action==='view-photo')await viewPhoto(target.dataset.id);
    else if(action==='close-modal')closeFeature();
    else if(action==='close-image')imageDialog.close();
    else if(action==='chat-menu')chatMenu();
    else if(action==='chat-settings')await chatSettings(target.dataset.id);
    else if(action==='clear-history'){const id=target.dataset.id;confirmDialog('清空我的聊天记录','只清空自己在这段会话中看到的记录，其他成员的记录会保留。确认继续？',async()=>{await post('/api/conversations/'+id+'/clear');if(state.activeId===id){state.messages=[];state.hasMore=false;state.historyJump=false;state.replyTo=null;renderMessages();renderReplyComposer();saveComposerDraft();}await refreshConversations();notify('我的聊天记录已清空');});}
    else if(action==='chat-search')chatSearch(target.dataset.id);
    else if(action==='search-result')await jumpToMessage(target.dataset.id,target.dataset.conversation);
    else if(action==='jump-reply')await jumpToMessage(target.dataset.id);
    else if(action==='latest')await latestMessages();
    else if(action==='message-actions')messageActions(target.dataset.id);
    else if(action==='remind-message')remindMessage(target.dataset.id);
    else if(action==='reply-message'){const m=sourceMessage(target.dataset.id);if(m){state.replyTo=m;saveComposerDraft();renderReplyComposer();closeFeature(true);document.querySelector('#message-input')?.focus();}}
    else if(action==='cancel-reply'){state.replyTo=null;saveComposerDraft();renderReplyComposer();}
    else if(action==='forward-message')forwardDialog(target.dataset.id);
    else if(action==='favorite-message'){const stamp=dialogEpoch;target.disabled=true;await post('/api/favorites',{messageId:target.dataset.id});if(sameDialog(stamp))closeFeature(true);notify('已加入我的收藏');}
    else if(action==='recall-message'){const stamp=dialogEpoch;target.disabled=true;const {message}=await post('/api/messages/'+target.dataset.id+'/recall');if(message&&state.activeId===message.conversationId){mergeMessages([message]);renderMessages(false);}if(sameDialog(stamp))closeFeature(true);await refreshConversations();notify('消息已撤回');}
    else if(action==='hide-message'){const stamp=dialogEpoch;target.disabled=true;const id=target.dataset.id;await post('/api/messages/'+id+'/hide');state.messages=state.messages.filter(m=>m.id!==id);renderMessages(false);if(sameDialog(stamp))closeFeature(true);await refreshConversations();notify('已从我的记录隐藏');}
    else if(action==='attachment-menu')attachmentMenu();
    else if(action==='send-file'){closeFeature(true);pickFile();}
    else if(action==='download-file'){target.disabled=true;await downloadFile(target.dataset.id,target.dataset.name);}
    else if(action==='send-location')await sendLocation();
    else if(action==='view-location')viewLocation(target.dataset.lat,target.dataset.lon,target.dataset.label);
    else if(action==='send-contact')contactCardDialog();
    else if(action==='record-voice')recordVoiceDialog();
    else if(action==='voice-start')await beginVoiceRecording();
    else if(action==='voice-stop')stopVoiceRecording();
    else if(action==='voice-send')await sendVoice();
    else if(action==='voice-redo'){const targetVoice=voiceSession;if(targetVoice){const {ticket,conversationId,replyToId}=targetVoice;disposeVoice();recordVoiceDialog({ticket,conversationId,replyToId});}}
    else if(action==='retry-attachment'){target.disabled=true;await sendPendingRich();}
    else if(action==='cancel-attachment'){state.pendingRich=null;const row=document.querySelector('.attachment-retry');if(row)row.hidden=true;}
    else if(action==='call-audio'||action==='call-video'){const c=active();if(c&&!isGroup(c)){closeFeature(true);await calls.start(c.partner,action==='call-video'?'video':'audio');}}
    else if(action==='favorites')await favoritesPage();
    else if(action==='remove-favorite'){target.disabled=true;await post('/api/favorites/'+target.dataset.id+'/remove');state.favorites=state.favorites.filter(f=>f.id!==target.dataset.id);renderFavorites();notify('收藏已移除');}
    else if(action==='moments'){closeFeature(true);await loadMoments();}
    else if(action==='refresh-moments')await loadMoments();
    else if(action==='older-moments'){target.disabled=true;await loadMoments(true);}
    else if(action==='compose-moment')momentComposer();
    else if(action==='moment-add-photos')pickMomentPhotos();
    else if(action==='moment-remove-photo'){if(momentUpload){notify('照片正在上传，请稍候');return;}if(state.momentDraft){state.momentDraft.media=state.momentDraft.media.filter(m=>m.id!==target.dataset.id);renderMomentDraft();}}
    else if(action==='like-moment'){target.disabled=true;const current=state.moments.find(p=>p.id===target.dataset.id);if(current){const {post:changed}=await post('/api/moments/'+current.id+'/like',{liked:!current.likedByMe});updateMoment(changed);}}
    else if(action==='comment-moment')commentMoment(target.dataset.id);
    else if(action==='delete-moment'){const id=target.dataset.id;confirmDialog('删除朋友圈','确认删除这条动态及其评论和点赞？',async()=>{await post('/api/moments/'+id+'/remove');state.moments=state.moments.filter(p=>p.id!==id);renderMoments();notify('动态已删除');});}
    else if(action==='delete-comment'){const id=target.dataset.id,postId=target.dataset.post;confirmDialog('删除评论','确认删除这条评论？',async()=>{await post('/api/moment-comments/'+id+'/remove');const p=state.moments.find(p=>p.id===postId);if(p)p.comments=p.comments.filter(c=>c.id!==id);renderMoments();notify('评论已删除');});}
    else if(action==='my-code')showMyCode(state.user,{notify});
    else if(action==='scan-code'){const ticket=sessionTicket();await scanCode({notify,onUser:username=>{if(sameSession(ticket))addFriendDialog(username);}});}
    else if(action==='devices')await devicesDialog();
    else if(action==='revoke-device'){const id=target.dataset.id;confirmDialog('退出其他设备','确认退出 '+target.dataset.name+' 的登录状态？',async()=>{await post('/api/sessions/'+id+'/revoke');notify('已退出这台设备');});}
    else if(action==='permissions')await permissionsDialog();
    else if(action==='reminder-settings')await reminderSettingsDialog();
    else if(action==='test-reminder'){if(state.user?.dnd){notify('勿扰模式中，应用内提醒已暂停');return;}await reminderTools.play(reminderTools.readSettings(state.user.id),{test:true});notify('已试播提醒；提示音受系统音量和勿扰设置影响');}
    else if(action==='request-permission')await requestCapability(target.dataset.name);
    else if(action==='system-settings')await nativeTools.openSystemSettings();
    else if(action==='toggle-notifications'){const stamp=dialogEpoch,section=featureDialog.dataset.section;target.disabled=true;await setNotifications(target.dataset.value==='true');if(sameDialog(stamp))await(section==='reminders'?reminderSettingsDialog():permissionsDialog());}
    else if(action==='logout'){if(!closeFeature())return;target.disabled=true;await nativeTools.unregisterPush().catch(()=>{});const revoke=post('/api/logout');logoutLocally();revoke.catch(()=>{});}
    else if(action==='older')await loadOlder();
    else if(action==='emoji'){const picker=document.querySelector('#emoji-picker');picker.hidden=!picker.hidden;picker.innerHTML=picker.hidden?'':['😊','🙌','✨','👍','☕','💚'].map(e=>`<button type="button" data-action="insert-emoji" data-emoji="${e}" aria-label="表情${e}">${e}</button>`).join('');}
    else if(action==='insert-emoji'){const input=document.querySelector('#message-input');if(input.value.length<1998)input.value+=target.dataset.emoji;saveComposerDraft();input.focus();}
  }catch(error){notify(error.message||'操作暂时失败，请重试');}finally{if(target.isConnected)target.disabled=false;}
});
document.querySelector('#cancel-connection').addEventListener('click',()=>document.querySelector('#connection-dialog').close());
document.querySelector('#connection-form').addEventListener('submit',async e=>{e.preventDefault();try{const url=new URL(document.querySelector('#server-url').value.trim());if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('请填写完整服务器地址，不包含用户名、密码或路径');const response=await fetchWithin(url.origin+'/api/health',{},10000),health=await response.json();if(!response.ok||health.app!=='iChat')throw Error('这个地址不是可用的小紫在服务器');localStorage.setItem('ichat.server',url.origin);localStorage.removeItem(sessionKey);state.socket?.close();location.reload();}catch(error){document.querySelector('#connection-error').textContent=error.message;}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible'&&voiceSession?.recording)stopVoiceRecording();if(document.visibilityState==='visible'){if(state.sessionWarningPending)showSessionWarning();if(state.token){if(nativeTools.isNative)syncNotificationState().catch(()=>{});syncSession().catch(()=>{});if(state.activeId)markRead(state.activeId);}}});
async function init(){/* 防闪屏：不在启动第一帧渲染登录页；用与原启动屏一致的遮罩盖住会话恢复与初始页面跳转，目标页就绪后一次性撤掉 */const firstBoot=document.querySelector('#app .boot');const mask=document.createElement('div');mask.className='boot';mask.style.cssText='position:fixed;inset:0;z-index:10000;height:100dvh;background:#f5f0f8;margin:0';if(firstBoot)mask.innerHTML=firstBoot.innerHTML;else mask.innerHTML='<span class="brand-mark">紫</span><p>小紫在，好友就在</p>';document.body.appendChild(mask);const dropMask=()=>{if(mask.isConnected)mask.remove();};const finish=()=>{dropMask();if(!document.querySelector('#app .app-shell, #app .auth-page'))renderLogin();};try{try{const saved=JSON.parse(localStorage.getItem(sessionKey)||'null');if(saved?.token&&saved?.user){saveSession(saved);}}catch{localStorage.removeItem(sessionKey);}try{state.demo=(await api('/api/health')).demo;}catch{}if(state.token){try{state.user=(await api('/api/me')).user;await startSession();finish();return;}catch(error){if(error.status!==401)notify(error.message);}}if(demoIdentity&&state.demo){try{saveSession(await post('/api/demo/login',{username:demoIdentity}));await startSession();finish();return;}catch(error){notify(error.message||'演示登录失败，请重新尝试');}}dropMask();renderLogin();if(native&&!apiBase)showConnection();}catch(error){finish();throw error;}}
init().catch(()=>notify('启动暂时失败，请重新打开应用'));
/* build marker: wzg3232 2026-12-11 */
