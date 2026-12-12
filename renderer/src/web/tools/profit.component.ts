import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DataService } from '../background/data.service';
import { EconomyState, KINDS, Row } from '../economy/economy.state';
import { I18n, TPipe } from '../i18n/i18n';
import { MapTrackerService } from '../map-check/map-tracker.service';
import { IconComponent } from '../ui/icon.component';
import { ActiveSession as Active, Line, PROFIT_KEY, computeResult, exPerDivine, fmtDuration, matchDrop, runsInSession, sessionStats, sumDiv, toDiv } from './profit';
import { ProfitHudService } from './profit-hud.service';

interface Saved {
  id: string;
  name: string;
  startedAt: number;
  secs: number;
  maps: number;
  deaths: number;
  gainDiv: number;
  spentDiv: number;
  profitDiv: number;
  // Exalted per divine when the session ended, to show the history in exalted too.
  exPerDiv: number;
}

interface Store {
  active: Active | null;
  history: Saved[];
}

type Side = 'gains' | 'spends';

const KEY = PROFIT_KEY;
const MAX_HISTORY = 50;
const MAX_FOUND = 8;

// Only from Client.txt (via the map tracker), what the player types and the items the player copies (offered, never added alone);
// reads neither the screen nor the game.
@Component({
  selector: 'app-profit',
  imports: [TPipe, FormsModule, IconComponent],
  providers: [EconomyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './profit.component.html',
  styleUrl: './profit.component.scss',
})
export class ProfitComponent implements OnInit {
  private i18n = inject(I18n);
  private game = inject(DataService);
  private tracker = inject(MapTrackerService);
  protected readonly eco = inject(EconomyState);
  protected readonly hud = inject(ProfitHudService);

  private readonly store = signal<Store>(this.load());
  protected readonly active = computed(() => this.store().active);
  protected readonly history = computed(() => this.store().history);
  private readonly now = signal(Date.now());

  protected readonly sides: readonly { id: Side; title: string; hint: string }[] = [
    { id: 'gains', title: 'profit.gains', hint: 'profit.gains.hint' },
    { id: 'spends', title: 'profit.spends', hint: 'profit.spends.hint' },
  ];
  protected readonly query = signal<Record<Side, string>>({ gains: '', spends: '' });

  protected readonly stats = computed(() => {
    const a = this.active();
    return a ? sessionStats(this.tracker.runs(), a.startedAt, this.now()) : null;
  });

  // Exalted per divine (0 while prices are not loaded).
  // poe.ninja prices come in the league's primary currency (divine or exalted): the Divine Orb row is the unit.
  private readonly divUnit = computed(() => this.eco.currencyRows().find((r) => r.id === 'divine')?.div ?? 0);
  protected inDiv(value: number): number {
    return toDiv(value, this.divUnit());
  }
  protected readonly exPerDiv = computed(() => {
    const ex = this.eco.currencyRows().find((r) => r.id === 'exalted')?.div;
    return exPerDivine(ex === undefined ? undefined : this.inDiv(ex));
  });

  protected readonly result = computed(() => {
    const a = this.active();
    const s = this.stats();
    if (!a || !s) return null;
    return computeResult(sumDiv(a.gains, this.priceOf), sumDiv(a.spends, this.priceOf), a.perMapEx, s.maps, s.secs, this.exPerDiv());
  });

  protected readonly found = computed<Record<Side, Row[]>>(() => {
    const q = this.query();
    const all = Object.values(this.eco.data()).flat();
    const pick = (text: string): Row[] => {
      const t = text.trim().toLowerCase();
      if (!t) return [];
      return all.filter((r) => !r.noPrice && (r.name.toLowerCase().includes(t) || this.eco.nm(r.name).toLowerCase().includes(t))).slice(0, MAX_FOUND);
    };
    return { gains: pick(q.gains), spends: pick(q.spends) };
  });

  // Item copied in the game with a poe.ninja price: asked before adding (never added alone).
  protected readonly dropOffer = computed<{ row: Row; qty: number } | null>(() => {
    const d = this.hud.pendingDrop();
    if (!d || !this.active()) return null;
    const row = matchDrop(d, Object.values(this.eco.data()).flat(), (r) => [r.name, this.eco.nm(r.name)]);
    return row ? { row, qty: d.qty } : null;
  });

  constructor() {
    effect(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(this.store()));
      } catch {
        /* no space left: carries on without saving */
      }
      this.hud.changed();
    });
    // The mini HUD uses the live prices while this tab is open, and keeps the last ex rate after.
    effect(() => this.hud.setExPerDiv(this.exPerDiv()));
    this.hud.setLivePrice(this.priceOf);
    const timer = setInterval(() => {
      if (this.active()) this.now.set(Date.now());
    }, 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.hud.setLivePrice(null);
    });
  }

  protected toggleHud(): void {
    this.hud.setOn(!this.hud.on());
  }

  protected addDrop(): void {
    const o = this.dropOffer();
    if (!o) return;
    this.patch((a) => {
      const i = a.gains.findIndex((l) => l.kind === o.row.kind && l.id === o.row.id);
      const gains = i >= 0 ? a.gains.map((l, j) => (j === i ? { ...l, qty: l.qty + o.qty } : l)) : [...a.gains, { kind: o.row.kind, id: o.row.id, name: o.row.name, div: this.inDiv(o.row.div), qty: o.qty }];
      return { ...a, gains };
    });
    this.hud.pendingDrop.set(null);
  }

  protected ignoreDrop(): void {
    this.hud.pendingDrop.set(null);
  }

  ngOnInit(): void {
    void this.eco.start().then(() => Promise.all(KINDS.map((k) => this.eco.loadKind(k.id).catch(() => undefined))));
  }

  // Live price when the category is loaded, otherwise the one saved with the line.
  private readonly priceOf = (l: Line): number | undefined => {
    const r = this.eco.data()[l.kind]?.find((x) => x.id === l.id);
    return r ? this.inDiv(r.div) : undefined;
  };

  private load(): Store {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Store> | null;
      return { active: raw?.active ?? null, history: Array.isArray(raw?.history) ? raw.history : [] };
    } catch {
      return { active: null, history: [] };
    }
  }

  private patch(f: (a: Active) => Active): void {
    this.store.update((s) => (s.active ? { ...s, active: f(s.active) } : s));
  }

  protected draftName = '';

  protected start(): void {
    const startedAt = Date.now();
    this.now.set(startedAt);
    this.store.update((s) => ({ ...s, active: { startedAt, name: this.draftName.trim(), gains: [], spends: [], perMapEx: 0 } }));
    this.draftName = '';
  }

  protected end(): void {
    const a = this.active();
    const res = this.result();
    const st = this.stats();
    if (!a || !res || !st) return;
    const saved: Saved = {
      id: String(a.startedAt),
      name: a.name,
      startedAt: a.startedAt,
      secs: st.secs,
      maps: st.maps,
      deaths: st.deaths,
      gainDiv: res.gainDiv,
      spentDiv: res.spentDiv,
      profitDiv: res.profitDiv,
      exPerDiv: this.exPerDiv(),
    };
    this.store.update((s) => ({ active: null, history: [saved, ...s.history].slice(0, MAX_HISTORY) }));
  }

  protected discard(): void {
    this.store.update((s) => ({ ...s, active: null }));
  }

  protected removeSaved(id: string): void {
    this.store.update((s) => ({ ...s, history: s.history.filter((h) => h.id !== id) }));
  }

  protected setName(name: string): void {
    this.patch((a) => ({ ...a, name }));
  }

  protected setPerMap(v: number | string): void {
    this.patch((a) => ({ ...a, perMapEx: Math.max(0, +v || 0) }));
  }

  protected setQuery(side: Side, v: string): void {
    this.query.update((q) => ({ ...q, [side]: v }));
  }

  protected add(side: Side, r: Row): void {
    this.patch((a) => {
      const list = a[side];
      const i = list.findIndex((l) => l.kind === r.kind && l.id === r.id);
      const next = i >= 0 ? list.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l)) : [...list, { kind: r.kind, id: r.id, name: r.name, div: this.inDiv(r.div), qty: 1 }];
      return { ...a, [side]: next };
    });
    this.setQuery(side, '');
  }

  protected setQty(side: Side, l: Line, v: number | string): void {
    const qty = Math.max(0, Math.floor(+v || 0));
    this.patch((a) => ({ ...a, [side]: a[side].map((x) => (x === l ? { ...x, qty } : x)) }));
  }

  protected remove(side: Side, l: Line): void {
    this.patch((a) => ({ ...a, [side]: a[side].filter((x) => x !== l) }));
  }

  protected lines(side: Side): Line[] {
    return this.active()?.[side] ?? [];
  }

  protected total(side: Side): number {
    return sumDiv(this.lines(side), this.priceOf);
  }

  protected iconOf(l: Line): string {
    return this.eco.data()[l.kind]?.find((r) => r.id === l.id)?.icon ?? '';
  }

  protected nm(name: string): string {
    return this.game.gameName(name);
  }

  protected dur(secs: number): string {
    return fmtDuration(secs);
  }

  // "1.2 div · 120 ex"
  protected money(div: number, exPerDiv = this.exPerDiv()): string {
    const d = `${this.eco.fmt(div)} div`;
    return exPerDiv > 0 ? `${d} · ${this.eco.fmt(div * exPerDiv)} ex` : d;
  }

  protected date(ms: number): string {
    return new Date(ms).toLocaleString(this.i18n.locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  protected perHour(h: Saved): number {
    return h.secs > 0 ? (h.profitDiv * 3600) / h.secs : 0;
  }

  protected inSession(): number {
    const a = this.active();
    return a ? runsInSession(this.tracker.runs(), a.startedAt).length : 0;
  }

  protected trackById(_: number, h: Saved): string {
    return h.id;
  }
}
