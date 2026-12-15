// 真实数据来源：数据抓取自 meter.zdflower.com 电价预测交易平台。
// 该文件只读取本地快照 JSON，不含网络访问、不执行业务操作。
// 公开入口只有电价预测，对应 Apifox /api/public/electricity/price 的功能范围。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const publicModules=Object.freeze(['prices']);
const sources=Object.freeze({
  prices:'real-price-data.json',
  series:'real-price-series.json',
  load:'real-load-data.json',
  forecast:'real-forecast-bundle.json',
  loadForecast:'real-load-forecast.json',
  weather:'platform-weather.json'
});
const meta=Object.freeze({
  real:true,
  sourceLabel:'真实数据',
  source:'meter.zdflower.com 电价预测交易平台',
  disclaimer:'数据为平台真实接口快照，仅供查看分析，不构成交易或调度依据'
});

// 默认展示河北省「最新有真实数据的一天」，与演示页默认只选最新一天一致。
// 具体日期从快照动态计算（随抓取脚本滚动更新），DEFAULT_DATE 仅作快照异常时的兜底。
const DEFAULT_PROV='130000', DEFAULT_DATE='2026-11-24';
function latestAvailableDate(bundle,prov){
  const dates=Object.keys(bundle.data||{})
    .filter(key=>key.startsWith(prov+'_'))
    .map(key=>key.slice(prov.length+1))
    .filter(d=>{
      const rec=bundle.data[prov+'_'+d];
      return rec&&Array.isArray(rec.series&&rec.series['1'])&&rec.series['1'].length>0;
    })
    .sort();
  return dates.length?dates[dates.length-1]:DEFAULT_DATE;
}

// 从查询串里解析省份与日期。支持“江苏 2026-11-24”“2026-11-24”“河北省”“320000”等写法。
function parseQuery(q,bundle){
  const text=String(q||'').trim();
  let prov=null,date=null;
  const dm=text.match(/(20\d{2})-(\d{2})-(\d{2})/);
  if(dm)date=dm[0];
  const short=text.match(/(?:^|\D)(\d{1,2})月(\d{1,2})日?(?:\D|$)/);
  if(!date&&short)date='2026-'+short[1].padStart(2,'0')+'-'+short[2].padStart(2,'0');
  for(const [code,name] of Object.entries(bundle.provinces||{})){
    if(text.includes(code)||text.includes(name)||text.includes(name.replace('省','').replace('自治区','').replace('壮',''))) {prov=code;break;}
  }
  return {prov,date};
}

// 把精简曲线 [{t,v}] 转成前端图表约定的 [{hour,predicted/actual/value}]。
const toRows=(pts,key)=>(Array.isArray(pts)?pts:[]).map(p=>({hour:p.t,[key]:p.v}));

