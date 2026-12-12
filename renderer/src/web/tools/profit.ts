// Pure maths of the profit calculator (no Angular, so it can be tested with plain node).

export interface RunLike {
  at: number;
  secs: number;
  deaths: number;
}

export interface Line {
  kind: string;
  id: string;
  name: string;
  // Divine price when the line was added; the live price wins when it is loaded.
  div: number;
  qty: number;
}

/** Runs entered inside the session window (end is open while the session is active). */
export function runsInSession<T extends RunLike>(runs: readonly T[], startMs: number, endMs?: number): T[] {
  return runs.filter((r) => r.at >= startMs && (endMs === undefined || r.at <= endMs));
}

export interface SessionStats {
  maps: number;
  deaths: number;
  secs: number;
  mapsPerHour: number;
  avgMapSecs: number;
}

export function sessionStats(runs: readonly RunLike[], startMs: number, endMs: number): SessionStats {
  const inside = runsInSession(runs, startMs, endMs);
  const secs = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const timed = inside.filter((r) => r.secs > 0);
  const mapSecs = timed.reduce((a, r) => a + r.secs, 0);
  return {
    maps: inside.length,
    deaths: inside.reduce((a, r) => a + r.deaths, 0),
    secs,
    mapsPerHour: secs > 0 ? (inside.length * 3600) / secs : 0,
    avgMapSecs: timed.length ? Math.round(mapSecs / timed.length) : 0,
  };
}

/** Total in divine; `price` can override the stored price (live data). */
export function sumDiv(lines: readonly Line[], price?: (l: Line) => number | undefined): number {
  return lines.reduce((a, l) => a + Math.max(0, l.qty) * (price?.(l) ?? l.div), 0);
}

export interface Result {
  gainDiv: number;
  spentDiv: number;
  profitDiv: number;
  profitPerHourDiv: number;
  profitPerMapDiv: number;
}

/**
 * exPerDiv converts the per-map fixed cost (in exalted) to divine; 0 when unknown (the fixed cost is then ignored).
 */
export function computeResult(gainDiv: number, spentLinesDiv: number, perMapEx: number, maps: number, secs: number, exPerDiv: number): Result {
  const fixedDiv = exPerDiv > 0 ? (Math.max(0, perMapEx) * maps) / exPerDiv : 0;
  const spentDiv = spentLinesDiv + fixedDiv;
  const profitDiv = gainDiv - spentDiv;
  return {
    gainDiv,
    spentDiv,
    profitDiv,
    profitPerHourDiv: secs > 0 ? (profitDiv * 3600) / secs : 0,
    profitPerMapDiv: maps > 0 ? profitDiv / maps : 0,
  };
}

/** Exalted per divine from the Currency rows (id 'exalted' price in divine); 0 when missing. */
export function exPerDivine(exaltedDiv: number | undefined): number {
  return exaltedDiv && exaltedDiv > 0 ? 1 / exaltedDiv : 0;
}

/**
 * poe.ninja gives prices in the league's primary currency (divine in some leagues, exalted in others).
 * divineValue is the Divine Orb price in that currency (1 when the primary is divine); 0 keeps the value as is.
 */
export function toDiv(value: number, divineValue: number): number {
  return divineValue > 0 ? value / divineValue : value;
}

export function fmtDuration(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function fmtAmount(n: number, locale = 'en'): string {
  const a = Math.abs(n);
  // Tiny values keep two significant digits so they never show as 0.
  if (a > 0 && a < 0.01) return n.toLocaleString(locale, { maximumSignificantDigits: 2 });
  const r = a >= 100 ? Math.round(n) : a >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
  return r.toLocaleString(locale);
}

// --- Session kept in localStorage (the main window owns it) ---

export const PROFIT_KEY = 'gde.profit.v1';

export interface ActiveSession {
  startedAt: number;
  name: string;
  gains: Line[];
  spends: Line[];
  // Optional fixed cost per map, in exalted.
  perMapEx: number;
}

/** Active session from the stored JSON; null when missing or damaged. */
export function activeFromStore(raw: string | null): ActiveSession | null {
  try {
    const a = (JSON.parse(raw ?? 'null') as { active?: Partial<ActiveSession> | null } | null)?.active;
    if (!a || typeof a.startedAt !== 'number') return null;
    return {
      startedAt: a.startedAt,
      name: typeof a.name === 'string' ? a.name : '',
      gains: Array.isArray(a.gains) ? a.gains : [],
      spends: Array.isArray(a.spends) ? a.spends : [],
      perMapEx: Number(a.perMapEx) || 0,
    };
  } catch {
    return null;
  }
}

export interface HudSummary {
  secs: number;
  maps: number;
  mapsPerHour: number;
  profitDiv: number;
  profitPerHourDiv: number;
}

/** What the in-game mini HUD shows; `price` gives the live price when known (else the stored one). */
export function hudSummary(a: ActiveSession, runs: readonly RunLike[], nowMs: number, exPerDiv: number, price?: (l: Line) => number | undefined): HudSummary {
  const st = sessionStats(runs, a.startedAt, nowMs);
  const res = computeResult(sumDiv(a.gains, price), sumDiv(a.spends, price), a.perMapEx, st.maps, st.secs, exPerDiv);
  return { secs: st.secs, maps: st.maps, mapsPerHour: st.mapsPerHour, profitDiv: res.profitDiv, profitPerHourDiv: res.profitPerHourDiv };
}

// --- Drop from a copied item ---

export interface Drop {
  name: string;
  qty: number;
}

const SEPARATOR = /^-{8,}$/;
const STACK = /^(?:Stack Size|Tamanho da Pilha):\s*([\d.,\s]+)\/\s*[\d.,\s]+$/i;
// Rare and magic names are rolled: they never match a poe.ninja line.
const ROLLED = /^(?:Rare|Magic|Rar[oa]|M[aá]gic[oa])$/i;

/** Name and stack size of an item copied in the game (English or Portuguese client); null when it is not an item. */
export function parseDrop(text: string): Drop | null {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim());
  let cls = '';
  let rarity = '';
  let name = '';
  let qty = 0;
  let head = true;
  for (const line of lines) {
    if (!line) continue;
    if (SEPARATOR.test(line)) {
      head = false;
      continue;
    }
    if (head) {
      let m = /^(?:Item Class|Classe do Item):\s*(.+)$/.exec(line);
      if (m) {
        cls = m[1];
        continue;
      }
      m = /^(?:Rarity|Raridade):\s*(.+)$/.exec(line);
      if (m) {
        rarity = m[1];
        continue;
      }
      if (!name) name = line;
      continue;
    }
    const s = STACK.exec(line);
    if (s && !qty) qty = Number(s[1].replace(/[^\d]/g, '')) || 0;
  }
  if (!cls || !name || ROLLED.test(rarity)) return null;
  return { name, qty: Math.max(1, qty) };
}

/**
 * Line priced on poe.ninja with the copied name; `names` gives every name a line may show
 * (English and the game's language). Lines with no price are skipped.
 */
export function matchDrop<R extends { name: string; noPrice?: boolean }>(drop: Drop, rows: readonly R[], names: (r: R) => readonly string[] = (r) => [r.name]): R | null {
  const want = drop.name.trim().toLowerCase();
  if (!want) return null;
  return rows.find((r) => !r.noPrice && names(r).some((n) => n.trim().toLowerCase() === want)) ?? null;
}
