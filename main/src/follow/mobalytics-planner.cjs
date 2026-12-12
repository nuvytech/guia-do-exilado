'use strict';
// Mobalytics' own Archetype Planner files for a followed Mobalytics build. Pure: no Electron, network or file access.
// The site's "Download Build File" button asks its GraphQL API for each variant (exportToGame) and zips the replies in the
// browser; the app asks the same API for the same replies, so no zip is ever downloaded. These files carry the game's
// own gem and passive ids, which the app's generator (build-planner.cjs) cannot always find (PoB2 lags behind the game).
const { APP_AUTHOR, NAME_MAX, plannerName, plannerFileName } = require('./build-planner.cjs');

const API_URL = 'https://mobalytics.gg/api/poe-2/v1/graphql/query';
const API_HOSTS = Object.freeze(['mobalytics.gg']);
// One reply ~10 KB in real builds; the whole build at most ~2 MB.
const MAX_REPLY_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 20;
const MAX = { passives: 1000, skills: 100, slots: 60, depth: 6 };

const EXPORT_QUERY = `query Poe2UgDocumentWidgetBuildPlannerExportQuery($input: Poe2UserGeneratedDocumentInputById!, $variantId: String!) {
  poe2 { documents { userGeneratedDocumentById(input: $input) { error errorMessage data { exportToGame(variantId: $variantId) } } } }
}`;

const RE_DOC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Variant ids seen: "3", "default-variant".
const RE_VARIANT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RE_PASSIVE_ID = /^[A-Za-z0-9_]{1,80}$/;
const RE_ASCENDANCY = /^[A-Za-z0-9_]{0,40}$/;
const RE_CONTROL = /[\u0000-\u001f\u007f]/g;

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const validDocId = (id) => typeof id === 'string' && RE_DOC_ID.test(id);
const validVariantId = (id) => typeof id === 'string' && RE_VARIANT_ID.test(id);

/** POST body asking for one variant's planner file. */
function exportRequestBody(docId, variantId) {
  if (!validDocId(docId) || !validVariantId(variantId)) return '';
  return JSON.stringify({
    query: EXPORT_QUERY,
    variables: { input: { id: docId.toLowerCase() }, variantId },
    operationName: 'Poe2UgDocumentWidgetBuildPlannerExportQuery',
  });
}

/** The planner JSON text inside the GraphQL reply, or '' (error, missing, too big). */
function exportTextOf(reply) {
  const doc = reply?.data?.poe2?.documents?.userGeneratedDocumentById;
  if (!isObj(doc) || doc.error) return '';
  const text = doc.data?.exportToGame;
  return typeof text === 'string' && text.length <= MAX_REPLY_BYTES ? text : '';
}

// Plain JSON data only (strings, numbers, booleans, arrays, objects), not too deep: what the game reads, nothing else.
function plainData(v, depth = 0) {
  if (depth > MAX.depth) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((x) => plainData(x, depth + 1));
  if (isObj(v)) return Object.values(v).every((x) => plainData(x, depth + 1));
  return false;
}

const listOf = (v, max, ok) =>
  Array.isArray(v) && v.length <= max && v.every((x) => isObj(x) && ok(x) && plainData(x, 1));

/** A planner file from Mobalytics, checked: the expected keys with the expected shapes. null when anything is off. */
function checkPlannerJson(text) {
  if (typeof text !== 'string' || !text || text.length > MAX_REPLY_BYTES) return null;
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(j)) return null;
  const ascendancy = typeof j.ascendancy === 'string' ? j.ascendancy : '';
  if (!RE_ASCENDANCY.test(ascendancy)) return null;
  if (
    !listOf(j.passives, MAX.passives, (p) => typeof p.id === 'string' && RE_PASSIVE_ID.test(p.id))
  )
    return null;
  if (!listOf(j.skills, MAX.skills, (s) => typeof s.id === 'string' && s.id.length <= 200))
    return null;
  if (
    !listOf(
      j.inventory_slots,
      MAX.slots,
      (s) => typeof s.inventory_id === 'string' && s.inventory_id.length <= 40,
    )
  )
    return null;
  const name =
    typeof j.name === 'string'
      ? j.name.replace(RE_CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
      : '';
  return {
    ascendancy,
    inventory_slots: j.inventory_slots,
    name,
    passives: j.passives,
    skills: j.skills,
  };
}

/** Stages the files are made for (skipped ones left out) with their variant ids, at most MAX_FILES. */
function variantsOf(build) {
  if (build?.source?.kind !== 'mobalytics' || !validDocId(build.source.docId)) return [];
  return (build.stages || [])
    .filter((s) => s && !s.skipped && validVariantId(s.id))
    .slice(0, MAX_FILES)
    .map((s) => ({ stageId: s.id, variantId: s.id, title: s.title || '' }));
}

/**
 * Planner entries (same shape as buildToPlanner's) from the checked Mobalytics files, one per variant, in order.
 * replies: [{ stageId, title, text }]. Every one must be valid, else [] (the app's generator is used instead).
 * The author mark is the app's, so these files are replaced and removed like the generated ones; link = the build page.
 */
function entriesFromExports(build, replies) {
  if (!Array.isArray(replies) || !replies.length || replies.length > MAX_FILES) return [];
  let total = 0;
  const used = new Set();
  const out = [];
  for (const r of replies) {
    total += typeof r?.text === 'string' ? r.text.length : 0;
    if (total > MAX_TOTAL_BYTES) return [];
    const j = checkPlannerJson(r?.text);
    if (!j) return [];
    let name = j.name || plannerName(r.title, build?.name);
    for (let k = 2; used.has(plannerFileName(name).toLowerCase()); k++) {
      const base = j.name || plannerName(r.title, build?.name);
      name = `${base.slice(0, NAME_MAX - String(k).length - 1).trimEnd()} ${k}`;
    }
    used.add(plannerFileName(name).toLowerCase());
    const link = String(build?.source?.url || '');
    const json = {
      author: APP_AUTHOR,
      ...(link ? { link } : {}),
      ascendancy: j.ascendancy,
      inventory_slots: j.inventory_slots,
      name,
      passives: j.passives,
      skills: j.skills,
    };
    out.push({
      stageId: r.stageId,
      name,
      file: plannerFileName(name),
      json,
      missing: { passives: 0, gems: new Set(), slots: new Set() },
    });
  }
  return out;
}

Object.assign(exports, {
  API_URL,
  API_HOSTS,
  MAX_FILES,
  MAX_REPLY_BYTES,
  MAX_TOTAL_BYTES,
  validDocId,
  exportRequestBody,
  exportTextOf,
  checkPlannerJson,
  variantsOf,
  entriesFromExports,
});
