// 真实电价预测数据源：数据抓取自 meter.zdflower.com 电价预测交易平台。
// 该文件只读取本地快照 real-price-data.json，不含网络访问、不执行业务操作。
// 对应 Apifox 文档 /api/public/electricity/price 与 weather 的功能范围。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const here=dirname(fileURLToPath(import.meta.url));
const snapshotPath=join(here,'real-price-data.json');
const meta=Object.freeze({
  real:true,
  sourceLabel:'真实数据',
  source:'meter.zdflower.com 电价预测交易平台',
  disclaimer:'数据为平台真实接口快照，仅供查看分析，不构成交易或调度依据'
});

export function createRealElectricity({json,fail}){
  let cache=null;
  function load(){
    if(cache)return cache;
    try{
      const data=JSON.parse(readFileSync(snapshotPath,'utf8'));
      cache=data;
      return data;
    }catch{
      throw fail(503,'真实电价数据暂不可用，请联系管理员');
    }
  }
  return {handle(req,res,url){
    const route=url.pathname.match(/^\/api\/enterprise\/real\/modules\/([a-z]+)$/);
    if(!route)return false;
    if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'真实数据仅支持查看');}
    const id=route[1];
    if(id!=='prices')throw fail(404,'该模块暂无真实数据源');
    const data=load();
    json(res,200,{
      moduleId:id,
      mode:'real',
      isReal:true,
      isDemo:false,
      meta,
      data:{
        metrics:data.metrics,
        series:data.series,
        strategies:data.strategies,
        unit:'元/MWh',
        forecastDate:data.dataDate,
        historyDate:data.dataDate,
        province:data.province,
        source:data.source
      }
    });
    return true;
  }};
}
