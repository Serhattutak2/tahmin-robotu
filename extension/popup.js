chrome.storage.local.get(['cta_history', 'cta_track'], r => {
  const s = ctaPlayedSummary(r.cta_history || []);
  const tb = document.getElementById('s');
  const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  tb.innerHTML = s.rows.length
    ? s.rows.map(o => `<tr><td>${esc(o.cat)} <span class="small">(${o.w}/${o.w + o.l})</span></td><td>${ctaPct(o.rate)}</td><td class="${o.pnl >= 0 ? 'pos' : 'neg'}">${ctaSigned(o.pnl)}%</td></tr>`).join('')
    : '<tr><td colspan="3" class="small">Henüz oynanan bahis yok.</td></tr>';
  const t = r.cta_track || [];
  document.getElementById('t').textContent = `Model takibi: ${t.filter(x => x.result).length} sonuçlanmış kayıt`;
});
document.getElementById('h').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
document.getElementById('o').onclick = () => { try { const r = chrome.runtime.openOptionsPage(); if (r && r.catch) r.catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('options.html') })); } catch (e) { chrome.tabs.create({ url: chrome.runtime.getURL('options.html') }); } };
