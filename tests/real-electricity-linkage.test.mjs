import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealElectricity} from '../server/real-electricity.mjs';

function makeApp(){
  let payload=null,status=null;
  const app=createRealElectricity({
    json:(res,code,data)=>{status=code;payload=data;},
    fail:(code,message)=>{const e=new Error(message);e.code=code;return e;}
  });
  return {
    app,result:()=>({status,payload}),
    call(q){
      const url=new URL('http://localhost/api/enterprise/real/modules/prices'+(q!==null?'?q='+encodeURIComponent(q):''));
      app.handle({method:'GET'}, {setHeader(){}}, url);
      return payload.data;
    }
  };
}

test('real prices default shows Hebei latest available day with six linked metrics and no mismatch',()=>{
  const {call}=makeApp();
  const d=call(null);
  assert.equal(d.province,'河北省');
  // 默认日期动态取最新有真实数据的一天，与演示页「默认只选最新一天」一致
  assert.equal(d.forecastDate,'2026-11-26');
  assert.equal(d.load.province,'河北省','负荷省份应与电价省份一致，不得错配');
  assert.equal(d.load.forecastDate,'2026-11-26');
  assert.equal(d.metrics.length,6,'首屏与查询均为 6 项指标，不跳变');
  assert.deepEqual(d.metrics.map(item=>item.label),['日前均价','实时均价','最高温度','新能源总出力','光伏出力','风电出力']);
  assert.ok(d.multiDay.byType['3'].filter(x=>x.rows.length).length>=3,'默认日期日前预测有真实数据，首屏能看到预测曲线');
  assert.ok(d.multiDay.dates.length<=7,'多日曲线最多展示 7 天，避免图上线条过多');
  assert.ok(d.multiDay.totalAvailable>=29,'30 天真实快照已就绪，超出展示窗口的数据仍可查询');
  assert.equal(d.multiDay.allDates.length,d.multiDay.totalAvailable);
});

test('real price metrics follow queried province/date and never fall back to another snapshot',()=>{
  const {call}=makeApp();
  const hebei=call('河北 2026-11-24'),jiangsu=call('江苏 2026-11-24');
  assert.equal(hebei.metrics.length,6);assert.equal(jiangsu.metrics.length,6,'查询后仍是 6 项，不跳变');
  const temp=d=>d.metrics.find(item=>item.label==='最高温度').value;
  const renew=d=>d.metrics.find(item=>item.label==='新能源总出力').value;
  assert.equal(temp(hebei),3.295);assert.equal(temp(jiangsu),13.67,'温度应随省份真实变化');
  assert.equal(renew(hebei),1058862.08);assert.equal(renew(jiangsu),2938191.13,'新能源出力应随省份真实变化');
  const hebei26=call('河北 2026-11-26');
  assert.equal(hebei26.metrics.length,6,'实时电价为空的日期仍保留 6 项，空值如实呈现');
  assert.equal(hebei26.metrics.find(item=>item.label==='实时均价').value,null,'该日无实际实时电价，均价为空而非补造');
});

test('real prices follow queried date: 2026-11-24 is not 2026-11-26',()=>{
  const {call}=makeApp();
  const d=call('江苏 2026-11-24');
  assert.equal(d.forecastDate,'2026-11-24');
  assert.equal(d.query.date,'2026-11-24');
  assert.notEqual(d.seriesByType['1'][0].value,424.9,'11-24 首点不应等于 11-26 首点');
  assert.equal(d.load.forecastDate,'2026-11-24');
  assert.equal(d.load.query===undefined,true);
});

test('real prices follow queried province across price and load',()=>{
  const {call}=makeApp();
  const hebei=call('河北 2026-11-24');
  assert.equal(hebei.province,'河北省');
  assert.equal(hebei.load.province,'河北省');
  assert.equal(hebei.query.provinceCode,'130000');
  const jiangsu=call('江苏 2026-11-24');
  assert.notEqual(hebei.seriesByType['1'][0].value,jiangsu.seriesByType['1'][0].value,'不同省份日前电价应真实不同');
  assert.equal(hebei.seriesByType['5'].length,96,'负荷作为第 6 类面板并入 seriesByType');
  assert.notEqual(hebei.seriesByType['5'][0].value,jiangsu.seriesByType['5'][0].value,'不同省份负荷曲线应真实不同');
});

test('real prices accept bare date or province and ignore unrelated keywords',()=>{
  const {call}=makeApp();
  assert.equal(call('2026-11-25').forecastDate,'2026-11-25');
  assert.equal(call('浙江').province,'浙江省');
  const other=call('储能收益');
  assert.equal(other.forecastDate,'2026-11-26','无关关键词应回退到默认的最新有数据日');
  assert.equal(other.query.provinceCode,'130000');
});

test('explicit missing province/date is reported, never silently falls back to default',()=>{
  const {app}=makeApp();
  const url=new URL('http://localhost/api/enterprise/real/modules/prices?q='+encodeURIComponent('山东 2026-11-22'));
  let thrown=null;
  try{app.handle({method:'GET'},{setHeader(){}},url)}catch(e){thrown=e}
  assert.ok(thrown,'山东 11-22 平台接口报错无数据，应明确告知');
  assert.equal(thrown.code,404);
  assert.match(thrown.message,/暂无真实数据/);
  assert.match(thrown.message,/可查日期/);
});

test('empty platform dataType is reported empty, never fabricated',()=>{
  const {call}=makeApp();
  const d=call('江苏 2026-11-24');
  assert.equal(d.seriesByType['3'].length,0,'江苏 11-24 日前预测平台返回空');
  const hebei=call('河北 2026-11-24');
  assert.equal(hebei.seriesByType['3'].length,96,'河北 11-24 日前预测有真实数据');
});
