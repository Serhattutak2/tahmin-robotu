// Safari: hook.js'i sayfanın kendi bağlamına ekler (sayfanın çektiği veriyi okuyabilmek için)
(function () {
  try {
    if (document.documentElement && document.documentElement.dataset.ctaHook) return;
    const s = document.createElement('script');
    s.src = (typeof browser !== 'undefined' ? browser : chrome).runtime.getURL('hook.js');
    s.async = false;
    (document.head || document.documentElement).appendChild(s);
    s.onload = () => s.remove();
  } catch (e) {}
})();
