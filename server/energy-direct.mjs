// 新能源看板 - 网站公开接口直连聚合层
// ---------------------------------------------------------------------------
// 浏览器仍请求同源 /NewEnergyData 等路径，前端 UI 与数据格式完全不变；
// 本模块直接请求 em.zdflower.com 的公开接口并复刻原抓取脚本的加工逻辑，
// 因此不再需要：抓取脚本、登录态 auth_state.json、Playwright/Chromium、
// new_energy_data.json 快照、以及本机 4210 data_server.py。
//
// 节能紫色曲线的修正依赖网站 localStorage 的历史累计流量与卡片备注，这些
// 静态基准放在 energy-direct-data.json，随仓库分发，保证曲线与网站同款。
//
// 输出结构与原 data_server.py 的 build_payload / build_overview / build_alarms 一致。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const ORIGIN='https://em.zdflower.com';
const DAPING='/prod-api/app/daping/';
const PROJECT_APIS={
  '光伏项目':'getGfProjectList',
  '储能项目':'getChaoweiProjectList',
  '节能项目':'getEnergyProjectList',
};
const BOARD_APIS={
  '能源产出':'getEarnSpeedTable',
  '光伏':'getGuangFuBoard',
  '储能':'getStorageBoard',
  '节能':'getEnergnBoard',
};
const SOLARFLUX_TOKEN='0e82ca8c817f11f0af53a45e60efbf2d';
const PERIOD_LABELS={year:'年数据',month:'月数据',day:'日数据'};
const FIELD_MAP={
  '项目名称':'projectName','装机容量':'totalPower','投产日期':'operationTime',
  '累计收益':'allIncome','上月收益':'monthIncome','当月收益':'curMonthIncome',
  '今日收益':'dayIncome',
};
const ALARM_FIELD_MAP={
  '上报时间':'createTime','告警事件':'chnContext','站点':'projectName',
  '告警编号':'alarmNo','设备编码':'deviceCode',
};

let staticData=null;
function data(){
  if(!staticData){
    try{staticData=JSON.parse(readFileSync(join(here,'energy-direct-data.json'),'utf8'));}
    catch{staticData={flowRecords:[],dayTotalSteamFlow:0,fixedSaveFlow:{},remarks:{}};}
  }
  return staticData;
}

const num=value=>{
  if(value===null||value===undefined||value==='')return 0;
  const n=Number(value);
  return Number.isFinite(n)?n:0;
};
const rnum=(value,digits=2)=>{
  const p=Math.pow(10,digits);
  return Math.round(num(value)*p)/p;
};
const str=value=>value===null||value===undefined?'':String(value);
const shortProvince=name=>{
  if(!name)return '';
  for(const s of ['特别行政区','维吾尔自治区','壮族自治区','回族自治区','自治区','省','市'])name=name.replace(s,'');
  return String(name).trim();
};
const cityFromAddress=(address,provinceFull)=>{
  if(!address)return '';
  let addr=String(address);
  if(provinceFull&&addr.startsWith(provinceFull))addr=addr.slice(provinceFull.length);
  const m=addr.match(/([\u4e00-\u9fa5]{2,4})市/);
  return m?m[1]:'';
};
function matchRemark(name,remarks){
  if(!name)return '';
  for(const [title,remark] of Object.entries(remarks||{}))if(title.includes(name))return remark;
  return '';
}

async function apiGet(path,params={},headers={}){
  const url=new URL(path.startsWith('http')?path:ORIGIN+path);
  for(const [k,v] of Object.entries(params))if(v!==undefined&&v!==null)url.searchParams.set(k,String(v));
  const res=await fetch(url,{
    headers:{'User-Agent':'Mozilla/5.0','Accept':'application/json',...headers},
    signal:AbortSignal.timeout(15000),
  });
  if(!res.ok)throw new Error('HTTP '+res.status+' '+url.pathname);
  return res.json();
}

