import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal } from '@angular/core';
import type { MapInfo } from '../../parser/map-parser';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { I18n, TPipe } from '../i18n/i18n';
import { skullsOf } from '../map-check/map-info.service';
import { SimilarProp, WaystonePrice, formatPrice, propList, similarProps, waystoneRarity } from '../map-check/waystone-price';
import { WaystonePriceService } from '../map-check/waystone-price.service';
import { IconComponent } from '../ui/icon.component';
import { ItemInfoState } from './item-info.state';
import { ItemMapModsComponent } from './item-map-mods.component';

// The first four found are used.
const STAT_TILES: [prop: string, term: string][] = [
  ['Item Quantity', 'stat.quantity'],
  ['Item Rarity', 'stat.rarity'],
  ['Waystone Drop Chance', 'stat.waystones'],
  ['Monster Effectiveness', 'stat.effect'],
  ['Monster Rarity', 'stat.rares'],
  ['Monster Pack Size', 'stat.pack'],
  ['Pack Size', 'stat.pack'],
];
const MAX_TILES = 4;
const SIMILAR_TERM: Record<SimilarProp, string> = {
  itemRarity: 'stat.rarity',
  packSize: 'stat.pack',
  dropChance: 'stat.waystones',
  monsterRarity: 'stat.rares',
  effectiveness: 'stat.effect',
};
const SKULL_SLOTS = [1, 2, 3];

const STATE_CHIPS: { key: 'corrupted' | 'sanctified'; icon: string }[] = [
  { key: 'corrupted', icon: 'Vaal Orb' },
  { key: 'sanctified', icon: 'Omen of Sanctification' },
];

@Component({
  selector: 'app-item-verdict',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, ItemMapModsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-verdict.component.html',
  styleUrls: ['./shared.scss', './item-verdict.component.scss'],
})
export class ItemVerdictComponent {
  private data = inject(DataService);
  private cfg = inject(ConfigService);
  private icons = inject(IconsService);
  private i18n = inject(I18n);
  private prices = inject(WaystonePriceService);
  protected readonly state = inject(ItemInfoState);
  @Input({ required: true }) mp!: MapInfo;

  protected readonly skullSlots = SKULL_SLOTS;

  // null = not asked (no tier or price check off).
  protected readonly price = signal<WaystonePrice | null | 'loading' | 'none' | { error: string }>(null);
  private asked = 0;

  constructor() {
    void this.icons.load();
    effect(() => {
      const mp = this.state.mapInfo();
      const rarity = waystoneRarity(this.state.item()?.rarity);
      const my = ++this.asked;
      if (!mp?.tier || !this.prices.enabled()) {
        this.price.set(null);
        return;
      }
      this.price.set('loading');
      void this.prices.get({ tier: mp.tier, rarity, corrupted: mp.corrupted, props: similarProps(mp.summary) }).then((r) => {
        if (my !== this.asked) return;
        this.price.set(r.ok ? (r.price ?? 'none') : { error: r.error });
      });
    });
  }

  protected readonly priceView = computed(() => {
    const p = this.price();
    if (p === null) return { kind: 'off' as const };
    if (p === 'loading' || p === 'none') return { kind: p };
    if ('error' in p) return { kind: 'error' as const, error: p.error };
    return {
      kind: 'ok' as const,
      median: formatPrice(p.median, p.currency),
      low: formatPrice(p.low, p.currency),
      total: p.total.toLocaleString(this.i18n.locale()),
      // What the similar ones had to have, in the same words as the tiles above.
      similar: p.similar.map((k) => this.data.term(SIMILAR_TERM[k])).join(' · '),
      // It had properties to compare but too few similar ones were for sale.
      tierOnly: !p.similar.length && propList(similarProps(this.state.mapInfo()?.summary ?? [])).length > 0,
    };
  });

  protected wayName(): string {
    return this.data.gameName('Waystone', 'items');
  }

  protected readonly chips = computed(() => {
    const mp = this.state.mapInfo();
    if (!mp) return [];
    return STATE_CHIPS.filter((c) => mp[c.key]).map((c) => ({
      key: c.key,
      src: this.icons.get(c.icon),
      label: this.data.term(c.key, true),
    }));
  });

  protected readonly stats = computed(() => {
    const mp = this.state.mapInfo();
    if (!mp) return [];
    const seen = new Set<string>();
    const out: { label: string; value: string; ok?: boolean }[] = [];
    for (const [prop, term] of STAT_TILES) {
      const s = mp.summary.find((x) => x.prop === prop);
      if (!s || seen.has(term) || out.length >= MAX_TILES) continue;
      seen.add(term);
      out.push({ label: this.data.term(term), value: s.value, ok: s.ok });
    }
    return out;
  });

  protected skulls(rank: number): number {
    return skullsOf(rank);
  }

  protected stars(n: number): string {
    return '★'.repeat(Math.max(0, Math.min(3, n)));
  }

  protected readonly profiles = computed(() => {
    const mi = this.cfg.config().mapInfo;
    // The default risk profile is stored as 'Padrão'.
    const risk = mi.profile || 'Padrão';
    return { risk: risk === 'Padrão' ? this.i18n.t('map.profile.default') : risk, farm: mi.farmProfile || 'Currency' };
  });
}
