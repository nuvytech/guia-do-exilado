// Tests: npm run test:waystone-price.
import { buildWaystoneTradeQuery } from './waystone-trade';
import type { WaystoneRarity } from './waystone-trade';

type ListingStatus = 'securable' | 'available' | 'online' | 'any';

// Waystone properties the site can filter by (Item Quantity has no filter).
export type SimilarProp = 'itemRarity' | 'packSize' | 'dropChance' | 'monsterRarity' | 'effectiveness';
export type SimilarProps = Partial<Record<SimilarProp, number>>;

export interface WaystonePriceKey {
  tier: number;
  rarity: WaystoneRarity;
  corrupted: boolean;
  // Minimums: only waystones about as good as this one. Empty = tier only.
  props?: SimilarProps;
}

export interface WaystonePrice {
  // Currency id of the site ("exalted", "chaos"…), the one most of the cheapest listings use.
  currency: string;
  low: number;
  median: number;
  // Listings priced in that currency (out of the cheapest fetched).
  count: number;
  // Everything for sale that matched the search.
  total: number;
  // Properties the search required (empty = same tier only).
  similar: SimilarProp[];
}

// The cheapest ones are enough to say how much it goes for.
export const PRICE_SAMPLE = 10;
// Fewer similar ones than this and the price falls back to the tier only.
export const MIN_SIMILAR = 3;
// "About as good": at least this share of each property of the waystone in hand.
export const SIMILAR_SHARE = 0.8;

const PROP_OF: Record<string, SimilarProp> = {
  'Item Rarity': 'itemRarity',
  'Pack Size': 'packSize',
  'Monster Pack Size': 'packSize',
  'Waystone Drop Chance': 'dropChance',
  'Monster Rarity': 'monsterRarity',
  'Monster Effectiveness': 'effectiveness',
};
const PROP_ORDER: SimilarProp[] = ['dropChance', 'itemRarity', 'packSize', 'monsterRarity', 'effectiveness'];

// From the parsed properties ("+25%"): the minimum each one needs on the site.
export function similarProps(summary: { prop: string; value: string }[]): SimilarProps {
  const out: SimilarProps = {};
  for (const s of summary) {
    const key = PROP_OF[s.prop];
    const n = Number((s.value.match(/-?\d+(?:\.\d+)?/) ?? [])[0]);
    if (!key || !Number.isFinite(n) || n <= 0) continue;
    const min = Math.floor(n * SIMILAR_SHARE);
    if (min > 0) out[key] = Math.max(out[key] ?? 0, min);
  }
  return out;
}

export function propList(p: SimilarProps | undefined): SimilarProp[] {
  return PROP_ORDER.filter((k) => (p?.[k] ?? 0) > 0);
}

export function waystoneRarity(rarity: string | undefined): WaystoneRarity {
  const r = (rarity ?? '').toLowerCase();
  return r === 'normal' || r === 'magic' || r === 'rare' ? r : 'any';
}

// Same tier, rarity and corruption as the waystone in hand, cheapest first.
export function waystonePriceQuery(k: WaystonePriceKey, status: ListingStatus = 'securable'): Record<string, unknown> {
  return buildWaystoneTradeQuery({
    tierMin: k.tier,
    tierMax: k.tier,
    rarity: k.rarity,
    corrupted: k.corrupted ? 'yes' : 'no',
    ...k.props,
    status,
  });
}

export function waystonePriceKey(league: string, k: WaystonePriceKey, status: string): string {
  const props = propList(k.props).map((p) => p + '=' + k.props?.[p]);
  return [league, k.tier, k.rarity, k.corrupted ? 'c' : '', status, ...props].join('|');
}

// null when nothing has a price.
export function summarizePrices(prices: ({ amount: number; currency: string } | null | undefined)[], total: number, similar: SimilarProp[] = []): WaystonePrice | null {
  const valid = prices.filter((p): p is { amount: number; currency: string } => !!p && Number.isFinite(p.amount) && p.amount > 0 && !!p.currency);
  if (!valid.length) return null;
  const byCur = new Map<string, number[]>();
  for (const p of valid) byCur.set(p.currency, [...(byCur.get(p.currency) ?? []), p.amount]);
  // Ties go to the currency of the cheapest listing (first one, the search is sorted by price).
  let currency = valid[0].currency;
  for (const [cur, list] of byCur) if (list.length > (byCur.get(currency)?.length ?? 0)) currency = cur;
  const amounts = [...(byCur.get(currency) ?? [])].sort((a, b) => a - b);
  const mid = Math.floor(amounts.length / 2);
  const median = amounts.length % 2 ? amounts[mid] : (amounts[mid - 1] + amounts[mid]) / 2;
  return { currency, low: amounts[0], median, count: amounts.length, total: Math.max(total, valid.length), similar };
}

const SHORT: Record<string, string> = { exalted: 'ex', chaos: 'chaos', divine: 'div' };

export function formatPrice(amount: number, currency: string): string {
  const n = Math.round(amount * 10) / 10;
  return `${Number.isInteger(n) ? n : n.toFixed(1)} ${SHORT[currency] ?? currency}`;
}
