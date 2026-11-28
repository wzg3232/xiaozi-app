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

test('real prices default keeps rich metrics but aligns price and load on one province/date',()=>{
  const {call}=makeApp();
  const d=call(null);
  assert.equal(d.province,'江苏省');
  assert.equal(d.forecastDate,'2026-11-26');
  assert.equal(d.load.province,'江苏省','负荷省份应与电价省份一致，不得错配');
  assert.equal(d.load.forecastDate,'2026-11-26');
  assert.ok(d.metrics.length>=6,'默认仍保留 6 项核心指标');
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
  assert.equal(other.forecastDate,'2026-11-26','无关关键词应回退到默认快照');
  assert.equal(other.query.provinceCode,'320000');
});

test('empty platform dataType is reported empty, never fabricated',()=>{
  const {call}=makeApp();
  const d=call('江苏 2026-11-24');
  assert.equal(d.seriesByType['3'].length,0,'江苏 11-24 日前预测平台返回空');
  const hebei=call('河北 2026-11-24');
  assert.equal(hebei.seriesByType['3'].length,96,'河北 11-24 日前预测有真实数据');
});
