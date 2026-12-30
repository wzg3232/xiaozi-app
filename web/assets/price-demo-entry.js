/* 电价预测：直接用新版交互页（prototype/price-demo.html）整页承载。
   拦截工作台「电价预测」卡片（data-manage=module / data-id=prices），以 embed 模式全屏打开；
   页面里的「‹ 返回」走 history.back() 回到工作台。
   独立文件而非内联，以符合服务端 CSP（script-src 'self'）。
   防闪屏：只在 click 单次触发（旧版 pointerdown+click 双触发会发两次整页请求，第二次掐断重来）；
   点击后立即盖上与原型页一致的浅色过渡层，不让旧工作台挂到 3.5MB 页面下载解析完才闪走。 */
(function () {
  var URL_DEMO = './prototype/price-demo.html?embed=1&page=price&back=history';
  var navigating = false;
  function showMask() {
    if (document.getElementById('pd-leaving-mask')) return;
    var m = document.createElement('div');
    m.id = 'pd-leaving-mask';
    m.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#f7f4fa;overflow:hidden;';
    m.innerHTML = '<div style="max-width:520px;margin:0 auto;padding:12px 12px 0;box-sizing:border-box">' +
      '<div style="height:34px;display:flex;align-items:center;color:#7b238c;font-size:13px;font-weight:600">‹ 返回</div>' +
      '<div style="background:#fff;border:1px solid #f0e9f5;border-radius:12px;padding:12px;height:74px;box-sizing:border-box;color:#7b238c;font-size:13px;font-weight:600">电价预测</div>' +
      '</div>';
    (document.body || document.documentElement).appendChild(m);
    void m.offsetHeight;
  }
  function clearMask() {
    navigating = false;
    var m = document.getElementById('pd-leaving-mask');
    if (m) m.remove();
  }
  function hit(e) {
    var t = e.target;
    var el = t && t.closest ? t.closest('[data-manage="module"][data-id="prices"]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    if (navigating) return;
    navigating = true;
    showMask();
    location.href = URL_DEMO;
  }
  document.addEventListener('click', hit, true);
  window.addEventListener('pageshow', function (e) { if (e.persisted) clearMask(); });
})();
