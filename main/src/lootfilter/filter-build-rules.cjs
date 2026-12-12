'use strict';
// Build rules: the weapon and armour bases and the gems of the followed build, added to tiers the online filter already has.
// They are ordinary "add-base" changes, so the Filtro tab lists them and each one can be undone there.
const MAX_BASES = 60;
const MAX_GEMS = 60;
const GEAR_SLOTS = new Set(['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots']);
const RARITIES = ['Normal', 'Magic', 'Rare'];
// Conditions a highlight tier may have: any other one (item level, area level, sockets...) would show only some drops.
const PLAIN_KEYS = new Set(['BaseType', 'Rarity', 'Class']);

const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/** Gear bases and gem names of every stage the player follows (skipped stages left out). Uniques keep their own filter tiers. */
function buildPicks(build) {
  const bases = new Set();
  const gems = new Set();
  for (const stage of build?.stages || []) {
    if (!stage || stage.skipped) continue;
    for (const item of stage.items || []) {
      if (!GEAR_SLOTS.has(item?.slot) || String(item.rarity || '').toLowerCase() === 'unique') continue;
      const base = clean(item.base) || clean(item.name);
      if (base) bases.add(base);
    }
    for (const g of stage.groups || []) for (const gem of g?.gems || []) if (clean(gem?.name)) gems.add(clean(gem.name));
  }
  return { bases: [...bases].sort().slice(0, MAX_BASES), gems: [...gems].sort().slice(0, MAX_GEMS) };
}

const exactList = (block) => block.conditions.find((c) => c.key === 'BaseType' && (c.op === '==' || c.op === '' || c.op === '='));
const usable = (block) => block.tag && block.kind === 'block' && block.enabled && block.visibility === 'Show' && !block.fragile && !block.hasContinue && exactList(block);
const isPlain = (block) => block.conditions.every((c) => PLAIN_KEYS.has(c.key) && c.op !== '!=');

// Every drop of the base, white, magic or rare, and no class limit.
function takesAllRarities(block) {
  if (block.conditions.some((c) => c.key === 'Class')) return false;
  const rarity = block.conditions.filter((c) => c.key === 'Rarity');
  return !rarity.length || rarity.every((c) => (c.op === '' || c.op === '==' || c.op === '=') && RARITIES.every((r) => c.values.includes(r)));
}

/** Tier the gear bases go to: the last plain "exoticbases" tier taking every rarity (NeverSink's quietest special-base highlight). */
function baseTarget(filter) {
  const found = filter.blocks.filter((b) => usable(b) && /^exoticbases(?:->|$)/.test(b.tag.type) && isPlain(b) && takesAllRarities(b));
  return found.length ? found[found.length - 1] : null;
}

const gemBlock = (b) => /^gems(?:->|$)/.test(b.tag?.type || '');

/** Tier the gems go to: the first plain gem tier (the filter's top one). */
function gemTarget(filter) {
  return filter.blocks.find((b) => usable(b) && gemBlock(b) && isPlain(b)) || null;
}

// Names the filter itself lists: a base or gem it never names is likely misspelled by the source, and would add nothing.
function knownNames(filter, onlyGems) {
  const names = new Set();
  for (const b of filter.blocks) {
    if (!b.tag || (onlyGems && !gemBlock(b))) continue;
    for (const c of b.conditions) if (c.key === 'BaseType' && c.op !== '!=') for (const v of c.values) names.add(v);
  }
  return names;
}

// PoB writes some bases with a prefix the filter does not use ("Runeforged Daggerfoot Shoes"): the longest known ending wins.
function knownBase(name, known) {
  const words = name.split(' ');
  // A single trailing word ("Diamond") would be another item: at least two words unless it is the whole name.
  for (let i = 0; i < Math.max(1, words.length - 1); i++) {
    const tail = words.slice(i).join(' ');
    if (known.has(tail)) return tail;
  }
  return '';
}

const target = (block) =>({ type: block.tag.type, tier: block.tag.tier });

/**
 * "add-base" changes for the build. Gems only when the filter names them (in PoE2 most gems drop uncut; lineage supports drop by name).
 * Returns the changes, the tiers used and what was left out (with the reason).
 */
function buildRuleIntents(filter, picks) {
  const bases = baseTarget(filter);
  const gems = gemTarget(filter);
  const known = knownNames(filter, false);
  const knownGems = knownNames(filter, true);
  const intents = [];
  const skipped = { bases: [], gems: [] };
  const added = new Set();
  for (const name of picks.bases || []) {
    const base = knownBase(name, known);
    if (!bases) skipped.bases.push({ name, reason: 'no-tier' });
    else if (!base) skipped.bases.push({ name, reason: 'unknown' });
    else if (!added.has(base)) {
      added.add(base);
      intents.push({ type: 'add-base', target: target(bases), base });
    }
  }
  for (const gem of picks.gems || []) {
    if (!knownGems.has(gem)) skipped.gems.push({ name: gem, reason: 'not-named' });
    else if (!gems) skipped.gems.push({ name: gem, reason: 'no-tier' });
    else intents.push({ type: 'add-base', target: target(gems), base: gem });
  }
  return { intents, tiers: { bases: bases ? target(bases) : null, gems: gems ? target(gems) : null }, skipped };
}

const sameIntent = (a, b) => a.type === b.type && a.base === b.base && a.target.type === b.target.type && a.target.tier === b.target.tier;

/** The player's list without the changes the build rules added before. */
function withoutBuildRules(list, added) {
  return (list || []).filter((i) => !(added || []).some((a) => sameIntent(a, i)));
}

Object.assign(exports, { buildPicks, buildRuleIntents, withoutBuildRules, sameIntent });
