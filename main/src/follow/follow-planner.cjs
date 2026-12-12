'use strict';
// Minha build → the game's Build Planner (one .build file per stage) and the build rules of the loot filter.
// Only files in the game's BuildPlanner folder are written; nothing is sent to the game.
const { app } = require('electron');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { tr } = require('../app/lang.cjs');
const { JsonStore } = require('../host-files/store.cjs');
const pob2 = require('../pob/pob2-data.cjs');
const { buildToPlanner, missingSummary } = require('./build-planner.cjs');
const { plannerDir, writePlannerFiles, FOLDER } = require('./build-planner-files.cjs');

const KEPT_BUILDS = 20;
let index = null;

// File names the app wrote for each build: a stage renamed or gone leaves no stale file behind.
function indexStore() {
  if (!index) index = new JsonStore(app.getPath('userData'), 'build-planner', () => {});
  return index;
}

function readIndex() {
  const raw = indexStore().read();
  const byBuild = raw && typeof raw === 'object' && raw.byBuild && typeof raw.byBuild === 'object' ? raw.byBuild : {};
  const out = {};
  for (const [id, files] of Object.entries(byBuild)) if (Array.isArray(files)) out[id] = files.filter((f) => typeof f === 'string').slice(0, 200);
  return out;
}

function saveIndex(byBuild) {
  const ids = Object.keys(byBuild);
  const kept = Object.fromEntries(ids.slice(-KEPT_BUILDS).map((id) => [id, byBuild[id]]));
  indexStore().write({ version: 1, byBuild: kept });
}

const errorCode = (err) => (err && (err.code || err.name)) || 'error';

/** Writes the followed build's stages. Returns counts only (paths carry the Windows user name). */
function exportPlanner(build) {
  if (!build) return { error: 'no-build' };
  const gameDir = require('../lootfilter/lootfilter-ipc.cjs').gameDir();
  if (!gameDir) return { error: 'no-game-folder' };
  const pobPath = shared.config?.pob?.pobPath;
  const ids = pob2.plannerIds(pobPath);
  const gems = pob2.gemsInfo(pobPath);
  const tree = pob2.treeJson(pobPath);
  const entries = buildToPlanner(build, {
    ids: ids.ok ? ids.data : undefined,
    classes: tree.ok ? tree.data.classes : undefined,
    gemIdByName: (name) => (gems.ok ? gems.data[name]?.gameId : '') || '',
    stageName: (n) => tr(`Etapa ${n}`, `Stage ${n}`),
  });
  if (!entries.length) return { error: 'empty' };
  const byBuild = readIndex();
  let res;
  try {
    res = writePlannerFiles(plannerDir(gameDir), entries, byBuild[build.id] || []);
  } catch (err) {
    dlog('planejador: erro ao gravar', { code: errorCode(err) });
    return { error: 'write-failed' };
  }
  delete byBuild[build.id];
  byBuild[build.id] = res.written;
  saveIndex(byBuild);
  const missing = missingSummary(entries);
  dlog('planejador: build enviada', { files: res.written.length, conflicts: res.conflicts.length, removed: res.removed.length, passives: missing.passives, gems: missing.gems.length, pob2: ids.ok });
  return { written: res.written.length, files: res.written, conflicts: res.conflicts.length, folder: FOLDER, missing, pob2: ids.ok };
}

// Import and stage changes: sent again when the option is on. Runs after the reply, so the tab never waits for it.
function autoExport(getBuild) {
  if (shared.config?.follow?.planner === false) return;
  setImmediate(() => {
    try {
      const build = getBuild();
      if (build) exportPlanner(build);
    } catch (err) {
      dlog('planejador: envio automático falhou', { code: errorCode(err) });
    }
  });
}

// New build imported with "build rules in the filter" on: the previous build's rules are replaced by this one's.
function autoFilterRules(getBuild) {
  if (shared.config?.follow?.filterRules !== true) return;
  setImmediate(() => {
    try {
      const build = getBuild();
      if (build) require('../lootfilter/lootfilter-ipc.cjs').buildRules(true, build);
    } catch (err) {
      dlog('filtro: regras da build automáticas falharam', { code: errorCode(err) });
    }
  });
}

Object.assign(exports, { exportPlanner, autoExport, autoFilterRules });
