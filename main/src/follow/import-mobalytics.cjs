'use strict';
// Mobalytics build document → followed build. Stages are the build variants ("Act 1", "Do 15 ao 30", "Medium Budget"...).
const model = require('./follow-model.cjs');
const common = require('./import-common.cjs');
const { buildFromPobText, decodePobCode } = require('./import-paste.cjs');
const { withPobXml, pobXmlOf } = require('./pob-follow.cjs');
const { isPobXml } = require('../pob/pob-build-data.cjs');
const { fail } = require('./follow-errors.cjs');
const { validDocId } = require('./mobalytics-planner.cjs');

const MAX_FIND_DEPTH = 12;

function isDocument(o) {
  return Boolean(
    o &&
    typeof o === 'object' &&
    o.data &&
    typeof o.data === 'object' &&
    o.data.buildVariants &&
    typeof o.data.buildVariants === 'object',
  );
}

// The build document anywhere in a page state or GraphQL reply. With an id only that document; else the page's main one.
// mainOnly: a public build page also loads other builds (related, recommended); only the page's own document counts.
function findDocument(root, wantedId = '', mainOnly = false) {
  const found = [];
  const walk = (o, depth, path) => {
    if (!o || typeof o !== 'object' || depth > MAX_FIND_DEPTH) return;
    if (isDocument(o)) {
      // Public pages use userGeneratedDocumentBySlug; profile pages linked by name, ...BySlugifiedName.
      found.push({
        doc: o,
        main: path.some((k) => k.startsWith('userGeneratedDocumentBySlug')),
      });
      return;
    }
    if (Array.isArray(o)) for (const v of o) walk(v, depth + 1, path);
    else for (const [k, v] of Object.entries(o)) walk(v, depth + 1, [...path.slice(-1), k]);
  };
  walk(root, 0, []);
  if (wantedId) return found.find((f) => f.doc.id === wantedId)?.doc || null;
  return (found.find((f) => f.main) || (mainOnly ? null : found[0]))?.doc || null;
}

function gemOf(slug, fallbackName, support, level) {
  const known = common.gemBySlug(slug);
  return {
    name: known?.name || String(fallbackName || '') || common.humanizeSlug(slug),
    support: known ? known.support : support,
    level: Number.isInteger(level) && level > 0 ? level : null,
    gameId: known?.id || '',
  };
}

function groupsOf(skillGems) {
  const out = [];
  for (const g of Array.isArray(skillGems?.gems) ? skillGems.gems : []) {
    const gems = [];
    const active = g?.activeSkill;
    if (active?.gemSlug || active?.name)
      gems.push(gemOf(active.gemSlug, active.name, false, active.level));
    for (const sub of Array.isArray(g?.subSkills) ? g.subSkills : []) {
      if (sub?.gemSlug)
        gems.push(
          gemOf(sub.gemSlug, sub.name, String(sub.gemType || '').toUpperCase() === 'SUPPORT', null),
        );
    }
    if (gems.length) out.push({ label: '', enabled: true, gems });
  }
  return out;
}

function nodeIds(slugs) {
  const ids = [];
  for (const s of Array.isArray(slugs) ? slugs : []) {
    const m = /^node-(\d+)$/.exec(String(s));
    if (m) ids.push(Number(m[1]));
  }
  return ids;
}

// Weapon set points come apart (set1Tree/set2Tree), outside mainTree; "nodes" holds them too.
function treeOf(passiveTree) {
  const set1 = nodeIds(passiveTree?.set1Tree?.selectedSlugs);
  const set2 = nodeIds(passiveTree?.set2Tree?.selectedSlugs);
  const nodes = [
    ...new Set([...nodeIds(passiveTree?.mainTree?.selectedSlugs), ...nodeIds(passiveTree?.ascendancyTree?.selectedSlugs), ...set1, ...set2]),
  ];
  return nodes.length ? { version: '', nodes, ...model.treeSets({ set1, set2 }) } : null;
}

// Mobalytics has no rarity for non-unique items: guessed from the number of mods.
function rarityOf(item, modCount) {
  if (item.isUnique) return 'unique';
  if (modCount === 0) return 'normal';
  return modCount <= 2 ? 'magic' : 'rare';
}

function itemsOf(equipment) {
  const out = [];
  for (const [key, entry] of Object.entries(
    equipment && typeof equipment === 'object' ? equipment : {},
  )) {
    const slot = model.slotOf(key);
    const item = entry?.commonItem || entry?.set1?.commonItem;
    if (!slot || !item?.name) continue;
    const mods = (Array.isArray(item.explicitDescriptions) ? item.explicitDescriptions : [])
      .map((d) => String(d?.description || '').trim())
      .filter(Boolean);
    out.push({
      slot,
      name: String(item.name),
      base: item.isUnique ? '' : String(item.name),
      rarity: rarityOf(item, mods.length),
      mods,
      implicitCount: 0,
    });
  }
  return out;
}

