// 真实数据来源：数据抓取自 meter.zdflower.com 电价预测交易平台。
// 该文件只读取本地快照 JSON，不含网络访问、不执行业务操作。
// 公开入口只有电价预测；负荷预测是电价预测的一部分，作为辅助数据随电价接口返回，
// 对应 Apifox /api/public/electricity/price、weather、load 的功能范围。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
// 只有 prices 是公开路由；load 只被 prices 内部引用，不单独暴露。
const publicModules=Object.freeze(['prices']);
const sources=Object.freeze({
  prices:'real-price-data.json',
  load:'real-load-data.json'
});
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
    ...(Array.isArray(data.strategies)?{strategies:data.strategies}:{}),
    unit:data.unit||'元/MWh',
    forecastDate:data.dataDate,
    historyDate:data.dataDate,
    province:data.province,
    source:data.source
  });
  return {handle(req,res,url){
    const route=url.pathname.match(/^\/api\/enterprise\/real\/modules\/([a-z]+)$/);
    if(!route)return false;
    if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'真实数据仅支持查看');}
    const id=route[1];
    if(!publicModules.includes(id))throw fail(404,'该模块暂无真实数据源');
    const data=loadSnapshot(id);
    const payload={
      moduleId:id,
      mode:'real',
      isReal:true,
      isDemo:false,
      meta,
      data:shape(data)
    };
    // 负荷预测属于电价预测的一部分：电价接口附带同一天的负荷快照，
    // 便于在同一个页面内同时展示电价曲线与负荷曲线。
    if(id==='prices')payload.data.load=shape(loadSnapshot('load'));
    json(res,200,payload);
    return true;
  }};
}
