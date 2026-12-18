// Oynanan bahis özeti (kasa yüzdesi bazında) ve takip (kalibrasyon) özeti
function ctaPlayedSummary(hist) {
  const by = {}; const tot = { n: 0, w: 0, l: 0, v: 0, p: 0, st: 0, pnl: 0, tl: 0 };
  for (const h of hist) {
    const c = h.cat || 'Diğer'; by[c] = by[c] || { n: 0, w: 0, l: 0, v: 0, p: 0, st: 0, pnl: 0, tl: 0 };
    for (const o of [by[c], tot]) {
      o.n++;
      if (h.result === 'won') o.w++; else if (h.result === 'lost') o.l++; else if (h.result === 'void') o.v++; else o.p++;
      if (h.result === 'won' || h.result === 'lost') { o.st += h.stakePct || 0; o.pnl += h.pnlPct || 0; o.tl += h.pnl || 0; }
    }
  }
  const fin = o => ({ ...o, rate: o.w + o.l ? o.w / (o.w + o.l) : null, roi: o.st ? o.pnl / o.st : null });
  return { rows: Object.entries(by).map(([cat, o]) => ({ cat, ...fin(o) })).sort((a, b) => b.pnl - a.pnl), tot: fin(tot) };
}
const ctaPct = r => r == null ? '—' : '%' + Math.round(r * 100);
const ctaSigned = (x, d = 2) => x == null ? '—' : (x > 0 ? '+' : '') + x.toFixed(d);
