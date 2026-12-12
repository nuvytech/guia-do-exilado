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
const mobaPlanner = require('./mobalytics-planner.cjs');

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

// The .build names in the folder; writePlannerFiles removes only those with the app's author mark.
function plannerFilesIn(dir) {
  try {
    return require('node:fs').readdirSync(dir).filter((f) => f.endsWith('.build')).slice(0, 500);
  } catch {
    return [];
  }
}

const errorCode = (err) => (err && (err.code || err.name)) || 'error';

// Mobalytics replies kept for a while: stage skips and level changes write again without asking the site each time.
const CACHE_MS = 10 * 60 * 1000;
const exportCache = new Map();

async function mobalyticsReply(docId, variantId) {
  const key = `${docId}:${variantId}`;
  const hit = exportCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;
  const { fetchJson } = require('./import-net.cjs');
  const body = mobaPlanner.exportRequestBody(docId, variantId);
  if (!body) return '';
  const reply = await fetchJson(mobaPlanner.API_URL, { hosts: mobaPlanner.API_HOSTS, body, maxBytes: mobaPlanner.MAX_REPLY_BYTES * 2 });
  const text = mobaPlanner.exportTextOf(reply);
  // Only the followed build's replies are kept.
  for (const k of exportCache.keys()) if (!k.startsWith(docId + ':')) exportCache.delete(k);
  if (text) exportCache.set(key, { text, at: Date.now() });
  return text;
}

/** The Mobalytics files for a Mobalytics build, checked; [] when not one, or anything fails (logged). */
async function mobalyticsEntries(build) {
  const variants = mobaPlanner.variantsOf(build);
  if (!variants.length) return [];
  try {
    const replies = [];
    for (const v of variants) replies.push({ ...v, text: await mobalyticsReply(build.source.docId, v.variantId) });
    const entries = mobaPlanner.entriesFromExports(build, replies);
    if (!entries.length) dlog('planejador: arquivos do Mobalytics recusados, usado o gerador do app', { variants: variants.length });
    return entries;
  } catch (err) {
    dlog('planejador: Mobalytics não respondeu, usado o gerador do app', { code: errorCode(err) });
    return [];
  }
}

function generatedEntries(build) {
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
  return { entries, pob2: ids.ok };
}

// One export at a time: an automatic one and the button never write the folder together.
let queue = Promise.resolve();
function exportPlanner(build) {
  const run = queue.then(() => exportNow(build));
  queue = run.catch(() => undefined);
  return run;
}

/** Writes the followed build's stages. Returns counts only (paths carry the Windows user name). */
async function exportNow(build) {
  if (!build) return { error: 'no-build' };
  const gameDir = require('../lootfilter/lootfilter-ipc.cjs').gameDir();
  if (!gameDir) return { error: 'no-game-folder' };
  // A Mobalytics build gets the site's own files (the game's gem ids); the generator is the fallback.
  const moba = await mobalyticsEntries(build);
  const source = moba.length ? 'mobalytics' : 'app';
  const { entries, pob2: hasPob2 } = moba.length ? { entries: moba, pob2: true } : generatedEntries(build);
  if (!entries.length) return { error: 'empty' };
  const byBuild = readIndex();
  const dir = plannerDir(gameDir);
  let res;
  try {
    // Only the followed build stays in the planner: the app's files of every other build go (other people's files never do).
    res = writePlannerFiles(dir, entries, [...Object.values(byBuild).flat(), ...plannerFilesIn(dir)]);
  } catch (err) {
    dlog('planejador: erro ao gravar', { code: errorCode(err) });
    return { error: 'write-failed' };
  }
  saveIndex({ [build.id]: res.written });
  const missing = missingSummary(entries);
  dlog('planejador: build enviada', { files: res.written.length, conflicts: res.conflicts.length, removed: res.removed.length, passives: missing.passives, gems: missing.gems.length, pob2: hasPob2, source });
  return { written: res.written.length, files: res.written, conflicts: res.conflicts.length, folder: FOLDER, missing, pob2: hasPob2, source };
}

// Import and stage changes: sent again when the option is on. Runs after the reply, so the tab never waits for it.
function autoExport(getBuild) {
  if (shared.config?.follow?.planner === false) return;
  setImmediate(() => {
    try {
      const build = getBuild();
      if (build) exportPlanner(build).catch((err) => dlog('planejador: envio automático falhou', { code: errorCode(err) }));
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
