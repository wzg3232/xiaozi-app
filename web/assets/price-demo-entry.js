/* 电价预测：直接用新版交互页（prototype/price-demo.html）整页承载。
   拦截工作台「电价预测」卡片（data-manage=module / data-id=prices），以 embed 模式全屏打开；
   页面里的「‹ 返回」走 history.back() 回到工作台。
   独立文件而非内联，以符合服务端 CSP（script-src 'self'）。 */
(function () {
  var URL_DEMO = './prototype/price-demo.html?embed=1&page=price&back=history';
  function hit(e) {
    var t = e.target;
    var el = t && t.closest ? t.closest('[data-manage="module"][data-id="prices"]') : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    location.href = URL_DEMO;
  }
  document.addEventListener('pointerdown', hit, true);
  document.addEventListener('click', hit, true);
})();
