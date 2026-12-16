(function () {
  // Older Android WebView (Chromium < 92) compatibility.
  if (typeof Element === 'function' && !Element.prototype.replaceChildren) {
    var replaceChildren = function () {
      while (this.firstChild) this.removeChild(this.firstChild);
      for (var i = 0; i < arguments.length; i++) {
        var node = arguments[i];
        if (node === null || node === undefined) continue;
        this.appendChild(typeof node === 'string' ? document.createTextNode(node) : node);
      }
    };
    Element.prototype.replaceChildren = replaceChildren;
    if (typeof Document === 'function' && !Document.prototype.replaceChildren) Document.prototype.replaceChildren = replaceChildren;
    if (typeof DocumentFragment === 'function' && !DocumentFragment.prototype.replaceChildren) DocumentFragment.prototype.replaceChildren = replaceChildren;
  }
  if (!Array.prototype.at) {
    Array.prototype.at = function (index) {
      var value = Math.trunc(index) || 0;
      if (value < 0) value += this.length;
      return value < 0 || value >= this.length ? undefined : this[value];
    };
  }
  if (!String.prototype.at) {
    String.prototype.at = function (index) {
      var value = Math.trunc(index) || 0;
      if (value < 0) value += this.length;
      return value < 0 || value >= this.length ? undefined : this.charAt(value);
    };
  }
  if (!Object.hasOwn) {
    Object.hasOwn = function (object, key) {
      return Object.prototype.hasOwnProperty.call(Object(object), key);
    };
  }
  if (window.crypto && window.Crypto && !Crypto.prototype.randomUUID) {
    Crypto.prototype.randomUUID = function () {
      var bytes = new Uint8Array(16);
      this.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      var hex = '';
      for (var i = 0; i < 16; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
      return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
    };
  }
  if (typeof AbortSignal === 'function' && !AbortSignal.timeout) {
    AbortSignal.timeout = function (milliseconds) {
      var controller = new AbortController();
      setTimeout(function () { controller.abort(); }, milliseconds);
      return controller.signal;
    };
  }
  // Native clients always use the phone layout, including wide emulator viewports.
  if (window.iChatNative && typeof window.iChatNative.postMessage === 'function')
    document.documentElement.classList.add('native-phone');
  function explain(message) {
    var root = document.getElementById('app');
    if (!root || !root.querySelector('.boot')) return;
    var panel = document.createElement('div');
    panel.className = 'boot';
    var title = document.createElement('p');
    title.textContent = '小紫在 界面未能加载';
    var detail = document.createElement('p');
    detail.textContent = message;
    var retry = document.createElement('button');
    retry.className = 'button';
    retry.textContent = '重新打开';
    retry.onclick = function () { window.location.reload(); };
    panel.appendChild(title); panel.appendChild(detail); panel.appendChild(retry);
    root.textContent = ''; root.appendChild(panel);
  }
  window.addEventListener('error', function (event) {
    if (event.target && event.target.tagName === 'SCRIPT')
      explain('界面文件读取失败，请安装最新版本。');
    else if (event.message) explain('启动发生错误，请安装最新版本后重试。');
  }, true);
  setTimeout(function () { explain('请重新打开应用；仍无法启动时请更新系统 WebView。'); }, 10000);
}());
