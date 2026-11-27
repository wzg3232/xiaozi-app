// 真实数据来源：数据抓取自 meter.zdflower.com 电价预测交易平台。
// 该文件只读取本地快照 JSON，不含网络访问、不执行业务操作。
// prices 对应 Apifox /api/public/electricity/price 与 weather 的功能范围；
// load 对应 Apifox /api/public/electricity/load 的功能范围。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const snapshots={
  prices:'real-price-data.json',
  load:'real-load-data.json'
};
const meta=Object.freeze({
  real:true,
  sourceLabel:'真实数据',
  source:'meter.zdflower.com 电价预测交易平台',
  disclaimer:'数据为平台真实接口快照，仅供查看分析，不构成交易或调度依据'
});

export function createRealElectricity({json,fail}){
  const cache=new Map();
  function loadSnapshot(id){
    if(cache.has(id))return cache.get(id);
    try{
      const data=JSON.parse(readFileSync(join(here,snapshots[id]),'utf8'));
      cache.set(id,data);
      return data;
    }catch{
      throw fail(503,'真实数据暂不可用，请联系管理员');
    }
  }
  return {handle(req,res,url){
    const route=url.pathname.match(/^\/api\/enterprise\/real\/modules\/([a-z]+)$/);
    if(!route)return false;
    if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'真实数据仅支持查看');}
    const id=route[1];
    if(!Object.hasOwn(snapshots,id))throw fail(404,'该模块暂无真实数据源');
    const data=loadSnapshot(id);
    json(res,200,{
      moduleId:id,
      mode:'real',
      isReal:true,
      isDemo:false,
      meta,
      data:{
        metrics:data.metrics,
        series:data.series,
        ...(Array.isArray(data.strategies)?{strategies:data.strategies}:{}),
        unit:data.unit||'元/MWh',
        forecastDate:data.dataDate,
        historyDate:data.dataDate,
        province:data.province,
        source:data.source
      }
    });
    return true;
  }};
}
