const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const OFFSET_LABELS=new Map([[0,'开始时'],[60,'提前 1 小时'],[1440,'提前 1 天']]);
const REMINDER_OPTIONS=[[0,'开始时'],[60,'提前 1 小时'],[1440,'提前 1 天']];
const pad=value=>String(value).padStart(2,'0');

function localInput(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '';
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function timeText(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '';
  return new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}

function dateTimeText(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '';
  return new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}

function dayParts(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return {day:'',month:''};
  return {day:String(date.getDate()),month:`${date.getMonth()+1}月`};
}

function rangeText(event){
  if(!event?.endsAt)return timeText(event?.startsAt);
  const start=new Date(event.startsAt),end=new Date(event.endsAt);
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime()))return timeText(event.startsAt);
  if(start.toDateString()===end.toDateString())return `${timeText(start)} – ${timeText(end)}`;
  return `${dateTimeText(start)} – ${dateTimeText(end)}`;
}

export function reminderTags(offsets){
  const labels=(Array.isArray(offsets)?offsets:[]).map(offset=>OFFSET_LABELS.get(Number(offset))).filter(Boolean);
  return labels.length?labels:['不提醒'];
}

// Schedule status is derived from its start/end timestamps. An event without
// an end time is treated as a point event, so it ends at its start time.
export function schedulePhase(event,now=Date.now()){
  const start=Date.parse(event?.startsAt);
  if(!Number.isFinite(start))return 'ended';
  const rawEnd=Date.parse(event?.endsAt||'');
  const end=Number.isFinite(rawEnd)&&rawEnd>=start?rawEnd:start;
  if(now<start)return 'upcoming';
  return now<end?'ongoing':'ended';
}

export function groupScheduleEvents(events,now=Date.now()){
  const groups={ongoing:[],upcoming:[],ended:[]};
  for(const event of Array.isArray(events)?events:[]){
    groups[schedulePhase(event,now)].push(event);
  }
  groups.ongoing.sort((a,b)=>Date.parse(a.endsAt)-Date.parse(b.endsAt));
  groups.upcoming.sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
  groups.ended.sort((a,b)=>Date.parse(b.startsAt)-Date.parse(a.startsAt));
  return groups;
}

