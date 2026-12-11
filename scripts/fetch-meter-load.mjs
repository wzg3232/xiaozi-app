// 从 meter.zdflower.com 抓取「用户负荷预测」真实数据，生成 server/real-load-forecast.json。
// 对应接口文档第 2 个接口 /api/public/electricity/load（用户负荷预测）。
// 真实接口：/server/business/load/queryLineData、queryIndexByDate、company/queryCompanyByProvinceId
// 用法：
//   node scripts/fetch-meter-load.mjs --dry-run        # 只探测登录与接口，不写文件
//   node scripts/fetch-meter-load.mjs                  # 抓取并写入
// 原则：数据全部来自平台真实接口，不补造；实际负荷/公司曲线为空时如实记录为空数组。
import {readFileSync, writeFileSync, renameSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const ROOT=join(here,'..');
const TARGET=join(ROOT,'server','real-load-forecast.json');
const BUNDLE=join(ROOT,'server','real-forecast-bundle.json');
const BASE='https://meter.zdflower.com';
const USER=process.env.METER_USER||'admin';
const PASS=process.env.METER_PASS||'admin123';
const PROVINCES={
  '130000':'河北省','320000':'江苏省','330000':'浙江省','340000':'安徽省',
  '360000':'江西省','370000':'山东省','450000':'广西壮族自治区'
};
const argv=process.argv.slice(2);
const DRY=argv.includes('--dry-run');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

let token=null;
async function request(path,body,method='POST',tries=3){
  const headers={'Content-Type':'application/json'};
  if(token){headers.Authorization='Bearer '+token;headers['Admin-Token']=token;}
  for(let t=0;t<tries;t++){
    try{
      const r=await fetch(BASE+path,{method,headers,body:method==='GET'?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
      const j=await r.json();
      if(path==='/server/login'||j.code===200||j.code===0)return j;
      throw new Error('code='+j.code+' '+j.msg);
    }catch(e){if(t===tries-1)throw e;await sleep(500*(t+1))}
  }
}
async function login(){
  const j=await request('/server/login',{username:USER,password:PASS,code:'',uuid:''});
  token=j.token||(j.data&&j.data.token);
  if(!token)throw new Error('登录失败，未取得 token');
  console.log('登录成功');
}
// 平台 96 点（每 15 分钟）抽稀为 48 点（每 30 分钟），与电价视图的 48 点时间轴对齐。
function to48(raw){
  const pts=[];
  for(let i=0;i<raw.length;i+=2){
    const p=raw[i];
    const time=String(p.datetime||p.time||p.currentTime||'');
    const m=/(\d{2}:\d{2})/.exec(time);
    const v=p.loadValue??p.value;
    if(m&&v!=null&&Number.isFinite(Number(v)))pts.push({t:m[1],v:Number(v)});
  }
  return pts;
}
function curveOf(j){
  const arr=Array.isArray(j.data)?j.data:[];
  const groups=arr[0]&&Array.isArray(arr[0].loadVos)?arr[0].loadVos:[];
  const raw=groups.length>1?groups.reduce((a,b)=>a.length>=b.length?a:b,[]):(groups[0]||[]);
  return to48(raw);
}
function idxOf(j){
  const d=(j&&j.data)||{};
  const num=v=>{const n=Number(v);return Number.isFinite(n)?n:null};
  const lm=d.loadMap||{},wk=d.weekMap||{},yr=d.yearMap||{},wt=d.weatherMap||{};
  return {
    forecastSum:num(lm.forecastSum),actualSum:num(lm.actualSum),diff:num(lm.diff),
    week:{forecastAvgCurrent:num(wk.forecastAvgCurrent),forecastChangeRate:num(wk.forecastChangeRate),
          actualAvgCurrent:num(wk.actualAvgCurrent),actualChangeRate:num(wk.actualChangeRate)},
    year:{actualCurrentYear:num(yr.actualCurrentYear),actualYoYRate:num(yr.actualYoYRate),
          forecastCurrentYear:num(yr.forecastCurrentYear)},
    weather:{temp:num(wt.maxTemperature),wind:num(wt.windSpeed),cloud:num(wt.cloudcover)}
  };
}
function datesFromBundle(){
  try{
    const b=JSON.parse(readFileSync(BUNDLE,'utf8'));
    return [...new Set(Object.keys(b.data||{}).map(k=>k.slice(k.indexOf('_')+1)))].sort();
  }catch{return []}
}
async function main(){
  await login();
  const dates=datesFromBundle();
  console.log(`日期 ${dates.length} 天：${dates[0]} ~ ${dates[dates.length-1]}`);
  if(!dates.length)throw new Error('电价快照无日期，无法确定抓取窗口');
  if(DRY){
    const j=await request('/server/business/load/queryLineData',{startTime:dates[dates.length-1]+' 00:00:00',endTime:dates[dates.length-1]+' 23:59:59',gran:'96',companyId:null,dataType:'1'});
    console.log('dry-run 预测负荷点数=',curveOf(j).length);
    return;
  }

  const bundle={
    source:'meter.zdflower.com 用户负荷预测真实接口（queryLineData / queryIndexByDate / queryCompanyByProvinceId）',
    note:'预测负荷(dataType=1)为真实曲线；实际负荷(dataType=2)平台返回空数组，如实记录；公司曲线平台亦返回空，仅保留真实公司名。',
    crawlDate:new Date().toISOString(),
    provinces:PROVINCES,
    dates,
    companies:{},
    data:{}
  };

  const queue=[];
  for(const prov of Object.keys(PROVINCES))for(const d of dates)queue.push([prov,d]);
  let idx=0,ok=0,fail=0;
  async function worker(){
    while(idx<queue.length){
      const [prov,d]=queue[idx++],k=prov+'_'+d;
      try{
        const range={startTime:d+' 00:00:00',endTime:d+' 23:59:59',gran:'96',companyId:null};
        const fc=curveOf(await request('/server/business/load/queryLineData',{...range,dataType:'1'}));
        const ac=curveOf(await request('/server/business/load/queryLineData',{...range,dataType:'2'}));
        const ix=idxOf(await request('/server/business/load/queryIndexByDate',{...range,dataType:'1'}));
        bundle.data[k]={provinceId:prov,provinceName:PROVINCES[prov],date:d,forecast:fc,actual:ac,index:ix};
        ok++;if(ok%20===0)console.log(`  已抓 ${ok}/${queue.length} ...`);
      }catch(e){fail++;console.error(`  失败 ${k}: ${e.message}`)}
    }
  }
  await Promise.all(Array.from({length:4},worker));

  for(const prov of Object.keys(PROVINCES)){
    try{
      const j=await request('/server/business/company/queryCompanyByProvinceId?provinceId='+prov,{},'GET');
      bundle.companies[prov]=Array.isArray(j.data)?j.data.map(c=>({id:c.id,name:c.name,weightName:c.weightName||null})):[];
    }catch(e){bundle.companies[prov]=[];console.error('  公司列表失败 '+prov+': '+e.message)}
  }

  const records=Object.entries(bundle.data);
  if(!records.length)throw new Error('没有任何数据，拒绝写入');
  for(const [k,r] of records){
    if(!Array.isArray(r.forecast)||!Array.isArray(r.actual))throw new Error(k+' 曲线格式异常');
  }
  const tmp=TARGET+'.tmp';
  writeFileSync(tmp,JSON.stringify(bundle));
  JSON.parse(readFileSync(tmp,'utf8'));
  renameSync(tmp,TARGET);
  const withFc=records.filter(([,r])=>r.forecast.length).length;
  const withAc=records.filter(([,r])=>r.actual.length).length;
  console.log(`完成：成功 ${ok}，失败 ${fail}；写入 ${TARGET}`);
  console.log(`记录 ${records.length} 条，有预测负荷 ${withFc} 条，有实际负荷 ${withAc} 条`);
  console.log('公司：'+Object.entries(bundle.companies).map(([p,c])=>PROVINCES[p]+c.length+'家').join('、'));
}
main().catch(e=>{console.error('失败：',e.message);process.exit(1)});
