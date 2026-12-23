/* 新能源项目组合管理系统 - 小紫原生页面模块
 *
 * 设计：这是小紫 App 内部的一个视图，由 enterprise.js 在点击【能源管理】卡片时调用，
 * 全程在 App webview 内渲染，不跳转外部链接、不新开 HTML 页面。
 *
 * [REFACTOR 2026-11-26] 层级结构全面重构：
 *  1、一级 Tab（顶层，共 2 个）：
 *    ① 项目总览
 *    ② 项目列表
 *  2、一级 Tab【项目总览】内部二级：
 *    - 左侧 2 个折叠面板：能源产出、售电与交易数据
 *    - 中间：全国项目地图（不可折叠，占位）
 *    - 右侧二级 Tab（3 个）：光伏 / 储能 / 节能（放指标 + 图表，不再新增三级折叠）
 *  3、一级 Tab【项目列表】内部二级 Tab（3 个）：
 *    - 光伏项目 / 储能项目 / 节能项目
 *    每个二级 Tab 下三级折叠结构：
 *    ① 项目组总折叠面板（本组总开关，控制下面全部项目 + 明细）
 *       ├─ 三级折叠：单项目卡片（每条项目独立折叠）
 *       └─ 三级折叠：明细信息（本组汇总独立折叠）
 *  4、全局固定模块（不属于 Tab 层级，一直显示）：
 *    - 顶部：年 / 月 / 日切换、手动刷新
 *    - 底部：30 日内告警信息（切换一级 Tab 不消失）
 *
 * 约束：
 *  - 所有折叠组件样式统一（.am-detail-*）
 *  - 时间筛选全局联动全部数据（年/月/日切换重拉数据）
 *  - 数据按层级分区摆放，不混放
 */
