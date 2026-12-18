// SofaScore: sayfanın KENDİ çektiği maç verilerini (istatistik, oranlar, olaylar) eklentiye iletir.
// Hiçbir yeni istek atmaz; sadece sayfanın zaten aldığı yanıtların bir kopyasını okur.
(function () {
  'use strict';
  if (window.__ctaHook) return; window.__ctaHook = true; try { document.documentElement.dataset.ctaHook = '1'; } catch (e) {}
  const RX = /\/api\/v1\/(event\/\d+(\/(statistics|incidents|odds\/1\/all|odds\/1\/featured|graph\/momentum))?|(unique-)?tournament\/\d+\/season\/\d+\/standings\/total)(\?|$)|\/_next\/data\//;
  const send = (url, data) => { try { window.postMessage({ __cta: 'sofa', url: String(url), data }, location.origin); } catch (e) {} };
  const ofetch = window.fetch;
  window.fetch = function (...args) {
    const p = ofetch.apply(this, args);
    try {
      const u = (args[0] && args[0].url) || String(args[0]);
      if (RX.test(u)) p.then(r => { if (r && r.ok) r.clone().json().then(j => send(u, j)).catch(() => {}); }).catch(() => {});
    } catch (e) {}
    return p;
  };
  const oopen = XMLHttpRequest.prototype.open, osend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__ctaU = u; return oopen.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    try { if (this.__ctaU && RX.test(String(this.__ctaU))) this.addEventListener('load', () => { try { if (this.status === 200) send(this.__ctaU, JSON.parse(this.responseText)); } catch (e) {} }); } catch (e) {}
    return osend.apply(this, arguments);
  };
})();
