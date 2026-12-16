// Usage: npm run test:waystone-price
import path from 'node:path';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { formatPrice, propList, similarProps, summarizePrices, waystonePriceKey, waystonePriceQuery, waystoneRarity } = await import('../renderer/src/web/map-check/waystone-price.ts');

let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const ex = (amount) => ({ amount, currency: 'exalted' });

test('busca: mesmo tier, raridade e corrupção, do mais barato', () => {
  const q = waystonePriceQuery({ tier: 5, rarity: 'rare', corrupted: false });
  assert.deepEqual(q.sort, { price: 'asc' });
  assert.deepEqual(q.query.filters.map_filters.filters.map_tier, { min: 5, max: 5 });
  assert.deepEqual(q.query.filters.type_filters.filters.rarity, { option: 'rare' });
  assert.deepEqual(q.query.filters.misc_filters.filters.corrupted, { option: 'false' });
  assert.equal(q.query.status.option, 'securable');
});

test('busca: tier 1 fica só com o máximo (o site não tem tier abaixo de 1)', () => {
  const q = waystonePriceQuery({ tier: 1, rarity: 'magic', corrupted: true }, 'online');
  assert.deepEqual(q.query.filters.map_filters.filters.map_tier, { max: 1 });
  assert.deepEqual(q.query.filters.misc_filters.filters.corrupted, { option: 'true' });
  assert.equal(q.query.status.option, 'online');
});

test('busca: raridade desconhecida não filtra', () => {
  const q = waystonePriceQuery({ tier: 3, rarity: waystoneRarity('Unique'), corrupted: false });
  assert.equal(q.query.filters.type_filters.filters.rarity, undefined);
  assert.equal(waystoneRarity('Rare'), 'rare');
  assert.equal(waystoneRarity(undefined), 'any');
});

test('chave do cache separa liga, tier, raridade, corrupção e status', () => {
  const a = waystonePriceKey('Liga', { tier: 1, rarity: 'rare', corrupted: false }, 'securable');
  assert.notEqual(a, waystonePriceKey('Liga', { tier: 1, rarity: 'rare', corrupted: true }, 'securable'));
  assert.notEqual(a, waystonePriceKey('Liga', { tier: 2, rarity: 'rare', corrupted: false }, 'securable'));
  assert.notEqual(a, waystonePriceKey('Outra', { tier: 1, rarity: 'rare', corrupted: false }, 'securable'));
  assert.notEqual(a, waystonePriceKey('Liga', { tier: 1, rarity: 'rare', corrupted: false }, 'online'));
});

test('resumo: menor e mediana na moeda mais usada', () => {
  const r = summarizePrices([ex(1), ex(1), ex(2), ex(2), ex(2), { amount: 1, currency: 'chaos' }], 3096);
  assert.deepEqual(r, { currency: 'exalted', low: 1, median: 2, count: 5, total: 3096, similar: [] });
});

test('resumo: mediana de quantidade par é a média dos dois do meio', () => {
  assert.equal(summarizePrices([ex(1), ex(2), ex(3), ex(5)], 4).median, 2.5);
});

test('resumo: empate fica com a moeda do mais barato', () => {
  const r = summarizePrices([{ amount: 1, currency: 'chaos' }, ex(3)], 2);
  assert.equal(r.currency, 'chaos');
});

test('resumo: sem preço válido = null; total nunca menor que o que veio', () => {
  assert.equal(summarizePrices([null, undefined, { amount: 0, currency: 'exalted' }], 10), null);
  assert.equal(summarizePrices([], 0), null);
  assert.equal(summarizePrices([ex(1), ex(1)], 0).total, 2);
});

test('parecidas: 80% de cada propriedade, arredondado para baixo', () => {
  const p = similarProps([
    { prop: 'Item Rarity', value: '+12%' },
    { prop: 'Monster Effectiveness', value: '+13%' },
    { prop: 'Waystone Drop Chance', value: '+25%' },
    { prop: 'Revives Available', value: '4' },
    { prop: 'Item Quantity', value: '+30%' },
  ]);
  assert.deepEqual(p, { itemRarity: 9, effectiveness: 10, dropChance: 20 });
  assert.deepEqual(propList(p), ['dropChance', 'itemRarity', 'effectiveness']);
});

test('parecidas: valor pequeno que vira 0 fica de fora; pack size com os dois nomes', () => {
  assert.deepEqual(similarProps([{ prop: 'Pack Size', value: '+1%' }]), {});
  assert.deepEqual(similarProps([{ prop: 'Monster Pack Size', value: '+18%' }]), { packSize: 14 });
  assert.deepEqual(similarProps([{ prop: 'Item Rarity', value: '' }]), {});
});

test('busca de parecidas leva os mínimos ao site', () => {
  const q = waystonePriceQuery({ tier: 1, rarity: 'rare', corrupted: false, props: { itemRarity: 9, dropChance: 20, effectiveness: 10 } });
  const mf = q.query.filters.map_filters.filters;
  assert.deepEqual(mf.map_iir, { min: 9 });
  assert.deepEqual(mf.map_bonus, { min: 20 });
  assert.deepEqual(mf.map_magic_monsters, { min: 10 });
  assert.deepEqual(mf.map_tier, { max: 1 });
});

test('chave do cache muda com os mínimos', () => {
  const k = { tier: 1, rarity: 'rare', corrupted: false };
  assert.notEqual(waystonePriceKey('L', k, 's'), waystonePriceKey('L', { ...k, props: { dropChance: 20 } }, 's'));
  assert.equal(waystonePriceKey('L', k, 's'), waystonePriceKey('L', { ...k, props: {} }, 's'));
});

test('formato curto da moeda', () => {
  assert.equal(formatPrice(1, 'exalted'), '1 ex');
  assert.equal(formatPrice(2.5, 'chaos'), '2.5 chaos');
  assert.equal(formatPrice(0.333, 'divine'), '0.3 div');
  assert.equal(formatPrice(4, 'annul'), '4 annul');
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `OK: ${checked} testes.`);
process.exit(errors ? 1 : 0);