// ---------------------------- 项目列表 ----------------------------
function parseProjects(raw,category,remarks){
  const rows=[];
  const list=Array.isArray(raw?.data)?raw.data:[];
  for(const province of list){
    for(const item of (Array.isArray(province?.projectDetailList)?province.projectDetailList:[])){
      if(!item||typeof item!=='object')continue;
      const row={};
      for(const [field,key] of Object.entries(FIELD_MAP))row[field]=str(item[key]);
      row['备注提示']=matchRemark(str(item.projectName),remarks);
      const pf=str(item.provinceName);
      const prov=shortProvince(pf);
      const city=cityFromAddress(str(item.projectAddress),pf);
      row['地区']=[prov,city].filter(Boolean).join('_');
      row['项目链接']=str(item.loginUrl);
      rows.push(row);
    }
  }
  return rows;
}

function statisticsOf(groups){
  const all=Object.values(groups).flat();
  const s={};
  for(const en of ['photovoltaic','energy_storage','energy_save'])s[en+'Count']=(groups[en]||[]).length;
  s.totalCount=all.length;
  s.totalPower=rnum(all.reduce((a,it)=>a+num(it['装机容量']),0));
  for(const f of ['累计收益','上月收益','当月收益','今日收益'])s[f]=rnum(all.reduce((a,it)=>a+num(it[f]),0));
  s.updateTime=new Date().toLocaleString('zh-CN',{hour12:false});
  return s;
}

// ---------------------------- 总览：节能修正 ----------------------------
function buildStreams(period,saveChart){
  // 严格复刻抓取脚本 build_streams：month/year 取各月首条累计流量分组基准，
  // 最新一期叠加 dayTotal；day 周期不修正。
  const {flowRecords=[],dayTotalSteamFlow=0}=data();
  const n=saveChart.length;
  if(period==='day')return {corrections:Array(n).fill(0),total:0};
  const byKey={};
  const recs=[...flowRecords].sort((a,b)=>str(a.date).localeCompare(str(b.date)));
  for(const rec of recs){
    const key=period==='month'?str(rec.date).slice(5,7):str(rec.date).slice(0,4);
    const flow=num(rec.flow);
    if(!(key in byKey)||flow>0)byKey[key]=flow;
  }
  const corrections=Array(n).fill(0);
  const dayTotal=num(dayTotalSteamFlow);
  for(let i=0;i<n;i++){
    const key=period==='month'?str(saveChart[i]['日期']).slice(5,7):str(saveChart[i]['日期']).slice(0,4);
    const cur=num(byKey[key]);
    corrections[i]=i===n-1?rnum(cur+dayTotal):rnum(cur);
  }
  return {corrections,total:rnum(corrections.reduce((a,b)=>a+b,0))};
}

