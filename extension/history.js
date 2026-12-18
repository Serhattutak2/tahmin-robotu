const C = window.CTA;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let hist = [], track = [], S = C.DEFAULT_SETTINGS;

function draw() {
  // disiplin
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const settled = hist.filter(h => h.settledTs && h.result && h.result !== 'void').sort((a, b) => a.settledTs - b.settledTs);
  const today = settled.filter(h => h.settledTs >= day.getTime());
  const tp = today.reduce((s, h) => s + (h.pnlPct || 0), 0);
  let streak = 0; for (let i = settled.length - 1; i >= 0 && settled[i].result === 'lost'; i--) streak++;
  const chased = hist.filter(h => h.chased).length;
  document.getElementById('disc').innerHTML = `<p>Bugün: <b class="${tp >= 0 ? 'pos' : 'neg'}">${ctaSigned(tp)}% kasa</b>${S.bankroll ? ` (${ctaSigned(tp * S.bankroll / 100, 0)} TL)` : ''} • günlük sınır −%${S.dailyLossPct} • üst üste kayıp: ${streak}/${S.lossStreak}${tp <= -S.dailyLossPct ? ' • <b class="neg">BUGÜNLÜK DUR</b>' : ''}</p>` +
    (chased ? `<p class="neg">Kayıptan sonra stake artırdığın ${chased} bahis var (kayıp kovalama). Bu uzun vadede kasayı en hızlı eriten davranış.</p>` : '');

  // oynanan özet
  const s = ctaPlayedSummary(hist);
  const line = (name, o, bold) => `<tr${bold ? ' style="font-weight:700"' : ''}><td>${esc(name)}</td><td>${o.n}</td><td class="win">${o.w}</td><td class="lose">${o.l}</td><td>${o.v}</td><td class="pend">${o.p}</td><td>${ctaPct(o.rate)}</td><td class="${o.pnl >= 0 ? 'pos' : 'neg'}">${ctaSigned(o.pnl)}</td><td class="${(o.roi || 0) >= 0 ? 'pos' : 'neg'}">${o.roi == null ? '—' : ctaSigned(o.roi * 100, 1) + '%'}</td></tr>`;
  document.querySelector('#sum tbody').innerHTML = s.rows.map(r => line(r.cat, r)).join('') + (hist.length ? line('TOPLAM', s.tot, true) : '<tr><td colspan="9" class="small">Henüz oynanan bahis yok. Değerli bir tahminde "Oynadım" dersen burada görünür.</td></tr>');

  // kalibrasyon
  const byCat = {};
  for (const t of track) if (t.result === 'won' || t.result === 'lost') (byCat[t.cat] = byCat[t.cat] || []).push([t.p, t.result === 'won' ? 1 : 0, t.pMkt || null]);
  const calRows = Object.entries(byCat).sort((a, b) => b[1].length - a[1].length).map(([cat, rows]) => {
    const m = C.metrics(rows);
    const avgP = rows.reduce((s, r) => s + r[0], 0) / rows.length, hit = rows.reduce((s, r) => s + r[1], 0) / rows.length;
    let status = rows.length >= S.provenAfter ? '<span class="win">kalibre</span>' : `öğreniyor ${rows.length}/${S.provenAfter}`;
    if (m.nMkt >= 100 && m.llModel > m.llMarket) status = '<span class="lose">bilgi modu (piyasa daha iyi)</span>';
    const ll = m.nMkt ? `${m.llModel.toFixed(3)} / ${m.llMarket.toFixed(3)} (${m.nMkt})` : '—';
    return `<tr><td>${esc(cat)}</td><td>${rows.length}</td><td>%${Math.round(avgP * 100)}</td><td>%${Math.round(hit * 100)}</td><td>${m.brier.toFixed(3)}</td><td>${ll}</td><td>${status}</td></tr>`;
  });
  document.querySelector('#cal tbody').innerHTML = calRows.join('') || '<tr><td colspan="7" class="small">Henüz sonuçlanmış takip kaydı yok.</td></tr>';
  const sel = document.getElementById('relCat'); const cur = sel.value;
  sel.innerHTML = '<option value="">Tümü</option>' + Object.keys(byCat).map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const relRows = cur ? (byCat[cur] || []) : Object.values(byCat).flat();
  document.querySelector('#rel tbody').innerHTML = C.reliability(relRows, 10).filter(b => b.n).map(b => {
    const gap = Math.round((b.hit - b.avgP) * 100);
    return `<tr><td>%${Math.round(b.from * 100)}–${Math.round(b.to * 100)}</td><td>${b.n}</td><td>%${Math.round(b.avgP * 100)}</td><td>%${Math.round(b.hit * 100)}</td><td class="${Math.abs(gap) <= 5 ? 'pos' : 'neg'}">${gap > 0 ? '+' : ''}${gap} puan</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="small">Veri yok</td></tr>';

  // oynanan liste
  const only = document.getElementById('onlyPending').checked;
  const list = hist.map((h, i) => ({ h, i })).filter(x => !only || !x.h.result).sort((a, b) => b.h.ts - a.h.ts);
  document.querySelector('#hist tbody').innerHTML = list.map(({ h, i }) => {
    const d = new Date(h.ts);
    const res = h.result === 'won' ? '<span class="win">Tuttu</span>' : h.result === 'lost' ? '<span class="lose">Kaybetti</span>' : h.result === 'void' ? 'İade' : '<span class="pend">Bekliyor</span>';
    const stake = h.stakeTL ? `${h.stakeTL} TL` : `%${(h.stakePct || 0).toFixed(2)}`;
    return `<tr><td class="small">${d.toLocaleDateString('tr-TR')} ${d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</td>
      <td>${h.url ? `<a href="${esc(h.url)}" target="_blank">${esc(h.match)}</a>` : esc(h.match)}<br><span class="tag">${esc(h.league)}</span></td>
      <td class="small">${esc(h.at)}</td><td><b>${esc(h.label)}</b><br><span class="tag">${esc(h.cat)}</span>${h.chased ? ' <span class="tag lose">kovalama</span>' : ''}</td>
      <td>%${Math.round((h.pFinal || h.p) * 100)}</td><td>${Number(h.odds).toFixed(2)}</td><td>${stake}</td>
      <td>${res}${h.pnlPct != null ? `<br><span class="small">${ctaSigned(h.pnlPct)}%</span>` : ''}<br>
      <button class="sm" data-i="${i}" data-r="won">✓</button> <button class="sm sec" data-i="${i}" data-r="lost">✗</button> <button class="sm sec" data-i="${i}" data-r="void" title="İade">↔</button> <button class="sm sec" data-i="${i}" data-r="" title="Bekliyor">↺</button> <button class="sm sec" data-i="${i}" data-r="del" title="Sil">🗑</button></td></tr>`;
  }).join('');
  document.getElementById('empty').textContent = hist.length ? '' : 'Henüz oynanan bahis kaydı yok.';
  const tSet = track.filter(t => t.result).length;
  document.getElementById('trackInfo').textContent = `${track.length} takip kaydı (${tSet} sonuçlandı, ${track.length - tSet} bekliyor).`;
}
function setResult(h, r) {
  if (!r) { h.result = null; h.settledTs = null; h.pnlPct = null; h.pnl = null; return; }
  h.result = r; h.settledTs = Date.now();
  h.pnlPct = r === 'won' ? h.stakePct * (h.odds - 1) : r === 'lost' ? -h.stakePct : 0;
  h.pnl = h.stakeTL ? (r === 'won' ? h.stakeTL * (h.odds - 1) : r === 'lost' ? -h.stakeTL : 0) : null;
}
function load() {
  chrome.storage.local.get(['cta_history', 'cta_track', 'cta_settings'], r => {
    hist = (r.cta_history || []).map(h => h.label ? h : { ...h, label: h.market || '?', stakePct: h.stakePct || 0 }); track = r.cta_track || []; S = { ...C.DEFAULT_SETTINGS, ...(r.cta_settings || {}) }; draw();
  });
}
document.querySelector('#hist').addEventListener('click', e => {
  const b = e.target.closest('button[data-i]'); if (!b) return;
  const i = +b.dataset.i, r = b.dataset.r;
  if (r === 'del') hist.splice(i, 1); else setResult(hist[i], r);
  chrome.storage.local.set({ cta_history: hist }, draw);
});
document.getElementById('onlyPending').onchange = draw;
document.getElementById('relCat').onchange = draw;
function csv(rows, cols, name) {
  const s = [cols.join(';')].concat(rows.map(r => cols.map(c => { const v = typeof r[c] === 'object' && r[c] ? JSON.stringify(r[c]) : r[c]; return `"${String(v ?? '').replace(/"/g, '""')}"`; }).join(';'))).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + s], { type: 'text/csv' })); a.download = name; a.click();
}
document.getElementById('csvH').onclick = () => csv(hist, ['ts', 'match', 'league', 'at', 'label', 'cat', 'p', 'pFinal', 'odds', 'stakePct', 'stakeTL', 'result', 'pnlPct', 'pnl', 'chased'], 'tahmin-bahisler.csv');
document.getElementById('csvT').onclick = () => csv(track, ['ts', 'match', 'at', 'label', 'cat', 'p', 'pMkt', 'result'], 'tahmin-takip.csv');
document.getElementById('clearH').onclick = () => { if (confirm('Oynanan bahis geçmişi silinsin mi?')) chrome.storage.local.set({ cta_history: [] }, load); };
document.getElementById('clearT').onclick = () => { if (confirm('Takip (kalibrasyon) kayıtları silinsin mi? Model yeniden öğrenmeye başlar.')) chrome.storage.local.set({ cta_track: [] }, load); };
chrome.storage.onChanged.addListener(() => load());
load();