(function () {
  'use strict';

  // ===== 数据源地址 =====
  // 浏览器端默认走同源相对路径：由站点本身提供 /NewEnergy*。
  // 原生 App 的页面 origin 是 http://localhost，相对路径会被当作本地资源而 404，
  // 因此必须改用 App 配置的服务器地址（config.js 的 serverUrl，或登录时保存的
  // localStorage['ichat.server']）。
  // 如需连接外部数据服务，仍可在 config.js 里配置 dataServer 覆盖。
  function serverOrigin() {
    var cfg = window.ICHAT_CONFIG || {};
    if (cfg.serverUrl) return String(cfg.serverUrl).replace(/\/+$/, '');
    try {
      var saved = window.localStorage.getItem('ichat.server');
      if (saved) return String(saved).replace(/\/+$/, '');
    } catch (e) {}
    return '';
  }
  function isNativeApp() {
    return !!(window.iChatNative && window.iChatNative.postMessage);
  }
  function energyBase(path) {
    var cfg = window.ICHAT_CONFIG || {};
    if (cfg.dataServer) return String(cfg.dataServer).replace(/\/+$/, '') + path;
    if (isNativeApp()) {
      var origin = serverOrigin();
      if (origin) return origin + path;
    }
    return path;
  }
  function resolveDataBase() { return energyBase('/NewEnergyData'); }
  function resolveAlarmBase() { return energyBase('/NewEnergyAlarms'); }

  var REFRESH_MS = 5 * 60 * 1000; // 保留常量（不再用于定时器）

  // ===== 周期 → 项目卡片收益映射 =====
  var PERIOD_META = {
    year:  { field: '累计收益', label: '累计收益', statLabel: '累计总收益', tip: '年' },
    month: { field: '当月收益', label: '当月收益', statLabel: '当月总收益', tip: '月' },
    day:   { field: '今日收益', label: '今日收益', statLabel: '今日总收益', tip: '日' }
  };
  function meta(period) { return PERIOD_META[period] || PERIOD_META.month; }
  var STAT_INCOME_CARDS = [
    { label: '累计总收益', key: '累计收益', unit: '元', money: true },
    { label: '当月总收益', key: '当月收益', unit: '元', money: true },
    { label: '今日总收益', key: '今日收益', unit: '元', money: true, today: true }
  ];

  // ===== 分组配置 =====
  var MODULES = [
    { path: 'photovoltaic',   title: '光伏项目', icon: '☀', kind: 'pv' },
    { path: 'energy_storage', title: '储能项目', icon: '⚡', kind: 'es' },
    { path: 'energy_save',    title: '节能项目', icon: '♻', kind: 'save' }
  ];

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtMoney(value) {
    var n = Number(value);
    return isFinite(n) ? n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
  }
  function fmtPlain(value) {
    var n = Number(value);
    return isFinite(n) ? String(n) : '—';
  }
  function fmtNum(value, digits) {
    var n = Number(value);
    if (!isFinite(n)) return '—';
    var d = typeof digits === 'number' ? digits : 0;
    return n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  // 复刻网页 ECharts 的 value 轴刻度：splitNumber=5、scale=false（强制包含 0）。
  // 先按 span/5 取 1/2/3/5/10 的“整”步长，再向外交整到步长倍数，因此刻度是
  // -20,000 / -10,000 / 0 / 10,000 / 20,000 / 30,000 这类网页同款数值。
  function axisDecimalPlaces(v) {
    v = Number(v);
    if (!isFinite(v)) return 0;
    v = Math.abs(v);
    if (v > 1e-14) {
      for (var t = 1, n = 0; n < 15; n++, t *= 10) {
        if (Math.round(v * t) / t === v) return n;
      }
    }
    var s = v.toString().toLowerCase(), e = s.indexOf('e');
    var exp = e > 0 ? Number(s.slice(e + 1)) : 0;
    var end = e > 0 ? e : s.length;
    var dot = s.indexOf('.');
    return Math.max(0, (dot < 0 ? 0 : end - 1 - dot) - exp);
  }
  function axisRound(v, precision) {
    var p = Math.max(0, Math.min(20, precision || 0));
    return Number(Number(v).toFixed(p));
  }
  function axisNiceStep(span) {
    if (!(span > 0)) return 1;
    var exp = Math.floor(Math.log(span) / Math.LN10);
    var pow = Math.pow(10, exp);
    if (span / pow >= 10) { exp += 1; pow *= 10; }
    var f = span / pow;
    var m = f < 1.5 ? 1 : (f < 2.5 ? 2 : (f < 4 ? 3 : (f < 7 ? 5 : 10)));
    var out = m * pow;
    return exp >= -20 ? Number(out.toFixed(exp < 0 ? -exp : 0)) : out;
  }
  function niceAxisRange(values) {
    var arr = [0];
    (values || []).forEach(function (v) {
      var n = Number(v);
      if (isFinite(n)) arr.push(n);
    });
    var mn = Math.min.apply(null, arr), mx = Math.max.apply(null, arr);
    if (mn === mx) {
      if (mn !== 0) { var half = Math.abs(mn) / 2; mn -= half; mx += half; }
      else { mx = 1; }
    }
    var step = axisNiceStep((mx - mn) / 5);
    var precision = Math.min(20, axisDecimalPlaces(step) + 2);
    var min = axisRound(Math.floor(mn / step) * step, precision);
    var max = axisRound(Math.ceil(mx / step) * step, precision);
    if (max <= min) max = axisRound(min + step, precision);
    var ticks = [];
    for (var v = min, i = 0; i <= 30 && v <= max + step * 1e-6; i++, v = axisRound(v + step, precision)) {
      ticks.push(axisRound(v, precision));
    }
    return { min: min, max: max, step: step, ticks: ticks };
  }
  // 节能折线图双轴（与网页一致，共享同一组网格线、6 档一一对齐）：
  //   左轴（热量 J，蓝线）：-20,000 ~ 30,000，6 档，每格 10,000
  //   右轴（流量 t，紫线）：0 ~ 30,000，6 档，每格 5,000
  function webLineAxisRange(values, isRight) {
    if (isRight) return fixedAxisRange(0, 30000, 5000);
    return fixedAxisRange(-20000, 30000, 10000);
  }
  function fixedAxisRange(min, max, step) {
    var ticks = [];
    for (var v = min; v <= max + step * 1e-6; v += step) ticks.push(v);
    return { min: min, max: max, step: step, ticks: ticks };
  }
  function sparkline(values, color) {
    var arr = (values || []).map(function (v) { return Number(v) || 0; });
    if (!arr.length) return '<div class="ene-spark-empty">暂无时序数据</div>';
    var min = Math.min.apply(null, arr), max = Math.max.apply(null, arr);
    var span = max - min || 1;
    var pts = arr.map(function (v, i) {
      var x = arr.length === 1 ? 50 : (i / (arr.length - 1)) * 100;
      var y = 28 - ((v - min) / span) * 24;
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return '<svg class="ene-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">' +
      '<polyline fill="none" stroke="' + esc(color || '#7b238c') + '" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" points="' + esc(pts) + '"></polyline></svg>';
  }

  // 网页同款图表：纯 HTML/CSS 分组柱状图（兼容老 WebView，不依赖 SVG）
  // 带图例、水平网格、左右 Y 轴刻度、月份标签
  // 1.9.19-bar-fix
  function renderChart(series, rows, tip) {
    if (!rows || !rows.length || !series || !series.length) {
      return '<div class="ene-spark-empty">暂无时序数据</div>';
    }
    // 折线图（节能）：老 WebView 内联 SVG 尺寸会塌陷，改用 canvas 2D 绘制
    var allLine = series.every(function (s) { return s.type === 'line'; });
    if (allLine) return renderLineChart(series, rows, tip);
    var hasRight = series.some(function (s) { return s.axis === 'right'; });
    var lv = [], rv = [];
    series.forEach(function (s) {
      rows.forEach(function (r) {
        var n = Number(r[s.key]) || 0;
        (s.axis === 'right' ? rv : lv).push(n);
      });
    });
    var lRange = niceAxisRange(lv), rRange = hasRight ? niceAxisRange(rv) : null;
    function tickLabels(rg) {
      // 网页 Y 轴从上到下是最大值→最小值，DOM 刻度需倒序显示。
      return rg.ticks.slice().reverse().map(function (v) { return fmtNum(v, 0); });
    }
    var lTicks = tickLabels(lRange), rTicks = hasRight ? tickLabels(rRange) : null;

    var yLeft = '<div class="ov-cchart-yaxis">' + lRange.ticks.map(function (v, i) {
      var h = ((lRange.max - v) / (lRange.max - lRange.min)) * 100;
      return '<span style="position:absolute;top:' + h.toFixed(2) + '%;transform:translateY(-50%)">' + esc(fmtNum(v, 0)) + '</span>';
    }).join('') + '</div>';
    var yRight = hasRight
      ? '<div class="ov-cchart-yaxis ov-cchart-yaxis-r">' + rRange.ticks.map(function (v, i) {
          var h = ((rRange.max - v) / (rRange.max - rRange.min)) * 100;
          return '<span style="position:absolute;top:' + h.toFixed(2) + '%;transform:translateY(-50%)">' + esc(fmtNum(v, 0)) + '</span>';
        }).join('') + '</div>'
      : '';
    var grid = '<div class="ov-cchart-grid">' + lRange.ticks.map(function () { return '<i></i>'; }).join('') + '</div>';
    function barStyle(v, rg, color, left, width) {
      // 网页 ECharts 柱状图：柱形底边固定贴合绘图区底边（0 基线），高度按 |v|/max*100%；
      // 负值（min<0）仍按 |v|/|min| 截断，避免越界。bottom 恒为 0，不再用 bottom 偏移。
      var spanPos = rg.max - Math.max(rg.min, 0);
      var spanNeg = Math.min(rg.max, 0) - rg.min;
      var h = Math.max(1, Math.min(100, v >= 0
        ? (Math.abs(v) / spanPos) * 100
        : (Math.abs(v) / spanNeg) * 100));
      // 柱形通过 bottom:0 定位：底边始终在 0 基线（绘图区底部），向顶延伸 h%
      return 'left:' + left + '%;width:' + width + '%;bottom:0;height:' + h.toFixed(2) + '%;background:' + esc(color);
    }
    var groups = rows.map(function (r) {
      var n = series.length;
      // 柱形左右留 12%，每根占 100/n%，组内等宽并排；多 series 按索引左移
      var padL = 8, padR = 8;
      var slotW = (100 - padL - padR) / n;
      var barW = Math.min(12, slotW * 0.8);
      var bars = series.map(function (s, idx) {
        var v = Number(r[s.key]) || 0;
        var rg = s.axis === 'right' ? rRange : lRange;
        var left = padL + idx * slotW + (slotW - barW) / 2;
        return '<div class="ov-cchart-bar' + (s.type === 'line' ? ' line' : '') + '" style="' + barStyle(v, rg, s.color, left.toFixed(1), barW.toFixed(1)) + '"></div>';
      }).join('');
      // 容器自身作为定位参考：柱形通过 position:absolute + bottom/left/width 定位，
      // 避免 flex 父容器在老 WebView 里 height:100% 塌陷
      return '<div class="ov-cchart-group" style="position:relative">' + bars + '</div>';
    }).join('');
    var months = rows.map(function (r) {
      return '<span>' + esc(String(r['日期'] || '').slice(5)) + '月</span>';
    }).join('');

    var legend = '<div class="ov-chart-legend">' + series.map(function (s) {
      var last = rows.length ? (Number(rows[rows.length - 1][s.key]) || 0) : 0;
      return '<span class="ov-chart-lg"><i style="background:' + esc(s.color) + '"></i>' +
        esc(tip + s.name) + ' <b>' + esc(fmtNum(last, 0)) + '</b></span>';
    }).join('') + '</div>';

    return legend +
      '<div class="ov-cchart' + (hasRight ? ' dual' : '') + '">' +
        '<div class="ov-cchart-body">' + yLeft +
          '<div class="ov-cchart-plot">' + grid + '<div class="ov-cchart-bars">' + groups + '</div></div>' +
          yRight +
        '</div>' +
        '<div class="ov-cchart-xaxis">' + months + '</div>' +
      '</div>';
  }

  // 折线图（节能）：生成图例 + canvas 占位，数据编码到 data 属性，DOM 插入后由 paintLineCharts 绘制
  function renderLineChart(series, rows, tip) {
    var legend = '<div class="ov-chart-legend">' + series.map(function (s) {
      var last = rows.length ? (Number(rows[rows.length - 1][s.key]) || 0) : 0;
      return '<span class="ov-chart-lg"><i style="background:' + esc(s.color) + '"></i>' +
        esc(tip + s.name) + ' <b>' + esc(fmtNum(last, 0)) + '</b></span>';
    }).join('') + '</div>';
    var payload = encodeURIComponent(JSON.stringify({ series: series, rows: rows, tip: tip }));
    return legend + '<canvas class="ov-lc-canvas" width="640" height="300" data-lcp="' + payload + '"></canvas>';
  }

  // 在 DOM 插入后绘制所有折线 canvas（老 WebView 下 canvas 2D 比内联 SVG 稳定）
  function paintLineCharts(root) {
    if (!root || !root.querySelectorAll) return;
    var list = root.querySelectorAll('canvas.ov-lc-canvas');
    Array.prototype.forEach.call(list, function (cv) {
      if (cv.getAttribute('data-painted') === '1') return;
      var raw = cv.getAttribute('data-lcp');
      if (!raw) return;
      var cfg;
      try { cfg = JSON.parse(decodeURIComponent(raw)); } catch (e) { return; }
      cv.setAttribute('data-painted', '1');
      var g = cv.getContext && cv.getContext('2d');
      if (!g) return;
      var W = cv.width, H = cv.height, series = cfg.series || [], rows = cfg.rows || [];
      var padL = 60, padR = 60, padT = 14, padB = 26;
      var plotW = W - padL - padR, plotH = H - padT - padB;
      function rangeFor(isRight) {
        var vals = [];
        series.forEach(function (s) {
          if ((s.axis === 'right') === isRight) {
            rows.forEach(function (r) { vals.push(Number(r[s.key]) || 0); });
          }
        });
        // 对齐网页 ECharts 折线图：左右轴各固定 6 档、共享同一组网格线、一一对齐
        return webLineAxisRange(vals, isRight);
      }
      var hasRight = series.some(function (s) { return s.axis === 'right'; });
      var lR = rangeFor(false), rR = hasRight ? rangeFor(true) : null;
      g.clearRect(0, 0, W, H);
      // 网格 + 左右 Y 轴刻度（按 ticks 升序遍历，从下往上的 y 坐标对应 max→min 显示）
      g.font = '15px sans-serif';
      g.textBaseline = 'middle';
      for (var i = 0; i < lR.ticks.length; i++) {
        var lv = lR.ticks[i];
        var y = padT + (lR.max - lv) / (lR.max - lR.min) * plotH;
        g.strokeStyle = '#eef2f7'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(padL, y); g.lineTo(W - padR, y); g.stroke();
        g.fillStyle = '#9aa8b8'; g.textAlign = 'right';
        g.fillText(fmtNum(lv, 0), padL - 6, y);
        if (rR && i < rR.ticks.length) {
          var rv = rR.ticks[i];
          g.textAlign = 'left'; g.fillText(fmtNum(rv, 0), W - padR + 6, y);
        }
      }
      // 折线 + 数据圆点
      series.forEach(function (s) {
        var rg = s.axis === 'right' ? rR : lR;
        var pts = rows.map(function (r, i) {
          var v = Number(r[s.key]) || 0;
          return [padL + plotW * (i + 0.5) / rows.length, padT + (rg.max - v) / (rg.max - rg.min) * plotH];
        });
        g.strokeStyle = s.color; g.lineWidth = 2.4; g.lineJoin = 'round'; g.lineCap = 'round';
        g.beginPath();
        pts.forEach(function (p, i) { if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
        g.stroke();
        pts.forEach(function (p) {
          g.beginPath(); g.arc(p[0], p[1], 4, 0, Math.PI * 2);
          g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = s.color; g.stroke();
        });
      });
      // 月份标签
      g.font = '15px sans-serif'; g.fillStyle = '#7a8898'; g.textAlign = 'center'; g.textBaseline = 'top';
      rows.forEach(function (r, i) {
        g.fillText(String(r['日期'] || '').slice(5) + '月', padL + plotW * (i + 0.5) / rows.length, H - padB + 5);
      });
    });
  }

  /* renderEnergyDashboard(host, ctx) */
  function renderEnergyDashboard(host, ctx) {
    ctx = ctx || {};
    var backHtml = ctx.backHtml || '';
    var alive = true;
    var currentPeriod = 'month';
    var lastData = null;
    var searchTerm = '';

    // ===== 新增：一级 Tab 状态 =====
    // 一级 Tab：overview / list（默认 overview）
    var primaryTab = 'overview';
    // 项目列表内部二级 Tab（光伏/储能/节能，默认 photovoltaic）
    var groupTab = MODULES[0].path;
    // 项目列表：取消折叠，默认全部展开；固定高度列表 + 分页（每页 10 个，上拉加载更多）
    var LIST_PAGE_SIZE = 10;       // 每页项目数
    var listVisibleCount = LIST_PAGE_SIZE;  // 当前已显示数量（随上拉加载递增）
    // 项目总览内部右侧 Tab（光伏/储能/节能，默认光伏）
    var ovRightTab = 'photovoltaic';
    // 项目总览左侧 Tab 组（能源产出 / 售电与交易数据 / 告警，默认能源产出）
    var ovLeftTab = 'energy';  // energy | sale | alarm

    var DATA_BASE = resolveDataBase();
    var ALARM_BASE = resolveAlarmBase();
    var alarmReqId = 0;
    var dataReqId = 0;

    // ===== 页面骨架（新版层级结构）=====
    host.innerHTML =
      backHtml +
      '<div class="ene-dash">' +
        // ===== 顶部全局固定区 =====
        '<header class="ene-header">' +
          '<div class="ene-title-row">' +
            '<div class="ene-title-text"><h1>新能源项目组合管理系统</h1><p>光伏 · 储能 · 节能 项目收益总览</p></div>' +
            '<button class="ene-refresh" data-ene="refresh" aria-label="立即刷新" title="立即刷新">↻</button>' +
          '</div>' +
        '</header>' +

        // ===== 顶部行：一级 Tab（左） + 折叠时间筛选器（右） =====
        '<div class="ene-top-row">' +
          '<nav class="ene-primary-tabs" role="tablist" data-ene="primary-tabs">' +
            '<button class="ene-primary-tab active" role="tab" data-ptab="overview" aria-selected="true">项目总览</button>' +
            '<button class="ene-primary-tab" role="tab" data-ptab="list" aria-selected="false">项目列表</button>' +
          '</nav>' +
          '<div class="ene-top-right">' +
            // 数据更新时间（筛选器上方）
            '<div class="ene-updatetime" data-ene="updatetime">—</div>' +
            // 折叠时间筛选器（默认收起，点击展开）
            '<div class="ene-period-picker" data-ene="period-picker">' +
              '<button class="ene-period-picker-btn" type="button" aria-haspopup="true" aria-expanded="false">' +
                '<span class="ene-period-picker-label" data-ene="period-label">月数据</span>' +
                '<span class="ene-period-picker-arrow" aria-hidden="true">▾</span>' +
              '</button>' +
              '<div class="ene-period-picker-menu" role="listbox" hidden>' +
                '<button class="ene-period-item" role="option" data-period="year">年数据</button>' +
                '<button class="ene-period-item active" role="option" data-period="month">月数据</button>' +
                '<button class="ene-period-item" role="option" data-period="day">日数据</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // ===== 下拉刷新触发区 =====
        '<div class="ene-pull-zone" data-ene="pull-zone" aria-hidden="true">' +
          '<div class="ene-pull-indicator" data-ene="pull-indicator">' +
            '<span class="ene-pull-arrow" aria-hidden="true">↓</span>' +
            '<span class="ene-pull-text">下拉刷新</span>' +
          '</div>' +
        '</div>' +

        // ===== 一级 Tab 面板容器 =====
        '<div class="ene-primary-panes" data-ene="primary-panes">' +

          // ---- 一级 Tab ①：项目总览 ----
          '<section class="ene-primary-pane active" data-ppane="overview" role="tabpanel">' +
            // 统计区
            '<section class="ene-stats" data-ene="stats"><div class="ene-loading">正在加载统计数据…</div></section>' +
            // 总览内部：左侧 3 Tab（能源产出/售电与交易数据/告警）+ 右侧 3 Tab（光伏/储能/节能）
            '<section class="ene-overview" data-ene="overview"><div class="ene-loading">正在加载项目总览…</div></section>' +
          '</section>' +

          // ---- 一级 Tab ②：项目列表 ----
          '<section class="ene-primary-pane" data-ppane="list" role="tabpanel" aria-hidden="true">' +
            // 搜索栏（上移到二级 Tab 上方）
            '<div class="ene-searchbar">' +
              '<span class="ene-search-ico" aria-hidden="true">🔍</span>' +
              '<input class="ene-search" type="search" placeholder="搜索项目名 / 地区 / 容量" aria-label="搜索项目">' +
            '</div>' +
            // 二级 Tab 栏：光伏项目 / 储能项目 / 节能项目
            '<nav class="ene-secondary-tabs" role="tablist" data-ene="secondary-tabs">' +
              '<button class="ene-secondary-tab active" role="tab" data-stab="photovoltaic" aria-selected="true">☀ 光伏项目</button>' +
              '<button class="ene-secondary-tab" role="tab" data-stab="energy_storage" aria-selected="false">⚡ 储能项目</button>' +
              '<button class="ene-secondary-tab" role="tab" data-stab="energy_save" aria-selected="false">♻ 节能项目</button>' +
            '</nav>' +
            // 三级折叠区（项目组总折叠 → 项目卡片 + 明细信息）
            '<div class="ene-group-area" data-ene="group-area">' +
              '<div class="ene-loading">正在加载项目列表…</div>' +
            '</div>' +
          '</section>' +
        '</div>' +

      '</div>';

    var root = host.querySelector('.ene-dash');
    function q(sel) { return root.querySelector(sel); }
    function setStatus(text, cls) {
      var el = q('[data-ene="status"]');
      if (!el) return;
      el.textContent = text;
      el.className = 'ene-status' + (cls ? ' ' + cls : '');
    }

    // ===== 统计区 =====
    function statCards() {
      return [
        { label: '项目总数', key: 'totalCount', unit: '个', accent: true },
        { label: '总装机',   key: 'totalPower', unit: 'MW' }
      ].concat(STAT_INCOME_CARDS);
    }
    function renderStats(stats) {
      var box = q('[data-ene="stats"]');
      if (!stats) { box.innerHTML = '<div class="ene-error">统计数据不可用</div>'; return; }
      box.innerHTML = statCards().map(function (c) {
        var raw = stats[c.key];
        var val = c.money ? fmtMoney(raw) : fmtPlain(raw);
        var cls = 'ene-stat-card' + (c.accent ? ' accent' : '') + (c.today ? ' today' : '');
        return '<div class="' + cls + '">' +
          '<div class="label">' + esc(c.label) + '</div>' +
          '<div class="value">' + esc(val) + (val !== '—' ? '<small>' + esc(c.unit) + '</small>' : '') + '</div>' +
          '</div>';
      }).join('');
    }

    // ===== 项目总览内部：左侧 2 折叠 + 中间地图 + 右侧 3 Tab =====
    function ovMetric(label, value, unit, digits) {
      var text = fmtNum(value, typeof digits === 'number' ? digits : 0);
      return '<div class="ov-metric"><span>' + esc(label) + '</span>' +
        '<strong>' + esc(text) + (unit ? '<small>' + esc(unit) + '</small>' : '') + '</strong></div>';
    }
    function ovStats(pairs) {
      return (pairs || []).map(function (p) {
        return '<div class="ov-stat"><span>' + esc(p[0]) + '</span><b>' + esc(fmtNum(p[1], p[2] || 0)) + (p[3] ? '<small>' + esc(p[3]) + '</small>' : '') + '</b></div>';
      }).join('');
    }

    function renderOverview(ov) {
      var box = q('[data-ene="overview"]');
      if (!box) return;
      ov = ov || {};
      var ei = ov['能源产出'] || {};
      var sale = ov['售电数据'] || {};
      var gf = ov['光伏'] || {};
      var es = ov['储能'] || {};
      var save = ov['节能'] || {};
      var provinces = sale['各省明细'] || [];
      var label = PERIOD_META[currentPeriod].tip;

      // 左侧 Tab 1：能源产出
      var energyHtml = [
        ovMetric(label + '发电效率', ei['发电效率'], '%', 2),
        ovMetric(label + '碳减排效率', ei['碳减排效率'], '%', 2),
        ovMetric(label + '发电量', ei['发电量'], 'kWh', 0),
        ovMetric(label + '碳减排量', ei['碳减排量'], 'kgCO₂', 0),
        ovMetric(label + '光伏收益', ei['光伏收益'], '元', 0),
        ovMetric(label + '储能收益', ei['储能收益'], '元', 0),
        ovMetric(label + '节能收益', ei['节能收益'], '元', 0)
      ].join('');

      // 左侧 Tab 2：售电与交易数据
      var saleRows = provinces.length ? provinces.map(function (p) {
        return '<tr><td>' + esc(p['省份']) + '</td>' +
          '<td>' + fmtNum(p['当年电量']) + '</td><td>' + fmtNum(p['当年收益'], 2) + '</td>' +
          '<td>' + fmtNum(p['当月电量']) + '</td><td>' + fmtNum(p['当月收益'], 2) + '</td></tr>';
      }).join('') : '<tr><td colspan="5" class="ov-empty">暂无售电明细</td></tr>';

      // 左侧 3 Tab 栏（能源产出 / 售电与交易数据 / 告警）
      var leftTabs = [
        { key: 'energy', text: '能源产出', icon: '⚡' },
        { key: 'sale', text: '售电与交易', icon: '💰' },
        { key: 'alarm', text: '告警', icon: '🛡' }
      ];
      var leftTabBar = leftTabs.map(function (t) {
        var on = t.key === ovLeftTab;
        return '<button class="ov-right-tab' + (on ? ' active' : '') + '" type="button" role="tab" ' +
          'data-ovleft="' + t.key + '" aria-selected="' + (on ? 'true' : 'false') + '">' +
          '<span class="ov-right-ico">' + t.icon + '</span>' + esc(t.text) + '</button>';
      }).join('');

      // 左侧 3 Tab 面板
      var energyPane =
        '<div class="ov-right-pane' + (ovLeftTab === 'energy' ? ' active' : '') + '" data-ovlp="energy" role="tabpanel" ' +
          (ovLeftTab === 'energy' ? '' : 'aria-hidden="true"') + '>' +
          '<div class="ov-block"><div class="ov-metrics">' + energyHtml + '</div></div>' +
        '</div>';
      var salePane =
        '<div class="ov-right-pane' + (ovLeftTab === 'sale' ? ' active' : '') + '" data-ovlp="sale" role="tabpanel" ' +
          (ovLeftTab === 'sale' ? '' : 'aria-hidden="true"') + '>' +
          '<div class="ov-block">' +
            '<div class="ov-block-title">💰 售电与交易数据</div>' +
            '<div class="ov-sale-summary">总收益 <b>' + fmtNum(sale['总收益'], 2) + '</b> 元 · ' +
            '当年电量 <b>' + fmtNum(sale['当年电量']) + '</b> kWh · ' +
            '当月收益 <b>' + fmtNum(sale['当月收益'], 2) + '</b> 元</div>' +
            '<div class="ov-table-wrap"><table class="ov-table"><thead><tr>' +
            '<th>省份</th><th>当年电量</th><th>当年收益</th><th>当月电量</th><th>当月收益</th>' +
            '</tr></thead><tbody>' + saleRows + '</tbody></table></div>' +
          '</div>' +
        '</div>';
      var alarmPane =
        '<div class="ov-right-pane' + (ovLeftTab === 'alarm' ? ' active' : '') + '" data-ovlp="alarm" role="tabpanel" ' +
          (ovLeftTab === 'alarm' ? '' : 'aria-hidden="true"') + '>' +
          '<div class="ov-block">' +
            '<div class="ov-block-title">🛡 30日内告警信息</div>' +
            '<div class="ene-alarm-table-wrap ov-alarm-wrap">' +
              '<table class="ene-alarm-table ov-table"><thead><tr>' +
                '<th>上报时间</th><th>站点</th><th>告警事件</th>' +
              '</tr></thead><tbody data-ene="alarm-body">' +
                '<tr><td colspan="3" class="ene-alarm-loading">正在加载告警信息…</td></tr>' +
              '</tbody></table>' +
            '</div>' +
            '<button class="ene-alarm-retry" data-ene="alarm-retry" hidden>重试</button>' +
          '</div>' +
        '</div>';

      // 右侧 3 Tab：光伏 / 储能 / 节能（指标 + 图表，无三级折叠）
      var gfChart = gf['图表数据'] || [], esChart = es['图表数据'] || [], saveChart = save['图表数据'] || [];
      var rightTabs = [
        { key: 'photovoltaic', text: '光伏', icon: '☀', data: gf, chart: gfChart, color: '#1577ff', stats: [
          ['运营项目数', gf['运营项目数'], 0, '个'], ['设备总功率', gf['设备总功率'], 2, 'MW'],
          ['年度报警', gf['年度设备报警数'], 0, '次'], [label + '自用电量', gf['本期自用电量'], 0, 'kWh'],
          [label + '并网量', gf['本期并网量'], 0, 'kWh'] ],
          series: [
            { key: '自用电量', name: '自用电量(kWh)', color: '#1577ff', type: 'bar' },
            { key: '并网电量', name: '并网量(kWh)', color: '#23c7a3', type: 'bar' }
          ] },
        { key: 'energy_storage', text: '储能', icon: '⚡', data: es, chart: esChart, color: '#6a54db', stats: [
          ['运营项目数', es['运营项目数'], 0, '个'], ['设备总容量', es['设备总容量'], 2, 'kWh'],
          ['年度报警', es['年度设备报警数'], 0, '次'], [label + '充电量', es['本期充电量'], 0, 'kWh'],
          [label + '放电量', es['本期放电量'], 0, 'kWh'], [label + '收益', es['本期收益'], 0, '元'] ],
          series: [
            // 与网页一致：充电量=蓝、放电量=绿
            { key: '充电量', name: '充电量(kWh)', color: '#1577ff', type: 'bar' },
            { key: '放电量', name: '放电量(kWh)', color: '#23c7a3', type: 'bar' },
            { key: '收益', name: '收益(元)', color: '#6a54db', type: 'bar', axis: 'right' }
          ] },
        { key: 'energy_save', text: '节能', icon: '♻', data: save, chart: saveChart, color: '#23c7a3', stats: [
          ['运营项目数', save['运营项目数'], 0, '个'], ['年度报警', save['年度设备报警数'], 0, '次'],
          [label + '热量', save['本期热量'], 2, 'J'], [label + '流量', save['本期流量'], 2, 't'] ],
          series: [
            // 与网页一致：两条线。热量(J)=蓝 走左轴；流量(t)=紫 走右轴
            { key: '热量', name: '热量(J)', color: '#1577ff', type: 'line' },
            { key: '流量', name: '流量(t)', color: '#8b7bd8', type: 'line', axis: 'right' }
          ] }
      ];
      var rightTabBar = rightTabs.map(function (t) {
        var on = t.key === ovRightTab;
        return '<button class="ov-right-tab' + (on ? ' active' : '') + '" type="button" role="tab" ' +
          'data-ovright="' + t.key + '" aria-selected="' + (on ? 'true' : 'false') + '">' +
          '<span class="ov-right-ico">' + t.icon + '</span>' + esc(t.text) + '</button>';
      }).join('');
      var rightPanes = rightTabs.map(function (t) {
        var on = t.key === ovRightTab;
        return '<div class="ov-right-pane' + (on ? ' active' : '') + '" data-ovrpane="' + t.key + '" role="tabpanel" ' +
          (on ? '' : 'aria-hidden="true"') + '>' +
          '<div class="ov-block">' +
          '<div class="ov-stats">' + ovStats(t.stats) + '</div>' +
          '<div class="ov-chart-wrap">' + renderChart(t.series, t.chart, label) + '</div>' +
          '</div>' +
          '</div>';
      }).join('');

      box.innerHTML =
        '<div class="ov-card">' +
          '<div class="ov-body">' +
            '<div class="ov-grid">' +
              '<div class="ov-col ov-col-left">' +
                '<div class="ov-right-tabs ov-left-tabs" role="tablist" data-ene="ov-left-tabs">' + leftTabBar + '</div>' +
                '<div class="ov-right-panes ov-left-panes">' + energyPane + salePane + alarmPane + '</div>' +
              '</div>' +
              '<div class="ov-col ov-col-right">' +
                '<div class="ov-right-tabs" role="tablist">' + rightTabBar + '</div>' +
                '<div class="ov-right-panes">' + rightPanes + '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      // 折线图 canvas 需在 DOM 插入后绘制
      paintLineCharts(box);
    }

    // 左侧 Tab 切换（能源产出 / 售电与交易 / 告警）
    function setOvLeftTab(next) {
      if (!next || next === ovLeftTab) return;
      ovLeftTab = next;
      Array.prototype.forEach.call(root.querySelectorAll('[data-ovleft]'), function (b) {
        var on = b.getAttribute('data-ovleft') === next;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      Array.prototype.forEach.call(root.querySelectorAll('.ov-left-panes .ov-right-pane'), function (p) {
        var on = p.getAttribute('data-ovlp') === next;
        p.classList.toggle('active', on);
        if (on) p.removeAttribute('aria-hidden'); else p.setAttribute('aria-hidden', 'true');
      });
    }
    // 右侧 Tab 切换
    function setOvRightTab(next) {
      if (!next || next === ovRightTab) return;
      ovRightTab = next;
      Array.prototype.forEach.call(root.querySelectorAll('[data-ovright]'), function (b) {
        var on = b.getAttribute('data-ovright') === next;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      Array.prototype.forEach.call(root.querySelectorAll('[data-ovrpane]'), function (p) {
        var on = p.getAttribute('data-ovrpane') === next;
        p.classList.toggle('active', on);
        if (on) p.removeAttribute('aria-hidden'); else p.setAttribute('aria-hidden', 'true');
      });
    }

    // ===== 项目列表：三级折叠（项目组总折叠 → 项目卡片 + 明细信息）=====
    function projectKey(item) {
      return [item['地区'] || '', item['项目名称'] || '', item['装机容量'] || ''].join('|');
    }
    function matchesTerm(item, term) {
      if (!term) return true;
      return [item['项目名称'], item['地区'], item['装机容量']].join(' ').toLowerCase().indexOf(term) !== -1;
    }
    function collapseIncomeRows(item) {
      // 与网页展示一致：累计收益 / 上月收益 / 当月收益 / 今日收益 四项两行两列
      // 整数金额；当前周期项（year→累计收益, month→当月收益, day→今日收益）红色高亮
      var rows = [
        { k: '累计收益', v: item['累计收益'], p: 'year' },
        { k: '上月收益', v: item['上月收益'], p: '' },
        { k: '当月收益', v: item['当月收益'], p: 'month' },
        { k: '今日收益', v: item['今日收益'], p: 'day' }
      ];
      return '<div class="ene-web-income">' + rows.map(function (r) {
        var on = !!r.p && r.p === currentPeriod;
        return '<div class="ene-web-income-cell' + (on ? ' on' : '') + '">' +
          '<span class="k">' + r.k + '</span>' +
          '<span class="v">' + fmtNum(r.v, 0) + '<small>元</small></span></div>';
      }).join('') + '</div>';
    }

    // 单项目卡片：本身是可折叠项
    function renderProjectCard(item) {
      var headBits = [];
      if (item['地区']) headBits.push(item['地区']);
      if (item['项目名称']) headBits.push(item['项目名称']);
      var cap = item['装机容量'];
      var capTxt = (cap !== null && cap !== undefined && String(cap) !== '') ? String(cap) + 'MW' : '';
      if (capTxt) headBits.push(capTxt);
      var headText = headBits.join('_') || '未命名项目';
      var key = projectKey(item);

      var remark = item['备注提示'];
      var remarkHtml = (remark !== null && remark !== undefined && String(remark) !== '')
        ? '<div class="ene-remark"><span class="ico">📌</span><span>' + esc(remark) + '</span></div>' : '';

      var incomeHtml = collapseIncomeRows(item);

      var dateHtml = '<div class="ene-date"><span>📅</span><span>投产日期：' + esc(item['投产日期'] || '—') + '</span></div>';
      var link = item['项目链接'];
      var footHtml = (link && String(link).trim())
        ? '<div class="ene-foot"><a class="ene-link" href="' + esc(link) + '" target="_blank" rel="noopener">项目管理 &gt;</a></div>'
        : '<div class="ene-foot"><span class="ene-link disabled">项目管理 &gt;</span></div>';

      var m = meta(currentPeriod);
      var summaryVal = fmtMoney(item[m.field]);
      var summaryHtml = esc(m.label) + ' <b>' + summaryVal + ' 元</b>';
      if (capTxt) summaryHtml += ' · 装机 ' + esc(capTxt);

      // 不折叠：卡片固定展开，直接展示完整内容
      return '<article class="am-detail-fold am-detail-open ene-card-fold" data-key="' + esc(key) + '">' +
        '<div class="am-detail-header ene-card-head-static">' +
          '<span class="am-detail-icon" aria-hidden="true">📁</span>' +
          '<span class="am-detail-title">' + esc(headText) + '</span>' +
        '</div>' +
        '<div class="am-detail-body"><div class="am-detail-inner">' +
          '<div class="ene-card-summary">' + summaryHtml + '</div>' +
          remarkHtml + '<div class="ene-income">' + incomeHtml + '</div>' + dateHtml + footHtml +
        '</div></div>' +
      '</article>';
    }

    // 组内第二层折叠：「明细信息」
    function renderGroupDetail(mod, list, opened) {
      var m = meta(currentPeriod);
      var capSum = 0, capCount = 0, incomeSum = 0, incomeCount = 0;
      var regionMap = {};
      list.forEach(function (it) {
        var cap = Number(it['装机容量']);
        if (isFinite(cap)) { capSum += cap; capCount++; }
        var inc = Number(it[m.field]);
        if (isFinite(inc)) { incomeSum += inc; incomeCount++; }
        var region = (it['地区'] && String(it['地区']).trim()) || '未填写';
        regionMap[region] = (regionMap[region] || 0) + 1;
      });
      var capText = capCount ? fmtNum(capSum, 2) + ' MW' : '—';
      var incomeText = incomeCount ? fmtMoney(incomeSum) + ' 元' : '—';
      var regionText = Object.keys(regionMap).map(function (r) {
        return esc(r) + ' <b>' + regionMap[r] + '</b> 个';
      }).join('<span class="am-detail-dot">·</span>') || '—';

      var rows = list.map(function (it) {
        var cap = it['装机容量'];
        return '<tr>' +
          '<td>' + esc(it['地区'] || '—') + '</td>' +
          '<td>' + esc(it['项目名称'] || '—') + '</td>' +
          '<td>' + esc(cap !== null && cap !== undefined && String(cap) !== '' ? String(cap) : '—') + '</td>' +
          '<td>' + fmtMoney(it[m.field]) + '</td>' +
        '</tr>';
      }).join('');
      var tableHtml = rows
        ? '<div class="am-detail-table-wrap"><table class="am-detail-table"><thead><tr>' +
            '<th>地区</th><th>项目名称</th><th>装机(MW)</th><th>' + esc(m.label) + '(元)</th>' +
          '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<div class="ene-empty"><p>暂无明细内容</p></div>';

      // 不折叠：明细信息固定展开
      return '<div class="am-detail-fold am-detail-open" data-detail="' + esc(mod.path) + '">' +
        '<div class="am-detail-header ene-card-head-static">' +
          '<span class="am-detail-icon" aria-hidden="true">📋</span>' +
          '<span class="am-detail-title">明细信息</span>' +
        '</div>' +
        '<div class="am-detail-body"><div class="am-detail-inner">' +
          '<div class="am-detail-summary">' +
            '<span>项目数 <b>' + list.length + ' 个</b></span>' +
            '<span>合计装机 <b>' + capText + '</b></span>' +
            '<span>' + esc(m.label) + '合计 <b>' + incomeText + '</b></span>' +
          '</div>' +
          '<div class="am-detail-regions">地区分布：' + regionText + '</div>' +
          tableHtml +
        '</div></div>' +
      '</div>';
    }

    // 项目列表区渲染：组标题固定（不折叠）+ 卡片/明细默认展开 + 固定高度 + 每页10个 + 上拉加载更多
    function renderGroups() {
      var box = q('[data-ene="group-area"]');
      if (!box) return;
      if (!lastData) {
        box.innerHTML = '<div class="ene-loading">正在加载项目列表…</div>';
        return;
      }
      var term = searchTerm.trim().toLowerCase();
      var mod = MODULES.filter(function (m) { return m.path === groupTab; })[0] || MODULES[0];
      var list = (Array.isArray(lastData[mod.path]) ? lastData[mod.path] : []).filter(function (it) {
        return matchesTerm(it, term);
      });
      var visible = list.slice(0, listVisibleCount);
      var hasMore = list.length > visible.length;
      var cards = visible.length
        ? '<div class="ene-group-cards">' + visible.map(renderProjectCard).join('') + '</div>'
        : '<div class="ene-empty"><div class="icon">🗂️</div><p>' + (term ? '没有匹配的项目' : '暂无项目') + '</p></div>';
      var moreHtml = hasMore
        ? '<div class="ene-load-more" data-ene="load-more">上拉加载更多（已显示 ' + visible.length + ' / ' + list.length + '）</div>'
        : (list.length ? '<div class="ene-load-done">— 已全部显示 ' + list.length + ' 个项目 —</div>' : '');

      box.innerHTML =
        '<div class="am-collapse-item am-group-item am-collapse-open" data-group="' + esc(mod.path) + '">' +
          '<div class="am-collapse-header ene-group-head-static">' +
            '<span class="am-group-icon">' + esc(mod.icon) + '</span>' +
            '<span class="am-collapse-title">' + esc(mod.title + '组（' + list.length + '个项目）') + '</span>' +
          '</div>' +
          '<div class="am-collapse-content"><div class="am-collapse-inner am-group-inner">' +
            '<div class="ene-list-scroll" data-ene="list-scroll">' + cards + moreHtml + '</div>' +
          '</div></div>' +
        '</div>';
    }

    // 上拉加载更多：滚动到列表底部时追加下一页
    function loadMoreProjects() {
      var box = q('[data-ene="group-area"]');
      if (!box || !lastData) return;
      var mod = MODULES.filter(function (m) { return m.path === groupTab; })[0] || MODULES[0];
      var term = searchTerm.trim().toLowerCase();
      var list = (Array.isArray(lastData[mod.path]) ? lastData[mod.path] : []).filter(function (it) {
        return matchesTerm(it, term);
      });
      if (listVisibleCount >= list.length) return;
      listVisibleCount += LIST_PAGE_SIZE;
      renderGroups();
    }

    // 一级 Tab 切换
    function setPrimaryTab(next) {
      if (!next || next === primaryTab) return;
      primaryTab = next;
      Array.prototype.forEach.call(root.querySelectorAll('.ene-primary-tab'), function (b) {
        var on = b.getAttribute('data-ptab') === next;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      Array.prototype.forEach.call(root.querySelectorAll('.ene-primary-pane'), function (p) {
        var on = p.getAttribute('data-ppane') === next;
        p.classList.toggle('active', on);
        if (on) p.removeAttribute('aria-hidden'); else p.setAttribute('aria-hidden', 'true');
      });
    }

    // 二级 Tab 切换（光伏/储能/节能）
    function setSecondaryTab(next) {
      if (!next || next === groupTab) return;
      groupTab = next;
      listVisibleCount = LIST_PAGE_SIZE;  // 切换组时重置分页
      Array.prototype.forEach.call(root.querySelectorAll('.ene-secondary-tab'), function (b) {
        var on = b.getAttribute('data-stab') === next;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      renderGroups();
    }

    // 搜索命中定位：不折叠，卡片默认展开；命中项不在已显示页时自动加载更多
    function locateFirstHit() {
      var term = searchTerm.trim().toLowerCase();
      if (!term || !lastData) return;
      var mod = MODULES.filter(function (m) { return m.path === groupTab; })[0] || MODULES[0];
      var list = (Array.isArray(lastData[mod.path]) ? lastData[mod.path] : []).filter(function (it) {
        return matchesTerm(it, term);
      });
      if (!list.length) return;
      var targetKey = projectKey(list[0]);
      // 命中项超出当前页 → 多加载到包含它
      var hitIndex = 0;
      for (var i = 0; i < list.length; i++) {
        if (projectKey(list[i]) === targetKey) { hitIndex = i; break; }
      }
      if (hitIndex >= listVisibleCount) {
        listVisibleCount = hitIndex + 1;
        renderGroups();
      }
      var cards = root.querySelectorAll('.ene-group-cards .ene-card-fold');
      for (var k = 0; k < cards.length; k++) {
        if (cards[k].getAttribute('data-key') === targetKey) {
          cards[k].classList.add('ene-search-hit');
          try { cards[k].scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { cards[k].scrollIntoView(); }
          break;
        }
      }
    }

    function render(data) {
      if (!alive) return;
      lastData = data;
      renderStats(data.statistics);
      renderOverview(data.overview);
      renderGroups();
      var t = data.statistics && data.statistics.updateTime;
      q('[data-ene="updatetime"]').textContent = (t || data.generatedAt || '—');
      setStatus((data.periodLabel || meta(currentPeriod).tip + '数据') + ' · 数据源已连接', 'ok');
      // 从主数据中直接渲染告警（数据已在 overview.告警信息 中）
      var alarms = data.overview && data.overview['告警信息'];
      if (alarms) {
        if (Array.isArray(alarms)) {
          renderAlarms({ alarms: alarms });
        } else if (alarms && alarms.alarms) {
          renderAlarms(alarms);
        }
      }
    }

    function setLoading(on, text) {
      if (!alive) return;
      root.classList.toggle('ene-busy', !!on);
      if (on) {
        var msg = '<div class="ene-loading">' + esc(text || '正在加载数据…') + '</div>';
        var statsBox = q('[data-ene="stats"]');
        if (statsBox) statsBox.innerHTML = msg;
        var ovBox = q('[data-ene="overview"]');
        if (ovBox) ovBox.innerHTML = msg;
        var groupBox = q('[data-ene="group-area"]');
        if (groupBox) groupBox.innerHTML = msg;
      }
    }

    function fetchData(manual) {
      if (!alive) return;
      if (manual) q('[data-ene="refresh"]').classList.add('spinning');
      var period = currentPeriod;
      var myId = ++dataReqId;
      var m = meta(period);
      setStatus('正在加载' + m.tip + '数据…', '');
      setLoading(true, '正在加载' + m.tip + '数据…');
      var url = DATA_BASE + '?period=' + period + '&t=' + Date.now();
      fetch(url, { cache: 'no-store' })
        .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
        .then(function (data) {
          if (!alive || myId !== dataReqId || period !== currentPeriod) return;
          if (data && data.period && data.period !== period) return;
          render(data);
          setLoading(false);
        })
        .catch(function (err) {
          if (!alive || myId !== dataReqId || period !== currentPeriod) return;
          setLoading(false);
          setStatus('数据源连接失败：' + err.message, 'err');
          var retry = '<button class="ene-data-retry" data-ene="data-retry">重试加载</button>';
          q('[data-ene="stats"]').innerHTML = '<div class="ene-error">无法加载统计数据，请检查数据源服务（4210）是否已启动。' + retry + '</div>';
          var ovFail = q('[data-ene="overview"]');
          if (ovFail) ovFail.innerHTML = '<div class="ene-error">项目总览数据加载失败。' + retry + '</div>';
          var groupFail = q('[data-ene="group-area"]');
          if (groupFail) groupFail.innerHTML =
            '<div class="ene-empty"><div class="icon">⚠️</div><p>暂无项目（数据加载失败）</p>' + retry + '</div>';
        })
        .finally(function () {
          if (myId === dataReqId) {
            var b = q('[data-ene="refresh"]');
            if (b) b.classList.remove('spinning');
          }
        });
    }

    // ===== 告警模块（常驻）=====
    function renderAlarms(payload) {
      if (!alive) return;
      var body = q('[data-ene="alarm-body"]');
      var retryBtn = q('[data-ene="alarm-retry"]');
      if (!body) return;
      if (retryBtn) retryBtn.hidden = true;
      var list = (payload && payload.alarms) || [];
      if (!list.length) {
        body.innerHTML = '<tr><td colspan="3" class="ene-alarm-empty">暂无告警信息</td></tr>';
        return;
      }
      var sorted = list.slice().sort(function (a, b) {
        return String(b['上报时间'] || '').localeCompare(String(a['上报时间'] || ''));
      });
      body.innerHTML = sorted.map(function (a, idx) {
        var cls = 'ene-alarm-row' + (idx % 2 ? ' alt' : '');
        return '<tr class="' + cls + '">' +
          '<td class="ene-alarm-time">' + esc(a['上报时间'] || '—') + '</td>' +
          '<td class="ene-alarm-site">' + esc(a['站点'] || '—') + '</td>' +
          '<td class="ene-alarm-event">' + esc(a['告警事件'] || '—') + '</td>' +
        '</tr>';
      }).join('');
    }

    function setAlarmLoading(on, text) {
      if (!alive) return;
      var body = q('[data-ene="alarm-body"]');
      if (!body) return;
      if (on) {
        body.innerHTML = '<tr><td colspan="3" class="ene-alarm-loading">' + esc(text || '正在加载告警信息…') + '</td></tr>';
      }
    }

    function fetchAlarms() {
      if (!alive) return;
      var myId = ++alarmReqId;
      setAlarmLoading(true, '正在加载告警信息…');
      var url = ALARM_BASE + '?period=' + currentPeriod + '&t=' + Date.now();
      fetch(url, { cache: 'no-store' })
        .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
        .then(function (data) {
          if (!alive || myId !== alarmReqId) return;
          renderAlarms(data);
        })
        .catch(function (err) {
          if (!alive || myId !== alarmReqId) return;
          var body = q('[data-ene="alarm-body"]');
          if (body) body.innerHTML =
            '<tr><td colspan="3" class="ene-alarm-error">网络异常，告警信息加载失败：' + esc(err.message) + '</td></tr>';
          var retryBtn = q('[data-ene="alarm-retry"]');
          if (retryBtn) retryBtn.hidden = false;
        });
    }

    function setPeriod(next) {
      if (!PERIOD_META[next] || next === currentPeriod) return;
      currentPeriod = next;
      // 更新折叠筛选器标签
      var labelEl = q('[data-ene="period-label"]');
      if (labelEl) labelEl.textContent = PERIOD_META[next].tip + '数据';
      // 更新菜单项 active 状态
      Array.prototype.forEach.call(root.querySelectorAll('.ene-period-item'), function (b) {
        var on = b.getAttribute('data-period') === next;
        b.classList.toggle('active', on);
        if (on) b.setAttribute('aria-selected', 'true'); else b.removeAttribute('aria-selected');
      });
      // 关闭菜单
      togglePeriodPicker(false);
      fetchData(false);
      fetchAlarms();
    }

    // 折叠时间筛选器展开/收起
    function togglePeriodPicker(show) {
      var picker = q('[data-ene="period-picker"]');
      if (!picker) return;
      var menu = picker.querySelector('.ene-period-picker-menu');
      var btn = picker.querySelector('.ene-period-picker-btn');
      var expanded = show !== undefined ? show : menu.hidden;
      if (expanded) {
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      } else {
        menu.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
      }
    }

    // 事件
    function onClick(e) {
      // 搜索栏：点图标或空白区也能聚焦输入框（提升灵敏度）
      if (e.target.closest('.ene-searchbar')) {
        var si = root.querySelector('.ene-search');
        if (si && e.target !== si) { try { si.focus(); } catch (err) {} }
      }
      // 折叠时间筛选器
      var pickerBtn = e.target.closest('.ene-period-picker-btn');
      if (pickerBtn) { togglePeriodPicker(); e.stopPropagation(); return; }
      var periodItem = e.target.closest('.ene-period-item');
      if (periodItem) { setPeriod(periodItem.getAttribute('data-period')); return; }
      // 一级 Tab
      var primaryTabBtn = e.target.closest('.ene-primary-tab');
      if (primaryTabBtn) { setPrimaryTab(primaryTabBtn.getAttribute('data-ptab')); return; }
      // 二级 Tab
      var secondaryTabBtn = e.target.closest('.ene-secondary-tab');
      if (secondaryTabBtn) { setSecondaryTab(secondaryTabBtn.getAttribute('data-stab')); return; }
      // 总览左侧 Tab（能源产出/售电与交易/告警）
      var ovLeftBtn = e.target.closest('[data-ovleft]');
      if (ovLeftBtn) { setOvLeftTab(ovLeftBtn.getAttribute('data-ovleft')); return; }
      // 总览右侧 Tab
      var ovRightBtn = e.target.closest('[data-ovright]');
      if (ovRightBtn) { setOvRightTab(ovRightBtn.getAttribute('data-ovright')); return; }
      if (e.target.closest('a')) return;
      // 上拉加载更多（点击）
      if (e.target.closest('[data-ene="load-more"]')) { loadMoreProjects(); return; }
      // 手动刷新
      if (e.target.closest('[data-ene="refresh"]')) { fetchData(true); fetchAlarms(); return; }
      if (e.target.closest('[data-ene="data-retry"]')) { fetchData(true); return; }
      if (e.target.closest('[data-ene="alarm-retry"]')) { fetchAlarms(); return; }
      if (e.target.closest('[data-manage="back"]') && ctx.onBack) ctx.onBack();
      // 点击筛选器外部区域时收起菜单
      var picker = q('[data-ene="period-picker"]');
      if (picker && !e.target.closest('[data-ene="period-picker"]')) {
        togglePeriodPicker(false);
      }
    }
    function onInput(e) {
      var input = e.target;
      if (!input.classList.contains('ene-search')) return;
      searchTerm = input.value || '';
      if (!lastData) return;
      var term = searchTerm.trim().toLowerCase();
      // 搜索时重置分页，确保命中项在首屏
      listVisibleCount = LIST_PAGE_SIZE;
      renderGroups();
      if (term) locateFirstHit();
    }
    function onKeyDown(e) {
      // 预留键盘交互
    }
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('keydown', onKeyDown);

    // ===== 上拉加载更多：监听内部列表滚动到底部（捕获阶段，列表为动态重建）=====
    var loadLock = false;
    function onListScroll(e) {
      var el = e.target;
      if (!el || !el.classList || !el.classList.contains('ene-list-scroll')) return;
      if (loadLock) return;
      var remain = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (remain < 40) {  // 距底部 40px 内触发
        loadLock = true;
        loadMoreProjects();
        setTimeout(function () { loadLock = false; }, 300);
      }
    }
    root.addEventListener('scroll', onListScroll, true);

    // ===== 下拉刷新（手机/桌面均可）=====
    var pullZone = q('[data-ene="pull-zone"]');
    var pullIndicator = q('[data-ene="pull-indicator"]');
    var PULL_THRESHOLD = 70; // px，下拉超过此距离触发刷新
    var pulling = false, startY = 0, pullingY = 0, atTop = false;

    function getScrollEl() {
      // 看板自身或最近的可滚动祖先（小紫 App 容器 / 浏览器 window）
      var el = host;
      while (el && el.nodeType === 1) {
        var st = getComputedStyle(el);
        if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight) return el;
        el = el.parentElement;
      }
      return null; // 滚在 window/document 上
    }

    function isAtTop() {
      var scrollEl = getScrollEl();
      if (scrollEl) return scrollEl.scrollTop <= 0;
      return (window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0) <= 0;
    }

    function onPullStart(e) {
      // 交互控件（搜索框/按钮/链接等）不启动下拉，避免 preventDefault 拦截点击与聚焦
      var t = e.target;
      if (t && t.closest && t.closest('input, textarea, select, button, a, [contenteditable="true"]')) {
        pulling = false; atTop = false;
        return;
      }
      var touch = e.touches ? e.touches[0] : e;
      atTop = isAtTop();
      if (!atTop) return; // 页面没在顶部 → 不拦截，让正常滚动继续
      pulling = true;
      startY = touch.clientY;
      pullingY = 0;
      if (pullZone) pullZone.classList.add('active');
    }
    function onPullMove(e) {
      if (!pulling || !alive || !atTop) return;
      var touch = e.touches ? e.touches[0] : e;
      var dy = touch.clientY - startY;
      if (dy < 0) return;
      pullingY = Math.min(dy * 0.6, PULL_THRESHOLD + 30); // 阻尼 + 上限
      if (pullZone) {
        pullZone.style.height = pullingY + 'px';
        if (pullIndicator) {
          pullIndicator.style.transform = 'translateY(' + (pullingY - 44) + 'px)';
          pullIndicator.classList.toggle('ready', pullingY >= PULL_THRESHOLD);
        }
      }
      // 拦截默认滚动，防止页面跟手
      if (e.cancelable) e.preventDefault();
    }
    function onPullEnd() {
      if (!pulling || !alive) return;
      pulling = false;
      if (pullingY >= PULL_THRESHOLD) {
        // 触发刷新
        fetchData(true);
        fetchAlarms();
        if (pullZone) pullZone.classList.add('loading');
      }
      // 动画回弹
      if (pullZone) {
        pullZone.classList.remove('active', 'ready');
        pullZone.style.height = '0px';
      }
      if (pullIndicator) {
        pullIndicator.style.transform = '';
        pullIndicator.classList.remove('ready');
      }
      setTimeout(function () { if (pullZone) pullZone.classList.remove('loading'); }, 300);
      pullingY = 0;
      atTop = false;
    }

    // 触屏事件（手机）：host 捕获阶段 touchstart，document 跟手
    if (pullZone) {
      host.addEventListener('touchstart', onPullStart, { passive: false, capture: true });
      document.addEventListener('touchmove', onPullMove, { passive: false });
      document.addEventListener('touchend', onPullEnd);
      document.addEventListener('touchcancel', onPullEnd);
    }
    // 鼠标事件（桌面调试）
    if (pullZone) {
      var mouseDown = false;
      host.addEventListener('mousedown', function (e) {
        mouseDown = true;
        onPullStart(e);
        if (pulling && e.cancelable) e.preventDefault(); // onPullStart 已对交互控件置 pulling=false
      });
      document.addEventListener('mousemove', function (e) { if (mouseDown) onPullMove(e); });
      document.addEventListener('mouseup', function () { if (mouseDown) { mouseDown = false; onPullEnd(); } });
    }

    // 进入页面自动刷新一次
    fetchData(false);
    fetchAlarms();

    return function destroy() {
      alive = false;
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('scroll', onListScroll, true);
    };
  }

  window.renderEnergyDashboard = renderEnergyDashboard;
})();
/* build marker: wzg3232 2026-12-11 */
