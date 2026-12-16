// Tests: npm run test:waystone-price.
import { buildWaystoneTradeQuery } from './waystone-trade';
import type { WaystoneRarity } from './waystone-trade';

type ListingStatus = 'securable' | 'available' | 'online' | 'any';

export interface WaystonePriceKey {
  tier: number;
  rarity: WaystoneRarity;
  corrupted: boolean;
}

export interface WaystonePrice {
  // Currency id of the site ("exalted", "chaos"…), the one most of the cheapest listings use.
  currency: string;
  low: number;
  median: number;
  // Listings priced in that currency (out of the cheapest fetched).
  count: number;
  // Everything for sale with the same tier, rarity and corruption.
  total: number;
}

// The cheapest ones are enough to say how much it goes for.
export const PRICE_SAMPLE = 10;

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
    status,
  });
}

export function waystonePriceKey(league: string, k: WaystonePriceKey, status: string): string {
  return [league, k.tier, k.rarity, k.corrupted ? 'c' : '', status].join('|');
}

// null when nothing has a price.
export function summarizePrices(prices: ({ amount: number; currency: string } | null | undefined)[], total: number): WaystonePrice | null {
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
  return { currency, low: amounts[0], median, count: amounts.length, total: Math.max(total, valid.length) };
}

const SHORT: Record<string, string> = { exalted: 'ex', chaos: 'chaos', divine: 'div' };

export function formatPrice(amount: number, currency: string): string {
  const n = Math.round(amount * 10) / 10;
  return `${Number.isInteger(n) ? n : n.toFixed(1)} ${SHORT[currency] ?? currency}`;
}