export function createScheduleCenter({host,api,post,notify=()=>{},isCurrent=()=>true,onBack=()=>{},icon=()=>'',embedded=false,onModeChange=()=>{}}){
  const doc=host.ownerDocument,win=doc.defaultView||globalThis;
  const section=doc.createElement('section');section.className='schedule-center';section.classList.toggle('embedded',embedded);host.replaceChildren(section);
  let disposed=false,epoch=0,loading=false,saving=false,events=[],reminders=[],scheduleUnread=0,importantUnread=0,unreadCount=0,view='events',editing=null;

  const current=()=>!disposed&&section.isConnected&&isCurrent();
  const errorMessage=error=>error?.message||'暂时无法完成操作，请重试';
  const setError=message=>{const box=section.querySelector('.schedule-error');if(box){box.textContent=message;box.hidden=!message;}else if(message)notify(message);};
  const announceUnread=()=>{try{win.dispatchEvent(new CustomEvent('ichat-schedule-unread',{detail:{unreadCount}}));}catch{}};
  const notifyMode=mode=>{try{onModeChange(mode);}catch{}};

  function heading(title='日程提醒',{backText='返回工作台',backAction='back',showNew=false}={}){
    if(embedded&&backAction==='back')return '';
    return `<button type="button" class="enterprise-back" data-schedule="${backAction}">${icon('back')}${escapeHtml(backText)}</button><div class="schedule-heading"><div><p>PERSONAL SCHEDULE</p><h2>${escapeHtml(title)}</h2></div>${showNew?`<button type="button" class="button schedule-new" data-schedule="new">${icon('plus')}新建日程</button>`:''}</div>`;
  }

  async function load({silent=false}={}){
    if(loading||!current())return;
    loading=true;const generation=++epoch;
    if(!editing)notifyMode('list');
    if(!silent)section.innerHTML=heading('日程提醒')+'<p class="enterprise-loading">正在读取日程…</p>';
    try{
      const [scheduleResult,reminderResult,importantResult]=await Promise.all([api('/api/schedules'),api('/api/schedules/reminders'),api('/api/important-items/reminders').catch(error=>{if(error?.status===404)return {unreadCount:0,reminders:[]};throw error;})]);
      if(!current()||generation!==epoch)return;
      events=Array.isArray(scheduleResult.events)?scheduleResult.events:[];
      const scheduleReminders=Array.isArray(reminderResult.reminders)?reminderResult.reminders:[];
      const importantReminders=Array.isArray(importantResult.reminders)?importantResult.reminders:[];
      reminders=[...scheduleReminders.map(reminder=>({...reminder,kind:'schedule'})),...importantReminders.map(reminder=>({...reminder,kind:'important'}))]
        .sort((a,b)=>Date.parse(b.createdAt||b.fireAt||b.remindAt)-Date.parse(a.createdAt||a.fireAt||a.remindAt));
      scheduleUnread=Number(reminderResult.unreadCount??0);
      importantUnread=Number(importantResult.unreadCount??0);
      unreadCount=scheduleUnread+importantUnread;
      editing=null;loading=false;announceUnread();render();
    }catch(error){
      if(!current()||generation!==epoch)return;
      loading=false;notifyMode('list');
      section.innerHTML=heading('日程提醒')+`<div class="schedule-error-card"><h3>暂时无法读取日程</h3><p>${escapeHtml(errorMessage(error))}</p><button type="button" class="button secondary" data-schedule="refresh">重新读取</button></div>`;
    }
  }

  function eventCard(event,phase='upcoming'){
    const date=dayParts(event.startsAt);
    const ongoing=phase==='ongoing',past=phase==='ended';
    const tags=reminderTags(event.reminderOffsets).map(label=>`<span>${escapeHtml(label)}</span>`).join('');
    return `<article class="schedule-event ${ongoing?'ongoing':''} ${past?'past':''}">
      <div class="schedule-event-date"><b>${escapeHtml(date.day)}</b><small>${escapeHtml(date.month)}</small></div>
      <div class="schedule-event-main">
        ${ongoing?'<span class="schedule-event-state">进行中</span>':''}
        <div class="schedule-event-heading"><h3>${escapeHtml(event.title)}</h3><span>${escapeHtml(rangeText(event))}</span></div>
        ${event.location?`<p class="schedule-event-location">${escapeHtml(event.location)}</p>`:''}
        ${event.notes?`<p class="schedule-event-notes">${escapeHtml(event.notes)}</p>`:''}
        <div class="schedule-event-foot"><div class="schedule-tags">${tags}</div><div class="schedule-event-actions"><button type="button" data-schedule="edit" data-id="${escapeHtml(event.id)}">编辑</button><button type="button" data-schedule="delete" data-id="${escapeHtml(event.id)}">删除</button></div></div>
      </div>
    </article>`;
  }

  function eventsView(){
    const {ongoing,upcoming,ended}=groupScheduleEvents(events);
    const section=(title,items,phase)=>`<div class="schedule-section-title"><h3>${title}</h3><span>${items.length} 条</span></div>${items.map(event=>eventCard(event,phase)).join('')}`;
    const sections=[];
    if(ongoing.length)sections.push(section('进行中',ongoing,'ongoing'));
    if(upcoming.length)sections.push(section('即将到来',upcoming,'upcoming'));
    if(ended.length)sections.push(section('已结束',ended,'ended'));
    if(sections.length)return sections.join('');
    return `<div class="schedule-empty"><span>${icon('calendar')}</span><h3>还没有日程安排</h3><p>新建一个日程，到点后会在手机和 App 内提醒你。</p><button type="button" class="button" data-schedule="new">新建日程</button></div>`;
  }

  function reminderCard(reminder){
    const read=!!reminder.readAt,important=reminder.kind==='important';
    const label=important?'重要事项':(OFFSET_LABELS.get(Number(reminder.offsetMinutes))||'日程提醒');
    return `<article class="schedule-reminder ${read?'read':''}">
      <span class="schedule-reminder-dot" aria-hidden="true"></span>
      <div class="schedule-reminder-main">
        <span class="schedule-reminder-kind">${escapeHtml(label)}</span>
        <h3>${escapeHtml(reminder.title)}</h3>
        <p>${escapeHtml(reminder.body)}</p>
        <small>${important?`提醒时间：${escapeHtml(dateTimeText(reminder.remindAt))}`:`日程时间：${escapeHtml(dateTimeText(reminder.eventStartsAt))}`}</small>
      </div>
      <div class="schedule-reminder-actions">
        ${important?`<button type="button" class="text-button" data-schedule="open-important" data-id="${escapeHtml(reminder.itemId)}">查看事项</button>`:''}
        ${read?'<span class="schedule-read-tag">已读</span>':`<button type="button" class="text-button" data-schedule="mark-read" data-id="${escapeHtml(reminder.id)}">标为已读</button>`}
      </div>
    </article>`;
  }

  function remindersView(){
    return `<div class="schedule-reminder-head"><p>${unreadCount?`未读 ${unreadCount} 条`:'提醒都已读完'}</p>${unreadCount?`<button type="button" class="text-button" data-schedule="read-all">全部标为已读</button>`:''}</div>${reminders.length?reminders.map(reminderCard).join(''):`<div class="schedule-empty"><span>${icon('bell')}</span><h3>还没有提醒记录</h3><p>创建日程或重要事项并设置提醒后，到点会出现在这里。</p></div>`}`;
  }

  function render(){
    if(!current())return;
    notifyMode(editing?'editor':'list');
    if(editing){renderEditor();return;}
    const tabs=embedded?'':`<div class="schedule-tabs" role="tablist" aria-label="日程提醒"><button type="button" role="tab" aria-selected="${view==='events'}" class="${view==='events'?'selected':''}" data-schedule="view" data-view="events">我的日程<small>${events.length}</small></button><button type="button" role="tab" aria-selected="${view==='reminders'}" class="${view==='reminders'?'selected':''}" data-schedule="view" data-view="reminders">提醒中心${unreadCount?`<small class="unread">${unreadCount}</small>`:''}</button></div>`;
    section.innerHTML=heading('日程提醒',{showNew:true})+tabs+(view==='reminders'?remindersView():eventsView());
  }

  function defaultStart(){const date=new Date(Date.now()+3600000);date.setSeconds(0,0);return localInput(date);}

  function renderEditor(){
    const isNew=!editing.id;
    const offsets=Array.isArray(editing.reminderOffsets)?editing.reminderOffsets:[0,60,1440];
    section.innerHTML=heading(isNew?'新建日程':'编辑日程',{backText:'返回日程',backAction:'cancel-edit'})+`<form class="schedule-form" novalidate>
      <label class="schedule-field"><span>日程标题</span><input name="title" maxlength="80" required value="${escapeHtml(editing.title||'')}" placeholder="例如：项目周会" autocomplete="off"></label>
      <div class="schedule-form-row"><label class="schedule-field"><span>开始时间</span><input name="startsAt" type="datetime-local" required value="${escapeHtml(editing.startsAt?localInput(editing.startsAt):defaultStart())}"></label><label class="schedule-field"><span>结束时间 <small>选填</small></span><input name="endsAt" type="datetime-local" value="${escapeHtml(editing.endsAt?localInput(editing.endsAt):'')}"></label></div>
      <label class="schedule-field"><span>地点 <small>选填</small></span><input name="location" maxlength="120" value="${escapeHtml(editing.location||'')}" placeholder="例如：会议室 A / 线上" autocomplete="off"></label>
      <label class="schedule-field"><span>备注 <small>选填</small></span><textarea name="notes" maxlength="2000" rows="3" placeholder="补充需要记住的内容">${escapeHtml(editing.notes||'')}</textarea></label>
      <fieldset class="schedule-fieldset"><legend>提醒时间</legend><div class="schedule-reminder-options">${REMINDER_OPTIONS.map(([value,label])=>`<label><input type="checkbox" name="reminders" value="${value}" ${offsets.map(Number).includes(value)?'checked':''}><span>${label}</span></label>`).join('')}</div><p class="schedule-form-hint">提醒时间为空的选项不会创建；已经过去的提醒时间不会补发。</p></fieldset>
      <p class="schedule-error" role="alert" hidden></p>
      <div class="schedule-form-actions"><button type="button" class="button secondary" data-schedule="cancel-edit">取消</button><button type="submit" class="button">${isNew?'保存日程':'保存修改'}</button></div>
    </form>`;
  }

  function openEditor(id=null){
    if(id){
      const event=events.find(item=>item.id===id);
      if(!event)return notify('这个日程已不存在');
      editing=event;
    }else editing={id:null,title:'',startsAt:null,endsAt:null,location:'',notes:'',reminderOffsets:[0,60,1440]};
    render();
  }

  async function save(form){
    if(saving||!current())return;
    const data=new FormData(form),title=String(data.get('title')||'').trim(),startValue=String(data.get('startsAt')||''),endValue=String(data.get('endsAt')||'');
    if(!title)return setError('请填写日程标题');
    if(!startValue)return setError('请选择开始时间');
    const start=new Date(startValue),end=endValue?new Date(endValue):null;
    if(!Number.isFinite(start.getTime()))return setError('开始时间不正确');
    if(end&&!Number.isFinite(end.getTime()))return setError('结束时间不正确');
    if(end&&end<=start)return setError('结束时间需要晚于开始时间');
    const reminderOffsets=[...form.querySelectorAll('input[name="reminders"]:checked')].map(input=>Number(input.value));
    const wasNew=!editing.id,eventId=editing.id;
    const payload={title,startsAt:start.toISOString(),endsAt:end?end.toISOString():null,location:String(data.get('location')||'').trim(),notes:String(data.get('notes')||'').trim(),reminderOffsets};
    saving=true;setError('');const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
    try{
      if(eventId)await post('/api/schedules/'+encodeURIComponent(eventId),payload);else await post('/api/schedules',payload);
      if(!current())return;
      notify(wasNew?'日程已创建':'日程已更新');
      editing=null;await load();
    }catch(error){if(current())setError(errorMessage(error));}
    finally{saving=false;if(current()&&submit?.isConnected)submit.disabled=false;}
  }

  async function deleteEvent(id){
    const event=events.find(item=>item.id===id);if(!event)return;
    if(!win.confirm(`确认删除日程“${event.title}”及其提醒？`))return;
    const button=section.querySelector(`[data-schedule="delete"][data-id="${CSS.escape(id)}"]`);if(button)button.disabled=true;
    try{await post('/api/schedules/'+encodeURIComponent(id)+'/delete',{});if(!current())return;notify('日程已删除');await load();}
    catch(error){if(current())notify(errorMessage(error));if(button?.isConnected)button.disabled=false;}
  }

  async function markRead(id,button){
    if(button)button.disabled=true;
    try{
      const item=reminders.find(reminder=>reminder.id===id);if(!item)throw Error('提醒不存在');
      const important=item.kind==='important';
      const result=await post((important?'/api/important-items/reminders/':'/api/schedules/reminders/')+encodeURIComponent(id)+'/read',{});
      if(!current())return;
      if(result.reminder)Object.assign(item,result.reminder);else item.readAt=new Date().toISOString();
      if(important)importantUnread=Number(result.unreadCount??importantUnread);else scheduleUnread=Number(result.unreadCount??scheduleUnread);
      unreadCount=scheduleUnread+importantUnread;announceUnread();render();
    }catch(error){if(current())notify(errorMessage(error));if(button?.isConnected)button.disabled=false;}
  }

  async function readAll(button){
    if(button)button.disabled=true;
    try{
      await Promise.all([post('/api/schedules/reminders/read-all',{}),post('/api/important-items/reminders/read-all',{})]);
      if(!current())return;
      const now=new Date().toISOString();for(const reminder of reminders)if(!reminder.readAt)reminder.readAt=now;
      scheduleUnread=0;importantUnread=0;unreadCount=0;announceUnread();render();
    }catch(error){if(current())notify(errorMessage(error));if(button?.isConnected)button.disabled=false;}
  }

  function onClick(event){
    const button=event.target.closest('[data-schedule]');if(!button||!section.contains(button))return;
    const action=button.dataset.schedule;
    if(action==='back'){if(editing){editing=null;render();}else onBack();return;}
    if(action==='cancel-edit'){editing=null;render();return;}
    if(action==='new')return openEditor();
    if(action==='edit')return openEditor(button.dataset.id);
    if(action==='view'){view=button.dataset.view==='reminders'?'reminders':'events';editing=null;return render();}
    if(action==='refresh')return load();
    if(action==='delete')return deleteEvent(button.dataset.id);
    if(action==='mark-read')return markRead(button.dataset.id,button);
    if(action==='read-all')return readAll(button);
    if(action==='open-important'){win.dispatchEvent(new CustomEvent('ichat-open-important-item',{detail:{itemId:button.dataset.id}}));return;}
  }

  function onSubmit(event){
    const form=event.target;
    if(!form?.classList?.contains('schedule-form'))return;
    event.preventDefault();save(form);
  }

  function onReminderEvent(){if(!editing&&current())load({silent:true});}

  section.addEventListener('click',onClick);
  section.addEventListener('submit',onSubmit);
  win.addEventListener('ichat-schedule-reminder',onReminderEvent);
  win.addEventListener('ichat-important-item-reminder',onReminderEvent);

  return {
    open({view:initialView='events'}={}){view=initialView==='reminders'?'reminders':'events';editing=null;load();},
    newEvent(){if(current()&&!loading)openEditor();},
    refresh(){if(editing)return Promise.resolve();return load();},
    destroy(){if(disposed)return;disposed=true;epoch++;section.removeEventListener('click',onClick);section.removeEventListener('submit',onSubmit);win.removeEventListener('ichat-schedule-reminder',onReminderEvent);win.removeEventListener('ichat-important-item-reminder',onReminderEvent);section.remove();}
  };
}
