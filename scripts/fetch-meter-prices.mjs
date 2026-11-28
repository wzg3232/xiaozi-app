// 从 meter.zdflower.com 电价预测交易平台抓取真实数据，生成/更新 real-forecast-bundle.json。
// 用法：
//   node scripts/fetch-meter-prices.mjs --days 30                 # 抓最近 30 天（默认）
//   node scripts/fetch-meter-prices.mjs --days 30 --dry-run       # 只探测，不写文件
//   node scripts/fetch-meter-prices.mjs --days 30 --since 2026-11-01  # 只抓该日之后
// 说明：
// - 数据全部来自平台真实接口 queryLineByDate / queryPriceAndParamsByDate，不补造。
// - 平台数据稀疏：未来日/当天可能为空、个别日曲线部分为 0，均如实记录。
// - 只保留最近 RETENTION_DAYS 天的 key，超期自动清理，避免快照无限膨胀。
// - 原子写入：先写临时文件并校验 JSON 可解析，再替换目标文件。
import {readFileSync, writeFileSync, renameSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const ROOT=join(here,'..');
const TARGET=join(ROOT,'server','real-forecast-bundle.json');
const BASE='https://meter.zdflower.com';
const USER=process.env.METER_USER||'admin';
const PASS=process.env.METER_PASS||'admin123';
const RETENTION_DAYS=30;
const PROVINCES={
  '130000':'河北省','320000':'江苏省','330000':'浙江省','340000':'安徽省',
  '360000':'江西省','370000':'山东省','450000':'广西壮族自治区'
};
const DATA_TYPES=['1','2','3','4','5','6'];
const DT_META={
  '1':{label:'实际日前电价',unit:'元/MWh'},
  '2':{label:'实际实时电价',unit:'元/MWh'},
  '3':{label:'日前预测',unit:'元/MWh'},
  '4':{label:'实时预测',unit:'元/MWh'},
  '5':{label:'负荷',unit:'MW'},
  '6':{label:'新能源出力',unit:'MW'}
};
const SOURCE='meter.zdflower.com 电价预测交易平台（queryLineByDate 真实快照）';
const PARAMS_META={
  source:'meter.zdflower.com 真实接口 queryPriceAndParamsByDate',
  note:'按省份+日期的真实参数快照；均价(dayMap)平台返回各省份相同，属平台数据问题，如实呈现'
};

const argv=process.argv.slice(2);
const arg=(name,def)=>{const i=argv.indexOf('--'+name);return i>=0?(argv[i+1]??def):def};
const has=n=>argv.includes('--'+n);
const DAYS=Math.min(RETENTION_DAYS,Math.max(1,Number(arg('days',30))||30));
const DRY=has('dry-run');
const SINCE=arg('since','');

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function dayOffset(n){const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-n);return d.toISOString().slice(0,10)}
function windowDates(){
  const out=[];
  for(let i=0;i<DAYS;i++){const d=dayOffset(i);if(SINCE&&d<SINCE)continue;out.push(d)}
  return out.sort();
}

