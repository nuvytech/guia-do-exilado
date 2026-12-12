// Usage: npm run test:profit
import assert from 'node:assert/strict';
import { runsInSession, sessionStats, sumDiv, computeResult, exPerDivine, fmtDuration, toDiv } from '../renderer/src/web/tools/profit.ts';

const T0 = 1_000_000_000_000;
const MIN = 60_000;
const runs = [
  { at: T0 - MIN, secs: 100, deaths: 5 },
  { at: T0 + MIN, secs: 120, deaths: 1 },
  { at: T0 + 10 * MIN, secs: 60, deaths: 0 },
  { at: T0 + 20 * MIN, secs: 0, deaths: 2 },
  { at: T0 + 90 * MIN, secs: 50, deaths: 9 },
];

assert.equal(runsInSession(runs, T0).length, 4, 'sessão aberta pega tudo depois do início');
assert.equal(runsInSession(runs, T0, T0 + 30 * MIN).length, 3, 'sessão encerrada ignora runs depois do fim');
assert.equal(runsInSession(runs, T0 + 100 * MIN).length, 0, 'sem runs');

const st = sessionStats(runs, T0, T0 + 30 * MIN);
assert.equal(st.maps, 3);
assert.equal(st.deaths, 3);
assert.equal(st.secs, 1800);
assert.equal(st.mapsPerHour, 6, '3 mapas em 30 min = 6/h');
assert.equal(st.avgMapSecs, 90, 'média só dos mapas com tempo (120 e 60)');
assert.deepEqual(sessionStats([], T0, T0), { maps: 0, deaths: 0, secs: 0, mapsPerHour: 0, avgMapSecs: 0 }, 'sessão vazia sem divisão por zero');

const lines = [
  { kind: 'Currency', id: 'divine', name: 'Divine', div: 1, qty: 2 },
  { kind: 'Currency', id: 'chaos', name: 'Chaos', div: 0.1, qty: 5 },
  { kind: 'Currency', id: 'x', name: 'X', div: 9, qty: -3 },
];
assert.equal(sumDiv(lines), 2.5, 'quantidade negativa conta como zero');
assert.equal(sumDiv(lines, (l) => (l.id === 'divine' ? 2 : undefined)), 4.5, 'preço ao vivo substitui o salvo');
assert.equal(sumDiv([]), 0);

assert.equal(exPerDivine(0.01), 100);
assert.equal(exPerDivine(undefined), 0);
assert.equal(exPerDivine(0), 0);
// League priced in exalted (Divine = 26.5 ex): 53 ex is 2 div; exalted itself is 1/26.5 div.
assert.equal(toDiv(53, 26.5), 2);
assert.equal(exPerDivine(toDiv(1, 26.5)), 26.5);
// League priced in divine: unchanged.
assert.equal(toDiv(0.5, 1), 0.5);
assert.equal(toDiv(3, 0), 3);

const r = computeResult(10, 2, 10, 4, 7200, 100);
assert.equal(r.spentDiv, 2.4, 'gasto fixo 10 ex x 4 mapas = 0,4 div');
assert.ok(Math.abs(r.profitDiv - 7.6) < 1e-9);
assert.ok(Math.abs(r.profitPerHourDiv - 3.8) < 1e-9);
assert.ok(Math.abs(r.profitPerMapDiv - 1.9) < 1e-9);
const r0 = computeResult(5, 1, 10, 0, 0, 0);
assert.equal(r0.profitDiv, 4, 'sem taxa, gasto fixo é ignorado');
assert.equal(r0.profitPerHourDiv, 0);
assert.equal(r0.profitPerMapDiv, 0);
assert.ok(computeResult(0, 3, 0, 2, 3600, 100).profitDiv < 0, 'prejuízo fica negativo');

assert.equal(fmtDuration(65), '1:05');
assert.equal(fmtDuration(3725), '1:02:05');
assert.equal(fmtDuration(-4), '0:00');

console.log('calculadora de lucro: testes OK');