function parseOverviewPeriod(period,payload){
  const label=PERIOD_LABELS[period]||'月';
  const earn=payload['能源产出']||{},gf=payload['光伏']||{},storage=payload['储能']||{},save=payload['节能']||{};
  const gfChart=(gf.chartList||[]).map(r=>({
    '日期':str(r.date),'自用电量':rnum(r.zy_total_electric),'并网电量':rnum(r.grid_total_electric),
    '总发电量':rnum(r.total_electric),'收益':rnum(r.total_price),
  }));
  const storageChart=(storage.chartList||[]).map(r=>({
    '日期':str(r.date),'充电量':rnum(r.actual_charging_capacity_kwh),
    '放电量':rnum(r.actual_discharge_capacity),'收益':rnum(r.actual_income),
  }));
  const {fixedSaveFlow={}}=data();
  const saveChart=(save.chartList||[]).map(r=>{
    const dk=str(r.date);
    const flow=(dk in fixedSaveFlow)?num(fixedSaveFlow[dk]):rnum(r.second_sum_flow);
    return {'日期':dk,'热量':rnum(r.second_sum_hotflow),'流量':flow};
  });
  const {corrections,total}=buildStreams(period,saveChart);
  if(corrections.length!==saveChart.length)console.warn('[energy-direct] 修正长度不匹配',corrections.length,saveChart.length);
  saveChart.forEach((row,i)=>{row['流量']=rnum(num(row['流量'])+(corrections[i]||0));});
  const latestFlow=saveChart.length?saveChart[saveChart.length-1]['流量']:0;
  const last=rows=>rows.length?rows[rows.length-1]:{};
  const gfLast=last(gfChart),storageLast=last(storageChart);
  const carbonGf=num(gf.totalElectric)*0.58;
  const carbonStorage=num(storage.totalDisChargingCapacityKwh)*0.5153;
  const carbonSave=num(latestFlow)*273.8;
  const income={
    '发电效率':rnum(earn.fadianRate),'碳减排效率':rnum(earn.incomeRate),
    '本日发电量':rnum(earn.todayEelectric),'本日降碳量':rnum(0,0),
    '发电量':rnum(earn.totalEelectric),'碳减排量':rnum(carbonGf+carbonStorage+carbonSave,0),
    '光伏收益':rnum(earn.guangfuIncome),'储能收益':rnum(earn.storageTotalIncome),
    '节能收益':rnum(earn.energnTotalIncome),'发电量上限':rnum(earn.maxTotalElectric),
    '收益上限':rnum(earn.maxTotalIncome),'售电累计收益':rnum(earn.totalEelectricIncome),
    '本日收益':rnum(earn.todayEelectricIncome),
  };
  if(period==='month'){
    income['本月发电量']=income['发电量'];income['本月碳减排量']=income['碳减排量'];
    income['本月光伏收益']=income['光伏收益'];income['本月储能收益']=income['储能收益'];
    income['本月节能收益']=income['节能收益'];
    income['累计发电量']=income['发电量'];income['累计碳减排量']=income['碳减排量'];
  }
  return {
    '周期':period,'周期名称':label+'数据','能源产出':income,
    '光伏':{
      '运营项目数':rnum(gf.gfcount,0),'设备总功率':rnum(gf.totalPower),
      '年度设备报警数':rnum(gf.yearAlarmCount,0),
      '本期自用电量':rnum(gfLast['自用电量']),'本期并网量':rnum(gfLast['并网电量']),
      '本期总发电量':rnum(gfLast['总发电量']),
      '累计自用电量':rnum(gf.zySumElectric),'累计并网电量':rnum(gf.bwSumElectric),
      '总发电量':rnum(gf.totalElectric),'总收益':rnum(gf.totalIncome),'图表数据':gfChart,
    },
    '储能':{
      '运营项目数':rnum(storage.stationCount,0),'设备总容量':rnum(storage.totalPower),
      '年度设备报警数':rnum(storage.totalAlarmCount,0),
      '本期充电量':rnum(storage.totalChargingCapacityKwh),
      '本期放电量':rnum(storage.totalDisChargingCapacityKwh),
      '本期收益':rnum(storage.totalIncome),'图表数据':storageChart,
    },
    '节能':{
      '运营项目数':rnum(save.energnCount,0),'设备数':rnum(save.energnDeviceCount,0),
      '年度设备报警数':rnum(save.yearAlarmCount,0),'本期热量':rnum(save.sumHotFlow),
      '本期流量':rnum(latestFlow),'流量修正':rnum(total),'图表数据':saveChart,
    },
  };
}