function shapeFromBundle(bundle,prov,date,loadBundle,weatherSnap){
  const rec=bundle.data[prov+'_'+date];
  if(!rec)return null;
  const s=rec.series||{},m=rec.meta||{};
  const dt1=s['1']||[],dt2=s['2']||[];
  const series=dt1.map((p,i)=>({hour:p.t,predicted:p.v,actual:dt2[i]?dt2[i].v:null}));
  const avg=arr=>{if(!arr.length)return null;return Math.round(arr.reduce((a,b)=>a+b.v,0)/arr.length*100)/100;};
  const dayAvg=avg(dt1),realAvg=avg(dt2);
  // 6 项核心指标全部来自该省该日的真实参数快照（queryPriceAndParamsByDate），
  // 默认与显式查询走同一来源，避免「一查询指标就变少」与省份/日期错配。
  const params=rec.params||{},weather=params.weather||{},energy=params.energy||{};
  const num=value=>{const n=Number(value);return Number.isFinite(n)?n:null;};
  const metrics=[
    {label:'日前均价',value:dayAvg,unit:'元/MWh',hint:'真实接口 · 实际日前电价均值'},
    {label:'实时均价',value:realAvg,unit:'元/MWh',hint:'真实接口 · 实际实时电价均值'},
    {label:'最高温度',value:num(weather.temp),unit:'°C',hint:'真实接口 · 天气参数'},
    {label:'新能源总出力',value:num(energy.renew),unit:'万kWh',hint:'真实接口 · energyMap.totalRenewable'},
    {label:'光伏出力',value:num(energy.pv),unit:'万kWh',hint:'真实接口 · energyMap.totalPv'},
    {label:'风电出力',value:num(energy.wind),unit:'万kWh',hint:'真实接口 · energyMap.totalWind'}
  ];
  const seriesByType={};
  // 负荷(dt5)与其余 5 类统一作为出清电价预测的折叠面板，字段同为 value。
  for(const dt of ['1','2','3','4','5','6'])seriesByType[dt]=toRows(s[dt],'value');
  // 平台式「单类型 × 多日」数据：该省有数据的真实日期、全部 6 类，供电价曲线按类型切换叠加各日。
  // 展示上限：最多最近 7 天（一个周周期）。30 天全量仍留在 bundle，按日期查询可取任意一天。
  const CHART_DAYS=7;
  const multiDay={province:m.province||bundle.provinces[prov],provinceCode:prov,dates:[],meta:bundle.meta,byType:{}};
  const available=Object.keys(bundle.data||{})
    .filter(key=>key.startsWith(prov+'_'))
    .map(key=>key.slice(prov.length+1))
    .filter(d=>{
      const rec=bundle.data[prov+'_'+d];
      return rec&&Array.isArray(rec.series&&rec.series['1'])&&rec.series['1'].length>0;
    })
    .sort();
  const shown=available.slice(-CHART_DAYS);
  for(const d of shown){
    const rec=bundle.data[prov+'_'+d];
    multiDay.dates.push(d);
    for(const dt of ['1','2','3','4','5','6']){
      (multiDay.byType[dt]=multiDay.byType[dt]||[]).push({date:d,rows:toRows((rec.series||{})[dt],'value')});
    }
  }
  multiDay.totalAvailable=available.length;
  multiDay.allDates=available;
  multiDay.clipped=available.length>shown.length;
  // 用户负荷预测（文档接口2）：预测负荷真实曲线注入 dt 'f'；实际负荷平台返回空，注入 dt 'a'（空数组，照实展示）。
  // 与电价共用同一展示日期窗口，仅取该省真实存在负荷快照的日期；缺失日照实留空，不补造。
  if(loadBundle&&loadBundle.data){
    const dayMeta={...(multiDay.meta||{})};
    dayMeta['f']={label:'预测负荷',unit:'MW'};
    dayMeta['a']={label:'实际负荷',unit:'MW'};
    multiDay.meta=dayMeta;
    for(const d of shown){
      const lr=loadBundle.data[prov+'_'+d];
      (multiDay.byType['f']=multiDay.byType['f']||[]).push({date:d,rows:toRows(lr&&lr.forecast,'value')});
      (multiDay.byType['a']=multiDay.byType['a']||[]).push({date:d,rows:toRows(lr&&lr.actual,'value')});
    }
    multiDay.loadCompanies=loadBundle.companies&&loadBundle.companies[prov]||[];
    multiDay.loadNote=loadBundle.note;
  }
  // 省级气象预测：与平台「省级气象与电价预测」同源——中长期逐日（province-weather.json）
  // 与短期逐时 48h（weatherByCode），四要素总辐照/气温/风速/降水，字段为空照实留空。
  const wx=weatherSnap&&weatherSnap.provinces&&weatherSnap.provinces[prov];
  const wm=(weatherSnap&&weatherSnap.meta)||{};
  multiDay.weather=wx?{
    province:wx.name||m.province||bundle.provinces[prov],
    provinceCode:prov,
    meta:{
      provider:wm.provider||'',model:wm.model||'',issuedAt:wm.issuedAt||'',refreshAsOf:wm.refreshAsOf||'',
      startDate:wm.startDate||'',endDate:wm.endDate||'',source:wm.source||''
    },
    daily:wx.daily||[],
    hourly:wx.hourly||[],
    hourlyRange:(wx.hourly&&wx.hourly.length)?[wx.hourly[0].t,wx.hourly[wx.hourly.length-1].t]:[]
  }:{
    province:m.province||bundle.provinces[prov],provinceCode:prov,meta:{},daily:[],hourly:[],hourlyRange:[]
  };
  const loadRows=toRows(s['5'],'predicted');
  const load={
    source:bundle.source,forecastDate:date,province:m.province||bundle.provinces[prov],
    unit:'MW',metrics:loadRows.length?[{label:'预测总负荷',value:loadRows[loadRows.length-1].predicted,unit:'MW'}]:[],
    series:loadRows
  };
  return {
    metrics,series,unit:'元/MWh',forecastDate:date,historyDate:date,
    province:m.province||bundle.provinces[prov],source:bundle.source,
    seriesByType,dataTypeMeta:bundle.meta,load,multiDay,
    query:{provinceCode:prov,date}
  };
}

