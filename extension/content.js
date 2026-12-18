// Canlı Tahmin Asistanı v2 — sayfayı okur, köşede tahmin/değer kutusu gösterir.
// Sadece açık sayfanın içeriğini okur; hiçbir yere ağ isteği atmaz.
(function () {
  'use strict';
  if (window.__ctaLoaded) return; window.__ctaLoaded = true;
  const CTA = window.CTA;
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const SITE = /sofascore\.com$/.test(location.hostname) ? 'sofa' : 'fs';
  const K = { settings: 'cta_settings', fav: 'cta_fav', odds: 'cta_odds', lines: 'cta_lines', stand: 'cta_stand', hist: 'cta_history', track: 'cta_track', ui: 'cta_ui' };

  let S = clone(CTA.DEFAULT_SETTINGS);
  let store = { fav: {}, odds: {}, lines: {}, stand: {}, hist: [], track: [], ui: {} };
  let calib = {};           // cat -> {map, proven, info, why}
  let lastSig = '', lastRes = null, lastData = null, lastSport = null;
  let showAll = false;
  const evState = { key: null, prev: null, ts: 0 };
  // gerçek olay (gol, kart, korner, set) olduysa zaman damgası; verinin ilk gelişi olay sayılmaz
  function eventCheck(key, data, sport) {
    if (!data) return false;
    const st = data.stats || {};
    const cur = { s: [data.sh, data.sa, data.setsH, data.setsA].join(','), c: st.corners ? st.corners[0] + st.corners[1] : null,
      k: st.yellow ? st.yellow[0] + st.yellow[1] + (st.red ? st.red[0] + st.red[1] : 0) : (data.evCards ? data.evCards.yellow + data.evCards.redH + data.evCards.redA : null) };
    if (evState.key !== key) { evState.key = key; evState.prev = cur; evState.ts = 0; return false; }
    const p = evState.prev;
    if (p.s !== cur.s || (p.c != null && cur.c != null && p.c !== cur.c) || (p.k != null && cur.k != null && p.k !== cur.k)) evState.ts = Date.now();
    evState.prev = { s: cur.s, c: cur.c != null ? cur.c : p.c, k: cur.k != null ? cur.k : p.k };
    return Date.now() - evState.ts < (sport === 'futbol' ? 60000 : 30000);
  }
  const alerted = new Set();

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function mergeSettings(s) {
    const d = clone(CTA.DEFAULT_SETTINGS); if (!s) return d;
    const out = { ...d, ...s };
    out.football = { ...d.football, ...(s.football || {}), defaultLeague: { ...d.football.defaultLeague, ...((s.football || {}).defaultLeague || {}) } };
    if (!Array.isArray(out.football.leagues)) out.football.leagues = d.football.leagues;
    out.basketball = { ...d.basketball, ...(s.basketball || {}) }; if (!Array.isArray(out.basketball.leagues)) out.basketball.leagues = d.basketball.leagues;
    out.volleyball = { ...d.volleyball, ...(s.volleyball || {}) };
    return out;
  }

  // ---------------- depolama ----------------
  function get(keys) { return new Promise(res => hasChrome ? chrome.storage.local.get(keys, res) : res({})); }
  function set(obj) { return new Promise(res => hasChrome ? chrome.storage.local.set(obj, res) : res()); }
  async function loadAll() {
    const r = await get(Object.values(K));
    S = mergeSettings(r[K.settings]);
    store.fav = r[K.fav] || {}; store.odds = r[K.odds] || {}; store.lines = r[K.lines] || {}; store.stand = r[K.stand] || {};
    store.hist = r[K.hist] || []; store.track = r[K.track] || []; store.ui = r[K.ui] || {};
    rebuildCalib();
  }
  if (hasChrome) chrome.storage.onChanged.addListener(ch => {
    if (ch[K.settings]) S = mergeSettings(ch[K.settings].newValue);
    if (ch[K.fav]) store.fav = ch[K.fav].newValue || {};
    if (ch[K.odds]) store.odds = ch[K.odds].newValue || {};
    if (ch[K.lines]) store.lines = ch[K.lines].newValue || {};
    if (ch[K.stand]) store.stand = ch[K.stand].newValue || {};
    if (ch[K.hist]) store.hist = ch[K.hist].newValue || [];
    if (ch[K.track]) { store.track = ch[K.track].newValue || []; rebuildCalib(); }
    if (ch[K.ui]) store.ui = ch[K.ui].newValue || {};
    lastSig = ''; tick();
  });
  // aynı anda yazma çakışmasını önlemek için sıralı kuyruk
  let q = Promise.resolve();
  function mutate(key, fn) { q = q.then(async () => { const r = await get(key); const v = fn(r[key]); if (v !== undefined) await set({ [key]: v }); }).catch(() => {}); return q; }

  // ---------------- kalibrasyon durumu ----------------
  function rebuildCalib() {
    calib = {};
    const byCat = {};
    for (const t of store.track) if (t.result === 'won' || t.result === 'lost') (byCat[t.cat] = byCat[t.cat] || []).push(t);
    for (const [cat, arr] of Object.entries(byCat)) {
      const rows = arr.map(t => [t.p, t.result === 'won' ? 1 : 0, t.pMkt || null]);
      const c = { n: rows.length, proven: rows.length >= S.provenAfter, map: null, info: false, why: '' };
      if (c.proven) c.map = CTA.fitIsotonic(rows.map(r => [r[0], r[1]]));
      const m = CTA.metrics(rows);
      if (m.nMkt >= 100 && m.llModel > m.llMarket) { c.info = true; c.why = 'model piyasadan kötü tahmin ediyor'; }
      calib[cat] = c;
    }
    const playedByCat = {};
    for (const h of store.hist) if (h.result === 'won' || h.result === 'lost') { const o = playedByCat[h.cat] = playedByCat[h.cat] || { n: 0, st: 0, pnl: 0 }; o.n++; o.st += h.stakePct; o.pnl += h.pnlPct || 0; }
    for (const [cat, o] of Object.entries(playedByCat)) if (o.n >= 30 && o.pnl / o.st <= -0.10) { calib[cat] = calib[cat] || { n: 0 }; calib[cat].info = true; calib[cat].why = `oynanan ${o.n} bahiste ROI %${Math.round(100 * o.pnl / o.st)}`; }
  }

  // ---------------- disiplin ----------------
  function discipline() {
    const now = Date.now(), day = new Date(); day.setHours(0, 0, 0, 0);
    const settled = store.hist.filter(h => h.result && h.result !== 'void' && h.settledTs).sort((a, b) => a.settledTs - b.settledTs);
    const today = settled.filter(h => h.settledTs >= day.getTime());
    const todayPct = today.reduce((s, h) => s + (h.pnlPct || 0), 0);
    let streak = 0; for (let i = settled.length - 1; i >= 0 && settled[i].result === 'lost'; i--) streak++;
    const last = settled[settled.length - 1];
    const out = { todayPct, streak, block: null, lastLost: last && last.result === 'lost' };
    if (todayPct <= -S.dailyLossPct) out.block = `Bugünlük dur: günlük kayıp sınırına ulaştın (kasanın %${(-todayPct).toFixed(1)}'i). Yarın devam.`;
    else if (streak >= S.lossStreak && last && now - last.settledTs < S.cooldownMin * 60000) {
      const until = new Date(last.settledTs + S.cooldownMin * 60000);
      out.block = `Soğuma molası: üst üste ${streak} kayıp. ${until.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'e kadar yeni bahis yok.`;
    }
    return out;
  }

  // ---------------- sayfa okuma ----------------
  const qs = s => document.querySelector(s);
  const qsa = s => Array.from(document.querySelectorAll(s));
  const txt = e => e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : '';
  const norm = s => (s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/i̇/g, 'i').replace(/\s+/g, ' ').trim();
  const num = s => { const v = parseFloat(String(s).replace(',', '.').replace(/[^\d.\-]/g, '')); return isNaN(v) ? null : v; };
  const leaves = el => Array.from(el.querySelectorAll('*')).filter(x => !x.children.length).map(txt).filter(Boolean);

  function matchKey() {
    if (SITE === 'sofa') { const m = location.hash.match(/id:(\d+)/); return m && /\/(match|mac)\//.test(location.pathname) ? 'sofa/' + m[1] : null; }
    const m = location.pathname.match(/\/(?:mac|match)\/([^/]+)\/([^/]+)\/([^/]+)/); return m ? `${m[1]}/${m[2]}/${m[3]}` : null; }
  function crumbs() { return qsa('[data-testid="wcl-breadcrumbsItem"]').map(txt); }
  function detectSport() {
    const c = norm(crumbs()[0] || ''), p = location.pathname;
    if (/futbol|football|soccer/.test(c) || /\/(mac|match)\/(futbol|football|soccer)\//.test(p)) return 'futbol';
    if (/voleybol|volleyball/.test(c) || /\/(mac|match)\/(voleybol|volleyball)\//.test(p)) return 'voleybol';
    if (/basketbol|basketball/.test(c) || /\/(mac|match)\/(basketbol|basketball)\//.test(p)) return 'basketbol';
    return null;
  }
  function teamNames() {
    const pn = qsa('.participant__participantName').map(txt).filter(Boolean);
    const h = txt(qs('.smh__participantName.smh__home')) || txt(qs('.duelParticipant__home .participant__participantName')) || pn[0] || 'Ev sahibi';
    const a = txt(qs('.smh__participantName.smh__away')) || txt(qs('.duelParticipant__away .participant__participantName')) || pn[pn.length - 1] || 'Deplasman';
    return [h, a];
  }
  function readScore() { const w = qs('.detailScore__wrapper'); if (!w) return null; const m = txt(w).match(/(\d+)\s*-\s*(\d+)/); return m ? [parseInt(m[1]), parseInt(m[2])] : 'none'; }
  function readStatus() {
    const label = txt(qs('.detailScore__status .fixedHeaderDuel__detailStatus')) || txt(qs('.detailScore__status'));
    const time = txt(qs('.detailScore__status .eventTime'));
    return { label, n: norm(label), time };
  }
  function parseMinute(t) {
    if (!t) return null;
    let m = t.match(/(\d{1,3})\s*\+\s*(\d{1,2})/); if (m) return parseInt(m[1]) + parseInt(m[2]);
    m = t.match(/(\d{1,3}):(\d{2})/); if (m) return parseInt(m[1]) + parseInt(m[2]) / 60;
    m = t.match(/(\d{1,3})/); return m ? parseInt(m[1]) : null;
  }
  const FINISHED = /bitti|mac sonu|maç sonu|finished|full ?time|sona erdi|after|tamamlandı|tamamlandi/;

  function readFootball() {
    const score = readScore(); if (!score) throw new Error('skor alanı yok');
    const s = readStatus(), n = s.n;
    let period;
    if (score === 'none') period = 'NS';
    else if (/devre arasi|half ?time|^ht$/.test(n)) period = 'HT';
    else if (FINISHED.test(n)) period = 'FT';
    else if (/uzatma|extra|penalt|seri/.test(n)) period = 'ET';
    else if (/1\. ?yari|1st half|first half/.test(n)) period = '1H';
    else if (/2\. ?yari|2nd half|second half/.test(n)) period = '2H';
    else if (/ertelendi|iptal|postponed|cancel|yarida/.test(n)) period = 'FT';
    else { const mm = parseMinute(s.time); period = mm == null ? (n ? 'FT' : 'NS') : (mm <= 45 ? '1H' : '2H'); }
    const minute = parseMinute(s.time) ?? (period === '2H' ? 46 : 1);
    const stats = {};
    const map = [
      ['xg', l => l === 'gol beklentisi (xg)' || l.startsWith('expected goals') || (/\(xg\)/.test(l) && !/xgot|isabetli|on target|asist|xa\)/.test(l))],
      ['poss', l => l.includes('topa sahip') || l.includes('possession')],
      ['shots', l => l === 'toplam şut' || l === 'toplam sut' || l === 'total shots' || l.includes('gol denemesi') || l === 'goal attempts'],
      ['sot', l => l === 'isabetli şut' || l === 'isabetli sut' || l === 'shots on target' || l.includes('kaleyi bulan')],
      ['boxShots', l => l.includes('ceza sahasi içinden') || l.includes('ceza sahası içinden') || l.includes('inside the box') || l.includes('inside box')],
      ['outShots', l => l.includes('ceza sahasi dişindan') || l.includes('ceza sahasi dışından') || l.includes('ceza sahası dışından') || l.includes('outside the box') || l.includes('outside box')],
      ['bigChances', l => l === 'büyük şans' || l === 'buyuk sans' || l === 'big chances'],
      ['touchesBox', l => l.includes('ceza sahasında topla') || l.includes('ceza sahasinda topla') || l.includes('touches in opposition box')],
      ['corners', l => l.startsWith('korner') || l.startsWith('corner')],
      ['fouls', l => l.startsWith('faul') || l === 'fouls'],
      ['yellow', l => l.startsWith('sarı kart') || l.startsWith('sari kart') || l.startsWith('yellow card')],
      ['red', l => l.startsWith('kırmızı kart') || l.startsWith('kirmizi kart') || l.startsWith('red card')]
    ];
    for (const row of qsa('[data-testid="wcl-statistics"]')) {
      const lv = leaves(row); if (lv.length < 3) continue;
      const label = norm(lv.slice(1, -1).join(' '));
      const h = num(lv[0]), a = num(lv[lv.length - 1]); if (h === null || a === null) continue;
      for (const [k, f] of map) if (!stats[k] && f(label)) { stats[k] = [h, a]; break; }
    }
    let evCards = null;
    const evRows = qsa('.smv__participantRow');
    if (evRows.length) {
      evCards = { yellow: 0, redH: 0, redA: 0 };
      for (const r of evRows) {
        if (/saha disinda|saha dışında|off the pitch|coach|teknik direkt/.test(norm(txt(r)))) continue;
        const home = /homeParticipant/.test(r.className);
        for (const svg of r.querySelectorAll('svg[data-icon]')) {
          const ic = svg.getAttribute('data-icon') || '';
          if (/red-card|redcard|yellow-red|red_card/.test(ic)) { if (home) evCards.redH++; else evCards.redA++; }
          else if (/yellow/.test(ic)) evCards.yellow++;
        }
      }
    }
    const [home, away] = teamNames();
    return { period, minute, sh: score === 'none' ? 0 : score[0], sa: score === 'none' ? 0 : score[1], home, away, stats, evCards, crumb: crumbs().join(' > '), statusLabel: s.label + (s.time ? ' ' + s.time : ''), onStats: /istatistik|statistic/.test(location.pathname) };
  }
  function readVolleyball() {
    const s = readStatus();
    let sh = num(txt(qs('.smh__score.smh__home'))), sa = num(txt(qs('.smh__score.smh__away')));
    if (sh === null || sa === null) { const sc = readScore(); if (Array.isArray(sc)) { sh = sc[0]; sa = sc[1]; } }
    if (sh === null || sa === null) throw new Error('set skoru yok');
    const parts = side => [1, 2, 3, 4, 5].map(i => num(txt(qs(`.smh__part.smh__${side}.smh__part--${i}`))));
    const ph = parts('home'), pa = parts('away');
    const n = sh + sa, sets = [];
    for (let i = 0; i < n; i++) if (ph[i] !== null && pa[i] !== null) sets.push([ph[i], pa[i]]);
    let cur = null;
    if (ph[n] != null && pa[n] != null) cur = [ph[n], pa[n]];
    else { const m = txt(qs('.detailScore__detailScoreServe')).match(/(\d+)\s*:\s*(\d+)/); if (m) cur = [parseInt(m[1]), parseInt(m[2])]; }
    const finished = FINISHED.test(s.n) || sh === 3 || sa === 3;
    const [home, away] = teamNames();
    return { home, away, setsH: sh, setsA: sa, sets, cur, finished, notStarted: readScore() === 'none', statusLabel: s.label, favorite: store.fav[matchKey()] || null };
  }
  function readBasketball() {
    const sc = readScore(); if (!sc) throw new Error('skor alanı yok');
    const s = readStatus(), n = s.n;
    const finished = FINISHED.test(n);
    const ot = /uzatma|overtime/.test(n);
    const ht = /devre arasi|half ?time/.test(n);
    let quarter = null; const qm = n.match(/(\d)\.? ?(ceyrek|çeyrek|quarter)/) || n.match(/\bq(\d)\b/);
    if (qm) quarter = parseInt(qm[1]);
    let minuteInQ = parseMinute(s.time);
    if (quarter && /sonu|arasi|arası|break|end/.test(n)) minuteInQ = 99;
    if (!quarter && !ht && !finished) {
      const filled = [1, 2, 3, 4].filter(i => txt(qs(`.smh__part.smh__home.smh__part--${i}`)) !== '').length;
      if (filled) { quarter = filled; minuteInQ = 99; }
    }
    const [home, away] = teamNames();
    return { home, away, sh: sc === 'none' ? 0 : sc[0], sa: sc === 'none' ? 0 : sc[1], notStarted: sc === 'none', quarter, minuteInQ, ht, ot, finished, crumb: crumbs().join(' > '), statusLabel: s.label + (s.time ? ' ' + s.time.replace(/'+$/, '') + "'" : '') };
  }
  // Puan durumu sekmesi: takım gücü (öncül) kaydet
  function readStandings() {
    const rows = qsa('.ui-table__row');
    if (!rows.length) return null;
    const parsed = [], seen = new Set();
    // "Oynadığı maç" sütununu başlıktan bul (canlı tabloda araya skor sütunu girer)
    const hdr = qs('.ui-table__header');
    let pIdx = 2;
    if (hdr) {
      const hc = Array.from(hdr.children);
      const i = hc.findIndex(c => /oynad|played|matches/i.test(c.getAttribute('title') || '') || /^(O|MP|Maç)$/i.test(txt(c)));
      if (i >= 0) pIdx = i;
    }
    for (const r of rows) {
      const cells = Array.from(r.children).map(txt);
      const name = txt(r.querySelector('.tableCellParticipant__name')) || cells[1];
      if (!name || seen.has(name)) continue;
      const played = num(cells[pIdx]);
      const ratio = cells.find(c => /^\d+\s*:\s*\d+$/.test(c));
      if (played == null || !ratio) continue;
      const [a, b] = ratio.split(':').map(x => parseInt(x));
      seen.add(name); parsed.push({ name, played, a, b, sel: /selected/.test(r.className) });
    }
    if (parsed.length < 3) return null;
    const [hn, an] = teamNames();
    const match = (nm) => { const x = norm(nm); return parsed.find(p => norm(p.name) === x) || parsed.find(p => norm(p.name).includes(x) || x.includes(norm(p.name))); };
    let home = match(hn), away = match(an);
    if (!home || !away) { const sel = parsed.filter(p => p.sel); if (sel.length === 2) { home = home || sel[0]; away = away || sel[1]; } }
    if (!home || !away) return null;
    return { ts: Date.now(), rows: parsed.map(({ name, played, a, b }) => ({ name, played, a, b })), home, away };
  }

  // anlık görüntü (momentum) — sekme oturumu boyunca
  function snaps(key, data) {
    const sk = 'cta_snap_' + key;
    let arr = []; try { arr = JSON.parse(sessionStorage.getItem(sk) || '[]'); } catch (e) { arr = []; }
    if (data && data.stats && data.stats.xg && (data.period === '1H' || data.period === '2H')) {
      const m = Math.floor(data.minute);
      if (!arr.length || arr[arr.length - 1].m < m) { arr.push({ m, xg: data.stats.xg }); if (arr.length > 140) arr = arr.slice(-140); try { sessionStorage.setItem(sk, JSON.stringify(arr)); } catch (e) {} }
    }
    return arr;
  }

  // ---------------- otomatik sonuçlandırma ----------------
  let lastSettle = 0;
  function settleState(sport, data) {
    if (sport === 'futbol') {
      const st = data.stats || {};
      const corners = st.corners ? st.corners[0] + st.corners[1] : null;
      let cards = null;
      if (st.yellow || st.red) cards = (st.yellow ? st.yellow[0] + st.yellow[1] : 0) + (st.red ? st.red[0] + st.red[1] : 0);
      else if (data.evCards) cards = data.evCards.yellow + data.evCards.redH + data.evCards.redA;
      return { h: data.sh, a: data.sa, corners, cards, finished: data.period === 'FT' };
    }
    if (sport === 'basketbol') return { total: data.sh + data.sa, finished: data.finished };
    if (sport === 'voleybol') {
      const sets = data.sets.slice(); // tamamlanmış setler
      return { setsH: data.setsH, setsA: data.setsA, sets, finished: data.finished };
    }
    return null;
  }
  async function autoSettle(sport, data, key) {
    if (Date.now() - lastSettle < 15000) return; lastSettle = Date.now();
    const st = settleState(sport, data); if (!st) return;
    // futbolda maç bittiyse ama istatistik yoksa korner/kart beklemede kalır
    const doList = (key2) => mutate(key2, (arr) => {
      arr = arr || []; let changed = false;
      for (const h of arr) {
        if (h.matchKey !== key || h.result) continue;
        const r = CTA.settle(sport, h.spec, st);
        if (r) {
          h.result = r; h.settledTs = Date.now(); changed = true;
          if (key2 === K.hist) { h.pnlPct = r === 'won' ? h.stakePct * (h.odds - 1) : r === 'lost' ? -h.stakePct : 0; h.pnl = h.stakeTL ? (r === 'won' ? h.stakeTL * (h.odds - 1) : r === 'lost' ? -h.stakeTL : 0) : null; }
        }
      }
      return changed ? arr : undefined;
    });
    await doList(K.hist); await doList(K.track);
  }

  // takip kaydı (kâğıt üstünde, kalibrasyon için)
  function trackMarkets(key, sport, data, markets) {
    const have = new Set(store.track.filter(t => t.matchKey === key).map(t => t.id));
    const fresh = markets.filter(m => !have.has(m.id) && m.p > 0.03 && m.p < 0.97);
    if (!fresh.length) return;
    const at = atText(sport, data);
    const entries = fresh.map(m => ({ id: m.id, key: key + '|' + m.id, matchKey: key, sport, cat: m.cat, label: m.label, spec: m.spec, p: m.pRaw, at, ts: Date.now(), result: null, pMkt: m.v && !m.odds.stale && !m.odds.suspect ? m.v.pMkt : null, oddsAt: m.odds.o || null, match: `${data.home} - ${data.away}` }));
    mutate(K.track, arr => { arr = arr || []; const ks = new Set(arr.map(x => x.key)); for (const e of entries) if (!ks.has(e.key)) arr.push(e); if (arr.length > 8000) arr = arr.slice(arr.length - 8000); return arr; });
  }
  function atText(sport, d) {
    if (sport === 'voleybol') return `Set ${d.setsH}-${d.setsA}${d.cur ? ' (' + d.cur.join('-') + ')' : ''}`;
    return `${d.statusLabel || ''} ${d.sh}-${d.sa}`.trim();
  }

  // ---------------- arayüz ----------------
  let host, root;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = p => Math.round(p * 100);
  function ensurePanel() {
    if (host && document.body.contains(host)) return;
    host = document.createElement('div'); host.id = 'cta-host';
    host.style.cssText = 'position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483647;';
    root = host.attachShadow({ mode: 'open' });
    document.body.appendChild(host);
    root.addEventListener('click', onClick);
    root.addEventListener('change', onInput);
    root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { onInput(e); e.target.blur(); } });
  }
  function removePanel() { if (host) { host.remove(); host = null; } }
  const STYLE = `
  *{box-sizing:border-box;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif}
  .box{width:330px;max-height:78vh;overflow:auto;background:#0f1923;color:#e9eef3;border:1px solid #2a3b4c;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.45);font-size:12.5px}
  .hd{display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:#c8102e;border-radius:10px 10px 0 0;font-weight:700;font-size:13px;cursor:pointer;position:sticky;top:0;z-index:2}
  .hd button{background:transparent;border:0;color:#fff;font-size:16px;cursor:pointer;line-height:1}
  .bd{padding:8px 10px}
  .meta{color:#9fb0c1;font-size:11.5px;margin-bottom:6px;line-height:1.4}
  .ban{border-radius:7px;padding:6px 8px;margin:6px 0;font-size:12px;font-weight:600}
  .ban.red{background:#4a1520;color:#fecaca}.ban.yel{background:#3f3510;color:#fde68a}.ban.grn{background:#12341f;color:#bbf7d0}
  .card{border:1px solid #2a3b4c;border-radius:8px;padding:7px 8px;margin:6px 0;background:#152330}
  .card.val{border-color:#22c55e;box-shadow:0 0 0 1px #22c55e inset}
  .card.inf{opacity:.75}
  .row{display:flex;justify-content:space-between;align-items:baseline;gap:6px}
  .mk{font-weight:700;font-size:13.5px}
  .cf{font-weight:800;color:#e9eef3}
  .sm{color:#9fb0c1;font-size:11.5px;margin-top:2px}
  .sm b{color:#facc15}
  .tag{display:inline-block;font-size:10.5px;border-radius:4px;padding:0 5px;margin-left:4px;background:#1e3142;color:#9fb0c1;font-weight:600}
  .inp{display:flex;gap:5px;margin-top:5px;align-items:center}
  input{width:70px;background:#0f1923;color:#e9eef3;border:1px solid #2a3b4c;border-radius:5px;padding:4px 6px;font-size:12px}
  input:focus{outline:1px solid #facc15}
  .ev{margin-top:4px;font-size:12px}
  .ev .ok{color:#4ade80;font-weight:800}.ev .no{color:#f87171;font-weight:700}
  .btn{background:#c8102e;color:#fff;border:0;border-radius:5px;padding:4px 8px;cursor:pointer;font-size:11.5px;font-weight:700}
  .btn.sec{background:#1e3142;border:1px solid #2a3b4c}
  .rs{color:#b7c4d1;font-size:11px;margin-top:3px}
  .warn{color:#fca5a5;font-size:11px;margin-top:3px}
  .stop{font-weight:700;color:#f87171;font-size:14px;margin:6px 0}
  .note{color:#9fb0c1;font-size:11px;margin-top:4px}
  .fav{display:flex;gap:4px;margin:4px 0;align-items:center;font-size:11.5px;color:#9fb0c1;flex-wrap:wrap}
  .fav button{background:#1e3142;color:#e9eef3;border:1px solid #2a3b4c;border-radius:5px;padding:2px 6px;cursor:pointer;font-size:11px}
  .fav button.on{background:#c8102e;border-color:#c8102e}
  .big{font-size:22px;font-weight:800;color:#facc15}
  @media (max-width: 640px){ .box{width:calc(100vw - 24px);max-height:60vh} input{font-size:16px;width:84px;padding:6px} .btn{padding:8px 12px;font-size:13px} .hd{padding:10px 12px} .lnk{font-size:13px} }
  .foot{display:flex;justify-content:space-between;align-items:center;margin-top:6px}
  .lnk{color:#9fb0c1;font-size:11px;text-decoration:underline;cursor:pointer;background:none;border:0;padding:0}
  `;

  function prepareMarkets(res, key, auto) {
    const oddsM = store.odds[key] || {};
    auto = auto || {};
    const list = (res.markets || []).map(m => {
      const c = calib[m.cat];
      const pRaw = m.p;
      const p = c && c.map ? CTA.applyIsotonic(c.map, pRaw) : pRaw;
      const info = m.info || !!(c && c.info);
      const man = oddsM[m.id];
      const au = auto[m.id];
      const o = man && man.o ? { ...man, src: 'manual' } : au && au.o ? { o: au.o, src: au.src, pMktAuto: au.pMkt, stale: au.stale, suspect: au.suspect, age: au.age } : {};
      const v = o.o ? CTA.valueCalc(p, o.o, o.oc, m.cat, S, o.src !== 'manual' ? o.pMktAuto : null) : null;
      if (v && o.src !== 'manual' && (o.stale || o.suspect)) { v.value = false; v.blocked = o.suspect ? 'oran şüpheli (baremler tutarsız)' : `oran eski (${Math.round((o.age || 0) / 60000)} dk) — "Oranlar" sekmesine geç`; }
      const proven = !!(c && c.proven);
      return { ...m, pRaw, p, info, infoWhy: c && c.info ? c.why : (m.info ? 'kalibrasyon kanıtlanana kadar bilgi modu' : ''), odds: o, v, proven, fair: CTA.fairOdds(p), min: CTA.minOdds(p, S) };
    }).filter(m => (m.p > 0.02 && m.p < 0.985) || m.cat === 'Basketbol Toplam' || m.cat === 'Voleybol Sayı');
    return list;
  }
  function selectMarkets(list) {
    if (showAll) return list.slice().sort((a, b) => b.p - a.p);
    const LINE_CATS = ['Basketbol Toplam', 'Voleybol Sayı'];
    const withOdds = list.filter(m => (m.odds.o && (m.odds.src === 'manual' || (m.v && m.v.value) || m.fair >= S.hideBelow)) || LINE_CATS.includes(m.cat))
      .sort((a, b) => ((b.v && b.v.value && !b.info) - (a.v && a.v.value && !a.info)) || ((b.v ? b.v.ev : -1) - (a.v ? a.v.ev : -1)));
    const rest = list.filter(m => !withOdds.includes(m) && !LINE_CATS.includes(m.cat) && m.fair >= S.hideBelow && m.p >= 0.45).sort((a, b) => b.p - a.p);
    const out = [...withOdds]; const perCat = {};
    for (const m of withOdds) perCat[m.cat] = (perCat[m.cat] || 0) + 1;
    out.splice(Math.max(S.maxMarkets, out.filter(m => m.v && m.v.value).length));
    for (const m of rest) { if (out.length >= S.maxMarkets) break; if ((perCat[m.cat] || 0) >= 2) continue; perCat[m.cat] = (perCat[m.cat] || 0) + 1; out.push(m); }
    return out;
  }

  function render(state) {
    ensurePanel();
    // kullanıcı yazarken yeniden çizme
    if (root.activeElement && root.activeElement.tagName === 'INPUT') return false;
    const collapsed = !!store.ui.collapsed;
    if (collapsed) { root.innerHTML = `<style>${STYLE}</style><div class="box" style="width:auto"><div class="hd" data-act="toggle">Tahmin ${state.valueCount ? '★' + state.valueCount : ''} <button data-act="toggle">+</button></div></div>`; return true; }
    let body = '';
    const { res, data, sport, key, err } = state;
    if (state.standingsSaved) body += `<div class="ban grn">Puan durumu okundu ✓ ${esc(state.standingsSaved)} için takım gücü kaydedildi. Maç sayfasına dönebilirsin.</div>`;
    if (res && res.status === 'info') {
      // sadece puan durumu bilgisi
    } else if (!res) {
      body += `<div class="stop">Veri okunamadı</div><div class="note">${esc(err || 'Sayfa yapısı değişmiş olabilir.')}</div>`;
    } else {
      const meta = [];
      if (data && data.home) meta.push(`<b>${esc(data.home)}</b> – <b>${esc(data.away)}</b>`);
      if (sport === 'futbol' && data) {
        meta.push(`${esc(data.statusLabel || '')} • Skor ${data.sh}-${data.sa}`);
        const st = data.stats || {}; const pp = [];
        if (st.xg) pp.push(`xG ${st.xg[0]}-${st.xg[1]}`); if (st.shots) pp.push(`şut ${st.shots[0]}-${st.shots[1]}`); if (st.sot) pp.push(`isabet ${st.sot[0]}-${st.sot[1]}`);
        if (st.corners) pp.push(`korner ${st.corners[0]}-${st.corners[1]}`); if (st.touchesBox) pp.push(`ceza sah. ${st.touchesBox[0]}-${st.touchesBox[1]}`);
        if (pp.length) meta.push(pp.join(' • '));
        if (res.info && res.info.league) meta.push(`Lig: ${esc(String(res.info.league.name).split('>').map(x => x.split('|')[0].trim()).join(' > '))} • öncül: ${esc(res.info.prior ? res.info.prior.src : '-')}${res.info.momentum ? ' • momentum ✓' : ''}`);
      }
      if (sport === 'voleybol' && data) meta.push(`${esc(data.statusLabel || '')} • Setler ${data.setsH}-${data.setsA}${data.cur ? ` • Set içi ${data.cur[0]}-${data.cur[1]}` : ''}${res.info && res.info.prior ? ' • güç: ' + esc(res.info.prior.src) : ''}`);
      if (sport === 'basketbol' && data) meta.push(`${esc(data.statusLabel || '')} • Skor ${data.sh}-${data.sa}`);
      body += `<div class="meta">${meta.join('<br>')}</div>`;
      const disc = state.disc;
      if (disc.block) body += `<div class="ban red">${esc(disc.block)}</div>`;
      if (state.eventGuard) body += `<div class="ban yel">Yeni olay oldu (gol/kart/korner). Bahis sitesi oranları güncelleyene kadar ~1 dk "Değerli" işareti verilmez.</div>`;
      if (sport === 'voleybol' && data) {
        const f = data.favorite;
        body += `<div class="fav">Favori: <button data-fav="home" class="${f === 'home' ? 'on' : ''}">${esc(data.home)}</button><button data-fav="away" class="${f === 'away' ? 'on' : ''}">${esc(data.away)}</button><button data-fav="" class="${!f ? 'on' : ''}">Otomatik</button></div>`;
        const L = store.lines[key] || {};
        body += `<div class="inp">Set sayı baremi <input data-line="vset" value="${L.vset || ''}" placeholder="ör 45.5"> Maç <input data-line="vmatch" value="${L.vmatch || ''}" placeholder="ör 180.5"></div>`;
        if (res.volley) body += `<div class="sm">Beklenen: bu set ${res.volley.curPtsExp} sayı • maç ${res.volley.matchPtsExp} sayı</div>`;
      }
      if (sport === 'basketbol' && res.basket) {
        const L = store.lines[key] || {};
        body += `<div class="card"><div class="row"><span class="mk">Tahmini toplam sayı</span><span class="big">${res.basket.proj}</span></div>
          <div class="sm">± ${res.basket.sigma} (68% aralık) • öncül ${res.basket.priorTotal} (${esc(res.basket.priorSrc)})${res.basket.paceFull ? ` • anlık tempo ${res.basket.paceFull}` : ''}</div>
          <div class="inp">Bahis baremi <input data-line="bt" value="${L.bt || ''}" placeholder="${state.autoLines && state.autoLines.bt ? 'sitede: ' + state.autoLines.bt : 'ör 165.5'}"></div>
          ${L.bt || (state.autoLines && state.autoLines.bt) ? '' : '<div class="warn">Barem girmeden Üst/Alt olasılığı hesaplanmaz — çizgiye bakmadan oynama.</div>'}</div>`;
      }
      if (res.status !== 'ok') body += `<div class="stop">${esc(res.status)}</div>`;
      else {
        const shown = state.shown;
        if (!shown.length) body += `<div class="note">Gösterilecek market yok (adil oranı ${S.hideBelow} altında olanlar gizli). "Tüm marketler"e bakabilirsin.</div>`;
        for (const m of shown) body += cardHtml(m, disc, state.eventGuard);
        body += SITE === 'sofa'
          ? `<div class="note">Oranlar SofaScore'daki İddaa oranlarından otomatik okunur (sitenin kâr payı çıkarılarak). Senin sitendeki oran farklıysa kutuya yaz, o kullanılır. Oranların güncel kalması için ara sıra "Oranlar" sekmesine geç.</div>`
          : `<div class="note">Değer için sitedeki oranı ilgili kutuya yaz. "Karşı oran" (ör. Üst için Alt oranı) girersen sitenin kâr payı çıkarılır.</div>`;
      }
      if (res.notes && res.notes.length) body += res.notes.map(n => `<div class="note">• ${esc(n)}</div>`).join('');
    }
    body += `<div class="foot"><button class="lnk" data-act="all">${showAll ? 'Seçili marketler' : 'Tüm marketler'}</button><span class="note">Bugün: ${state.disc ? (state.disc.todayPct >= 0 ? '+' : '') + state.disc.todayPct.toFixed(1) + '% kasa' : '-'}</span></div>`;
    root.innerHTML = `<style>${STYLE}</style><div class="box"><div class="hd" data-act="toggle"><span>Canlı Tahmin Asistanı</span><button data-act="toggle" title="Küçült">–</button></div><div class="bd">${body}</div></div>`;
    return true;
  }
  function cardHtml(m, disc, guard) {
    const o = m.odds || {};
    let evHtml = '';
    if (m.v) {
      const v = m.v;
      const isVal = v.value && !m.info && !guard;
      evHtml = `<div class="ev">${o.src && o.src !== 'manual' ? `<span class="tag">${esc(o.src)}: ${o.o}</span> ` : ''}Piyasa %${pct(v.pMkt)} → son %${pct(v.pFinal)} • EV ${(v.ev * 100).toFixed(1)}% → ${isVal ? '<span class="ok">✓ DEĞERLİ</span>' : `<span class="no">✗ Oynama</span>`}</div>`;
      if (v.blocked) evHtml += `<div class="warn">${esc(v.blocked)}</div>`;
      else if (v.disagree) evHtml += `<div class="warn">Model ile site çok farklı (%${pct(m.p)} / %${pct(v.pMkt)}): büyük ihtimalle veri ya da oran gecikmesi var — kontrol etmeden oynama.</div>`;
      if (m.info) evHtml += `<div class="sm">Bilgi modu: ${esc(m.infoWhy)}</div>`;
      if (isVal && !disc.block) {
        const sp = CTA.stakePct(v, S, m.proven);
        const tl = S.bankroll > 0 ? Math.round(S.bankroll * sp / 100) : null;
        evHtml += `<div class="inp">Stake <input data-stake="${esc(m.id)}" value="${tl != null ? tl : sp}" style="width:60px"> ${tl != null ? 'TL' : '% kasa'} <button class="btn" data-play="${esc(m.id)}">Oynadım</button></div>`;
        evHtml += `<div class="sm">Önerilen: kasanın %${sp.toFixed(2)}'i${m.proven ? ' (¼ Kelly)' : ' (sabit — kalibrasyon kanıtlanana kadar)'}</div>`;
        if (disc.lastLost) evHtml += `<div class="warn">Son bahsin kaybetti: stake'i önerilenden yükseltme (kayıp kovalama).</div>`;
      }
    }
    const tags = (m.info ? '<span class="tag">bilgi</span>' : '') + (m.proven ? '<span class="tag">kalibre</span>' : '');
    return `<div class="card ${m.v && m.v.value && !m.info && !guard ? 'val' : ''} ${m.info ? 'inf' : ''}" data-id="${esc(m.id)}">
      <div class="row"><span class="mk">${esc(m.label)}${tags}</span><span class="cf">%${pct(m.p)}</span></div>
      <div class="sm">Adil oran <b>${m.fair}</b> • değer için en az <b>${m.min}</b></div>
      <div class="inp"><input data-odds="${esc(m.id)}" value="${o.src === 'manual' ? (o.o || '') : ''}" placeholder="${o.src && o.src !== 'manual' ? 'Sitedeki: ' + o.o : 'Oran'}"><input data-oddsc="${esc(m.id)}" value="${o.src === 'manual' ? (o.oc || '') : ''}" placeholder="Karşı oran"></div>
      ${evHtml}
      <div class="rs">${esc(m.reason)}</div></div>`;
  }

  function onClick(e) {
    const t = e.target.closest('[data-act],[data-fav],[data-play]'); if (!t) return;
    if (t.dataset.act === 'toggle') { store.ui.collapsed = !store.ui.collapsed; set({ [K.ui]: store.ui }); lastSig = ''; tick(); return; }
    if (t.dataset.act === 'all') { showAll = !showAll; lastSig = ''; tick(); return; }
    if (t.hasAttribute('data-fav')) { const k = matchKey(); const v = t.getAttribute('data-fav'); if (v) store.fav[k] = v; else delete store.fav[k]; set({ [K.fav]: store.fav }); lastSig = ''; tick(); return; }
    if (t.dataset.play) play(t.dataset.play);
  }
  function onInput(e) {
    const el = e.target; if (el.tagName !== 'INPUT') return;
    const key = matchKey(); const v = num(el.value);
    if (el.dataset.odds || el.dataset.oddsc) {
      const id = el.dataset.odds || el.dataset.oddsc;
      const cur = store.odds[key] = store.odds[key] || {}; const o = cur[id] = cur[id] || {};
      if (el.dataset.odds) o.o = v > 1 ? v : null; else o.oc = v > 1 ? v : null;
      o.ts = Date.now(); if (!o.o && !o.oc) delete cur[id];
      set({ [K.odds]: store.odds });
      // takip kaydına piyasa olasılığını yaz (model-piyasa karşılaştırması için)
      if (o.o) { const mk = CTA.marketProb(o.o, o.oc); mutate(K.track, arr => { arr = arr || []; const t = arr.find(x => x.key === key + '|' + id); if (!t || t.result) return undefined; t.pMkt = mk.p; t.oddsTs = Date.now(); return arr; }); }
    } else if (el.dataset.line) {
      const cur = store.lines[key] = store.lines[key] || {}; cur[el.dataset.line] = v > 0 ? v : null; set({ [K.lines]: store.lines });
    }
    lastSig = ''; setTimeout(tick, 50);
  }
  function play(id) {
    const st = lastState; if (!st || !st.res) return;
    const m = st.list.find(x => x.id === id); if (!m || !m.v) return;
    const disc = discipline(); if (disc.block) return;
    const inp = Array.from(root.querySelectorAll('input[data-stake]')).find(x => x.dataset.stake === id);
    const sugg = CTA.stakePct(m.v, S, m.proven);
    let stakePct = sugg, stakeTL = null;
    const val = inp ? num(inp.value) : null;
    if (S.bankroll > 0) { stakeTL = val != null ? val : Math.round(S.bankroll * sugg / 100); stakePct = 100 * stakeTL / S.bankroll; }
    else if (val != null) stakePct = val;
    const entry = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), key: st.key + '|' + id, matchKey: st.key, url: location.origin + location.pathname, sport: st.sport,
      match: `${st.data.home} - ${st.data.away}`, league: crumbs().slice(1).join(' > '), at: atText(st.sport, st.data), label: m.label, cat: m.cat, spec: m.spec,
      p: m.p, pFinal: m.v.pFinal, odds: m.odds.o, stakePct, stakeTL, suggPct: sugg, chased: disc.lastLost && stakePct > sugg * 1.01, value: m.v.value, ts: Date.now(), result: null, pnl: null, pnlPct: null };
    mutate(K.hist, arr => { arr = arr || []; arr.push(entry); return arr; }).then(() => { lastSig = ''; tick(); });
  }

  // ---------------- ana döngü ----------------
  let lastState = null;
  function tick() {
    try {
      const key = matchKey();
      if (!key) { removePanel(); return; }
      let standingsSaved = null;
      if (/puan-durumu|standings|draw|tablo/.test(location.pathname)) {
        const s = readStandings();
        if (s) { const prev = store.stand[key]; if (!prev || Date.now() - prev.ts > 60000) { store.stand[key] = s; mutate(K.stand, o => { o = o || {}; o[key] = s; const ks = Object.keys(o); if (ks.length > 400) for (const k of ks.sort((a, b) => o[a].ts - o[b].ts).slice(0, ks.length - 400)) delete o[k]; return o; }); } standingsSaved = `${s.home.name} / ${s.away.name}`; }
      }
      if (SITE === 'sofa') return tickSofa(key);
      if (!qs('.detailScore__wrapper')) { const sig = 'nodata' + standingsSaved; if (sig !== lastSig) { lastSig = sig; render({ res: standingsSaved ? { status: 'info', markets: [], notes: [] } : null, info: true, err: 'Maç bilgisi bulunamadı; sayfa yükleniyor olabilir.', disc: discipline(), standingsSaved }); } return; }
      const sport = detectSport();
      let data = null, res = null, err = null;
      const ctx = { S, stand: store.stand[key] || null, lines: store.lines[key] || {}, n: 6000 };
      const seedOf = o => { const str = JSON.stringify(o); let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
      try {
        if (sport === 'futbol') { data = readFootball(); ctx.rng = CTA.mulberry32(seedOf([key, data.sh, data.sa, data.stats])); ctx.snaps = snaps(key, data); res = CTA.analyzeFootball(data, ctx); }
        else if (sport === 'voleybol') { data = readVolleyball(); ctx.rng = CTA.mulberry32(seedOf([key, data.sets, data.cur, data.favorite, ctx.lines])); res = data.notStarted ? { status: 'Maç başlamadı', markets: [], notes: [] } : CTA.analyzeVolleyball(data, ctx); }
        else if (sport === 'basketbol') { data = readBasketball(); res = data.notStarted ? { status: 'Maç başlamadı', markets: [], notes: [] } : CTA.analyzeBasketball(data, ctx); }
        else res = { status: 'Bu spor desteklenmiyor (futbol, voleybol, basketbol)', markets: [], notes: [] };
      } catch (e2) { err = 'Okuma hatası: ' + (e2 && e2.message ? e2.message : e2); res = null; }
      // olay değişikliği koruması
      const eventGuard = eventCheck(key, data, sport);
      const disc = discipline();
      const list = res && res.markets ? prepareMarkets(res, key) : [];
      const shown = res && res.status === 'ok' ? selectMarkets(list) : [];
      const valueCount = shown.filter(m => m.v && m.v.value && !m.info && !eventGuard).length;
      const sig = JSON.stringify([sport, data, res && res.status, shown.map(m => [m.id, Math.round(m.p * 100), m.odds, m.v && Math.round(m.v.ev * 1000)]), store.ui.collapsed, showAll, disc, eventGuard, standingsSaved, err, store.lines[key], res && res.basket, res && res.notes]);
      lastState = { res, data, sport, key, list, shown, disc, eventGuard, standingsSaved, err, valueCount };
      if (sig !== lastSig) { if (render(lastState)) lastSig = sig; }
      if (data && res) {
        if (res.status === 'ok' && shown.length) trackMarkets(key, sport, data, shown);
        autoSettle(sport, data, key);
      }
      notify(key, shown, valueCount, eventGuard);
    } catch (e) { try { render({ res: null, err: 'Beklenmeyen hata: ' + (e && e.message), disc: { todayPct: 0 } }); } catch (_) {} }
  }
  function tickSofa(key) {
    const r = window.CTA_SOFA && window.CTA_SOFA.read();
    if (!r) { removePanel(); return; }
    if (r.wait) { const sig = 'wait' + key; if (sig !== lastSig) { lastSig = sig; render({ res: null, err: r.wait, disc: discipline() }); } return; }
    const sport = r.sport;
    if (r.stand) { const prev = store.stand[key]; if (!prev || Date.now() - prev.ts > 300000) { store.stand[key] = r.stand; mutate(K.stand, o => { o = o || {}; o[key] = r.stand; return o; }); } }
    const userLines = store.lines[key] || {};
    const autoLines = {}; if (r.liveLines.bt) autoLines.bt = r.liveLines.bt; if (r.liveLines.vpts) autoLines.vmatch = r.liveLines.vpts;
    const lines = { ...autoLines, ...Object.fromEntries(Object.entries(userLines).filter(([, v]) => v)) };
    const ctx = { S, stand: store.stand[key] || null, lines, n: 6000, referee: r.referee || null, pressure: r.pressure, priorTotal: r.priorTotal, priorMatchP: r.priorMatchP };
    if (sport === 'futbol' && r.pre.p1x2) ctx.prior1x2 = r.pre.p1x2;
    const seedOf = o => { const str = JSON.stringify(o); let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
    let data = r.data, res = null, err = null;
    try {
      if (!data) res = { status: 'Bu spor desteklenmiyor (futbol, voleybol, basketbol)', markets: [], notes: [] };
      else if (sport === 'futbol') { ctx.rng = CTA.mulberry32(seedOf([key, data.sh, data.sa, data.stats, Math.round(ctx.pressure * 10 || 0)])); res = CTA.analyzeFootball(data, ctx); }
      else if (sport === 'basketbol') res = data.notStarted ? { status: 'Maç başlamadı', markets: [], notes: [] } : CTA.analyzeBasketball(data, ctx);
      else if (sport === 'voleybol') { data.favorite = store.fav[key] || null; ctx.rng = CTA.mulberry32(seedOf([key, data.sets, data.cur, data.favorite, ctx.lines])); res = data.notStarted ? { status: 'Maç başlamadı', markets: [], notes: [] } : CTA.analyzeVolleyball(data, ctx); }
    } catch (e2) { err = 'Hesap hatası: ' + (e2 && e2.message); res = null; }
    if (res) { res.notes = (r.notes || []).concat(res.notes || []); if (r.referee && sport === 'futbol') res.notes.push(`Hakem ${r.referee.name}: maç başı ${r.referee.avg.toFixed(1)} kart (${r.referee.games} maç)`); if (autoLines.bt && !userLines.bt) res.notes.push(`Barem sitedeki canlı ana çizgiden alındı: ${autoLines.bt}`); }
    const eventGuard = eventCheck(key, data, sport);
    const disc = discipline();
    const list = res && res.markets ? prepareMarkets(res, key, r.odds) : [];
    const shown = res && res.status === 'ok' ? selectMarkets(list) : [];
    const valueCount = shown.filter(m => m.v && m.v.value && !m.info && !eventGuard).length;
    const sig = JSON.stringify([sport, data, res && res.status, shown.map(m => [m.id, Math.round(m.p * 100), m.odds.o, m.odds.stale, m.v && Math.round(m.v.ev * 1000)]), store.ui.collapsed, showAll, disc, eventGuard, err, lines, res && res.basket, res && res.notes]);
    lastState = { res, data, sport, key, list, shown, disc, eventGuard, err, valueCount, autoLines };
    if (sig !== lastSig) { if (render(lastState)) lastSig = sig; }
    if (data && res) {
      if (res.status === 'ok' && shown.length) trackMarkets(key, sport, data, shown);
      autoSettle(sport, data, key);
    }
    notify(key, shown, valueCount, eventGuard);
  }
  function notify(key, shown, count, guard) {
    if (hasChrome && S.badge) { try { const pr = chrome.runtime.sendMessage({ type: 'badge', text: count ? String(count) : '' }); if (pr && pr.catch) pr.catch(() => {}); } catch (e) {} }
    if (!count || guard) return;
    for (const m of shown) if (m.v && m.v.value && !m.info) {
      const k = key + '|' + m.id + '|' + m.odds.o;
      if (!alerted.has(k)) { alerted.add(k); if (S.sound) beep(); }
    }
  }
  function beep() { try { const ac = new (window.AudioContext || window.webkitAudioContext)(); const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(ac.destination); o.start(); setTimeout(() => { o.stop(); ac.close(); }, 250); } catch (e) {} }

  loadAll().then(() => { tick(); setInterval(tick, 4000); });
  window.__ctaTick = tick;
})();
