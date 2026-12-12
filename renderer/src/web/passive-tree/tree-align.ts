// Lining the drawing up with the game's tree without reading the screen. Pure (scripts/test-tree-geometry.mjs).
// The view is the one tree-overlay uses: pos = class start offset from the game window centre in DIP, scale 1 = GAME_TREE.unitPerHeight.
import { nodePosition, type GeoNode, type GeoTree, type Point } from './tree-geometry';

// The only guesses about how the game draws its tree; nothing here was measured on the game. Change them here, nowhere else.
export const GAME_TREE = {
  // DIP per tree unit at the game's default zoom, per DIP of game window height (the game scales its UI by height,
  // so the same fraction holds at any resolution and Windows DPI). 1/10000 is the overlay's old fixed scale.
  unitPerHeight: 1 / 10000,
  // Where the game puts the class start when it opens the tree, from the window centre, as a fraction of the width/height.
  centerX: 0,
  centerY: 0,
} as const;

// Game window inside, in DIP.
export interface GameSize {
  w: number;
  h: number;
}

export interface AlignView {
  pos: Point;
  scale: number;
}

// A tree point (tree units) and where the player clicked it (DIP from the game window centre).
export interface AlignPair {
  tree: Point;
  screen: Point;
}

// The alignment is saved per game window size.
export function sizeKey(game: GameSize): string {
  return `${Math.round(game.w)}x${Math.round(game.h)}`;
}

// DIP per tree unit.
export function unitDip(game: GameSize, scale: number): number {
  return game.h * GAME_TREE.unitPerHeight * scale;
}

// Without a saved alignment: the game opens the tree on the class start at its default zoom.
export function autoView(game: GameSize): AlignView {
  return {
    pos: { x: Math.round(GAME_TREE.centerX * game.w), y: Math.round(GAME_TREE.centerY * game.h) },
    scale: 1,
  };
}

// DIP from the game window centre of tree point p, with the class start at `origin`.
export function toScreen(view: AlignView, game: GameSize, origin: Point, p: Point): Point {
  const k = unitDip(game, view.scale);
  return { x: view.pos.x + (p.x - origin.x) * k, y: view.pos.y + (p.y - origin.y) * k };
}

// screen = s·tree + t (same scale on both axes, no turn), least squares over the two pairs. null = points too close.
export function solveTwoPoints(a: AlignPair, b: AlignPair): { s: number; t: Point } | null {
  const tx = b.tree.x - a.tree.x;
  const ty = b.tree.y - a.tree.y;
  const len2 = tx * tx + ty * ty;
  if (!(len2 > 1e-9)) return null;
  const sx = b.screen.x - a.screen.x;
  const sy = b.screen.y - a.screen.y;
  const s = (sx * tx + sy * ty) / len2;
  if (!(s > 0) || !Number.isFinite(s)) return null;
  const t = {
    x: (a.screen.x + b.screen.x - s * (a.tree.x + b.tree.x)) / 2,
    y: (a.screen.y + b.screen.y - s * (a.tree.y + b.tree.y)) / 2,
  };
  return { s, t };
}

// The two clicks as the overlay's view; null = clicks too close, upside down or a scale outside [min, max].
export function viewFromPairs(
  game: GameSize,
  origin: Point,
  a: AlignPair,
  b: AlignPair,
  min: number,
  max: number,
): AlignView | null {
  const fit = solveTwoPoints(a, b);
  if (!fit || !(game.h > 0)) return null;
  const scale = fit.s / unitDip(game, 1);
  if (scale < min || scale > max) return null;
  // The clicks must also be some way apart on screen: two clicks a few pixels apart give a wild scale.
  if (Math.hypot(b.screen.x - a.screen.x, b.screen.y - a.screen.y) < game.h * 0.05) return null;
  const pos = { x: fit.s * origin.x + fit.t.x, y: fit.s * origin.y + fit.t.y };
  return {
    pos: { x: Math.round(pos.x * 10) / 10, y: Math.round(pos.y * 10) / 10 },
    scale: Math.round(scale * 10000) / 10000,
  };
}

type NamedNode = GeoNode & { name?: string };

function referenceCandidate(n: NamedNode): boolean {
  return (
    !!n.notable &&
    !!n.name &&
    !n.ascendancy &&
    !n.onlyImage &&
    !n.classesStart?.length &&
    n.group != null
  );
}

// Fraction of the half width/height the reference must sit inside (off the edges and the toolbar).
const REF_BOX_X = 0.8;
const REF_BOX_Y_TOP = 0.6;
const REF_BOX_Y_BOTTOM = 0.8;
// Wanted distance when no notable is on screen, as a fraction of the window height.
const REF_FALLBACK = 0.3;

// The notable for the second click: the farthest from the class start that the current view still puts on screen.
export function pickReference(
  tree: GeoTree & { nodes: Readonly<Record<string, NamedNode>> },
  origin: Point,
  view: AlignView,
  game: GameSize,
): number | null {
  let best: number | null = null;
  let bestD = -1;
  let near: number | null = null;
  let nearD = Infinity;
  const k = unitDip(game, view.scale);
  const want = (game.h * REF_FALLBACK) / (k || 1);
  for (const n of Object.values(tree.nodes)) {
    if (!referenceCandidate(n)) continue;
    const p = nodePosition(tree, n);
    if (!p) continue;
    const q = toScreen(view, game, origin, p);
    const inside =
      Math.abs(q.x) <= (game.w / 2) * REF_BOX_X &&
      q.y >= (-game.h / 2) * REF_BOX_Y_TOP &&
      q.y <= (game.h / 2) * REF_BOX_Y_BOTTOM;
    const d = Math.hypot(q.x - view.pos.x, q.y - view.pos.y);
    if (inside && (d > bestD || (d === bestD && best != null && n.id < best)))
      [best, bestD] = [n.id, d];
    const off = Math.abs(Math.hypot(p.x - origin.x, p.y - origin.y) - want);
    if (off < nearD || (off === nearD && near != null && n.id < near)) [near, nearD] = [n.id, off];
  }
  return best ?? near;
}
