const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=value=>String(value).padStart(2,'0');

function localInput(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '';
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateTimeText(value){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '';
  return new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}

function sourceLabel(item){
  if(!item?.source)return '手动创建';
  return item.source.kind==='file'?'来自文件':'来自消息';
}

export function createImportantCenter({host,api,post,notify=()=>{},isCurrent=()=>true,onBack=()=>{},icon=()=>'',embedded=false,onModeChange=()=>{}}){
  const doc=host.ownerDocument,win=doc.defaultView||globalThis;
  const section=doc.createElement('section');section.className='important-center';section.classList.toggle('embedded',embedded);host.replaceChildren(section);
  let disposed=false,epoch=0,loading=false,saving=false,items=[],view='open',editing=null,detail=null,detailId=null,listError='',detailError='';

  const current=()=>!disposed&&section.isConnected&&isCurrent();
  const errorMessage=error=>error?.message||'暂时无法完成操作，请重试';
  const setFormError=message=>{const box=section.querySelector('.schedule-error');if(box){box.textContent=message;box.hidden=!message;}else if(message)notify(message);};
  const notifyMode=()=>{try{onModeChange(editing?'editor':detailId?'detail':'list');}catch{}};

  function heading(title='重要事项',{backText='返回工作台',backAction='back',showNew=false}={}){
    if(embedded&&backAction==='back')return '';
    return `<button type="button" class="enterprise-back" data-important="${backAction}">${icon('back')}${escapeHtml(backText)}</button><div class="schedule-heading important-heading"><div><p>PERSONAL IMPORTANT ITEMS</p><h2>${escapeHtml(title)}</h2></div>${showNew?`<button type="button" class="button schedule-new" data-important="new">${icon('plus')}新建事项</button>`:''}</div>`;
  }

  function viewTabs(){
    const open=items.filter(item=>item.status==='open').length,done=items.length-open;
    return `<div class="important-status-tabs" role="tablist" aria-label="重要事项状态"><button type="button" role="tab" aria-selected="${view==='open'}" class="${view==='open'?'selected':''}" data-important="view" data-view="open">进行中<small>${open}</small></button><button type="button" role="tab" aria-selected="${view==='done'}" class="${view==='done'?'selected':''}" data-important="view" data-view="done">已完成<small>${done}</small></button></div>`;
  }

  function itemCard(item){
    const done=item.status==='done',overdue=!done&&Date.parse(item.remindAt)<Date.now();
    return `<article class="important-card ${done?'done':''}">
      <button type="button" class="important-toggle ${done?'checked':''}" data-important="toggle" data-id="${escapeHtml(item.id)}" aria-label="${done?'重新打开重要事项':'完成重要事项'}" title="${done?'重新打开':'标记完成'}"><span aria-hidden="true">${done?'✓':''}</span></button>
      <button type="button" class="important-card-main" data-important="detail" data-id="${escapeHtml(item.id)}">
        <span class="important-card-kicker"><span>${escapeHtml(sourceLabel(item))}</span>${item.status==='open'&&item.remindedAt?'<em>已提醒</em>':overdue?'<em>已到时间</em>':''}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p class="important-card-meta">提醒时间：${escapeHtml(dateTimeText(item.remindAt))}</p>
        ${item.notes?`<p class="important-card-notes">${escapeHtml(item.notes)}</p>`:''}
      </button>
    </article>`;
  }

  function listView(){
    const active=items.filter(item=>item.status===view).sort((a,b)=>{
      if(view==='done')return Date.parse(b.completedAt||b.updatedAt)-Date.parse(a.completedAt||a.updatedAt);
      return Date.parse(a.remindAt)-Date.parse(b.remindAt);
    });
    const empty=view==='open'
      ? `<div class="schedule-empty"><span>${icon('task')}</span><h3>还没有正在进行的重要事项</h3><p>在聊天里长按一条消息或文件选择“提醒我”，也可以直接新建。到点后会在手机和 App 内提醒。</p><button type="button" class="button" data-important="new">新建事项</button></div>`
      : `<div class="schedule-empty"><span>${icon('check')}</span><h3>还没有已完成的事项</h3><p>完成的重要事项会保留在这里，之后可以重新打开。</p></div>`;
    return heading('重要事项',{showNew:true})+viewTabs()+(active.length?active.map(itemCard).join(''):empty);
  }

  function sourceBlock(item){
    if(!item.source)return `<div class="important-source-card manual"><span class="important-source-label">${icon('task')}手动创建</span><p>这件事项由你在重要事项中直接创建，没有关联聊天消息。</p></div>`;
    const available=item.source.available!==false;
    return `<div class="important-source-card ${available?'':'unavailable'}">
      <span class="important-source-label">${icon(item.source.kind==='file'?'file':'chat')}${available?sourceLabel(item):'来源当前不可用'}</span>
      <p>${escapeHtml(item.source.preview||(item.source.kind==='file'?'文件消息':'消息提醒'))}</p>
      ${item.source.senderName?`<small>${escapeHtml(item.source.senderName)}</small>`:''}
      ${available?`<button type="button" class="button secondary" data-important="source">${icon(item.source.kind==='file'?'file':'chat')}查看原${item.source.kind==='file'?'文件':'消息'}</button>`:'<small>原消息可能已被撤回、隐藏，或你已无法访问该会话。</small>'}
    </div>`;
  }

  function detailView(){
    if(!detail){
      return heading('重要事项',{backText:'返回重要事项',backAction:'back-list'})+(detailError?`<div class="schedule-error-card"><h3>暂时无法读取事项</h3><p>${escapeHtml(detailError)}</p><button type="button" class="button secondary" data-important="retry-detail">重新读取</button></div>`:`<p class="enterprise-loading">正在读取事项…</p>`);
    }
    const done=detail.status==='done';
    return heading('重要事项',{backText:'返回重要事项',backAction:'back-list'})+`<article class="important-detail-card">
      <div class="important-detail-heading"><span class="important-state ${done?'done':''}">${done?'已完成':'进行中'}</span>${detail.remindedAt&&!done?'<span class="important-state reminded">已提醒</span>':''}<h2>${escapeHtml(detail.title)}</h2></div>
      <dl class="important-detail-meta"><div><dt>提醒时间</dt><dd>${escapeHtml(dateTimeText(detail.remindAt))}</dd></div><div><dt>创建时间</dt><dd>${escapeHtml(dateTimeText(detail.createdAt))}</dd></div>${done&&detail.completedAt?`<div><dt>完成时间</dt><dd>${escapeHtml(dateTimeText(detail.completedAt))}</dd></div>`:''}</dl>
      ${detail.notes?`<section class="important-detail-notes"><h3>备注</h3><p>${escapeHtml(detail.notes)}</p></section>`:''}
      ${sourceBlock(detail)}
      <div class="important-detail-actions">
        <button type="button" class="button" data-important="status" data-id="${escapeHtml(detail.id)}" data-status="${done?'open':'done'}">${done?'重新打开':'标记完成'}</button>
        ${done?'':`<button type="button" class="button secondary" data-important="edit" data-id="${escapeHtml(detail.id)}">编辑</button>`}
        <button type="button" class="button secondary danger" data-important="delete" data-id="${escapeHtml(detail.id)}">删除</button>
      </div>
    </article>`;
  }

  function defaultRemindAt(){const date=new Date(Date.now()+3600000);date.setSeconds(0,0);return localInput(date);}

  function formView(){
    const isNew=!editing.id;
    const value=editing.remindAt?localInput(editing.remindAt):defaultRemindAt();
    return heading(isNew?'新建重要事项':'编辑重要事项',{backText:'取消',backAction:'cancel-edit'})+`<form class="schedule-form important-form" novalidate>
      ${editing.source?`<div class="important-edit-source"><span>${icon(editing.source.kind==='file'?'file':'chat')}${escapeHtml(sourceLabel(editing))}</span><p>${escapeHtml(editing.source.preview||'')}</p></div>`:''}
      <label class="schedule-field"><span>事项标题</span><input name="title" maxlength="80" required value="${escapeHtml(editing.title||'')}" placeholder="例如：回复客户报价" autocomplete="off"></label>
      <label class="schedule-field"><span>提醒时间</span><input name="remindAt" type="datetime-local" required value="${escapeHtml(value)}"></label>
      <label class="schedule-field"><span>备注 <small>选填</small></span><textarea name="notes" maxlength="2000" rows="4" placeholder="补充这件事需要的说明">${escapeHtml(editing.notes||'')}</textarea></label>
      <p class="schedule-error" role="alert" hidden></p>
      <div class="schedule-form-actions"><button type="button" class="button secondary" data-important="cancel-edit">取消</button><button type="submit" class="button">${isNew?'创建事项':'保存修改'}</button></div>
    </form>`;
  }

  function render(){
    if(!current())return;
    notifyMode();
    if(editing){section.innerHTML=formView();return;}
    if(detailId){section.innerHTML=detailView();return;}
    section.innerHTML=listView();
  }

  async function loadList({silent=false}={}){
    if(loading||!current()||editing||detailId)return;
    loading=true;const generation=++epoch;notifyMode();
    if(!silent)section.innerHTML=heading('重要事项',{showNew:true})+viewTabs()+'<p class="enterprise-loading">正在读取重要事项…</p>';
    try{
      const result=await api('/api/important-items');if(!current()||generation!==epoch||editing||detailId)return;
      items=Array.isArray(result.items)?result.items:[];listError='';loading=false;render();
    }catch(error){
      if(!current()||generation!==epoch)return;
      loading=false;listError=errorMessage(error);section.innerHTML=heading('重要事项',{showNew:true})+`<div class="schedule-error-card"><h3>暂时无法读取重要事项</h3><p>${escapeHtml(listError)}</p><button type="button" class="button secondary" data-important="refresh">重新读取</button></div>`;
    }
  }

  async function loadDetail({silent=false}={}){
    if(!detailId||!current())return;
    detailError='';if(!silent){detail=null;render();}
    const generation=++epoch;
    try{
      const result=await api('/api/important-items/'+encodeURIComponent(detailId));if(!current()||generation!==epoch||taskDetailIdChanged(result.item?.id))return;
      detail=result.item;render();
    }catch(error){
      if(!current()||generation!==epoch)return;
      detail=null;detailError=errorMessage(error);render();
    }
  }

  function taskDetailIdChanged(id){return !id||id!==detailId;}
  async function refresh(){if(editing)return;if(detailId)return loadDetail({silent:true});return loadList({silent:true});}

  function open(viewName='open'){
    if(!current())return;
    editing=null;detail=null;detailId=null;listError='';detailError='';view=viewName==='done'?'done':'open';loadList();
  }

  function openEditor(id=null){
    if(id){
      const item=detail?.id===id?detail:items.find(entry=>entry.id===id);
      if(!item)return notify('这个事项已不存在');
      if(item.status==='done')return notify('已完成的事项请先重新打开再编辑');
      editing={...item};
    }else editing={id:null,title:'',notes:'',remindAt:'',source:null};
    detailId=null;detail=null;render();
  }

  async function save(form){
    if(saving||!current())return;
    const data=new FormData(form),title=String(data.get('title')||'').trim(),remindText=String(data.get('remindAt')||'');
    if(!title)return setFormError('请填写事项标题');
    if(!remindText)return setFormError('请选择提醒时间');
    const remindAt=new Date(remindText);
    if(!Number.isFinite(remindAt.getTime()))return setFormError('提醒时间不正确');
    const existingId=editing.id;const wasNew=!existingId;
    const payload={title,notes:String(data.get('notes')||'').trim(),remindAt:remindAt.toISOString()};
    saving=true;setFormError('');const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
    try{
      const result=wasNew?await post('/api/important-items',payload):await post('/api/important-items/'+encodeURIComponent(existingId),payload);
      if(!current())return;
      notify(wasNew?'重要事项已创建':'重要事项已更新');
      const item=result.item||{};
      editing=null;detail=item;detailId=item.id||null;detailError='';view='open';
      if(detailId){await loadDetail();}else{await loadList();}
    }catch(error){if(current())setFormError(errorMessage(error));}
    finally{saving=false;if(current()&&submit?.isConnected)submit.disabled=false;}
  }

  async function toggleStatus(id,button){
    const target=items.find(item=>item.id===id)||detail;
    if(!target)return;const next=target.status==='done'?'open':'done';
    if(button)button.disabled=true;
    try{
      const result=await post('/api/important-items/'+encodeURIComponent(id)+'/status',{status:next});
      if(!current())return;
      if(detail?.id===id&&result.item)detail=result.item;
      if(items.some(item=>item.id===id)&&result.item)items=items.map(item=>item.id===id?result.item:item);
      notify(next==='done'?'已标记完成':'已重新打开');
      if(detailId){await loadDetail({silent:true});}else{await loadList({silent:true});}
    }catch(error){if(current())notify(errorMessage(error));if(button?.isConnected)button.disabled=false;}
  }

  async function deleteItem(id,button){
    const target=detail?.id===id?detail:items.find(item=>item.id===id);if(!target)return;
    if(!win.confirm(`确认删除重要事项“${target.title}”及其提醒？`))return;
    if(button)button.disabled=true;
    try{
      await post('/api/important-items/'+encodeURIComponent(id)+'/delete',{});
      if(!current())return;
      notify('重要事项已删除');
      items=items.filter(item=>item.id!==id);detail=null;detailId=null;editing=null;
      detailError='';await loadList();
    }catch(error){if(current())notify(errorMessage(error));if(button?.isConnected)button.disabled=false;}
  }

  function openSource(){
    if(!detail?.source)return;
    if(detail.source.available===false)return notify('原消息当前无法访问');
    win.dispatchEvent(new CustomEvent('ichat-open-conversation',{detail:{conversationId:detail.source.conversationId,messageId:detail.source.messageId,messageSeq:detail.source.messageSeq}}));
  }

  async function onClick(event){
    const button=event.target.closest('[data-important]');if(!button||!section.contains(button))return;
    const action=button.dataset.important;
    try{
      if(action==='back'){if(editing){editing=null;render();}else if(detailId){detailId=null;detail=null;render();loadList();}else onBack();}
      else if(action==='back-list'){detailId=null;detail=null;render();loadList();}
      else if(action==='cancel-edit'){editing=null;render();}
      else if(action==='new'){openEditor();}
      else if(action==='edit'){openEditor(button.dataset.id);}
      else if(action==='view'){view=button.dataset.view==='done'?'done':'open';render();}
      else if(action==='detail'){await openDetail(button.dataset.id);}
      else if(action==='refresh'){await refresh();}
      else if(action==='retry-detail'){await loadDetail();}
      else if(action==='toggle'){await toggleStatus(button.dataset.id,button);}
      else if(action==='status'){await toggleStatus(button.dataset.id,button);}
      else if(action==='delete'){await deleteItem(button.dataset.id,button);}
      else if(action==='source'){openSource();}
    }catch(error){if(current())notify(errorMessage(error));}
  }

  async function openDetail(id){
    if(!id)return;
    editing=null;detail=null;detailError='';detailId=id;render();await loadDetail();
  }

  function onSubmit(event){
    const form=event.target;
    if(!form?.classList?.contains('important-form'))return;
    event.preventDefault();save(form);
  }

  function onReminderEvent(){if(current()&&!editing){if(detailId)loadDetail({silent:true});else loadList({silent:true});}}

  section.addEventListener('click',onClick);
  section.addEventListener('submit',onSubmit);
  win.addEventListener('ichat-important-item-reminder',onReminderEvent);

  return {
    open({view:initialView='open'}={}){open(initialView);},
    newItem(){if(!current()||loading)return;openEditor();},
    openItem(id){if(!current())return;editing=null;detail=null;detailError='';detailId=id;render();loadDetail();},
    refresh(){return refresh();},
    destroy(){if(disposed)return;disposed=true;epoch++;section.removeEventListener('click',onClick);section.removeEventListener('submit',onSubmit);win.removeEventListener('ichat-important-item-reminder',onReminderEvent);section.remove();}
  };
}
