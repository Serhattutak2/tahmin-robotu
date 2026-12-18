// Canlı Tahmin Asistanı v2 — hesaplama çekirdeği (sayfadan bağımsız, saf fonksiyonlar)
(function (root) {
  'use strict';
  const VERSION = '2.0.0';

  const DEFAULT_SETTINGS = {
    // değer ve kasa
    bankroll: 0,            // TL (0 = girilmedi, stake yüzde olarak gösterilir)
    edgePct: 3,             // "Değerli" için gereken en az beklenen kazanç %
    modelWeight: 0.5,       // oran girilince: model ile piyasa olasılığı karışımı (logit ölçeğinde)
    kellyFrac: 0.25,        // çeyrek Kelly
    maxStakePct: 1,         // bahis başına üst sınır (kasanın %)
    flatStakePct: 0.5,      // kalibrasyon kanıtlanana kadar sabit stake
    provenAfter: 300,       // market başına bu kadar sonuçlanmış kayıttan sonra kalibrasyon devreye girer
    hideBelow: 1.25,        // adil oranı bunun altındaki marketleri gizle
    // disiplin
    dailyLossPct: 3, lossStreak: 3, cooldownMin: 30,
    // davranış
    allowCornersCards: false, // korner/kart "bilgi modu" dışında oynanabilir olsun mu
    momentum: true, sound: false, badge: true, maxMarkets: 7,
    football: {
      defaultLeague: { goals: 2.7, corners: 9.8, cards: 4.4 },
      fouls: 24,
      leagues: [
        { match: 'Türkiye|Turkey > Süper Lig', goals: 2.8, corners: 9.8, cards: 4.9 },
        { match: 'Türkiye|Turkey > 1. Lig', goals: 2.6, corners: 9.6, cards: 5.0 },
        { match: 'İngiltere|England > Premier League', goals: 2.9, corners: 10.2, cards: 3.9 },
        { match: 'İspanya|Spain > LaLiga', goals: 2.6, corners: 9.5, cards: 5.0 },
        { match: 'İtalya|Italy > Serie A', goals: 2.7, corners: 9.8, cards: 4.4 },
        { match: 'Almanya|Germany > Bundesliga', goals: 3.1, corners: 9.9, cards: 4.0 },
        { match: 'Fransa|France > Ligue 1', goals: 2.8, corners: 9.6, cards: 4.0 },
        { match: 'Hollanda|Netherlands > Eredivisie', goals: 3.2, corners: 10.0, cards: 3.6 },
        { match: 'Suudi Arabistan|Saudi Arabia > Pro League', goals: 3.0, corners: 9.5, cards: 4.3 },
        { match: 'Şampiyonlar Ligi|Champions League', goals: 3.0, corners: 10.0, cards: 3.9 },
        { match: 'Avrupa Ligi|Europa League', goals: 2.8, corners: 9.8, cards: 4.2 },
        { match: 'Konferans Ligi|Conference League', goals: 2.8, corners: 9.8, cards: 4.2 }
      ]
    },
    basketball: {
      defaultTotal: 162,
      leagues: [
        { match: 'NBA', total: 231, nba: true },
        { match: 'Euroleague|EuroLeague', total: 172 },
        { match: 'Eurocup|EuroCup', total: 168 },
        { match: 'Türkiye|Turkey > Süper Lig|BSL|Basketbol Süper', total: 167.6 },
        { match: 'Şampiyonlar Ligi|Champions League', total: 165.5 },
        { match: 'NCAA Women', total: 132 },
        { match: 'NCAA', total: 145 }
      ]
    },
    volleyball: { priorSd: 0.24 }
  };

  // ---------------- matematik ----------------
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const logit = p => Math.log(p / (1 - p));
  const sigmoid = x => 1 / (1 + Math.exp(-x));
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function randn(rng) { let u = 0; while (u === 0) u = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng()); }
  function gammaSample(k, rng) {
    if (k < 1) return gammaSample(1 + k, rng) * Math.pow(rng(), 1 / k);
    const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) { let x, v; do { x = randn(rng); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = rng(); if (u < 1 - 0.0331 * x * x * x * x) return d * v; if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v; }
  }
  function poissonSample(l, rng) { if (l <= 0) return 0; if (l > 30) return Math.max(0, Math.round(l + Math.sqrt(l) * randn(rng))); const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rng(); } while (p > L); return k - 1; }
  function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
  const r2 = x => Math.round(x * 100) / 100;

  // ---------------- oran / değer ----------------
  // İki seçenekli marj çıkarma: power ve additive(=Shin) — muhafazakâr olan (bizim taraf için düşük) seçilir
  function devig2(o, oc) {
    const a = 1 / o, b = 1 / oc;
    let lo = 0.5, hi = 4;
    for (let i = 0; i < 60; i++) { const k = (lo + hi) / 2; if (Math.pow(a, k) + Math.pow(b, k) > 1) lo = k; else hi = k; }
    const k = (lo + hi) / 2;
    const pPow = Math.pow(a, k);
    const pAdd = a - (a + b - 1) / 2;
    return { p: clamp(Math.min(pPow, pAdd), 0.01, 0.99), margin: a + b - 1, method: 'power/Shin' };
  }
  function devigN(odds) { // power yöntemi, n seçenek
    const inv = odds.map(o => 1 / o);
    let lo = 0.5, hi = 4;
    for (let i = 0; i < 60; i++) { const k = (lo + hi) / 2; const sum = inv.reduce((s, x) => s + Math.pow(x, k), 0); if (sum > 1) lo = k; else hi = k; }
    const k = (lo + hi) / 2; return inv.map(x => Math.pow(x, k));
  }
  function marketProb(o, oc) {
    if (!(o > 1)) return null;
    if (oc > 1) return devig2(o, oc);
    return { p: clamp(1 / (o * 1.035), 0.01, 0.99), margin: null, method: 'tahmini %7 marj' };
  }
  // cat'e göre model belirsizliği (değer için alt sınır)
  const UNC = { 'Gol Üst': 0.03, 'Gol Alt': 0.03, 'Takım Gol': 0.04, 'KG': 0.04, 'Maç Sonucu': 0.04, 'Kombine': 0.05, 'Korner': 0.06, 'Kart': 0.07, 'Basketbol Toplam': 0.05, 'Voleybol Maç': 0.04, 'Voleybol Set': 0.04, 'Voleybol Set Sayısı': 0.05, 'Voleybol Handikap': 0.05, 'Voleybol Sayı': 0.06 };
  function valueCalc(p, o, oc, cat, S, pMktOverride) {
    const mk = pMktOverride ? { p: clamp(pMktOverride, 0.01, 0.99), margin: null, method: 'sitenin tüm seçenekleri' } : marketProb(o, oc); if (!mk) return null;
    const a = clamp(S.modelWeight, 0, 1);
    const pf = sigmoid(a * logit(clamp(p, 0.01, 0.99)) + (1 - a) * logit(mk.p));
    const ev = pf * o - 1;
    const evLow = (pf - (UNC[cat] || 0.05)) * o - 1;
    // model ile piyasa arasında çok büyük fark: genelde bedava fırsat değil, veri/oran gecikmesi işaretidir
    const disagree = Math.abs(clamp(p, 0.01, 0.99) - mk.p) > 0.25;
    const value = ev * 100 >= S.edgePct && evLow > 0 && !disagree;
    const fullKelly = (pf * o - 1) / (o - 1);
    return { pMkt: mk.p, margin: mk.margin, method: mk.method, pFinal: pf, ev, evLow, value, disagree, kelly: Math.max(0, fullKelly) };
  }
  function stakePct(v, S, proven) {
    if (!v || !v.value) return 0;
    if (!proven) return S.flatStakePct;
    return Math.min(S.maxStakePct, 100 * S.kellyFrac * v.kelly);
  }
  const fairOdds = p => p >= 0.01 ? r2(1 / p) : '>100';
  const minOdds = (p, S) => p >= 0.01 ? r2((1 / p) * (1 + S.edgePct / 100 + 0.01)) : '>100';

  // ---------------- kalibrasyon (isotonic / PAV) ----------------
  function fitIsotonic(pairs) {
    const s = pairs.slice().sort((a, b) => a[0] - b[0]);
    const blocks = [];
    for (const [p, y] of s) {
      blocks.push({ lo: p, hi: p, sum: y, n: 1 });
      while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n >= blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
        const b = blocks.pop(), a = blocks[blocks.length - 1]; a.hi = b.hi; a.sum += b.sum; a.n += b.n;
      }
    }
    return blocks.map(b => ({ lo: b.lo, hi: b.hi, v: (b.sum + 0.5) / (b.n + 1) }));
  }
  function applyIsotonic(map, p) {
    if (!map || !map.length) return p;
    for (const b of map) if (p <= b.hi) return clamp(b.v, 0.02, 0.98);
    return clamp(map[map.length - 1].v, 0.02, 0.98);
  }
  function metrics(rows) { // rows: [p, y, pMkt?]
    let brier = 0, ll = 0, llM = 0, nM = 0, llMod = 0;
    for (const [p, y, pm] of rows) {
      const q = clamp(p, 0.01, 0.99);
      brier += (q - y) * (q - y); ll += -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
      if (pm) { const r = clamp(pm, 0.01, 0.99); llM += -(y * Math.log(r) + (1 - y) * Math.log(1 - r)); llMod += -(y * Math.log(q) + (1 - y) * Math.log(1 - q)); nM++; }
    }
    const n = rows.length || 1;
    return { n: rows.length, brier: brier / n, logloss: ll / n, nMkt: nM, llModel: nM ? llMod / nM : null, llMarket: nM ? llM / nM : null };
  }
  function reliability(rows, bins = 10) {
    const b = Array.from({ length: bins }, () => ({ n: 0, sp: 0, sy: 0 }));
    for (const [p, y] of rows) { const i = Math.min(bins - 1, Math.floor(p * bins)); b[i].n++; b[i].sp += p; b[i].sy += y; }
    return b.map((x, i) => ({ from: i / bins, to: (i + 1) / bins, n: x.n, avgP: x.n ? x.sp / x.n : null, hit: x.n ? x.sy / x.n : null }));
  }

  // ---------------- lig / öncül ----------------
  // eşleşme metni: "Türkiye|Turkey > Süper Lig" → her parça (alternatiflerden biri) yol satırında geçmeli
  function leagueMatches(crumb, pattern) {
    const c = (crumb || '').toLocaleLowerCase('tr');
    return String(pattern).split('>').map(x => x.trim()).filter(Boolean).every(part => part.split('|').some(alt => c.includes(alt.trim().toLocaleLowerCase('tr'))));
  }
  function findLeague(crumb, list, def) {
    for (const l of list || []) if (l.match && leagueMatches(crumb, l.match)) return { name: l.match, ...l, found: true };
    return { name: 'Varsayılan', ...def, found: false };
  }
  // Puan durumu tablosundan öncül (stand: {rows:[{name,played,a,b}], home:{...}, away:{...}})
  function footballPrior(stand, lgGoals) {
    const HA = 1.12; // ev sahibi avantajı (gol çarpanı)
    const base = { lh: lgGoals / 2 * HA, la: lg2(lgGoals) / HA, src: 'lig ortalaması' };
    function lg2(x) { return x / 2; }
    if (!stand || !stand.home || !stand.away || !stand.rows || stand.rows.length < 4) return base;
    let gf = 0, pl = 0; for (const r of stand.rows) { gf += r.a; pl += r.played; }
    if (pl < 10) return base;
    const avgTeam = gf / pl; // takım başına maç başı gol
    const sh = (t) => { const w = t.played / (t.played + 10); return { att: 1 + w * ((t.a / t.played) / avgTeam - 1), def: 1 + w * ((t.b / t.played) / avgTeam - 1) }; };
    const H = sh(stand.home), A = sh(stand.away);
    return { lh: clamp(avgTeam * H.att * A.def * HA, 0.3, 4), la: clamp(avgTeam * A.att * H.def / HA, 0.2, 4), src: 'puan durumu', leagueGoals: avgTeam * 2 };
  }

  // maç öncesi 1X2 olasılıklarından (marjı çıkarılmış) takım gol hızları
  function poisPmf(k, l) { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; }
  function winDiff(lh, la) { let w = 0, l = 0; for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) { const p = poisPmf(i, lh) * poisPmf(j, la); if (i > j) w += p; else if (j > i) l += p; } return w - l; }
  function footballPriorFromOdds(p1, p2, total) {
    const target = p1 - p2; let lo = 0.05, hi = 0.95;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (winDiff(total * m, total * (1 - m)) < target) lo = m; else hi = m; }
    const sh = (lo + hi) / 2; return { lh: total * sh, la: total * (1 - sh), src: 'maç öncesi oranlar' };
  }
  function totalFromOver(pOver, line) { // P(toplam > line) = pOver olan Poisson ortalaması
    let lo = 0.3, hi = 7; const k = Math.floor(line) + 1;
    const pOv = l => { let c = 0; for (let i = 0; i < k; i++) c += poisPmf(i, l); return 1 - c; };
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (pOv(m) < pOver) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  // voleybol: maç kazanma olasılığından set kazanma olasılığı (5 setlik, bağımsız setler yaklaşımı)
  function pSetFromMatch(pm) {
    const f = p => { const q = 1 - p; return p * p * p * (1 + 3 * q + 6 * q * q); };
    let lo = 0.02, hi = 0.98; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m) < pm) lo = m; else hi = m; } return (lo + hi) / 2;
  }

  // ---------------- FUTBOL ----------------
  // gol payları (5 büyük lig 2025/26): 1Y %40.0 (45 dk) + 1Y uzatma %3.4 (3 dk) + 2Y %49.9 (45 dk) + 2Y uzatma %6.7 (6.5 dk)
  const GW = { h1: 0.400 / 45, h1s: 0.034 / 3, h2: 0.499 / 45, h2s: 0.067 / 6.5, s1: 3, s2: 6.5 };
  const CW = { h1: 0.38 / 48, h2: 0.62 / 51.5 }; // kart payı (2. yarıda daha çok)
  const FLAT = 1 / 99.5;                         // korner: düz dağılım
  // maç zaman çizelgesi: [{dt, g, c, k}] g: gol ağırlığı, c: korner, k: kart
  function segments(m, period) {
    const out = [];
    const push = (dt, g, k) => { if (dt > 0) out.push({ dt, g: g * dt, c: FLAT * dt, k: k * dt }); };
    if (period === '1H') {
      if (m < 45) { let t = m; while (t < 45) { const dt = Math.min(1, 45 - t); push(dt, GW.h1, CW.h1); t += dt; } push(GW.s1, GW.h1s, CW.h1); }
      else push(Math.max(0.5, 45 + GW.s1 - m), GW.h1s, CW.h1);
    }
    let start = 45;
    if (period === '2H') start = m;
    if (period === '1H' || period === 'HT' || period === '2H') {
      if (start < 90) { let t = start; while (t < 90) { const dt = Math.min(1, 90 - t); push(dt, GW.h2, CW.h2); t += dt; } push(GW.s2, GW.h2s, CW.h2); }
      else push(Math.max(0.5, 90 + GW.s2 - start), GW.h2s, CW.h2);
    }
    return out;
  }
  function exposure(m, period) { // oynanan bölümün maç payı (gol ağırlığı ve düz)
    let g = 0, f = 0;
    if (period === '1H') { g = Math.min(m, 45) * GW.h1 + Math.max(0, m - 45) * GW.h1s; f = m * FLAT; }
    else if (period === 'HT') { g = 45 * GW.h1 + GW.s1 * GW.h1s; f = (45 + GW.s1) * FLAT; }
    else { const e1 = 45 * GW.h1 + GW.s1 * GW.h1s; const mm = Math.max(45, m); g = e1 + Math.min(mm - 45, 45) * GW.h2 + Math.max(0, mm - 90) * GW.h2s; f = (GW.s1 + mm) * FLAT; }
    return { g: Math.max(g, 0.005), f: Math.max(f, 0.005) };
  }
  function xgProxy(st, t) {
    if (st.xg) return st.xg[t];
    if (st.boxShots) { const inn = st.boxShots[t], out = st.outShots ? st.outShots[t] : Math.max(0, (st.shots ? st.shots[t] : 0) - inn); return inn * 0.12 + out * 0.03 + (st.bigChances ? st.bigChances[t] * 0.26 : 0); }
    if (st.shots) { const sot = st.sot ? st.sot[t] : st.shots[t] * 0.33; return sot * 0.30 + Math.max(0, st.shots[t] - sot) * 0.05 + (st.bigChances ? st.bigChances[t] * 0.2 : 0); }
    return null;
  }

  // Monte Carlo: maçın geri kalanını n kez oynat
  function simFootball(P, n, rng) {
    const segs = P.segs;
    const outH = new Int16Array(n), outA = new Int16Array(n), outC = new Int16Array(n), outK = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      let h = P.sh, a = P.sa, c = P.corners, k = P.cards;
      const gcH = P.cH > 0 ? gammaSample(20, rng) / 20 : 0, gcA = P.cA > 0 ? gammaSample(20, rng) / 20 : 0;
      const gk = gammaSample(10, rng) / 10;
      for (const s of segs) {
        const d = h - a;
        const mH = d < 0 ? (d === -1 ? 1.10 : 1.20) : d > 0 ? 0.90 : 1;
        const mA = d > 0 ? (d === 1 ? 1.10 : 1.20) : d < 0 ? 0.90 : 1;
        const lh = P.gH * s.g * mH, la = P.gA * s.g * mA;
        if (lh > 0 && rng() < 1 - Math.exp(-lh)) h++;
        if (la > 0 && rng() < 1 - Math.exp(-la)) a++;
        const cmH = d < 0 ? 1.2 : d > 0 ? 0.85 : 1, cmA = d > 0 ? 1.2 : d < 0 ? 0.85 : 1;
        c += poissonSample(P.cH * s.c * gcH * cmH + P.cA * s.c * gcA * cmA, rng);
        const ad = Math.abs(d), km = ad <= 1 ? 1.1 : ad === 2 ? 1.0 : 0.7;
        k += poissonSample(P.kRate * s.k * km * gk, rng);
      }
      outH[i] = h; outA[i] = a; outC[i] = c; outK[i] = k;
    }
    return { H: outH, A: outA, C: outC, K: outK, n };
  }

  // market sonuçlandırma (canlı durum veya final ile)
  // st: {h, a, corners, cards, finished}
  function settleFootball(spec, st) {
    const G = st.h + st.a, fin = st.finished;
    switch (spec.t) {
      case 'tot': return spec.side === 'O' ? (G > spec.line ? 'won' : fin ? 'lost' : null) : (G > spec.line ? 'lost' : fin ? 'won' : null);
      case 'team': { const g = spec.team === 0 ? st.h : st.a; return spec.side === 'O' ? (g > spec.line ? 'won' : fin ? 'lost' : null) : (g > spec.line ? 'lost' : fin ? 'won' : null); }
      case 'btts': { const y = st.h > 0 && st.a > 0; return spec.v ? (y ? 'won' : fin ? 'lost' : null) : (y ? 'lost' : fin ? 'won' : null); }
      case 'ms': { if (!fin) return null; const r = st.h > st.a ? 0 : st.h < st.a ? 1 : 2; return r === spec.r ? 'won' : 'lost'; }
      case 'dnb': { if (!fin) return null; if (st.h === st.a) return 'void'; const r = st.h > st.a ? 0 : 1; return r === spec.team ? 'won' : 'lost'; }
      case 'cor': if (st.corners == null) return null; return spec.side === 'O' ? (st.corners > spec.line ? 'won' : fin ? 'lost' : null) : (st.corners > spec.line ? 'lost' : fin ? 'won' : null);
      case 'card': if (st.cards == null) return null; return spec.side === 'O' ? (st.cards > spec.line ? 'won' : fin ? 'lost' : null) : (st.cards > spec.line ? 'lost' : fin ? 'won' : null);
      case 'combo': { const rs = spec.parts.map(p => settleFootball(p, st)); if (rs.includes('lost')) return 'lost'; if (rs.every(r => r === 'won')) return 'won'; return fin && !rs.includes(null) ? 'lost' : null; }
    }
    return null;
  }
  function probFromSim(sim, spec) {
    let w = 0, v = 0;
    for (let i = 0; i < sim.n; i++) {
      const r = settleFootball(spec, { h: sim.H[i], a: sim.A[i], corners: sim.C[i], cards: sim.K[i], finished: true });
      if (r === 'won') w++; else if (r === 'void') v++;
    }
    return v ? w / Math.max(1, sim.n - v) : w / sim.n;
  }

  // d: {period, minute, sh, sa, home, away, stats, evCards, crumb}
  // ctx: {prior(stand), snaps:[{m, xg:[h,a]}], S, rng, n}
  function analyzeFootball(d, ctx) {
    const S = ctx.S || DEFAULT_SETTINGS; const F = S.football;
    const out = { sport: 'futbol', markets: [], notes: [], info: {} };
    if (d.period === 'NS') { out.status = 'Maç başlamadı'; return out; }
    if (d.period === 'FT') { out.status = 'Maç bitti'; return out; }
    if (d.period === 'ET') { out.status = 'Uzatma devreleri desteklenmiyor'; return out; }
    const st = d.stats || {};
    const lg = findLeague(d.crumb, F.leagues, F.defaultLeague);
    let pri = footballPrior(ctx.stand, lg.goals);
    if (ctx.prior1x2) { const T = ctx.priorTotal || (pri.src === 'puan durumu' ? pri.lh + pri.la : lg.goals); pri = footballPriorFromOdds(ctx.prior1x2[0], ctx.prior1x2[2], T); }
    if (ctx.referee && ctx.referee.games) { lg.cardsLeague = lg.cards; lg.cards = (ctx.referee.avg * ctx.referee.games + lg.cards * 20) / (ctx.referee.games + 20); }
    out.info.league = lg; out.info.prior = pri;
    let m = d.period === 'HT' ? 45 : Math.max(0.5, d.minute || 0.5);
    if (d.period === '2H' && m < 45) m = 45;
    const E = exposure(m, d.period);
    const segs = segments(m, d.period);

    // Gamma-Poisson güncellemesi (β ≈ 75 dk ≈ 0.83 maç)
    const beta = 0.83;
    const xgH = xgProxy(st, 0), xgA = xgProxy(st, 1);
    const hasXg = xgH != null && xgA != null;
    function post(prior, xg, t) {
      if (xg == null) return prior; // veri yok → öncül
      let lam = (prior * beta + xg) / (beta + E.g);
      if (S.momentum && ctx.snaps && ctx.snaps.length && st.xg) {
        const now = m, then = ctx.snaps.filter(s => s.m <= now - 12).pop();
        if (then && then.xg) {
          const x15 = Math.max(0, st.xg[t] - then.xg[t]);
          const e15 = Math.max(0.01, E.g - exposure(then.m, then.m <= 45 ? '1H' : '2H').g);
          const lm = (prior * beta + xg + 0.5 * x15) / (beta + E.g + 0.5 * e15);
          lam = clamp(lm, lam * 0.85, lam * 1.15);
          out.info.momentum = true;
        }
      }
      return lam;
    }
    let gH = post(pri.lh, xgH, 0), gA = post(pri.la, xgA, 1);
    if (S.momentum && typeof ctx.pressure === 'number') {
      const pr = clamp(ctx.pressure, -1, 1);
      gH *= 1 + 0.10 * pr; gA *= 1 - 0.10 * pr; out.info.momentum = true;
      if (Math.abs(pr) >= 0.3) out.notes.push(`Son 10 dk baskı: ${pr > 0 ? d.home : d.away} (${Math.round(Math.abs(pr) * 100)}/100) — deneysel, etkisi ±%10`);
    }
    // kırmızı kart
    const redH = st.red ? st.red[0] : (d.evCards ? d.evCards.redH : 0) || 0;
    const redA = st.red ? st.red[1] : (d.evCards ? d.evCards.redA : 0) || 0;
    if (redH) { gH *= Math.pow(0.60, redH); gA *= Math.pow(1.25, redH); out.notes.push(`${d.home} ${redH} kırmızı kart: gol hızı ×0.60`); }
    if (redA) { gA *= Math.pow(0.60, redA); gH *= Math.pow(1.25, redA); out.notes.push(`${d.away} ${redA} kırmızı kart: gol hızı ×0.60`); }

    // korner hızları (takım başına maç başı) — Gamma-Poisson, β ≈ 40 dk
    let cH = 0, cA = 0, cornersNow = null;
    if (st.corners) {
      const bc = 0.45, pc = lg.corners / 2;
      cH = (pc * 1.05 * bc + st.corners[0]) / (bc + E.f);
      cA = (pc * 0.95 * bc + st.corners[1]) / (bc + E.f);
      cornersNow = st.corners[0] + st.corners[1];
    }
    // kart: lig ortalaması × dakika profili × faul temposu (ilk yarı kart temposu kullanılmaz)
    let cardsNow = null;
    if (st.yellow || st.red || d.evCards) {
      const y = st.yellow ? st.yellow[0] + st.yellow[1] : (d.evCards ? d.evCards.yellow : 0);
      const r = st.red ? st.red[0] + st.red[1] : (d.evCards ? d.evCards.redH + d.evCards.redA : 0);
      cardsNow = y + r;
    }
    let foulF = 1;
    if (st.fouls) { const dev = clamp(((st.fouls[0] + st.fouls[1]) / E.f) / F.fouls - 1, -0.5, 1); foulF = 1 + 0.15 * dev; }
    const kRate = lg.cards * foulF;

    const P = { segs, sh: d.sh, sa: d.sa, gH, gA, cH, cA, corners: cornersNow || 0, cards: cardsNow || 0, kRate };
    const n = ctx.n || 6000;
    const sim = simFootball(P, n, ctx.rng || Math.random);
    out.info.expGoalsLeft = sim ? (Array.from(sim.H).reduce((s, x) => s + x, 0) + Array.from(sim.A).reduce((s, x) => s + x, 0)) / n - d.sh - d.sa : 0;
    Object.assign(out.info, { m, gH, gA, hasXg, xgH, xgA, foulF, cornersNow, cardsNow });

    const G = d.sh + d.sa;
    const H = d.home, A = d.away;
    const gTxt = `${hasXg ? (st.xg ? 'xG' : 'şut') + ` ${r2(xgH)}-${r2(xgA)}` : 'öncül'}; kalan beklenen gol ${r2(out.info.expGoalsLeft)} (${pri.src})`;
    const add = (id, label, cat, spec, reason, info) => out.markets.push({ id, label, cat, spec, p: probFromSim(sim, spec), reason, info: !!info });

    // gol toplamı
    for (const k of [1, 2, 3]) add(`tot_O_${G + k - 0.5}`, `${G + k - 0.5} Üst`, 'Gol Üst', { t: 'tot', side: 'O', line: G + k - 0.5 }, gTxt);
    for (const k of [1, 2]) add(`tot_U_${G + k - 0.5}`, `${G + k - 0.5} Alt`, 'Gol Alt', { t: 'tot', side: 'U', line: G + k - 0.5 }, gTxt);
    // takım golü
    add(`team0_O_${d.sh + 0.5}`, `${H} ${d.sh + 0.5} Üst (takım gol)`, 'Takım Gol', { t: 'team', team: 0, side: 'O', line: d.sh + 0.5 }, `${H} beklenen ${r2(gH)}/maç hız`);
    add(`team1_O_${d.sa + 0.5}`, `${A} ${d.sa + 0.5} Üst (takım gol)`, 'Takım Gol', { t: 'team', team: 1, side: 'O', line: d.sa + 0.5 }, `${A} beklenen ${r2(gA)}/maç hız`);
    // KG
    if (!(d.sh > 0 && d.sa > 0)) { add('btts_Y', 'KG Var', 'KG', { t: 'btts', v: true }, gTxt); add('btts_N', 'KG Yok', 'KG', { t: 'btts', v: false }, gTxt); }
    // maç sonucu / beraberlikte iade
    add('ms_0', `${H} kazanır`, 'Maç Sonucu', { t: 'ms', r: 0 }, gTxt);
    add('ms_2', 'Beraberlik', 'Maç Sonucu', { t: 'ms', r: 2 }, gTxt);
    add('ms_1', `${A} kazanır`, 'Maç Sonucu', { t: 'ms', r: 1 }, gTxt);
    add('dnb_0', `${H} beraberlikte iade`, 'Maç Sonucu', { t: 'dnb', team: 0 }, gTxt);
    add('dnb_1', `${A} beraberlikte iade`, 'Maç Sonucu', { t: 'dnb', team: 1 }, gTxt);
    // kombineler (birleşik olasılık simülasyondan)
    if (!(d.sh > 0 && d.sa > 0)) { const L = Math.max(2.5, G + 1.5); add(`combo_btts_O${L}`, `KG Var + ${L} Üst`, 'Kombine', { t: 'combo', parts: [{ t: 'btts', v: true }, { t: 'tot', side: 'O', line: L }] }, 'İki olay birlikte simüle edildi (çarpılmadı)'); }
    const fav = gH >= gA ? 0 : 1;
    add(`combo_ms${fav}_O${G + 0.5}`, `${fav === 0 ? H : A} kazanır + ${G + 0.5} Üst`, 'Kombine', { t: 'combo', parts: [{ t: 'ms', r: fav }, { t: 'tot', side: 'O', line: G + 0.5 }] }, 'İki olay birlikte simüle edildi');
    // korner
    const cInfo = !S.allowCornersCards;
    if (cornersNow != null) {
      const lines = pickLines(sim.C, cornersNow);
      const ctxt = `korner ${st.corners[0]}-${st.corners[1]}, geride olan ×1.2 / önde ×0.85, negatif binom`;
      for (const L of lines.over) add(`cor_O_${L}`, `${L} korner Üst`, 'Korner', { t: 'cor', side: 'O', line: L }, ctxt, cInfo);
      for (const L of lines.under) add(`cor_U_${L}`, `${L} korner Alt`, 'Korner', { t: 'cor', side: 'U', line: L }, ctxt, cInfo);
    }
    if (cardsNow != null) {
      const lines = pickLines(sim.K, cardsNow);
      const ktxt = `şu an ${cardsNow} kart; ${ctx.referee ? `hakem (${r2(ctx.referee.avg)}/maç, ${ctx.referee.games} maç) + lig → ${r2(lg.cards)}` : `lig ${lg.cards}`}/maç, 2. yarı ağırlıklı${foulF !== 1 ? `, faul temposu ×${r2(foulF)}` : ''}`;
      for (const L of lines.over) add(`card_O_${L}`, `${L} kart Üst`, 'Kart', { t: 'card', side: 'O', line: L }, ktxt, cInfo);
      for (const L of lines.under) add(`card_U_${L}`, `${L} kart Alt`, 'Kart', { t: 'card', side: 'U', line: L }, ktxt, cInfo);
    }
    if (!hasXg) out.notes.push('xG/şut verisi yok: maçın İstatistik sekmesini açarsan tahmin güçlenir');
    if (!lg.found && pri.src !== 'puan durumu') out.notes.push('Lig ortalaması varsayılan — "Puan durumu" sekmesini bir kez açarsan takım gücü okunur');
    out.status = 'ok';
    return out;
  }
  // Üst için P≈0.55-0.75 aralığındaki çizgiler, Alt için de aynısı
  function pickLines(arr, cur) {
    const n = arr.length; const over = [], under = [];
    for (let k = 1; k <= 15; k++) {
      const L = cur + k - 0.5; let c = 0; for (let i = 0; i < n; i++) if (arr[i] > L) c++;
      const p = c / n;
      if (p >= 0.55 && p <= 0.82) over.push(L);
      if (1 - p >= 0.55 && 1 - p <= 0.82) under.push(L);
    }
    return { over: over.slice(-1), under: under.slice(0, 1) };
  }

  // ---------------- BASKETBOL ----------------
  function basketPrior(stand, lgTotal) {
    if (!stand || !stand.home || !stand.away) return { total: lgTotal, src: 'lig ortalaması' };
    const t = x => (x.a + x.b) / x.played;
    const teams = (t(stand.home) + t(stand.away)) / 2;
    const w = Math.min(stand.home.played, stand.away.played) / (Math.min(stand.home.played, stand.away.played) + 8);
    return { total: w * teams + (1 - w) * lgTotal, src: 'puan durumu' };
  }
  // d: {quarter, minuteInQ, ht, ot, finished, sh, sa, crumb}
  function analyzeBasketball(d, ctx) {
    const S = ctx.S || DEFAULT_SETTINGS; const B = S.basketball;
    const out = { sport: 'basketbol', markets: [], notes: [], info: {} };
    if (d.finished) { out.status = 'Maç bitti'; return out; }
    const lg = findLeague(d.crumb, B.leagues, { total: B.defaultTotal });
    const nba = !!lg.nba || /nba/i.test(d.crumb || '');
    const Q = d.periodLen || (nba ? 12 : 10), L = d.totalMin || 4 * Q;
    let pr = basketPrior(ctx.stand, lg.total);
    if (ctx.priorTotal) pr = { total: ctx.priorTotal, src: 'maç öncesi barem' };
    let t;
    if (d.ot) { out.status = 'Uzatmada: kalan süre çok kısa, hesap yapılmaz'; return out; }
    if (d.elapsedMin != null) t = clamp(d.elapsedMin, 0, L);
    else if (d.ht) t = 2 * Q; else if (d.quarter) t = (d.quarter - 1) * Q + clamp(d.minuteInQ || 0, 0, Q); else { out.status = 'veri okunamadı (çeyrek/dakika)'; return out; }
    const T = d.sh + d.sa, rem = Math.max(0, L - t);
    const k = (nba ? 16 : 14) * L / (nba ? 48 : 40);
    const obs = t > 0 ? T / t : pr.total / L, prRate = pr.total / L;
    const w = t / (t + k);
    let rate = w * obs + (1 - w) * prRate;
    const diff = Math.abs(d.sh - d.sa);
    let extra = 0;
    if (diff >= 15 && (rem <= Q * 1.2)) { rate *= 0.95; out.notes.push('Fark 15+: tempo düşer (×0.95)'); }
    // Maç sonu faul/serbest atış (+4.5, fark ≤8 ise) ve uzatma: baştan beklenen değer olarak eklenir
    const sigM = Math.max(1, (nba ? 13 : 12) * Math.sqrt(rem / L));
    const pClose = rem > 3 ? normCdf((8.5 - diff) / sigM) - normCdf((-8.5 - diff) / sigM) : (diff <= 8 ? 1 : 0);
    const bump = 4.5 * pClose * (rem > 3 ? 1 : rem / 3);
    extra += bump;
    const pOT = rem > 0 ? clamp(Math.exp(-0.5 * (diff / sigM) ** 2) / (2.5066 * sigM), 0, 0.35) : 0;
    extra += pOT * (nba ? 22 : 18);
    if (bump > 0.5) out.notes.push(`Maç sonu faul/serbest atış etkisi +${r2(bump)} sayı`);
    if (pOT >= 0.03) out.notes.push(`Uzatma olasılığı ~%${Math.round(pOT * 100)} (+${r2(pOT * (nba ? 22 : 18))} sayı)`);
    const proj = T + rate * rem + extra;
    // belirsizlik: maç içi gürültü (karekök kuralı) + tempo tahmininin kendi belirsizliği
    const f = rem / L, sg = (nba ? 17 : 14) * Math.sqrt(L / (nba ? 48 : 40)), sp = nba ? 10 : 9;
    const OTp = nba ? 22 : 18, bw = rem > 3 ? 1 : rem / 3;
    const sigma = Math.max(1.5, 1.04 * Math.sqrt(sg * sg * f + Math.pow(sp * f, 2) * (k / (t + k)) + Math.pow(4.5 * bw, 2) * pClose * (1 - pClose) + OTp * OTp * pOT * (1 - pOT)));
    out.info = { proj, sigma, t, L, Q, prior: pr, rate, league: lg, pOT };
    out.basket = { proj: Math.round(proj * 10) / 10, sigma: Math.round(sigma * 10) / 10, paceFull: t > 0 ? Math.round(T / t * L) : null, el: Math.round(t * 10) / 10, priorTotal: Math.round(pr.total * 10) / 10, priorSrc: pr.src };
    const line = ctx.lines && ctx.lines.bt;
    if (line > 0) {
      const z = (line + (Number.isInteger(line) ? 0.5 : 0) - proj) / sigma;
      const pO = 1 - normCdf(z), pU = normCdf((line - (Number.isInteger(line) ? 0.5 : 0) - proj) / sigma);
      const rs = `projeksiyon ${out.basket.proj} ± ${out.basket.sigma} (öncül ${out.basket.priorTotal}, ${pr.src})`;
      out.markets.push({ id: `bt_O_${line}`, label: `${line} Üst (toplam sayı)`, cat: 'Basketbol Toplam', spec: { t: 'btot', side: 'O', line }, p: pO, reason: rs });
      out.markets.push({ id: `bt_U_${line}`, label: `${line} Alt (toplam sayı)`, cat: 'Basketbol Toplam', spec: { t: 'btot', side: 'U', line }, p: pU, reason: rs });
    }
    out.status = 'ok';
    return out;
  }
  function settleBasket(spec, st) { // st: {total, finished}
    if (spec.t !== 'btot' || !st.finished) return null;
    if (st.total === spec.line) return 'void';
    return (spec.side === 'O') === (st.total > spec.line) ? 'won' : 'lost';
  }

  // ---------------- VOLEYBOL ----------------
  function setWinProb(a, b, target, q) {
    const memo = new Map();
    const deuce = q * q / (q * q + (1 - q) * (1 - q));
    function f(x, y) {
      if (x >= target && x - y >= 2) return 1; if (y >= target && y - x >= 2) return 0;
      if (x >= target - 1 && y >= target - 1 && x === y) return deuce;
      const key = x * 100 + y; if (memo.has(key)) return memo.get(key);
      const v = q * f(x + 1, y) + (1 - q) * f(x, y + 1); memo.set(key, v); return v;
    }
    return f(a, b);
  }
  function qFromSet(s, target) { let lo = 0.3, hi = 0.7; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (setWinProb(0, 0, target, mid) < s) lo = mid; else hi = mid; } return (lo + hi) / 2; }
  function volleyPriorSet(stand, favorite, S) {
    let p = 0.5, src = 'bilgi yok';
    if (stand && stand.home && stand.away && stand.home.played >= 2 && stand.away.played >= 2) {
      const sh = (stand.home.a + 1) / (stand.home.a + stand.home.b + 2), sa = (stand.away.a + 1) / (stand.away.a + stand.away.b + 2);
      const l5 = sh * (1 - sa) / (sh * (1 - sa) + sa * (1 - sh));
      const w = Math.min(stand.home.played, stand.away.played) / (Math.min(stand.home.played, stand.away.played) + 6);
      p = 0.5 + w * (l5 - 0.5); src = 'puan durumu (set oranı)';
    }
    if (favorite === 'home') { p = Math.max(p, 0.62); src = 'favori seçimi'; }
    if (favorite === 'away') { p = Math.min(p, 0.38); src = 'favori seçimi'; }
    return { pSet: p, src };
  }
  // d: {home, away, setsH, setsA, sets:[[h,a]..], cur:[h,a]|null, finished, favorite}
  function analyzeVolleyball(d, ctx) {
    const S = ctx.S || DEFAULT_SETTINGS; const rng = ctx.rng || Math.random;
    const out = { sport: 'voleybol', markets: [], notes: [], info: {} };
    if (d.finished) { out.status = 'Maç bitti'; return out; }
    if (d.setsH == null || d.setsA == null) { out.status = 'veri okunamadı'; return out; }
    let pr = volleyPriorSet(ctx.stand, d.favorite, S);
    if (ctx.priorMatchP && !d.favorite) pr = { pSet: clamp(0.5 + 0.8 * (pSetFromMatch(ctx.priorMatchP) - 0.5), 0.2, 0.8), src: 'maç öncesi oranlar' };
    const m0 = logit(qFromSet(pr.pSet, 25));
    const sd = pr.src === 'bilgi yok' ? S.volleyball.priorSd : S.volleyball.priorSd * (pr.src === 'maç öncesi oranlar' ? 0.6 : 0.8);
    // Bayes: parçacıklar (q dağılımı), oynanan sayılarla güncelle
    let ph = 0, pa = 0; (d.sets || []).forEach(s => { ph += s[0]; pa += s[1]; });
    const cur = d.cur || [0, 0]; ph += cur[0]; pa += cur[1];
    const NP = 300; const qs = new Float64Array(NP), lw = new Float64Array(NP);
    let maxl = -Infinity;
    for (let i = 0; i < NP; i++) { const z = m0 + sd * randn(rng); const q = sigmoid(z); qs[i] = q; lw[i] = ph * Math.log(q) + pa * Math.log(1 - q); if (lw[i] > maxl) maxl = lw[i]; }
    let ws = 0; const wts = new Float64Array(NP); for (let i = 0; i < NP; i++) { wts[i] = Math.exp(lw[i] - maxl); ws += wts[i]; }
    // ağırlıklı yeniden örnekleme ile maç simülasyonu
    const N = ctx.n || 6000;
    const cdf = new Float64Array(NP); let acc = 0; for (let i = 0; i < NP; i++) { acc += wts[i] / ws; cdf[i] = acc; }
    const pick = () => { const u = rng(); let lo = 0, hi = NP - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < u) lo = mid + 1; else hi = mid; } return qs[lo]; };
    const n0 = d.setsH + d.setsA, curIdx = n0 + 1;
    const res = { win: 0, total: {}, s30: [0, 0], curWin: 0, curPts: [], matchPts: [], h15: 0, a15: 0 };
    let qMean = 0;
    for (let i = 0; i < N; i++) {
      const q = pick(); qMean += q;
      let h = d.setsH, a = d.setsA, idx = curIdx, x = cur[0], y = cur[1];
      let mp = ph + pa - cur[0] - cur[1] + 0; // tamamlanmış setlerin sayıları
      let first = true;
      while (h < 3 && a < 3) {
        const tgt = idx === 5 ? 15 : 25;
        if (!first) { x = 0; y = 0; }
        while (!((x >= tgt || y >= tgt) && Math.abs(x - y) >= 2)) { if (rng() < q) x++; else y++; }
        if (first) { if (x > y) res.curWin++; res.curPts.push(x + y); first = false; }
        mp += x + y;
        if (x > y) h++; else a++;
        idx++;
      }
      if (h === 3) res.win++;
      const k = h + '-' + a; res.total[k] = (res.total[k] || 0) + 1;
      if (h === 3 && a === 0) res.s30[0]++; if (a === 3 && h === 0) res.s30[1]++;
      if (h - a >= 2) res.h15++; if (a - h >= 2) res.a15++;
      res.matchPts.push(mp);
    }
    qMean /= N;
    const P = k => (res.total[k] || 0) / N;
    const pHome = res.win / N;
    const sets4plus = 1 - P('3-0') - P('0-3'), sets5 = P('3-2') + P('2-3');
    const pCur = res.curWin / N;
    const H = d.home, A = d.away;
    const txt = `${curIdx}. set ${cur[0]}-${cur[1]}, setler ${d.setsH}-${d.setsA}; güç: ${pr.src}`;
    out.info = { qMean, prior: pr, pHome, pCur, curIdx };
    const add = (id, label, cat, spec, p, reason) => out.markets.push({ id, label, cat, spec, p, reason: reason || txt });
    add('v_win_0', `${H} kazanır`, 'Voleybol Maç', { t: 'vwin', team: 0 }, pHome);
    add('v_win_1', `${A} kazanır`, 'Voleybol Maç', { t: 'vwin', team: 1 }, 1 - pHome);
    add(`v_set${curIdx}_0`, `${curIdx}. set: ${H}`, 'Voleybol Set', { t: 'vset', idx: curIdx, team: 0 }, pCur);
    add(`v_set${curIdx}_1`, `${curIdx}. set: ${A}`, 'Voleybol Set', { t: 'vset', idx: curIdx, team: 1 }, 1 - pCur);
    if (n0 < 3) { add('v_sets_O3.5', '3.5 set Üst', 'Voleybol Set Sayısı', { t: 'vsets', side: 'O', line: 3.5 }, sets4plus); add('v_sets_U3.5', '3.5 set Alt', 'Voleybol Set Sayısı', { t: 'vsets', side: 'U', line: 3.5 }, 1 - sets4plus); }
    if (n0 < 4) { add('v_sets_O4.5', '4.5 set Üst', 'Voleybol Set Sayısı', { t: 'vsets', side: 'O', line: 4.5 }, sets5); add('v_sets_U4.5', '4.5 set Alt', 'Voleybol Set Sayısı', { t: 'vsets', side: 'U', line: 4.5 }, 1 - sets5); }
    add('v_h_0', `${H} -1.5 set`, 'Voleybol Handikap', { t: 'vhcp', team: 0, line: -1.5 }, res.h15 / N);
    add('v_h_1', `${A} -1.5 set`, 'Voleybol Handikap', { t: 'vhcp', team: 1, line: -1.5 }, res.a15 / N);
    add('v_hp_0', `${H} +1.5 set`, 'Voleybol Handikap', { t: 'vhcp', team: 0, line: 1.5 }, 1 - res.a15 / N);
    add('v_hp_1', `${A} +1.5 set`, 'Voleybol Handikap', { t: 'vhcp', team: 1, line: 1.5 }, 1 - res.h15 / N);
    if (d.setsA === 0) add('v_30_0', `${H} 3-0`, 'Voleybol Maç', { t: 'v30', team: 0 }, res.s30[0] / N);
    if (d.setsH === 0) add('v_30_1', `${A} 3-0`, 'Voleybol Maç', { t: 'v30', team: 1 }, res.s30[1] / N);
    // sayı baremleri (kullanıcı girerse)
    const L = ctx.lines || {};
    const exp = arr => arr.reduce((s, x) => s + x, 0) / arr.length;
    out.volley = { curPtsExp: Math.round(exp(res.curPts) * 10) / 10, matchPtsExp: Math.round(exp(res.matchPts) * 10) / 10 };
    if (L.vset > 0) { const pO = res.curPts.filter(x => x > L.vset).length / N; add(`v_sp${curIdx}_O_${L.vset}`, `${curIdx}. set ${L.vset} Üst (sayı)`, 'Voleybol Sayı', { t: 'vsetpts', idx: curIdx, side: 'O', line: L.vset }, pO, `beklenen ${out.volley.curPtsExp} sayı`); add(`v_sp${curIdx}_U_${L.vset}`, `${curIdx}. set ${L.vset} Alt (sayı)`, 'Voleybol Sayı', { t: 'vsetpts', idx: curIdx, side: 'U', line: L.vset }, 1 - pO, `beklenen ${out.volley.curPtsExp} sayı`); }
    if (L.vmatch > 0) { const pO = res.matchPts.filter(x => x > L.vmatch).length / N; add(`v_mp_O_${L.vmatch}`, `Maç ${L.vmatch} Üst (sayı)`, 'Voleybol Sayı', { t: 'vpts', side: 'O', line: L.vmatch }, pO, `beklenen ${out.volley.matchPtsExp} sayı`); add(`v_mp_U_${L.vmatch}`, `Maç ${L.vmatch} Alt (sayı)`, 'Voleybol Sayı', { t: 'vpts', side: 'U', line: L.vmatch }, 1 - pO, `beklenen ${out.volley.matchPtsExp} sayı`); }
    out.status = 'ok';
    return out;
  }
  // st: {setsH, setsA, sets:[[h,a]...], finished}
  function settleVolley(spec, st) {
    const sets = st.sets || [], n = sets.length;
    switch (spec.t) {
      case 'vwin': return st.finished ? ((spec.team === 0) === (st.setsH > st.setsA) ? 'won' : 'lost') : null;
      case 'v30': if (spec.team === 0 && st.setsA > 0) return 'lost'; if (spec.team === 1 && st.setsH > 0) return 'lost'; return st.finished ? ((spec.team === 0 ? st.setsH : st.setsA) === 3 ? 'won' : 'lost') : null;
      case 'vset': if (n < spec.idx) return null; return (spec.team === 0) === (sets[spec.idx - 1][0] > sets[spec.idx - 1][1]) ? 'won' : 'lost';
      case 'vsets': { const tot = st.setsH + st.setsA; if (spec.side === 'O') return tot > spec.line ? 'won' : st.finished ? 'lost' : null; return tot > spec.line ? 'lost' : st.finished ? 'won' : null; }
      case 'vhcp': { if (!st.finished) return null; const dd = spec.team === 0 ? st.setsH - st.setsA : st.setsA - st.setsH; return dd + spec.line > 0 ? 'won' : 'lost'; }
      case 'vsetpts': { if (n < spec.idx) return null; const t = sets[spec.idx - 1][0] + sets[spec.idx - 1][1]; return (spec.side === 'O') === (t > spec.line) ? 'won' : 'lost'; }
      case 'vpts': { if (!st.finished) return null; const t = sets.reduce((s, x) => s + x[0] + x[1], 0); return (spec.side === 'O') === (t > spec.line) ? 'won' : 'lost'; }
    }
    return null;
  }
  function settle(sport, spec, st) {
    if (sport === 'futbol') return settleFootball(spec, st);
    if (sport === 'basketbol') return settleBasket(spec, st);
    if (sport === 'voleybol') return settleVolley(spec, st);
    return null;
  }

  root.CTA = {
    VERSION, DEFAULT_SETTINGS, analyzeFootball, analyzeBasketball, analyzeVolleyball, settle, settleFootball,
    valueCalc, marketProb, devig2, devigN, footballPriorFromOdds, totalFromOver, pSetFromMatch, leagueMatches, stakePct, fairOdds, minOdds, fitIsotonic, applyIsotonic, metrics, reliability,
    footballPrior, basketPrior, volleyPriorSet, setWinProb, qFromSet, simFootball, segments, exposure,
    mulberry32, randn, gammaSample, poissonSample, normCdf, logit, sigmoid, clamp, findLeague, GW
  };
})(typeof window !== 'undefined' ? window : globalThis);
