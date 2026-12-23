import {createScheduleCenter} from './schedules.js';
import {createImportantCenter} from './important-items.js';

const TABS=[['schedule','日程'],['important','重要事项'],['reminders','提醒中心']];

export function createPersonalCenter({host,api,post,notify=()=>{},isCurrent=()=>true,onBack=()=>{},icon=()=>''}){
  const doc=host.ownerDocument;
  const section=doc.createElement('section');section.className='schedule-center personal-center';host.replaceChildren(section);
  let disposed=false,child=null,childToken=0,childMode='list',tab='schedule';
  let chrome=null,body=null,newButton=null,newLabel=null,tabButtons=new Map();

  const current=()=>!disposed&&section.isConnected&&isCurrent();
  const normalizeTab=value=>value==='important'?'important':value==='reminders'?'reminders':'schedule';

  function chromeMarkup(){
    return `<div class="personal-chrome">
      <button type="button" class="enterprise-back" data-personal="back">${icon('back')}返回工作台</button>
      <div class="schedule-heading personal-heading"><div><p>PERSONAL REMINDERS</p><h2>个人提醒</h2></div><button type="button" class="button schedule-new" data-personal="new" hidden>${icon('plus')}<span>新建日程</span></button></div>
      <div class="schedule-tabs personal-tabs" role="tablist" aria-label="个人提醒">${TABS.map(([id,label])=>`<button type="button" role="tab" aria-selected="false" data-personal="tab" data-tab="${id}">${label}</button>`).join('')}</div>
    </div>`;
  }

  function mountSkeleton(){
    section.innerHTML=chromeMarkup()+'<div class="personal-body"></div>';
    chrome=section.querySelector('.personal-chrome');
    body=section.querySelector('.personal-body');
    newButton=section.querySelector('[data-personal="new"]');
    newLabel=newButton?.querySelector('span')||null;
    tabButtons=new Map(Array.from(section.querySelectorAll('[data-personal="tab"]')).map(button=>[button.dataset.tab,button]));
  }

  function updateChrome(){
    if(chrome)chrome.hidden=childMode!=='list';
    for(const [id,button] of tabButtons){
      const selected=id===tab;
      button.classList.toggle('selected',selected);
      button.setAttribute('aria-selected',String(selected));
    }
    if(!newButton)return;
    const visible=childMode==='list'&&(tab==='schedule'||tab==='important');
    newButton.hidden=!visible;
    if(newLabel)newLabel.textContent=tab==='important'?'新建事项':'新建日程';
  }

  function destroyChild(){
    childToken++;
    child?.destroy?.();
    child=null;
    childMode='list';
  }

  function startChild(itemId){
    if(!current()||!body)return;
    const token=++childToken;
    const onModeChange=mode=>{
      if(!current()||token!==childToken)return;
      childMode=mode==='list'?'list':mode;
      updateChrome();
    };
    const options={host:body,api,post,notify,isCurrent:current,icon,embedded:true,onModeChange,onBack};
    if(tab==='important'){
      const center=createImportantCenter(options);child=center;
      if(itemId)center.openItem(itemId);else center.open({view:'open'});
    }else{
      const center=createScheduleCenter(options);child=center;
      center.open({view:tab==='reminders'?'reminders':'events'});
    }
    updateChrome();
  }

  function open({tab:initialTab='schedule',itemId=null}={}){
    if(!current())return;
    tab=normalizeTab(initialTab);
    destroyChild();
    mountSkeleton();
    updateChrome();
    startChild(itemId);
  }

  function switchTab(nextTab){
    if(!current()||childMode!=='list')return;
    tab=normalizeTab(nextTab);
    destroyChild();
    updateChrome();
    startChild(null);
  }

  function startNew(){
    if(!current()||childMode!=='list')return;
    if(tab==='important')child?.newItem?.();
    else if(tab==='schedule')child?.newEvent?.();
  }

  function onClick(event){
    const button=event.target.closest('[data-personal]');
    if(!button||!section.contains(button))return;
    const action=button.dataset.personal;
    if(action==='back'){onBack();return;}
    if(action==='tab'){switchTab(button.dataset.tab);return;}
    if(action==='new'){startNew();}
  }

  section.addEventListener('click',onClick);

  return {
    open,
    refresh(){return child?.refresh?.()??Promise.resolve();},
    destroy(){if(disposed)return;disposed=true;destroyChild();section.removeEventListener('click',onClick);section.remove();}
  };
}