function parseElectricity(entries){
  const months=[];
  for(const item of entries){
    const d=item?.data||{};
    const year=num(d.year),month=num(d.month),rows=Array.isArray(d.results)?d.results:[];
    if(!rows.length)continue;
    let displayMonth=month>=1?Math.floor(month)-1:12;
    const displayYear=displayMonth>=1?Math.floor(year):Math.floor(year)-1;
    if(displayMonth===0)displayMonth=12;
    const totalSum=rows.find(r=>r.province==='合计')||{};
    const provinces=rows.filter(r=>r.province!=='合计').map(r=>({
      '省份':str(r.province),'当年电量':rnum(r.currYearTradeElectricity),
      '当年收益':rnum(r.currYearSalesElectricityProfit),'当月电量':rnum(r.lastMonthTradeElectricity),
      '当月收益':rnum(r.lastMonthSalesElectricityProfit),
      '电网当年收入':rnum(r.currYearGridServiceRevenue),'电网当月收入':rnum(r.lastMonthGridServiceRevenue),
    }));
    months.push({
      '显示月份':displayMonth,'显示年份':displayYear,'接口月份':Math.floor(month),
      '汇总':{
        '总收益':rnum(totalSum.currYearSalesElectricityProfit),'总电量':rnum(totalSum.currYearTradeElectricity),
        '当年电量':rnum(totalSum.currYearTradeElectricity),'当年收益':rnum(totalSum.currYearSalesElectricityProfit),
        '当月电量':rnum(totalSum.lastMonthTradeElectricity),'当月收益':rnum(totalSum.lastMonthSalesElectricityProfit),
        '电网当年收入':rnum(totalSum.currYearGridServiceRevenue),'电网当月收入':rnum(totalSum.lastMonthGridServiceRevenue),
      },
      '各省明细':provinces,
    });
  }
  if(!months.length)return {};
  const selected=months.find(m=>m['汇总']['当月收益']!==0)||months[0];
  return {
    '显示月份':selected['显示月份'],'显示年份':selected['显示年份'],'总收益':selected['汇总']['总收益'],
    '当年电量':selected['汇总']['当年电量'],'当年收益':selected['汇总']['当年收益'],
    '当月电量':selected['汇总']['当月电量'],'当月收益':selected['汇总']['当月收益'],
    '各省明细':selected['各省明细'],
    '电网服务收入':{'当年收入':selected['汇总']['电网当年收入'],'当月收入':selected['汇总']['电网当月收入']},
    '月份列表':months,
  };
}

function parseAlarms(raw){
  const rows=Array.isArray(raw?.data)?raw.data:[];
  return rows.filter(r=>r&&typeof r==='object').map(r=>{
    const out={};for(const [f,k] of Object.entries(ALARM_FIELD_MAP))out[f]=str(r[k]);return out;
  }).sort((a,b)=>str(b['上报时间']).localeCompare(str(a['上报时间'])));
}

function inPeriod(dateStr,period){
  if(!dateStr)return false;
  const d=new Date(String(dateStr).slice(0,10));
  if(Number.isNaN(d.getTime()))return false;
  const now=new Date();
  if(period==='day')return d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()&&d.getDate()===now.getDate();
  if(period==='month')return d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth();
  return d.getFullYear()===now.getFullYear();
}

// ---------------------------- 聚合主流程 ----------------------------
const cache={payload:{},overview:{},alarms:null,ts:0};
const CACHE_MS=Number(process.env.ENERGY_DIRECT_CACHE_MS||60000);

async function fetchAll(){
  const remarks=data().remarks||{};
  // 项目列表（三类）
  const projectRaw=await Promise.all(Object.values(PROJECT_APIS).map(a=>apiGet(DAPING+a,{projectName:''})));
  const groups={};
  Object.keys(PROJECT_APIS).forEach((cn,i)=>{
    const en={ '光伏项目':'photovoltaic','储能项目':'energy_storage','节能项目':'energy_save' }[cn];
    groups[en]=parseProjects(projectRaw[i],cn,remarks);
  });
  // 四个周期的总览
  const periods=['year','month','day'];
  const overviewByPeriod={};
  for(const period of periods){
    const results=await Promise.all(Object.values(BOARD_APIS).map(a=>apiGet(DAPING+a,{dateType:period}).catch(()=>null)));
    const payload={};
    Object.keys(BOARD_APIS).forEach((cn,i)=>{if(results[i]&&String(results[i].code)==='200'&&results[i].data&&typeof results[i].data==='object')payload[cn]=results[i].data;});
    if(Object.keys(payload).length)overviewByPeriod[period]=parseOverviewPeriod(period,payload);
  }
  // 售电：近 4 个月
  const now=new Date();
  const elecEntries=[];
  for(let i=0;i<4;i++){
    const d=new Date(now.getFullYear(),now.getMonth()-i,1);
    try{
      const r=await apiGet('/solarflux/api/electricity-stats',{year:d.getFullYear(),month:d.getMonth()+1,t:Date.now()},
        {'Authorization':'Bearer '+SOLARFLUX_TOKEN,'Cache-Control':'no-cache','Pragma':'no-cache'});
      if(r&&r.success)elecEntries.push(r);
    }catch{}
  }
  const electricity=parseElectricity(elecEntries);
  for(const p of periods){if(overviewByPeriod[p]&&Object.keys(electricity).length)overviewByPeriod[p]['售电数据']=electricity;}
  // 告警
  let alarms=[];
  try{alarms=parseAlarms(await apiGet(DAPING+'getDeviceDigitList',{dateType:'month'}));}catch{}
  return {groups,overviewByPeriod,alarms,electricity};
}

