import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import type { WidgetProfit } from '../background/models';
import { I18n } from '../i18n/i18n';
import { MapTrackerService } from '../map-check/map-tracker.service';
import { ActiveSession, Drop, Line, PROFIT_KEY, activeFromStore, fmtAmount, fmtDuration, hudSummary, parseDrop } from './profit';

const HUD_KEY = 'gde.profit.hud.v1';

interface HudPrefs {
  on: boolean;
  // Last exalted-per-divine rate the Profit tab saw (the HUD keeps showing ex with the tab closed).
  exPerDiv: number;
}

/**
 * Main window only (injected by the widget sync): runs the profit session's mini HUD and the drops offered by item copies.
 * The session itself stays with the Profit tab (localStorage); this re-reads it when the tab says it changed.
 */
@Injectable({ providedIn: 'root' })
export class ProfitHudService {
  private i18n = inject(I18n);
  private tracker = inject(MapTrackerService);

  private readonly rev = signal(0);
  readonly active = computed<ActiveSession | null>(() => {
    this.rev();
    try {
      return activeFromStore(localStorage.getItem(PROFIT_KEY));
    } catch {
      return null;
    }
  });

  private readonly prefs = signal<HudPrefs>(this.loadPrefs());
  readonly on = computed(() => this.prefs().on);

  // Live prices while the Profit tab is open (it has the poe.ninja data); the stored ones otherwise.
  private readonly livePrice = signal<((l: Line) => number | undefined) | null>(null);

  /** Last item copied during the session, waiting for the player to add or ignore it. */
  readonly pendingDrop = signal<(Drop & { at: number }) | null>(null);

  private readonly now = signal(Date.now());

  readonly widget = computed<WidgetProfit | null>(() => {
    const a = this.active();
    if (!a || !this.on()) return null;
    const exPerDiv = this.prefs().exPerDiv;
    const s = hudSummary(a, this.tracker.runs(), this.now(), exPerDiv, this.livePrice() ?? undefined);
    const loc = this.i18n.locale();
    const money = (div: number): string => {
      const d = `${fmtAmount(div, loc)} div`;
      return exPerDiv > 0 ? `${d} · ${fmtAmount(div * exPerDiv, loc)} ex` : d;
    };
    return {
      name: a.name,
      time: fmtDuration(s.secs),
      maps: s.maps,
      mapsHour: fmtAmount(s.mapsPerHour, loc),
      profit: money(s.profitDiv),
      perHour: money(s.profitPerHourDiv),
      neg: s.profitDiv < 0,
    };
  });

  constructor() {
    effect(() => {
      try {
        localStorage.setItem(HUD_KEY, JSON.stringify(this.prefs()));
      } catch {
        /* no space left: the HUD just starts off next time */
      }
    });
    // Item copies only reach this window while a session is active.
    effect(() => bridge.profit.watch(!!this.active()));
    effect(() => {
      if (!this.active()) this.pendingDrop.set(null);
    });
    bridge.profit.onDrop((text) => {
      if (!this.active()) return;
      const d = parseDrop(text);
      if (d) this.pendingDrop.set({ ...d, at: Date.now() });
    });
    // The clock only ticks while the HUD shows.
    setInterval(() => {
      if (this.on() && this.active()) this.now.set(Date.now());
    }, 1000);
  }

  /** The Profit tab saved the session. */
  changed(): void {
    this.rev.update((n) => n + 1);
    this.now.set(Date.now());
  }

  setOn(on: boolean): void {
    this.prefs.update((p) => ({ ...p, on }));
    this.now.set(Date.now());
  }

  setExPerDiv(exPerDiv: number): void {
    if (exPerDiv > 0 && exPerDiv !== this.prefs().exPerDiv) this.prefs.update((p) => ({ ...p, exPerDiv }));
  }

  setLivePrice(price: ((l: Line) => number | undefined) | null): void {
    this.livePrice.set(price);
  }

  private loadPrefs(): HudPrefs {
    try {
      const raw = JSON.parse(localStorage.getItem(HUD_KEY) ?? 'null') as Partial<HudPrefs> | null;
      return { on: raw?.on === true, exPerDiv: Number(raw?.exPerDiv) > 0 ? Number(raw?.exPerDiv) : 0 };
    } catch {
      return { on: false, exPerDiv: 0 };
    }
  }
}
