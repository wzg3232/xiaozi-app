const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=value=>!['number','string'].includes(typeof value)||value===''?null:Number.isFinite(Number(value))?Number(value):null;
const display=value=>value===null||value===undefined||value===''?'—':typeof value==='number'?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:3}).format(value):String(value);

// Presentation copy applies only to the application's fixed fixtures. Enterprise
// source records and user-authored text are passed through unchanged.
const documentCopy={
  'demo-storage-safety':{title:'储能电站日常巡检',excerpt:'按电池、温控、消防与告警四类整理巡检记录。',content:'电池状态\n记录电池组运行状态、温度、SOC 与异常情况，便于跟踪状态变化。\n\n温控与消防\n记录温控系统运行情况、消防设施检查结果和需要跟进的问题。\n\n告警复核\n记录告警发生时间、影响范围、复核结果、处理责任人与后续跟进节点。\n\n巡检归档\n按日期保存巡检记录，汇总待处理事项，并在完成后补充处理记录。'},
  'demo-tariff-primer':{title:'峰谷电价与储能收益基础',excerpt:'整理峰、平、谷时段与储能收益分析的常用指标。',content:'时段划分\n将电价按峰、平、谷时段汇总，比较不同时段的用能成本。\n\n收益分析\n结合充放电量、电价差、转换效率与电池使用成本，整理储能收益测算。\n\n结果跟踪\n按日期保留测算依据，对比计划与执行结果，持续更新成本和收益记录。'},
  'demo-project-acceptance':{title:'光伏项目验收资料清单',excerpt:'汇总设计资料、设备台账、测试记录与交付文件。',content:'设计资料\n整理设计说明、图纸版本和设计变更记录。\n\n设备与测试\n汇总设备台账、安装记录、测试记录和调试报告。\n\n问题闭环\n逐项登记问题、责任人、整改期限与复核结果。\n\n交付归档\n归集验收记录、交付签字页和移交文件，并记录最终资料版本。'},
  'demo-office-process':{title:'内部申请填写说明',excerpt:'整理申请草稿、提交待办、审批人与处理结果。',content:'填写申请\n选择请假、出差、报销或采购流程，填写日期、金额、原因等对应信息。\n\n保存草稿\n尚未填写完成的申请可保存为草稿，稍后继续编辑。\n\n提交与处理\n提交前核对申请内容。提交后的申请可在“我的申请”中查看状态，审批人在“待我处理”中处理分配的申请。\n\n查询记录\n申请详情保留提交、撤回和审批处理记录，方便跟踪进度。'}
};
const projectCopy={
  'demo-south-storage':{name:'南园区光储一体化',description:'现场勘查、方案确认、设备联调与项目验收',owner:'光储项目组'},
  'demo-north-energy':{name:'北园区能源管理',description:'能耗采集、业务看板上线与试运行',owner:'能源管理项目组'},
  'demo-tariff-platform':{name:'电价分析平台',description:'需求确认、数据验证与分析报告交付',owner:'电价分析项目组'}
};
const metricLabels={'样例预测均价':'预测均价','样例预测最高价':'预测最高价','样例预测最低价':'预测最低价','样例峰谷价差':'峰谷价差','示例项目数':'项目数量'};
const deviceNames={'光伏逆变器组（示例）':'光伏逆变器组','储能电池组（示例）':'储能电池组','园区计量网关（示例）':'园区计量网关'};
function presentDocument(document){return documentCopy[document?.id]?{...document,...documentCopy[document.id]}:document;}
export function presentBusinessData(result,{mode='enterprise'}={}){
  if(mode!=='demo'||result?.isDemo!==true||!result.data||typeof result.data!=='object')return result?.data;
  const data=result.data;
  return {...data,
    ...(Array.isArray(data.metrics)?{metrics:data.metrics.map(item=>({...item,label:metricLabels[item.label]||item.label,hint:''}))}:{}),
    ...(Array.isArray(data.devices)?{devices:data.devices.map(item=>({...item,name:deviceNames[item.name]||item.name}))}:{}),
    ...(Array.isArray(data.documents)?{documents:data.documents.map(presentDocument)}:{}),
    ...(Array.isArray(data.projects)?{projects:data.projects.map(item=>projectCopy[item.id]?{...item,...projectCopy[item.id],milestones:(item.milestones||[]).map(milestone=>milestone.name==='样例验证'?{...milestone,name:'数据验证'}:milestone)}:item)}:{})
  };
}

