import { Injectable, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { MIN_SIMILAR, PRICE_SAMPLE, SimilarProp, WaystonePrice, WaystonePriceKey, propList, summarizePrices, waystonePriceKey, waystonePriceQuery } from './waystone-price';
import { WaystoneTradeService } from './waystone-trade.service';

export type WaystonePriceReply = { ok: true; price: WaystonePrice | null } | { ok: false; error: string };

// Prices move slowly; the site limits searches, so the same waystone is not searched again for a while.
const TTL_MS = 10 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class WaystonePriceService {
  private cfg = inject(ConfigService);
  private site = inject(WaystoneTradeService);
  private cache = new Map<string, { at: number; reply: Promise<WaystonePriceReply> }>();

  enabled(): boolean {
    return this.cfg.config().price.enabled;
  }

  async get(k: WaystonePriceKey): Promise<WaystonePriceReply> {
    // The league comes from the same place the Maps trade search uses.
    const err = await this.site.load();
    // Without the site's list and with no league saved, the guess would be Standard: a price from another league.
    if (err && !this.site.leagues().length && !this.cfg.config().price.league) return { ok: false, error: err };
    const league = this.site.league();
    const status = this.cfg.config().price.listing;
    const key = waystonePriceKey(league, k, status);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.reply;
    const reply = this.ask(league, k, status);
    this.cache.set(key, { at: Date.now(), reply });
    // A failure is not kept: the next look asks again.
    void reply.then((r) => {
      if (!r.ok && this.cache.get(key)?.reply === reply) this.cache.delete(key);
    });
    return reply;
  }

  // Waystones about as good as this one first; too few of them and the price is the tier's.
  private async ask(league: string, k: WaystonePriceKey, status: string): Promise<WaystonePriceReply> {
    const listing = status as Parameters<typeof waystonePriceQuery>[1];
    const similar = propList(k.props);
    if (similar.length) {
      const s = await bridge.price.search(league, waystonePriceQuery(k, listing));
      if (!s.ok) return { ok: false, error: s.error };
      if (s.data.result.length >= MIN_SIMILAR) return this.prices(s.data, similar);
    }
    const s = await bridge.price.search(league, waystonePriceQuery({ ...k, props: undefined }, listing));
    if (!s.ok) return { ok: false, error: s.error };
    return this.prices(s.data, []);
  }

  private async prices(s: { id: string; result: string[]; total: number }, similar: SimilarProp[]): Promise<WaystonePriceReply> {
    const ids = s.result.slice(0, PRICE_SAMPLE);
    if (!ids.length) return { ok: true, price: null };
    const f = await bridge.price.fetch(ids, s.id);
    if (!f.ok) return { ok: false, error: f.error };
    const prices = (f.data as ({ listing?: { price?: { amount: number; currency: string } } } | null)[]).map((r) => r?.listing?.price);
    return { ok: true, price: summarizePrices(prices, s.total, similar) };
  }
}