async function refresh(){
  const t=Date.now();
  if(cache.ts&&t-cache.ts<CACHE_MS&&cache.ready)return;
  try{
    const d=await fetchAll();
    cache.groups=d.groups;cache.overviewByPeriod=d.overviewByPeriod;cache.alarms=d.alarms;
    cache.electricity=d.electricity;cache.statistics=statisticsOf(d.groups);
    cache.ts=t;cache.ready=true;cache.error=null;
  }catch(e){cache.error=String(e?.message||e);if(!cache.ready)throw e;}
}

function overviewFor(period){
  const p=PERIOD_LABELS[period]?period:'month';
  const src=(cache.overviewByPeriod&&cache.overviewByPeriod[p])||{};
  const result={
    'period':p,'periodLabel':PERIOD_LABELS[p],
    'updateTime':new Date().toLocaleString('zh-CN',{hour12:false}),
    'generatedAt':new Date().toLocaleString('zh-CN',{hour12:false}),
    '数据来源接口':src['数据来源接口']||{},
  };
  for(const m of ['能源产出','售电数据','光伏','储能','节能','告警信息'])result[m]=src[m]!==undefined?src[m]:(m==='告警信息'?[]:{});
  result['设备发电明细']=[];result['天气数据']=[];
  if(!result['告警信息'].length&&Array.isArray(cache.alarms))result['告警信息']=cache.alarms;
  return result;
}

export async function getPayload(period='month',module=null){
  await refresh();
  const p=PERIOD_LABELS[period]?period:'month';
  const groups=cache.groups||{};
  if(module)return {[module]:groups[module]||[],'period':p};
  return {
    'statistics':cache.statistics||statisticsOf(groups),
    'period':p,'periodLabel':PERIOD_LABELS[p],
    'photovoltaic':groups.photovoltaic||[],'energy_storage':groups.energy_storage||[],
    'energy_save':groups.energy_save||[],
    'overview':overviewFor(p),
    'generatedAt':new Date().toLocaleString('zh-CN',{hour12:false}),
    'alignment':null,
    'source':'em.zdflower.com 公开接口直连',
  };
}

export async function getOverview(period='month'){await refresh();return overviewFor(PERIOD_LABELS[period]?period:'month');}

export async function getAlarms(period='month'){
  await refresh();
  const p=PERIOD_LABELS[period]?period:'month';
  const alarms=Array.isArray(cache.alarms)?cache.alarms:[];
  const filtered=alarms.filter(a=>inPeriod(a['上报时间'],p));
  return {'alarms':filtered,'total':alarms.length,'count':filtered.length,
    'period':p,'periodLabel':PERIOD_LABELS[p],
    'updateTime':new Date().toLocaleString('zh-CN',{hour12:false}),
    'generatedAt':new Date().toLocaleString('zh-CN',{hour12:false})};
}

export function health(){return {ok:true,mode:'direct',source:'em.zdflower.com',cached:!!cache.ready,
  cacheAge:cache.ts?Date.now()-cache.ts:null,error:cache.error||null};}