export function chartGeometry(rows,keys,{width=600,height=150}={}){
  const source=Array.isArray(rows)?rows.slice(0,96):[];
  const values=source.flatMap(row=>keys.map(key=>number(row?.[key]))).filter(value=>value!==null);
  if(!source.length||!values.length)return null;
  const min=Math.min(0,...values),max=Math.max(1,...values),range=max-min;
  const lines=keys.map(key=>({key,points:source.map((row,index)=>{const value=number(row?.[key]);return value===null?null:{x:source.length===1?width/2:index/(source.length-1)*width,y:height-(value-min)/range*height,value};}).filter(Boolean)}));
  return {width,height,min,max,lines,labels:source.map(row=>String(row.hour??''))};
}

function chart(rows,series,unit,title){
  const geometry=chartGeometry(rows,series.map(item=>item.key));if(!geometry)return '<p class="data-empty">数据源未提供可绘制的时间序列。</p>';
  const {width,height}=geometry;
  return `<section class="data-chart"><div class="data-section-title"><h3>${esc(title)}</h3><span>${esc(unit)}</span></div><div class="data-chart-legend">${series.map(item=>`<span><i style="background:${item.color}"></i>${esc(item.label)}</span>`).join('')}</div><svg class="enterprise-line-chart" viewBox="0 0 650 205" role="img" aria-label="${esc(title)}，单位${esc(unit)}"><g transform="translate(35,12)">${[0,.5,1].map(fraction=>`<line x1="0" y1="${height*fraction}" x2="${width}" y2="${height*fraction}" stroke="#eee7f2" stroke-dasharray="3 5"/><text x="-7" y="${height*fraction+3}" text-anchor="end">${esc(display(geometry.max-(geometry.max-geometry.min)*fraction))}</text>`).join('')}${geometry.lines.map((line,index)=>`<polyline points="${line.points.map(point=>point.x.toFixed(2)+','+point.y.toFixed(2)).join(' ')}" fill="none" stroke="${series[index].color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}${geometry.labels.map((label,index)=>index===0||index===geometry.labels.length-1||index%4===0?`<text x="${geometry.labels.length===1?width/2:index/(geometry.labels.length-1)*width}" y="${height+25}" text-anchor="middle">${esc(label)}</text>`:'').join('')}</g></svg></section>`;
}
function metrics(items){
  if(!Array.isArray(items)||!items.length)return '';
  return `<div class="data-metrics">${items.slice(0,8).map(item=>`<article><small>${esc(item.label)}</small><p><b>${esc(display(item.value))}</b><span>${esc(item.unit||'')}</span></p>${item.hint?`<em>${esc(item.hint)}</em>`:''}</article>`).join('')}</div>`;
}
function hourlyTable(rows,columns){
  if(!Array.isArray(rows)||!rows.length)return '';
  return `<details class="data-hourly"><summary>查看逐小时数据</summary><div class="data-table-scroll"><table><thead><tr>${columns.map(column=>`<th>${esc(column.label)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,96).map(row=>`<tr>${columns.map(column=>`<td>${esc(display(row[column.key]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}
function energy(data){
  return metrics(data.metrics)+chart(data.series,[{key:'loadKw',label:'用能负荷',color:'#9460b0'},{key:'pvKw',label:'光伏出力',color:'#73b9ab'},{key:'storageKw',label:'储能功率',color:'#b5a3d9'}],data.units?.power||'kW','日内功率曲线')+hourlyTable(data.series,[{key:'hour',label:'时刻'},{key:'loadKw',label:'负荷 kW'},{key:'pvKw',label:'光伏 kW'},{key:'storageKw',label:'储能 kW'}])+(Array.isArray(data.devices)?`<section class="data-devices"><div class="data-section-title"><h3>设备状态</h3></div>${data.devices.map(device=>`<div><span>${esc(device.name)}</span><b>${esc(device.status)}</b></div>`).join('')}</section>`:'');
}
const UG_COLORS={'1':'#9460b0','2':'#3f8fd0','3':'#5aa878','4':'#d98a3d','5':'#c06fa8','6':'#7a86c8'};
// 6 类数据单位不同，按各自量程归一化到 0..1 后叠加到一张图；真实值保留在数据表。
function unifiedTypeChart(byType,meta){
  const order=['1','2','3','4','5','6'];
  const defs=order.map(dt=>{
    const rows=Array.isArray(byType[dt])?byType[dt]:[];
    const m=meta[dt]||{};
    const vals=rows.map(row=>number(row.value)).filter(v=>v!==null);
    const mn=vals.length?Math.min(...vals):0,mx=vals.length?Math.max(...vals):1;
    return {dt,label:m.label||('数据类型 '+dt),unit:m.unit||'',rows,mn,mx,desc:m.desc||''};
  });
  const xCount=Math.max(1,...defs.map(d=>d.rows.length));
  const width=600,height=170;
  const X=index=>xCount>1?index/(xCount-1)*width:width/2;
  const Y=value=>height-(value*height);
  const legend=defs.map(d=>`<span class="ug-ug-item${d.rows.length?'':' ug-empty'}" data-datatype="${esc(d.dt)}"><i style="background:${UG_COLORS[d.dt]}"></i>${esc(d.label)}${d.rows.length?'':' · 无数据'}</span>`).join('');
  const grid=[0,.25,.5,.75,1].map(fraction=>`<line x1="0" y1="${height*fraction}" x2="${width}" y2="${height*fraction}" stroke="#eee7f2" stroke-dasharray="3 5"/>`).join('');
  const lines=defs.map(d=>{
    if(!d.rows.length)return '';
    const points=d.rows.map((row,index)=>{const v=number(row.value);return v===null?null:X(index).toFixed(2)+','+Y((v-d.mn)/((d.mx-d.mn)||1)).toFixed(2);}).filter(Boolean).join(' ');
    return `<polyline points="${points}" fill="none" stroke="${UG_COLORS[d.dt]}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
  const xLabels=defs.find(d=>d.rows.length)?.rows.map(row=>String(row.hour??''))||[];
  const xAxis=xLabels.map((label,index)=>index===0||index===xLabels.length-1||index%Math.max(1,Math.floor(xLabels.length/6))===0?`<text x="${X(index)}" y="${height+25}" text-anchor="middle">${esc(label)}</text>`:'').join('');
  const head=`<tr><th>数据名称</th>${xLabels.map(label=>`<th>${esc(label)}</th>`).join('')}</tr>`;
  const body=defs.map(d=>`<tr><th><i style="background:${UG_COLORS[d.dt]}"></i>${esc(d.label)}（${esc(d.unit||'—')}）</th>${Array.from({length:xCount},(_,index)=>`<td>${d.rows[index]?esc(display(d.rows[index].value)):'—'}</td>`).join('')}</tr>`).join('');
  const empties=defs.filter(d=>!d.rows.length).map(d=>`<p class="enterprise-real-notice">${esc(d.label)}：平台接口当前返回空，不补造数据。</p>`).join('');
  return `<div class="ug-section"><div class="ug-legend">${legend}</div>`
    +`<svg class="enterprise-line-chart ug-chart" viewBox="0 0 650 210" role="img" aria-label="六类数据归一化叠加走势图"><g transform="translate(35,12)">${grid}${lines}${xAxis}</g></svg>`
    +`<p class="ug-note">6 类数据单位不同（电价 元/MWh、负荷与新能源 MW），曲线按各自量程归一化后叠加，仅对比走势；精确数值见下表。</p>`
    +`<div class="ug-table-scroll"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>${empties}</div>`;
}
// 平台式电价曲线：按时间维度分组，电价视图把「实际」与「预测」叠在同一张图。
// 实线=实际、虚线=预测，颜色按日期区分；负荷与新能源出力单独成图。数据全部来自平台快照。
// 按日期顺序渐进的冷色渐变：青→蓝青→蓝→蓝紫→紫→粉紫→玫红，同一色系不杂乱；最新日期落在末端玫红。
const PT_COLORS=['#0e9aa7','#2f8fc4','#5a7fd0','#856fd0','#ac69c4','#c46ca6','#d4537e'];
const PT_VIEWS=[
  {id:'1',label:'日前电价',price:true,defs:[['1','实际'],['3','预测']]},
  {id:'2',label:'实时电价',price:true,defs:[['2','实际'],['4','预测']]},
  {id:'3',label:'负荷',defs:[['5','负荷']]},
  {id:'4',label:'新能源出力',defs:[['6','新能源出力']]},
  // 用户负荷预测（文档接口2）：预测负荷真实曲线(dt f)，实际负荷平台返回空(dt a)，照实展示
  {id:'5',label:'用户负荷预测',defs:[['a','实际负荷'],['f','预测负荷']]},
  // 省级气象预测（文档接口3）：与出清电价、用户负荷同页切换，数据来自真实天气快照
  {id:'w',label:'省级气象预测',custom:'weather'}
];
// 省级气象预测：功能对齐平台「省级气象与电价预测」（中长期逐日 + 短期逐时 48h、四要素切换），
// 版面沿用出清电价预测：指标卡 → 时段/要素标签 → 曲线 → 数据表。
function weatherPanel(multiDay){
  const w=multiDay.weather||{},daily=Array.isArray(w.daily)?w.daily:[],hourly=Array.isArray(w.hourly)?w.hourly:[];
  const meta=w.meta||{},province=w.province||multiDay.province||"";
  if(!daily.length)return `<div class="pt-panel" data-pt="w"><p class="enterprise-real-notice">省级气象预测：平台快照当前未提供气象数据，不补造。</p></div>`;
  const num=v=>{if(v===null||v===undefined||v==="")return null;const n=Number(v);return Number.isFinite(n)?n:null;};
  const fmt=(v,d=1)=>{const n=num(v);if(n===null)return "—";return Math.abs(n)>=100?String(Math.round(n)):n.toFixed(d);};
  const today=new Date(),iso=today.getFullYear()+"-"+String(today.getMonth()+1).padStart(2,"0")+"-"+String(today.getDate()).padStart(2,"0");
  const anchor=daily.find(r=>r.d===iso)||daily[0];
  const cards=metrics([
    {label:"总辐照",value:anchor.sw,unit:"kWh/m²",hint:"shortwaveRadiationEnergyKwhM2"},
    {label:"气温",value:anchor.temp,unit:"°C",hint:"temperatureMean"},
    {label:"风速",value:anchor.wind,unit:"m/s",hint:"windSpeedMean"},
    {label:"降水",value:anchor.rain,unit:"mm/24h",hint:"precipitationTotal24h"},
    {label:"云量",value:Number.isFinite(Number(anchor.cloud))?Math.round(Number(anchor.cloud)):null,unit:"%",hint:"cloudCoverMean"},
    {label:"日照",value:anchor.sun,unit:"h",hint:"sunshineHours"}
  ]);
  const ELS=[
    {key:"sw",label:"总辐照",longUnit:"kWh/m²",shortUnit:"W/m²",color:"#0e9aa7"},
    {key:"temp",label:"气温",longUnit:"°C",shortUnit:"°C",color:"#c46ca6"},
    {key:"wind",label:"风速",longUnit:"m/s",shortUnit:"m/s",color:"#3f8fd0"},
    {key:"rain",label:"降水",longUnit:"mm/24h",shortUnit:"mm/h",color:"#5aa878"}
  ];
  const days=[...new Set(hourly.map(r=>r.t.slice(0,5)))];
  const DAY_COLORS=["#0e9aa7","#c46ca6","#3f8fd0"];
  function chart(points,groups){
    const vals=points.map(p=>num(p.v)).filter(v=>v!==null);
    if(!vals.length)return "";
    const W=600,H=190,pad={l:38,r:8,t:8,b:24};
    let mn=Math.min(...vals),mx=Math.max(...vals);
    if(mn===mx){mn-=1;mx+=1;}
    const span=mx-mn,X=i=>pad.l+(W-pad.l-pad.r)*(points.length>1?i/(points.length-1):0.5),Y=v=>pad.t+(H-pad.t-pad.b)*(1-(v-mn)/span);
    const grid=[0,.5,1].map(f=>{const v=mx-span*f,y=Y(v);return `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W-pad.r}" y2="${y.toFixed(1)}" stroke="#eee7f2" stroke-dasharray="3 5"/><text x="${pad.l-4}" y="${(y+3).toFixed(1)}" text-anchor="end" font-size="9" fill="#a293ac">${fmt(v)}</text>`;}).join("");
    const lines=groups.map(g=>{
      const seg=points.map((p,i)=>({i,v:num(p.v)})).filter(o=>o.i>=g.from&&o.i<=g.to&&o.v!==null);
      if(!seg.length)return "";
      const pl=seg.length>1?`<polyline points="${seg.map(o=>X(o.i).toFixed(1)+","+Y(o.v).toFixed(1)).join(" ")}" fill="none" stroke="${g.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`:"";
      const dots=seg.length<=12?seg.map(o=>`<circle cx="${X(o.i).toFixed(1)}" cy="${Y(o.v).toFixed(1)}" r="2" fill="#fff" stroke="${g.color}" stroke-width="1.3"/>`).join(""):"";
      return pl+dots;
    }).join("");
    const n=points.length,marks=[0,Math.round((n-1)/4),Math.round((n-1)/2),Math.round((n-1)*3/4),n-1].filter((v,i,a)=>a.indexOf(v)===i);
    const xAxis=marks.map(i=>`<text x="${X(i).toFixed(1)}" y="${H-6}" text-anchor="${i===0?"start":i===n-1?"end":"middle"}" font-size="9" fill="#887d94">${esc(points[i].label)}</text>`).join("");
    return `<svg class="enterprise-line-chart" viewBox="0 0 650 210" role="img" aria-label="省级气象预测走势"><g transform="translate(10,4)">${grid}${lines}${xAxis}</g></svg>`;
  }
  const longLegend=el=>`<span class="pt-lg" style="color:${el.color}"><i style="border-color:${el.color};color:${el.color}"></i>${esc(el.label)}（${esc(el.longUnit)}）</span>`;
  const shortLegend=days.map((d,k)=>`<span class="pt-lg" style="color:${DAY_COLORS[k%3]}"><i style="border-color:${DAY_COLORS[k%3]};color:${DAY_COLORS[k%3]}"></i>${esc(d)}</span>`).join("");
  const shortGroups=days.map((d,k)=>{const idx=hourly.map((r,i)=>r.t.slice(0,5)===d?i:-1).filter(i=>i>=0);return {label:d,color:DAY_COLORS[k%3],from:idx[0],to:idx[idx.length-1]};});
  const panels=ELS.map(el=>{
    const lp=daily.map(r=>({v:r[el.key],label:r.d.slice(5)}));
    const lg=chart(lp,[{color:el.color,from:0,to:daily.length-1}]);
    const sp=hourly.map(r=>({v:r[el.key],label:r.t.slice(6)}));
    const sg=chart(sp,shortGroups);
    const shortNote=sg?`<p class="ug-note">短期为逐时 48h，按日分色；降水逐时平台返回空时照实显示 —。</p>`:`<p class="ug-note">短期逐时${esc(el.label)}：平台 weatherByCode 返回空，不补造；可切「中长期」看逐日数据。</p>`;
    return `<div class="wx-panel" data-p="long" data-e="${el.key}"><div class="pt-ylab">${esc(el.label)}（${esc(el.longUnit)}） · 逐日</div><div class="pt-legend">${longLegend(el)}</div>${lg||`<p class="ug-note">该口径平台无数据，不补造。</p>`}<p class="ug-note">中长期为逐日预测，单位 ${esc(el.longUnit)}；精确数值见下表。</p></div>`
      +`<div class="wx-panel" data-p="short" data-e="${el.key}"><div class="pt-ylab">${esc(el.label)}（${esc(el.shortUnit)}） · 逐时 48h</div><div class="pt-legend">${sg?shortLegend:""}</div>${sg||""}${shortNote}</div>`;
  }).join("");
  const unitLong="单位：总辐照 kWh/m² · 气温 °C · 风速 m/s · 降水 mm/24h";
  const unitShort="单位：总辐照 W/m² · 气温 °C · 风速 m/s · 降水 mm/h";
  const longTable=`<p class="wx-units">${unitLong} · 共 ${daily.length} 天</p><div class="pt-table-scroll"><table><thead><tr><th>日期</th><th>总辐照</th><th>气温</th><th>风速</th><th>降水</th></tr></thead><tbody>${daily.map(r=>`<tr><th>${esc(r.d)}</th><td>${fmt(r.sw)}</td><td>${fmt(r.temp)}</td><td>${fmt(r.wind)}</td><td>${fmt(r.rain)}</td></tr>`).join("")}</tbody></table></div>`;
  const shortTable=`<p class="wx-units">${unitShort} · 共 ${hourly.length} 小时</p><div class="pt-table-scroll"><table><thead><tr><th>时间</th><th>总辐照</th><th>气温</th><th>风速</th><th>降水</th></tr></thead><tbody>${hourly.map(r=>`<tr><th>${esc(r.t)}</th><td>${fmt(r.sw)}</td><td>${fmt(r.temp)}</td><td>${fmt(r.wind)}</td><td>${fmt(r.rain)}</td></tr>`).join("")}</tbody></table></div>`;
  const range=daily.length?`${daily[0].d} 至 ${daily[daily.length-1].d} · ${daily.length} 天`:"";
  return `<div class="pt-panel" data-pt="w"><div class="enterprise-subsection-title"><h3>省级气象预测 <span class="wx-model">${esc(meta.model||"ECMWF EC46")}</span></h3><span>${esc(province)} · ${esc(range)}</span></div>`
    +`<p class="wx-sub">与平台「省级气象与电价预测」同源：中长期逐日 + 短期逐时 48h，四要素（总辐照 / 气温 / 风速 / 降水）切换；基准日 ${esc(anchor.d||"")}。</p>`
    +cards
    +`<div class="wx-controls">`
    +`<input type="radio" name="wx-period" id="wx-p-long" checked><input type="radio" name="wx-period" id="wx-p-short">`
    +`<input type="radio" name="wx-el" id="wx-e-sw" checked><input type="radio" name="wx-el" id="wx-e-temp"><input type="radio" name="wx-el" id="wx-e-wind"><input type="radio" name="wx-el" id="wx-e-rain">`
    +`<div class="wx-tabs wx-period"><label for="wx-p-long">中长期气象预测</label><label for="wx-p-short">短期气象预测</label></div>`
    +`<div class="wx-tabs wx-els"><label for="wx-e-sw">总辐照</label><label for="wx-e-temp">气温</label><label for="wx-e-wind">风速</label><label for="wx-e-rain">降水</label></div>`
    +panels
    +`<div class="wx-table" data-p="long">${longTable}</div><div class="wx-table" data-p="short">${shortTable}</div>`
    +`</div></div>`;
}
function platformPriceChart(multiDay){
  const meta=multiDay.meta||{},dates=multiDay.dates||[],views=PT_VIEWS;
  const inputs=views.map((v,i)=>`<input type="radio" name="pt-type" id="pt-v${v.id}" ${i===0?'checked':''}>`).join('');
  const tabLabels=views.map(v=>`<label for="pt-v${v.id}" class="pt-tab">${esc(v.label)}</label>`).join('');
  const panels=views.map(v=>{
    if(v.custom==='weather')return weatherPanel(multiDay);
    const defs=v.defs.map(([dt,short],index)=>{
      const m=meta[dt]||{},days=((multiDay.byType||{})[dt]||[]).filter(d=>Array.isArray(d.rows)&&d.rows.length);
      return {dt,short,index,label:m.label||short,unit:m.unit||'',days};
    });
    const withData=defs.flatMap(d=>d.days);
    const xCount=Math.max(1,...withData.map(d=>d.rows.length));
    const xLabels=withData[0]?withData[0].rows.map(r=>String(r.hour??'')):[];
    const width=600,height=170;
    const vals=withData.flatMap(d=>d.rows.map(r=>number(r.value))).filter(value=>value!==null);
    const min=vals.length?Math.min(0,...vals):0,max=vals.length?Math.max(1,...vals):1,range=max-min||1;
    const X=i=>xCount>1?i/(xCount-1)*width:width/2;
    const Y=value=>height-(value-min)/range*height;
    const grid=[0,.5,1].map(f=>`<line x1="0" y1="${height*f}" x2="${width}" y2="${height*f}" stroke="#eee7f2" stroke-dasharray="3 5"/><text x="-7" y="${height*f+3}" text-anchor="end">${esc(display(max-(max-min)*f))}</text>`).join('');
    // 按展示日期在渐变色带上均匀铺满：几天就是几段渐进色，最新一天落在玫红，不再按全局索引循环跳色。
    const colorOf=day=>{
      const i=Math.max(0,dates.indexOf(day.date));
      return PT_COLORS[dates.length>1?Math.round(i/(dates.length-1)*(PT_COLORS.length-1)):PT_COLORS.length-1];
    };
    // 先画折线，再叠加抽稀的空心数据点（白底+线色描边），多条线重叠时仍可分辨。
    const markStep=Math.max(1,Math.floor(xCount/12));
    const lines=defs.flatMap(d=>d.days.map(day=>{
      const dash=d.index>0?' stroke-dasharray="6 4"':'';
      const color=colorOf(day);
      const points=day.rows.map((r,i)=>X(i).toFixed(2)+','+Y(number(r.value)??0).toFixed(2)).join(' ');
      const marks=day.rows.map((r,i)=>i%markStep===0||i===day.rows.length-1?`<circle cx="${X(i).toFixed(2)}" cy="${Y(number(r.value)??0).toFixed(2)}" r="2.2" fill="#fff" stroke="${color}" stroke-width="1.2"/>`:'').join('');
      return `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.2"${dash} stroke-linecap="round" stroke-linejoin="round"/>${marks}`;
    })).join('');
    // 图例按日期分组竖排：实际在上、预测紧贴在正下方，各组横向排列。
    const legend=dates.map(date=>{
      const items=defs.flatMap(d=>d.days.filter(day=>day.date===date).map(day=>`<span class="pt-lg"><i class="${d.index>0?'dash':''}" style="border-color:${colorOf(day)};color:${colorOf(day)}"></i>${esc(d.short)}</span>`)).join('');
      return `<div class="pt-lg-group"><span class="pt-lg-date">${esc(date.slice(5))}日</span>${items}</div>`;
    }).join('');
    const xAxis=xLabels.map((lb,i)=>i===0||i===xLabels.length-1||i%Math.max(1,Math.floor(xLabels.length/6))===0?`<text x="${X(i)}" y="${height+25}" text-anchor="middle">${esc(lb)}</text>`:'').join('');
    const head=`<tr><th>日期</th><th>数据名称</th>${xLabels.map(lb=>`<th>${esc(lb)}</th>`).join('')}</tr>`;
    const body=dates.map(date=>defs.map(d=>{
      const day=d.days.find(item=>item.date===date);
      return `<tr><th>${esc(date.slice(5))}</th><th>${esc(d.short)}</th>${Array.from({length:xCount},(_,i)=>`<td>${day&&day.rows[i]?esc(display(day.rows[i].value)):'—'}</td>`).join('')}</tr>`;
    }).join('')).join('');
    const empty=defs.filter(d=>!d.days.length).map(d=>`<p class="enterprise-real-notice">${esc(d.label)}：平台接口当前返回空，不补造数据。</p>`).join('');
    const ylab=v.price?'价格 ¥/MWh':esc((defs[0].label||v.label)+'（'+(defs[0].unit||'—')+'）');
    return `<div class="pt-panel" data-pt="${v.id}">`
      +`<div class="pt-ylab">${ylab}</div>`
      +`<div class="pt-legend">${legend}</div>`
      +`<svg class="enterprise-line-chart" viewBox="0 0 650 210" role="img" aria-label="${esc(v.label)}各日实际与预测曲线"><g transform="translate(35,12)">${grid}${lines}${xAxis}</g></svg>`
      +empty
      +`<div class="pt-table-scroll"><table><thead>${head}</thead><tbody>${body}</tbody></table></div></div>`;
  }).join('');
  const clipNote=multiDay.clipped?`<p class="chart-note pt-price-only">图上显示最近 ${dates.length} 天（共 ${multiDay.totalAvailable||dates.length} 天有数据）；完整数据可按日期查询。</p>`:'';
  return `<section class="enterprise-subsection pt-section"><div class="enterprise-subsection-title pt-price-only"><h3>电价曲线（预测/实际）</h3><span>${esc(multiDay.province||'')} · ${dates.length} 日 · 真实数据</span></div>`
    +`<p class="chart-note pt-price-only">电价视图把实际与预测叠在同一张图（实线=实际，虚线=预测，按日期分色）；负荷与新能源出力单独查看，精确值见下表。</p>`
    +clipNote
    +inputs+`<div class="pt-tabs">${tabLabels}</div>${panels}</section>`;
}
function prices(data){
  const byType=data.seriesByType,meta=data.dataTypeMeta||{},multiDay=data.multiDay;
  const sourceDates=`<p class="data-source-dates pt-price-only">${data.forecastDate?'数据日期：'+esc(data.forecastDate):''}${data.historyDate?' · 对照日期：'+esc(data.historyDate):''}${data.province?' · 省份：'+esc(data.province):''}</p>`;
  // 平台式电价曲线：单类型 × 多日叠加，类型标签切换，数据表行=日期。
  if(multiDay&&Array.isArray(multiDay.dates)&&multiDay.dates.length){
    return `<div class="pt-module"><div class="pt-price-only">${metrics(data.metrics)}</div>${platformPriceChart(multiDay)}${sourceDates}</div>`;
  }
  if(byType&&typeof byType==='object'&&Object.values(byType).some(rows=>Array.isArray(rows)&&rows.length)){
    return `<div class="pt-module"><div class="pt-price-only">${metrics(data.metrics)}</div>${platformPriceChart({province:data.province,meta,dates:[data.forecastDate||'当日'],byType:Object.fromEntries(Object.entries(byType).map(([dt,rows])=>[dt,[{date:data.forecastDate||'当日',rows}]]))})}${sourceDates}</div>`;
  }
  // 演示 fixture 无 6 类数据时，保留原「实际日前电价曲线」。
  return `<div class="pt-module"><div class="pt-price-only">`+metrics(data.metrics)+`</div>`+chart(data.series,[{key:'predicted',label:'实际日前电价',color:'#9460b0'},{key:'actual',label:'前一日价格',color:'#9db3d3'}],data.unit||'元/MWh','实际日前电价曲线')+sourceDates+hourlyTable(data.series,[{key:'hour',label:'时刻'},{key:'predicted',label:'日前电价'},{key:'actual',label:'前一日'}])+`</div>`;
}
function knowledge(data,mode){
  const documents=Array.isArray(data.documents)?data.documents:[];
  return `<div class="data-section-title"><h3>${data.query?'搜索结果':'知识文档'}</h3><span>${documents.length} 份</span></div>${documents.length?`<div class="knowledge-documents">${documents.map(document=>`<article><div><span>${esc(document.category||'资料')}</span>${document.updatedAt?`<small>更新时间 ${esc(document.updatedAt)}</small>`:''}</div><h3>${esc(document.title)}</h3><p>${esc(document.excerpt||'')}</p><div class="knowledge-tags">${(Array.isArray(document.tags)?document.tags:[]).map(tag=>`<span>${esc(tag)}</span>`).join('')}</div><button data-manage="document" data-document="${esc(document.id)}">查看文档正文 <span>›</span></button></article>`).join('')}</div>`:`<div class="data-empty"><h3>没有找到匹配资料</h3></div>`}`;
}
function projects(data,mode){
  const items=Array.isArray(data.projects)?data.projects:[];
  return metrics(data.metrics)+`<div class="data-section-title"><h3>${data.query?'项目搜索结果':'项目进度'}</h3><span>${items.length} 项</span></div>${items.length?`<div class="data-projects">${items.map(project=>{
    const progress=number(project.progress),percent=progress===null?null:Math.max(0,Math.min(100,progress));
    return `<article><div class="data-project-heading"><h3>${esc(project.name)}</h3><span>${esc(project.status||'未提供状态')}</span></div><p>${esc(project.description||'')}</p><div class="data-project-owner"><span>${esc(project.owner||'未提供负责人')}</span><b>${percent===null?'未提供进度':esc(display(percent))+'%'}</b></div>${percent!==null?`<div class="data-progress" role="progressbar" aria-label="${esc(project.name)}进度" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${percent}%"></i></div>`:''}<div class="project-milestones">${(Array.isArray(project.milestones)?project.milestones:[]).map(item=>`<div class="${item.status==='已完成'?'done':item.status==='进行中'?'active':'todo'}"><i></i><span><b>${esc(item.name)}</b><small>${esc(item.date)} · ${esc(item.status)}</small></span></div>`).join('')}</div></article>`;
  }).join('')}</div>`:'<div class="data-empty"><h3>没有找到匹配项目</h3><p>请调整搜索关键词。</p></div>'}`;
}

export function readableBusinessValue(value,{depth=0}={}){
  if(value===null||value===undefined)return '<p class="data-empty">数据源未提供内容。</p>';
  if(typeof value!=='object')return `<p class="data-readable-text">${esc(display(value))}</p>`;
  if(depth>3)return '<p class="data-readable-text">包含更多明细，请在业务系统查看。</p>';
  if(Array.isArray(value))return value.length?`<div class="data-readable-list">${value.slice(0,50).map(item=>`<article>${readableBusinessValue(item,{depth:depth+1})}</article>`).join('')}</div>`:'<p class="data-empty">暂无匹配记录。</p>';
  const labels={name:'名称',title:'标题',status:'状态',value:'数值',unit:'单位',description:'说明',content:'内容',owner:'负责人',updatedAt:'更新时间',date:'日期',message:'信息',total:'总数',amount:'金额',progress:'进度'};
  return `<dl class="data-readable-fields">${Object.entries(value).slice(0,30).map(([key,item])=>`<div><dt>${esc(labels[key]||key)}</dt><dd>${typeof item==='object'?readableBusinessValue(item,{depth:depth+1}):esc(display(item))}</dd></div>`).join('')}</dl>`;
}
export function renderBusinessData(result,{moduleId,mode='enterprise'}={}){
  const data=presentBusinessData(result,{mode});
  if(!data||typeof data!=='object')return readableBusinessValue(data);
  if(moduleId==='energy'&&(Array.isArray(data.metrics)||Array.isArray(data.series)))return energy(data);
  if(moduleId==='prices'&&Array.isArray(data.series))return prices(data,mode);
  if(moduleId==='knowledge'&&Array.isArray(data.documents))return knowledge(data,mode);
  if(moduleId==='projects'&&Array.isArray(data.projects))return projects(data,mode);
  return readableBusinessValue(data);
}
export function renderKnowledgeDocument(document,{mode='enterprise'}={}){
  if(!document)return '<p class="data-empty">此文档暂时不可用，请重新搜索。</p>';
  if(mode==='demo')document=presentDocument(document);
  return `<article class="knowledge-document-reader"><span>${esc(document.category||'企业文档')}</span><h3>${esc(document.title)}</h3><p class="knowledge-document-meta">${document.updatedAt?esc(document.updatedAt):''}</p><div>${esc(document.content||document.excerpt||'数据源未提供正文。')}</div></article>`;
}
