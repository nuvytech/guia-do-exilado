// poe.ninja prices normalized to divine (main/src/trade/ninja-prices.cjs), for leagues quoted in divine or in exalted.
// Usage: npm run test:ninja-prices
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeNinja } = require('../main/src/trade/ninja-prices.cjs');
const { toDiv, exPerDivine } = await import('../renderer/src/web/tools/profit.ts');

const near = (a, b, msg) =>
  assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${msg}: veio ${a}, esperado ${b}`);
const items = [
  { id: 'divine', name: 'Divine Orb', image: '/div.png', detailsId: 'divine-orb' },
  { id: 'exalted', name: 'Exalted Orb', image: '/ex.png', detailsId: 'exalted-orb' },
  { id: 'chaos', name: 'Chaos Orb', image: '/chaos.png', detailsId: 'chaos-orb' },
  { id: 'mirror', name: 'Mirror of Kalandra', image: '/mirror.png', detailsId: 'mirror' },
  { id: 'nolines', name: 'Sem preço', image: '/x.png', detailsId: 'x' },
];
const spark = { totalChange: 5, data: [1, 2, 3] };

// Old leagues: primary divine, no divine line, rates.exalted = exalted per divine.
const divLeague = {
  core: { primary: 'divine', secondary: 'chaos', rates: { exalted: 26.5, chaos: 9.26175 } },
  items,
  lines: [
    { id: 'exalted', primaryValue: 1 / 26.5, volumePrimaryValue: 100, sparkline: spark },
    { id: 'chaos', primaryValue: 0.108, volumePrimaryValue: 50, sparkline: spark },
    { id: 'mirror', primaryValue: 700, volumePrimaryValue: 1400, sparkline: spark },
  ],
};

// "Conquerors of Wraeclast": primary exalted, the divine line has primaryValue 26.5, no rates.exalted.
const exLeague = {
  core: { primary: 'exalted', secondary: 'chaos', rates: { divine: 0.03774, chaos: 0.3495 } },
  items,
  lines: [
    { id: 'divine', primaryValue: 26.5, volumePrimaryValue: 2650, sparkline: spark },
    { id: 'chaos', primaryValue: 2.862, volumePrimaryValue: 286.2, sparkline: spark },
    { id: 'mirror', primaryValue: 18550, volumePrimaryValue: 37100, sparkline: spark },
  ],
};

// Other types (Breach, Runes...) of the exalted league: no divine line, only core.rates.divine.
const exBreach = {
  core: exLeague.core,
  items: [{ id: 'catalyst', name: 'Flesh Catalyst', image: '/c.png', detailsId: 'c' }],
  lines: [{ id: 'catalyst', primaryValue: 2.65, volumePrimaryValue: 10, sparkline: spark }],
};

let n = 0;
const check = (name, fn) => {
  fn();
  n++;
  console.log(`ok - ${name}`);
};

for (const [label, raw, exVal] of [
  ['primary divine', divLeague, 1 / 26.5],
  ['primary exalted', exLeague, 1 / 26.5],
]) {
  const r = normalizeNinja(raw);
  check(`${label}: contrato em divine`, () => {
    assert.equal(r.primary, 'divine');
    assert.equal(r.sourcePrimary, raw.core.primary);
    assert.equal(r.lines.divine.value, 1);
    assert.equal(r.lines.divine.name, 'Divine Orb');
    near(r.lines.exalted.value, exVal, 'exalted em divine');
    near(r.lines.mirror.value, 700, 'mirror em divine');
    near(r.lines.chaos.value, 0.108, 'chaos em divine');
    assert.equal(r.rates.divine, undefined);
  });
  check(`${label}: rates.exalted = exalted por divine`, () => {
    near(r.rates.exalted, 26.5, 'exalted por divine');
    // Economy tab: column "ex" = div * rates.exalted.
    near(r.lines.mirror.value * r.rates.exalted, 18550, 'mirror em ex');
    near(r.lines.divine.value * r.rates.exalted, 26.5, 'divine em ex');
  });
  check(`${label}: chaos por divine`, () => near(r.rates.chaos, 9.26175, 'chaos por divine'));
  check(`${label}: sem preço e volume`, () => {
    assert.deepEqual(Object.keys(r.unpriced), ['nolines']);
    near(r.lines.mirror.volume, 1400, 'volume em divine');
    assert.equal(r.lines.mirror.change, 5);
    assert.deepEqual(r.lines.mirror.spark, [1, 2, 3]);
  });
  check(`${label}: ferramenta de lucro (linha divine = 1, conversão vira no-op)`, () => {
    const divUnit = r.lines.divine.value;
    near(toDiv(r.lines.mirror.value, divUnit), r.lines.mirror.value, 'toDiv');
    near(exPerDivine(toDiv(r.lines.exalted.value, divUnit)), 26.5, 'exPerDivine');
  });
}

check('primary exalted, outros tipos: usa core.rates.divine', () => {
  const r = normalizeNinja(exBreach);
  near(r.lines.catalyst.value, 2.65 * 0.03774, 'catalisador em divine');
  near(r.rates.exalted, 1 / 0.03774, 'exalted por divine');
});

check('primary chaos', () => {
  const r = normalizeNinja({
    core: { primary: 'chaos', rates: { divine: 0.108, exalted: 2.862 } },
    items,
    lines: [{ id: 'mirror', primaryValue: 7560, volumePrimaryValue: 0, sparkline: spark }],
  });
  near(r.lines.chaos.value, 0.108, 'chaos em divine');
  near(r.lines.mirror.value, 7560 * 0.108, 'mirror em divine');
  near(r.rates.chaos, 1 / 0.108, 'chaos por divine');
  near(r.rates.exalted, 2.862 / 0.108, 'exalted por divine');
});

check('resposta vazia', () => {
  const r = normalizeNinja({});
  assert.equal(r.primary, 'divine');
  assert.deepEqual(r.lines, {});
  assert.deepEqual(r.rates, {});
});

console.log(`preços do poe.ninja em divine: ${n} conferências OK`);