// Notes the author wrote in the variant's widgets (equipment, gems, tree).
function notesOf(variant, widgets) {
  const parts = [common.richText(variant?.description?.value)];
  for (const id of Array.isArray(variant?.childrenIds) ? variant.childrenIds : []) {
    const data = widgets.get(id)?.data;
    if (!data || typeof data !== 'object') continue;
    for (const [k, v] of Object.entries(data))
      if (k.startsWith('description') && v?.value) parts.push(common.richText(v.value));
  }
  return common.joinNotes(parts);
}

function tag(doc, group) {
  const t = (Array.isArray(doc?.tags?.data) ? doc.tags.data : []).find(
    (x) => x?.groupSlug === group,
  );
  return t ? String(t.name || common.humanizeSlug(t.slug)) : '';
}

function stagesOf(doc) {
  const values = Object.values(doc.data.buildVariants.values || {}).filter(
    (v) => v && typeof v === 'object',
  );
  const content = Array.isArray(doc.content) ? doc.content : [];
  const widgets = new Map(content.filter((c) => c?.id).map((c) => [c.id, c]));
  const listed =
    content.find((c) => Array.isArray(c?.data?.childrenVariants))?.data.childrenVariants || [];
  const order = listed.length ? listed : values.map((v) => ({ id: v.id, title: '' }));
  return order.map((variant, i) => {
    const v = values.find((x) => x.id === variant.id) || {};
    return model.makeStage({
      id: String(variant.id ?? i + 1),
      title: variant.title,
      groups: groupsOf(v.skillGems),
      tree: treeOf(v.passiveTree),
      items: itemsOf(v.equipment),
      notes: notesOf(variant, widgets),
    });
  });
}

// A broken PoB code only costs the Upgrader link, never the import.
function pobXmlFrom(code) {
  if (typeof code !== 'string' || !code.trim()) return '';
  try {
    const xml = decodePobCode(code);
    return isPobXml(xml) ? xml : '';
  } catch {
    return '';
  }
}

function buildFromMobalyticsDoc(doc, opts = {}) {
  if (!isDocument(doc)) fail('invalid');
  const build = model.makeBuild({
    id: opts.id,
    name: model.cleanTitle(doc.data.name) || tag(doc, 'ascendancy') || tag(doc, 'class'),
    className: tag(doc, 'class'),
    ascendancy: tag(doc, 'ascendancy'),
    sourceKind: 'mobalytics',
    sourceUrl: opts.sourceUrl,
    sourceDocId: validDocId(doc.id) ? doc.id : '',
    importedAt: opts.importedAt,
    stages: stagesOf(doc),
  });
  // The structured variants win for the stages; the document's PoB code feeds the Upgrader (or the stages when there are none).
  if (build.stages.length) return withPobXml(build, pobXmlFrom(doc.data.pobCode));
  if (!doc.data.pobCode) return build;
  const fromPob = buildFromPobText(doc.data.pobCode, { ...opts, sourceKind: 'mobalytics' });
  return withPobXml({ ...fromPob, name: build.name || fromPob.name }, pobXmlOf(fromPob));
}

// Runs inside the Mobalytics page: the server-rendered state of public builds.
const PAGE_STATE_JS = `(() => {
  const qs = window.__PRELOADED_STATE__?.poe2State?.apollo?.graphqlV2?.queries;
  return Array.isArray(qs) ? JSON.stringify(qs.map((q) => q && q.state && q.state.data)) : '';
})()`;

// target from classifyInput (mobalytics-build / mobalytics-profile); profile builds arrive only through the page's own GraphQL call.
async function importMobalytics(target, opts, deps) {
  const wantedId = target.kind === 'mobalytics-profile' ? target.uuid : '';
  const doc = await deps.pageCapture('mobalytics', target.url, {
    stateJs: PAGE_STATE_JS,
    pick: (json) => findDocument(json, wantedId, !wantedId),
    capture: (url) => /\/graphql\//i.test(url),
  });
  if (!doc) fail('not-found');
  return buildFromMobalyticsDoc(doc, { ...opts, sourceUrl: target.url });
}

Object.assign(exports, { findDocument, buildFromMobalyticsDoc, importMobalytics, PAGE_STATE_JS });
