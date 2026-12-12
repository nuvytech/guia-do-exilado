'use strict';

/**
 * Turns a poe.ninja exchange overview into the shape the app uses, always in Divine Orbs.
 *
 * poe.ninja quotes each league in its own primary currency (divine in some leagues, exalted or chaos in
 * others). Consumers expect: `lines[id].value` = price in divine, `rates[c]` = units of `c` per divine
 * (so `rates.exalted` = exalted per divine), and `primary` = 'divine'. `sourcePrimary` keeps the original.
 */
function normalizeNinja(j) {
  const names = new Map((j?.items || []).map((i) => [i.id, i]));
  const source = j?.core?.primary || 'divine';
  const rawRates = j?.core?.rates || {};
  // Divine per one unit of the source primary: from the Divine Orb row (Currency), else from core.rates.divine.
  let toDiv = 1;
  if (source !== 'divine') {
    const divLine = (j?.lines || []).find((l) => l.id === 'divine');
    if (divLine && divLine.primaryValue > 0) toDiv = 1 / divLine.primaryValue;
    else if (rawRates.divine > 0) toDiv = rawRates.divine;
  }
  const conv = (v) => (typeof v === 'number' ? v * toDiv : v);
  const lines = {};
  for (const l of j?.lines || []) {
    const it = names.get(l.id);
    lines[l.id] = {
      name: it?.name || l.id,
      value: conv(l.primaryValue),
      change: l.sparkline?.totalChange ?? null,
      volume: conv(l.volumePrimaryValue ?? null),
      detailsId: it?.detailsId || '',
      image: it?.image || '',
      spark: Array.isArray(l.sparkline?.data) ? l.sparkline.data : [],
    };
  }
  // The primary has no line of its own: it enters worth one unit of itself.
  const pit = names.get(source);
  if (pit && !lines[source])
    lines[source] = {
      name: pit.name,
      value: toDiv,
      change: null,
      volume: null,
      detailsId: pit.detailsId || '',
      image: pit.image || '',
      spark: [],
    };
  if (lines.divine) lines.divine.value = 1;
  const rates = {};
  for (const [c, r] of Object.entries(rawRates))
    if (c !== 'divine' && typeof r === 'number' && r > 0) rates[c] = r / toDiv;
  if (source !== 'divine' && toDiv > 0) rates[source] = 1 / toDiv;
  const unpriced = {};
  for (const [id, it] of names)
    if (!lines[id]) unpriced[id] = { name: it.name || id, image: it.image || '' };
  return { rates, primary: 'divine', sourcePrimary: source, lines, unpriced };
}

module.exports = { normalizeNinja };
