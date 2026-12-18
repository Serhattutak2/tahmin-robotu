const D = window.CTA.DEFAULT_SETTINGS;
const $ = id => document.getElementById(id);
const FIELDS = {
  g1: [
    ['bankroll', 'Kasa (TL) — 0 ise stake yüzde gösterilir', 'num', 1],
    ['edgePct', '"Değerli" için en az beklenen kazanç (%)', 'num', 0.5],
    ['modelWeight', 'Modele güven (0–1): oran girilince model ile piyasa karışımı', 'num', 0.05],
    ['kellyFrac', 'Kelly kesri (0.25 = çeyrek Kelly)', 'num', 0.05],
    ['maxStakePct', 'Bahis başına en fazla (% kasa)', 'num', 0.1],
    ['flatStakePct', 'Kalibrasyon kanıtlanana kadar sabit stake (% kasa)', 'num', 0.1],
    ['provenAfter', 'Kalibrasyon için market başına gereken sonuçlanmış kayıt', 'num', 10]
  ],
  g2: [
    ['dailyLossPct', 'Günlük kayıp sınırı (% kasa)', 'num', 0.5],
    ['lossStreak', 'Üst üste kaç kayıptan sonra mola', 'num', 1],
    ['cooldownMin', 'Mola süresi (dakika)', 'num', 5]
  ],
  g3: [
    ['hideBelow', 'Adil oranı bunun altındaki marketleri gizle', 'num', 0.05],
    ['maxMarkets', 'Kutuda en fazla kaç market', 'num', 1],
    ['allowCornersCards', 'Korner/kart da "Değerli" olabilsin (varsayılan: bilgi modu)', 'bool'],
    ['momentum', 'Momentum (son 15 dk xG) — deneysel', 'bool'],
    ['sound', 'Değerli tahmin çıkınca ses çal', 'bool'],
    ['badge', 'Simgede değerli tahmin sayısını göster', 'bool'],
    ['volleyball.priorSd', 'Voleybol: takımlar arası güç belirsizliği (0.24 önerilir)', 'num', 0.01]
  ]
};
const getK = (o, k) => k.split('.').reduce((x, p) => x && x[p], o);
const setK = (o, k, v) => { const ps = k.split('.'); let x = o; for (let i = 0; i < ps.length - 1; i++) x = x[ps[i]] = x[ps[i]] || {}; x[ps[ps.length - 1]] = v; };
for (const [g, list] of Object.entries(FIELDS)) {
  $(g).innerHTML = list.map(([k, l, t, st]) => t === 'bool'
    ? `<label class="cb"><input type="checkbox" data-k="${k}"> ${l}</label>`
    : `<label>${l} <input type="number" step="${st}" data-k="${k}"></label>`).join('');
}
const n = (v, d) => { const x = parseFloat(String(v).replace(',', '.')); return isNaN(x) ? d : x; };
function rowF(l) {
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input class="m" type="text"></td><td><input class="g" type="number" step="0.05"></td><td><input class="c" type="number" step="0.1"></td><td><input class="k" type="number" step="0.1"></td><td><button class="sec sm del">✕</button></td>`;
  tr.querySelector('.m').value = l.match || ''; tr.querySelector('.g').value = l.goals ?? ''; tr.querySelector('.c').value = l.corners ?? ''; tr.querySelector('.k').value = l.cards ?? '';
  tr.querySelector('.del').onclick = () => tr.remove(); document.querySelector('#lg tbody').appendChild(tr);
}
function rowB(l) {
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input class="m" type="text"></td><td><input class="t" type="number" step="0.5"></td><td><input class="nb" type="checkbox"></td><td><button class="sec sm del">✕</button></td>`;
  tr.querySelector('.m').value = l.match || ''; tr.querySelector('.t').value = l.total ?? ''; tr.querySelector('.nb').checked = !!l.nba;
  tr.querySelector('.del').onclick = () => tr.remove(); document.querySelector('#bl tbody').appendChild(tr);
}
function fill(s) {
  document.querySelectorAll('[data-k]').forEach(el => { const v = getK(s, el.dataset.k); if (el.type === 'checkbox') el.checked = !!v; else el.value = v; });
  document.querySelector('#lg tbody').innerHTML = ''; s.football.leagues.forEach(rowF);
  $('dg').value = s.football.defaultLeague.goals; $('dc').value = s.football.defaultLeague.corners; $('dk').value = s.football.defaultLeague.cards;
  document.querySelector('#bl tbody').innerHTML = ''; s.basketball.leagues.forEach(rowB); $('bd').value = s.basketball.defaultTotal;
}
function merged(s) {
  const d = JSON.parse(JSON.stringify(D)); s = s || {};
  const o = { ...d, ...s };
  o.football = { ...d.football, ...(s.football || {}), defaultLeague: { ...d.football.defaultLeague, ...((s.football || {}).defaultLeague || {}) } };
  if (!Array.isArray(o.football.leagues)) o.football.leagues = d.football.leagues;
  o.basketball = { ...d.basketball, ...(s.basketball || {}) }; if (!Array.isArray(o.basketball.leagues)) o.basketball.leagues = d.basketball.leagues;
  o.volleyball = { ...d.volleyball, ...(s.volleyball || {}) };
  return o;
}
function collect() {
  const s = merged({});
  document.querySelectorAll('[data-k]').forEach(el => setK(s, el.dataset.k, el.type === 'checkbox' ? el.checked : n(el.value, getK(D, el.dataset.k))));
  s.football.leagues = [...document.querySelectorAll('#lg tbody tr')].map(tr => ({ match: tr.querySelector('.m').value.trim(), goals: n(tr.querySelector('.g').value, 2.7), corners: n(tr.querySelector('.c').value, 9.8), cards: n(tr.querySelector('.k').value, 4.4) })).filter(l => l.match);
  s.football.defaultLeague = { goals: n($('dg').value, 2.7), corners: n($('dc').value, 9.8), cards: n($('dk').value, 4.4) };
  s.basketball.leagues = [...document.querySelectorAll('#bl tbody tr')].map(tr => ({ match: tr.querySelector('.m').value.trim(), total: n(tr.querySelector('.t').value, 162), nba: tr.querySelector('.nb').checked })).filter(l => l.match);
  s.basketball.defaultTotal = n($('bd').value, 162);
  s.modelWeight = Math.min(1, Math.max(0, s.modelWeight)); s.edgePct = Math.max(0, s.edgePct);
  return s;
}
function flash(t) { $('msg').textContent = t; setTimeout(() => $('msg').textContent = '', 2500); }
chrome.storage.local.get('cta_settings', r => fill(merged(r.cta_settings)));
$('addF').onclick = () => rowF({ match: '', goals: 2.7, corners: 9.8, cards: 4.4 });
$('addB').onclick = () => rowB({ match: '', total: 162 });
$('save').onclick = () => chrome.storage.local.set({ cta_settings: collect() }, () => flash('Kaydedildi ✓'));
$('reset').onclick = () => { if (confirm('Tüm ayarlar varsayılana dönsün mü? (Geçmiş silinmez)')) chrome.storage.local.remove('cta_settings', () => { fill(merged({})); flash('Varsayılanlara dönüldü'); }); };