let token=null;
async function request(path,body,tries=3){
  const headers={'Content-Type':'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  for(let t=0;t<tries;t++){
    try{
      const r=await fetch(BASE+path,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
      const j=await r.json();
      if(path==='/server/login'||j.code===200||j.code===0)return j;
      throw new Error('code='+j.code+' '+j.msg);
    }catch(e){
      if(t===tries-1)throw e;
      await sleep(500*(t+1));
    }
  }
}
async function login(){
  const j=await request('/server/login',{username:USER,password:PASS,code:'',uuid:''});
  token=j.token||(j.data&&j.data.token);
  if(!token)throw new Error('登录失败，未取得 token');
  console.log('登录成功');
}
function parseCurve(dt,data){
  const item=(Array.isArray(data)?data:[])[0]||{};
  const groups=Array.isArray(item.resultMap)?item.resultMap:[];
  const raw=groups.length>1?groups.reduce((a,b)=>(a.length>=b.length?a:b),[]):(groups[0]||[]);
  // 精简为 96 点 {t,v}；t 用平台返回的 time 的 HH:mm 部分。
  const pts=[];
  for(const p of raw){
    const time=String(p.time||p.currentTime||p.datetime||'');
    const t=/(\d{2}:\d{2})/.exec(time);
    let v;
    if(dt==='5')v=p.load??p.value;                         // 负荷优先 load 字段
    else if(dt==='6'){
      v=p.value;
      const wp=Number(p.windPower)||0,pv=Number(p.powerPv)||0;
      if(v==null||Number(v)===wp){v=wp+pv}                  // value 只是风电时补上光伏
    }else v=p.value;
    if(t&&v!=null&&Number.isFinite(Number(v)))pts.push({t:t[1],v:Number(v)});
  }
  return pts;
}
function parseParams(data){
  const d=data||{};
  const day=(Array.isArray(d.dayMap)?d.dayMap:[])[0]||{};
  const actual=(Array.isArray(d.actualMap)?d.actualMap:[])[0]||{};
  const w=Array.isArray(d.weatherMap)?d.weatherMap[0]:(d.weatherMap||{});
  const e=(Array.isArray(d.energyMap)?d.energyMap:[])[0]||{};
  const num=v=>{const n=Number(v);return Number.isFinite(n)?n:null};
  return {
    avgDay:day.todayAvg??null,avgActual:actual.todayAvg??null,
    weather:{temp:w.maxTemperature??null,wind:w.windSpeed??null,cloud:w.cloudcover??null},
    energy:{wind:num(e.totalWind),pv:num(e.totalPv),renew:num(e.totalRenewable)}
  };
}
async function fetchOneDay(prov,date){
  const range={startTime:date+' 00:00:00',endTime:date+' 23:59:59',provinceId:prov};
  const series={};
  for(const dt of DATA_TYPES){
    const j=await request('/server/business/forecast/queryLineByDate',{...range,gran:'96',dataType:dt});
    series[dt]=parseCurve(dt,j.data);
  }
  const pj=await request('/server/business/forecast/queryPriceAndParamsByDate',range);
  return {
    meta:{province:PROVINCES[prov],provinceId:prov,date,crawlDate:new Date().toISOString()},
    series,
    params:parseParams(pj.data)
  };
}
async function main(){
  const dates=windowDates();
  console.log(`窗口：最近 ${DAYS} 天，${dates.length} 个日期 × ${Object.keys(PROVINCES).length} 省 × ${DATA_TYPES.length+1} 接口`);
  console.log('日期：',dates.join(', '));
  if(DRY){console.log('dry-run：仅探测，不写文件');return}

  await login();
  const old=existsSync(TARGET)?JSON.parse(readFileSync(TARGET,'utf8')):{};
  const bundle={
    source:SOURCE,
    crawlDate:new Date().toISOString(),
    meta:DT_META,
    provinces:PROVINCES,
    data:{},
    paramsMeta:PARAMS_META
  };
  // 继承窗口内已有的真实数据（抓取失败时不会被清空），窗口外的按保留策略丢弃。
  const keep=new Set();
  for(const prov of Object.keys(PROVINCES))for(const d of dates)keep.add(prov+'_'+d);
  for(const [k,v] of Object.entries(old.data||{}))if(keep.has(k))bundle.data[k]=v;

  let ok=0,fail=0;
  const queue=[];
  for(const prov of Object.keys(PROVINCES))for(const d of dates)queue.push([prov,d]);
  const CONCURRENCY=4;
  let idx=0;
  async function worker(){
    while(idx<queue.length){
      const [prov,d]=queue[idx++];
      const k=prov+'_'+d;
      try{
        bundle.data[k]=await fetchOneDay(prov,d);
        ok++;
        if(ok%10===0)console.log(`  已抓 ${ok}/${queue.length} ...`);
      }catch(e){
        fail++;
        console.error(`  失败 ${k}: ${e.message}`);
        if(!bundle.data[k])console.error(`    ${k} 无旧数据，本次跳过`);
      }
    }
  }
  await Promise.all(Array.from({length:CONCURRENCY},worker));
  console.log(`抓取完成：成功 ${ok}，失败 ${fail}`);

  // 校验：至少有一天的真实数据，且每条记录 6 类齐全。
  const records=Object.entries(bundle.data);
  if(!records.length)throw new Error('没有任何数据，拒绝写入');
  for(const [k,r] of records){
    for(const dt of DATA_TYPES)if(!Array.isArray(r.series&&r.series[dt]))throw new Error(k+' 的 dataType '+dt+' 格式异常');
  }
  const tmp=TARGET+'.tmp';
  writeFileSync(tmp,JSON.stringify(bundle));
  JSON.parse(readFileSync(tmp,'utf8'));            // 写后校验可解析
  renameSync(tmp,TARGET);
  const withData=records.filter(([,r])=>r.series['1'].length>0).length;
  console.log(`已写入 ${TARGET}：${records.length} 条记录，其中 ${withData} 条有日前电价数据`);
  console.log('日期范围：',[...new Set(records.map(([k])=>k.slice(k.indexOf('_')+1)))].sort().join(', '));
}
main().catch(e=>{console.error('失败：',e.message);process.exit(1)});