export function createRealElectricity({json,fail}){
  const cache=new Map();
  function loadSnapshot(id){
    if(cache.has(id))return cache.get(id);
    try{
      const data=JSON.parse(readFileSync(join(here,sources[id]),'utf8'));
      cache.set(id,data);
      return data;
    }catch{
      throw fail(503,'真实数据暂不可用，请联系管理员');
    }
  }
  const shape=data=>({
    metrics:data.metrics,
    series:data.series,
    unit:data.unit||'元/MWh',
    forecastDate:data.dataDate,
    historyDate:data.dataDate,
    province:data.province,
    source:data.source,
    // 出清电价预测 dataType 1/2/3/4/6 的真实曲线与负荷曲线（dataType 5）
    seriesByType:loadSnapshot('series').series,
    dataTypeMeta:loadSnapshot('series').dataTypeMeta,
    load:loadSnapshot('load')
  });
  return {handle(req,res,url){
    const route=url.pathname.match(/^\/api\/enterprise\/real\/modules\/([a-z]+)$/);
    if(!route)return false;
    if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'真实数据仅支持查看');}
    const id=route[1];
    if(!publicModules.includes(id))throw fail(404,'该模块暂无真实数据源');
    const data=loadSnapshot(id);
    let shaped=shape(data);
    // 电价模块：默认与查询都用同一份“省份+日期”真实快照驱动曲线与负荷，避免省份/日期错配。
    if(id==='prices'){
      const bundle=loadSnapshot('forecast');
      const {prov,date}=parseQuery(url.searchParams.get('q'),bundle);
      const keyProv=prov||DEFAULT_PROV, keyDate=date||latestAvailableDate(bundle,keyProv);
      // 明确指定了日期但该省该日无真实数据时，如实告知，不静默回退到默认日期。
      // （无日期关键词或无关关键词仍走默认快照，保持原有回退行为。）
      if(date&&prov&&!bundle.data[keyProv+'_'+keyDate]){
        throw fail(404,`${bundle.provinces[keyProv]||keyProv} ${keyDate} 暂无真实数据，请用可查日期：${Object.keys(bundle.data).filter(k=>k.startsWith(keyProv+'_')).map(k=>k.slice(keyProv.length+1)).sort().slice(-7).join('、')}`);
      }
      const loadBundle=loadSnapshot('loadForecast');
      const selected=shapeFromBundle(bundle,keyProv,keyDate,loadBundle,loadSnapshot('weather'));
      // 默认与显式查询统一走同一份「省份+日期」快照：指标、曲线、负荷、多日数据全部同源，
      // 既消除省份/日期错配，也避免默认 6 项、一查询就掉到 2 项的跳变。
      if(selected)shaped=selected;
    }
    const payload={
      moduleId:id,
      mode:'real',
      isReal:true,
      isDemo:false,
      meta,
      data:shaped
    };
    json(res,200,payload);
    return true;
  }};
}
