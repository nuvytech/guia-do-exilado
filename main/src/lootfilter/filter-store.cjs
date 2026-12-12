'use strict';
// The previous local filter is copied to userData/lootfilter-backups before being overwritten (last 5 kept).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { JsonStore } = require('../host-files/store.cjs');
const { validateIntent } = require('./filter-intents.cjs');

const BACKUPS_KEPT = 5;
const MAX_INTENTS = 2000;
const EMPTY = Object.freeze({ version: 1, gameDir: null, active: null, intents: {}, applied: {}, buildRules: {} });

let store = null;
let backupDir = '';
let data = EMPTY;

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const cleanName = (v) => (typeof v === 'string' && v.trim() && v.length <= 200 && !/[\r\n]/.test(v) ? v : null);

// An edited or old file never breaks the tab.
function normalize(raw) {
  if (!isPlainObject(raw)) return EMPTY;
  const intents = {};
  for (const [name, list] of Object.entries(isPlainObject(raw.intents) ? raw.intents : {})) {
    if (!cleanName(name) || !Array.isArray(list)) continue;
    intents[name] = list.map(validateIntent).filter(Boolean).slice(0, MAX_INTENTS);
  }
  // Changes the followed build's rules put in `intents`: what "remove the build rules" takes back.
  const buildRules = {};
  for (const [name, list] of Object.entries(isPlainObject(raw.buildRules) ? raw.buildRules : {})) {
    if (cleanName(name) && Array.isArray(list)) buildRules[name] = list.map(validateIntent).filter(Boolean).slice(0, MAX_INTENTS);
  }
  const applied = {};
  for (const [name, a] of Object.entries(isPlainObject(raw.applied) ? raw.applied : {})) {
    if (cleanName(name) && isPlainObject(a) && typeof a.hash === 'string')
      applied[name] = { hash: a.hash, at: Number(a.at) || 0, changes: typeof a.changes === 'string' ? a.changes : '' };
  }
  const active =
    isPlainObject(raw.active) && cleanName(raw.active.file) && cleanName(raw.active.name)
      ? { file: raw.active.file, name: raw.active.name }
      : null;
  return { version: 1, gameDir: cleanName(raw.gameDir), active, intents, applied, buildRules };
}

function initStore(dir, onProblem) {
  store = new JsonStore(dir, 'lootfilter', onProblem);
  backupDir = path.join(dir, 'lootfilter-backups');
  data = normalize(store.read());
}

const getData = () => data;

function update(change) {
  data = { ...data, ...change };
  return store ? store.write(data) : false;
}

const setGameDir = (gameDir) => update({ gameDir: gameDir || null });
const setActive = (active) => update({ active });

// The followed filter was renamed or downloaded again: its changes and "applied" mark follow it.
function followActive(file, name) {
  const from = data.active ? data.active.name : '';
  if (!from || (data.active.file === file && from === name)) return;
  // What was kept under the new name belongs to another filter followed before: replaced (or dropped) here.
  const move = (map) => {
    if (from === name) return map;
    const { [from]: moved, [name]: _stale, ...rest } = map;
    return moved ? { ...rest, [name]: moved } : rest;
  };
  update({ active: { file, name }, intents: move(data.intents), applied: move(data.applied), buildRules: move(data.buildRules) });
}
const intentsFor = (name) => (name && data.intents[name]) || [];
const setIntents = (name, list) => update({ intents: { ...data.intents, [name]: list.slice(-MAX_INTENTS) } });
const buildRulesFor = (name) => (name && data.buildRules[name]) || [];
const setBuildRules = (name, list) => update({ buildRules: { ...data.buildRules, [name]: list.slice(0, MAX_INTENTS) } });
const markApplied = (name, hash, changes) => update({ applied: { ...data.applied, [name]: { hash, at: Date.now(), changes } } });
const changesKey = (list) => crypto.createHash('sha1').update(JSON.stringify(list)).digest('hex');

/** Down to the millisecond: two Applies in the same second must not overwrite each other's backup. */
const stamp = (d) => d.toISOString().replace(/[-:.]/g, '').replace('T', '-').slice(0, 18);

function backupLocal(filePath) {
  if (!backupDir || !fs.existsSync(filePath)) return;
  fs.mkdirSync(backupDir, { recursive: true });
  const base = path.basename(filePath, '.filter');
  const listBackups = () =>
    fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith(base + '-') && f.endsWith('.filter'))
      .sort();
  // Same text as the newest backup: no new copy, or repeated Applies would push older (different) backups out.
  const newest = listBackups().at(-1);
  if (newest && fs.readFileSync(path.join(backupDir, newest)).equals(fs.readFileSync(filePath))) return;
  fs.copyFileSync(filePath, path.join(backupDir, `${base}-${stamp(new Date())}.filter`));
  for (const f of listBackups().slice(0, -BACKUPS_KEPT)) fs.rmSync(path.join(backupDir, f), { force: true });
}

// Whole file or nothing: a half-written filter would break the player's loot.
function writeAtomic(filePath, text) {
  const tmp = filePath + '.tmp';
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

Object.assign(exports, {
  MAX_INTENTS,
  initStore,
  getData,
  setGameDir,
  setActive,
  followActive,
  intentsFor,
  setIntents,
  buildRulesFor,
  setBuildRules,
  markApplied,
  changesKey,
  backupLocal,
  writeAtomic,
});
