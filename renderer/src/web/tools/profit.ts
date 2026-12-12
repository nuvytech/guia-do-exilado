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
