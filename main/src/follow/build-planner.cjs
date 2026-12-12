'use strict';
// Followed build → the game's own Build Planner files (Documents/My Games/Path of Exile 2/BuildPlanner/*.build).
// Pure: no Electron or file access. Shape copied from real Mobalytics exports (one JSON file per stage).

// Marks the files the app wrote: only these are ever replaced or removed.
const APP_AUTHOR = 'Guia do Exilado';
// The game cuts names at 40 characters (every real file has a name of at most 40).
const NAME_MAX = 40;
const MAX_LEVEL = 100;
// Planner inventory ids. The follow model drops weapon swap items, so "Weapon2" (swap main hand) never comes up.
const INVENTORY = {
  weapon: 'Weapon1',
  offhand: 'Offhand1',
  helmet: 'Helm1',
  body: 'BodyArmour1',
  gloves: 'Gloves1',
  boots: 'Boots1',
  amulet: 'Amulet1',
  belt: 'Belt1',
  ring1: 'Ring1',
  ring2: 'Ring2',
};
const SLOT_ORDER = ['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'belt', 'ring1', 'ring2'];
const RE_GAME_GEM = /^Metadata\/Items\/Gems?\/[A-Za-z0-9_]+$/;
// Real passive ids look like "attack_speed25", "AscendancyDruid2Notable4" or "passive_keystone_zealots_oath".
// PoB2's 1_0 tree.lua repeats the node name there ("Gathering Winds"): those are not ids and are never used.
const RE_PASSIVE_ID = /^[A-Za-z0-9_]{1,80}$/;
const RE_ASCENDANCY_ID = /^Ascendancy([A-Za-z]+?\d+)/;
// Windows file names: no reserved characters, no control characters, no trailing dot or space.
const RE_BAD_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Node id → planner id and ascendancy name → planner ascendancy ("Shaman" → "Druid2"), from PoB2 trees (newest first). */
function plannerIdsFromTrees(trees) {
  const nodes = new Map();
  const ascendancy = new Map();
  for (const tree of trees || []) {
    const list = Object.values(isObj(tree?.nodes) || Array.isArray(tree?.nodes) ? tree.nodes : {}).filter(isObj);
    // A tree whose "ids" are mostly the node names has none at all (one-word names like "Strength" would look like ids).
    const named = list.filter((n) => typeof n.stringId === 'string' && n.stringId === n.name).length;
    if (named > list.length / 2) continue;
    for (const n of list) {
      const id = Number(n.skill);
      const sid = typeof n.stringId === 'string' ? n.stringId : '';
      if (!Number.isInteger(id) || !RE_PASSIVE_ID.test(sid) || sid === n.name) continue;
      // Class start nodes are not points the player takes.
      if (Array.isArray(n.classesStart) && n.classesStart.length) continue;
      if (!nodes.has(id)) nodes.set(id, sid);
      const asc = RE_ASCENDANCY_ID.exec(sid);
      if (asc && typeof n.ascendancyName === 'string' && n.ascendancyName && !ascendancy.has(n.ascendancyName)) ascendancy.set(n.ascendancyName, asc[1]);
    }
  }
  return { nodes, ascendancy };
}

/** "<stage> - <build>", cut like the game does (40 characters). */
function plannerName(stageTitle, buildName) {
  const stage = String(stageTitle || '').replace(/\s+/g, ' ').trim();
  const build = String(buildName || '').replace(/\s+/g, ' ').trim();
  const full = stage && build ? `${stage} - ${build}` : stage || build || APP_AUTHOR;
  return full.slice(0, NAME_MAX);
}

/** File name of a planner name: what Windows refuses is dropped, as in the real files ("Waystones / 85+" → "Waystones  85+"). */
function plannerFileName(name) {
  const base = String(name || '')
    .replace(RE_BAD_FILE_CHARS, '')
    .replace(/[. ]+$/, '')
    .trim();
  return (base || 'build') + '.build';
}

/** True when the text is a planner file the app wrote (author mark). */
function isAppFile(text) {
  try {
    const j = JSON.parse(String(text || '').replace(/^﻿/, ''));
    return isObj(j) && j.author === APP_AUTHOR;
  } catch {
    return false;
  }
}

const validLevel = (n) => (Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL ? n : null);

/** Start level of each stage: the level the player typed, else the source's, else the stage before it (never going down). */
function stageStarts(stages) {
  let last = 1;
  return stages.map((s) => {
    const lv = validLevel(s.userLevel) ?? validLevel(s.level);
    if (lv != null && lv >= last) last = lv;
    return last;
  });
}

function gameGemId(gem, gemIdByName) {
  const own = String(gem?.gameId || '');
  if (RE_GAME_GEM.test(own)) return own;
  const found = typeof gemIdByName === 'function' ? String(gemIdByName(gem?.name) || '') : '';
  return RE_GAME_GEM.test(found) ? found : '';
}

// Each skill gem with the supports of its group (PoE2 supports belong to one skill). A group with only supports is left out.
function skillsOf(stage, interval, gemIdByName, missing) {
  const out = [];
  const seen = new Set();
  for (const g of stage.groups || []) {
    if (g.enabled === false) continue;
    const gems = (g.gems || []).filter((x) => x && x.name);
    const skill = gems.find((x) => !x.support);
    if (!skill) continue;
    const id = gameGemId(skill, gemIdByName);
    if (!id) {
      missing.gems.add(skill.name);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const supports = [];
    for (const s of gems.filter((x) => x.support)) {
      const sid = gameGemId(s, gemIdByName);
      if (!sid) missing.gems.add(s.name);
      else if (!supports.some((x) => x.id === sid)) supports.push({ id: sid, level_interval: interval });
    }
    // Real files leave "support_skills" out when the skill has none.
    out.push(supports.length ? { id, level_interval: interval, support_skills: supports } : { id, level_interval: interval });
  }
  return out;
}

function passivesOf(stage, ids, missing) {
  const tree = stage.tree;
  if (!tree || !Array.isArray(tree.nodes)) return [];
  const set1 = new Set(tree.set1 || []);
  const set2 = new Set(tree.set2 || []);
  const out = [];
  const seen = new Set();
  for (const node of tree.nodes) {
    const sid = ids.nodes.get(node);
    if (!sid) {
      missing.passives++;
      continue;
    }
    if (seen.has(sid)) continue;
    seen.add(sid);
    // Weapon set points carry the set, as in the game's own files.
    if (set1.has(node)) out.push({ id: sid, weapon_set: 1 });
    else if (set2.has(node)) out.push({ id: sid, weapon_set: 2 });
    else out.push({ id: sid });
  }
  return out;
}

const isUnique = (item) => String(item.rarity || '').toLowerCase() === 'unique';

// Explicit mods only, numbered like the real files; implicits come with the base.
function itemText(item) {
  const mods = (item.mods || []).slice(Math.max(0, Number(item.implicitCount) || 0)).filter((m) => typeof m === 'string' && m.trim());
  const head = String(item.base || item.name || '').trim();
  return [head, ...mods.map((m, i) => `${i + 1}. ${m.trim()}`)].join('\n');
}

function slotPlace(slot) {
  if (INVENTORY[slot]) return { inventory_id: INVENTORY[slot], slot_x: 0, slot_y: 0, order: SLOT_ORDER.indexOf(slot) };
  const extra = /^(flask|charm)(\d)$/.exec(slot);
  if (!extra) return null;
  const n = Number(extra[2]);
  if (n < 1) return null;
  return { inventory_id: extra[1] === 'flask' ? 'Flask1' : 'Charm1', slot_x: n - 1, slot_y: 0, order: (extra[1] === 'flask' ? 20 : 30) + n };
}

function itemsOf(stage, interval, missing) {
  const rows = [];
  for (const item of stage.items || []) {
    const place = slotPlace(item.slot);
    if (!place) {
      missing.slots.add(item.slot);
      continue;
    }
    const { order, ...at } = place;
    if (isUnique(item) && item.name) rows.push({ order, row: { ...at, unique_name: String(item.name).trim() } });
    else {
      const text = itemText(item);
      if (!text) continue;
      rows.push({ order, row: { additional_text: text, ...at, level_interval: interval } });
    }
  }
  // Same key order as the real files: additional_text, inventory_id, level_interval, slot_x, slot_y.
  return rows
    .sort((a, b) => a.order - b.order)
    .map(({ row }) =>
      row.unique_name
        ? { inventory_id: row.inventory_id, slot_x: row.slot_x, slot_y: row.slot_y, unique_name: row.unique_name }
        : { additional_text: row.additional_text, inventory_id: row.inventory_id, level_interval: row.level_interval, slot_x: row.slot_x, slot_y: row.slot_y },
    );
}

// Ascendancies newer than PoB2's ids (1.0): the game takes "<Class><n>" (checked in game: Duelist1..3 load, "Duelist" alone does not).
// n = 1-based position of the ascendancy in the PoB2 tree's class list.
function fallbackAscendancy(build, classes) {
  if (!build.ascendancy || !Array.isArray(classes)) return '';
  const fold = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const cls = classes.find((c) => fold(c.name) === fold(build.className))
    || classes.find((c) => (c.ascendancies || []).some((a) => fold(a.name) === fold(build.ascendancy)));
  if (!cls) return '';
  const i = (cls.ascendancies || []).findIndex((a) => fold(a.name) === fold(build.ascendancy) || fold(a.id) === fold(build.ascendancy));
  if (i < 0) return '';
  return String(cls.name).replace(/[^A-Za-z]/g, '') + (i + 1);
}

/** One planner file (JSON object) for one stage. `start` = the stage's start level. */
function stageToPlanner(build, stage, ctx) {
  const ids = ctx.ids || { nodes: new Map(), ascendancy: new Map() };
  const start = validLevel(ctx.start) ?? 1;
  const interval = [start, MAX_LEVEL];
  const missing = { passives: 0, gems: new Set(), slots: new Set() };
  // Key order of the real files; "link" only when there is one (real files without a link leave it out).
  const link = String(build.source?.url || '');
  const json = {
    author: APP_AUTHOR,
    ...(link ? { link } : {}),
    ascendancy: ids.ascendancy.get(build.ascendancy) || fallbackAscendancy(build, ctx.classes) || '',
    inventory_slots: itemsOf(stage, interval, missing),
    name: plannerName(ctx.title, build.name),
    passives: passivesOf(stage, ids, missing),
    skills: skillsOf(stage, interval, ctx.gemIdByName, missing),
  };
  if (build.ascendancy && !json.ascendancy) missing.ascendancy = build.ascendancy;
  return { json, missing };
}

/** Every stage the player follows (skipped ones left out), with unique names and file names. */
function buildToPlanner(build, ctx = {}) {
  const stages = (build?.stages || []).filter((s) => s && !s.skipped);
  const starts = stageStarts(stages);
  const stageName = typeof ctx.stageName === 'function' ? ctx.stageName : (n) => `Stage ${n}`;
  const one = stages.length === 1;
  const used = new Set();
  return stages.map((stage, i) => {
    const title = one && !stage.title ? '' : stage.title || stageName(i + 1);
    const out = stageToPlanner(build, stage, { ...ctx, title, start: starts[i] });
    // Two stages whose names are the same after the cut get a number.
    let name = out.json.name;
    for (let k = 2; used.has(plannerFileName(name).toLowerCase()); k++) name = `${out.json.name.slice(0, NAME_MAX - String(k).length - 1).trimEnd()} ${k}`;
    used.add(plannerFileName(name).toLowerCase());
    return { stageId: stage.id, name, file: plannerFileName(name), json: { ...out.json, name }, missing: out.missing };
  });
}

/** Name used when a file of the same name is not the app's: the player's own file stays as it is. */
function altName(name) {
  const tag = ' (GdE)';
  return String(name).slice(0, NAME_MAX - tag.length).trimEnd() + tag;
}

/** What could not be mapped, summed over the stages. */
function missingSummary(entries) {
  const gems = new Set();
  const slots = new Set();
  let passives = 0;
  let ascendancy = '';
  for (const e of entries) {
    passives += e.missing.passives;
    for (const g of e.missing.gems) gems.add(g);
    for (const s of e.missing.slots) slots.add(s);
    if (e.missing.ascendancy) ascendancy = e.missing.ascendancy;
  }
  return { passives, gems: [...gems].sort(), slots: [...slots].sort(), ascendancy };
}

Object.assign(exports, {
  APP_AUTHOR,
  NAME_MAX,
  plannerIdsFromTrees,
  plannerName,
  plannerFileName,
  isAppFile,
  stageStarts,
  stageToPlanner,
  fallbackAscendancy,
  buildToPlanner,
  altName,
  missingSummary,
});
