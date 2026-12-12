// Usage: npm run test:build-planner
// Game Build Planner files (one .build per stage) and the build rules of the loot filter. Pure logic, plus the file writer in a temp folder.
// With PoB2 installed, the fixture build is also exported with the real tree ids; with real planner files in Documents, their shape is compared (read only).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bp = require('../main/src/follow/build-planner.cjs');
const { writePlannerFiles } = require('../main/src/follow/build-planner-files.cjs');
const { buildFromPobXml } = require('../main/src/follow/pob-follow.cjs');
const rules = require('../main/src/lootfilter/filter-build-rules.cjs');
const { parseFilter, serializeFilter } = require('../main/src/lootfilter/filter-parser.cjs');
const { applyIntents } = require('../main/src/lootfilter/filter-intents.cjs');
const { mergeIntents } = require('../main/src/lootfilter/filter-changes.cjs');

let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-planner-'));

// --- ids from PoB2 trees ---
const oldTree = {
  nodes: {
    10: { skill: 10, stringId: 'attack_speed25', name: 'Attack Speed' },
    11: { skill: 11, stringId: 'AscendancyDruid2Notable4', name: 'Rage', ascendancyName: 'Shaman' },
    12: { skill: 12, stringId: 'AscendancyDruid2Start', name: 'Shaman', ascendancyName: 'Shaman', isAscendancyStart: true },
    13: { skill: 13, stringId: 'class_start_druid', name: 'DRUID', classesStart: ['Druid'] },
    14: { skill: 14, stringId: 'old_only', name: 'Old' },
  },
};
// PoB2's 1_0 tree.lua: the node name where the id was ("Strength" would even look like an id). That tree gives no ids.
const namedTree = {
  nodes: {
    10: { skill: 10, stringId: 'Attack Speed', name: 'Attack Speed' },
    15: { skill: 15, stringId: "Zealot's Oath", name: "Zealot's Oath" },
    17: { skill: 17, stringId: 'Strength', name: 'Strength' },
    16: { skill: 16, stringId: 'odd_one', name: 'Odd' },
  },
};
// A newer tree with real ids wins over an older one; a node that repeats its name is skipped on its own too.
const midTree = { nodes: { 14: { skill: 14, stringId: 'renamed_14', name: 'Old' }, 18: { skill: 18, stringId: 'Armour', name: 'Armour' }, 19: { skill: 19, stringId: 'armour3', name: 'Armour' } } };
const ids = bp.plannerIdsFromTrees([namedTree, midTree, oldTree]);

test('ids: árvore com nomes no lugar dos ids é ignorada; a mais nova com ids ganha', () => {
  assert.equal(ids.nodes.get(10), 'attack_speed25');
  assert.equal(ids.nodes.get(15), undefined);
  assert.equal(ids.nodes.get(16), undefined);
  assert.equal(ids.nodes.get(17), undefined);
  assert.equal(ids.nodes.get(18), undefined);
  assert.equal(ids.nodes.get(19), 'armour3');
  assert.equal(ids.nodes.get(14), 'renamed_14');
});
test('ids: início de classe fica de fora; ascendência vem do id do nó', () => {
  assert.equal(ids.nodes.get(13), undefined);
  assert.equal(ids.ascendancy.get('Shaman'), 'Druid2');
});

// --- names (real file names from the game folder) ---
test('nome: etapa - build, cortado em 40', () => {
  assert.equal(bp.plannerName('Mid Endgame', '[0.5] Shaman BEAR Druid Build - League Starter to Endgame'), 'Mid Endgame - [0.5] Shaman BEAR Druid Bu');
  assert.equal(bp.plannerName('Full Screen AOE (LIVE)', '[0.5] WHIRLING Trinity Martial Artist Monk Build'), 'Full Screen AOE (LIVE) - [0.5] WHIRLING ');
  assert.equal(bp.plannerName('', 'Só a build'), 'Só a build');
});
test('arquivo: tira o que o Windows recusa e o espaço do fim, como o jogo', () => {
  assert.equal(bp.plannerFileName('Waystones / 85+ Wave - [0.5] Hyper SPEED'), 'Waystones  85+ Wave - [0.5] Hyper SPEED.build');
  assert.equal(bp.plannerFileName('Full Screen AOE (LIVE) - [0.5] WHIRLING '), 'Full Screen AOE (LIVE) - [0.5] WHIRLING.build');
  assert.equal(bp.plannerFileName('Campaign End / Early Maps - [0.5] WHIRLI'), 'Campaign End  Early Maps - [0.5] WHIRLI.build');
  assert.equal(bp.plannerFileName('a:b*c?"<>|'), 'abc.build');
  assert.equal(bp.plannerFileName('...'), 'build.build');
});
test('marca do app', () => {
  assert.equal(bp.isAppFile(JSON.stringify({ author: bp.APP_AUTHOR })), true);
  assert.equal(bp.isAppFile('﻿' + JSON.stringify({ author: bp.APP_AUTHOR })), true);
  assert.equal(bp.isAppFile(JSON.stringify({ author: 'Ronarray' })), false);
  assert.equal(bp.isAppFile('não é json'), false);
});
test('início das etapas: digitado, da fonte, ou o anterior (nunca desce)', () => {
  assert.deepEqual(bp.stageStarts([{ level: null }, { level: 15 }, { level: 12 }, { userLevel: 40, level: 30 }, {}]), [1, 15, 15, 40, 40]);
});

// --- one stage ---
const stage = {
  id: '1',
  title: 'Early Endgame',
  level: 59,
  userLevel: null,
  skipped: false,
  groups: [
    {
      label: '',
      enabled: true,
      gems: [
        { name: 'Bear Maul', support: false, level: 20, gameId: 'Metadata/Items/Gems/SkillGemBearMaul' },
        { name: 'Heft', support: true, level: 1, gameId: '' },
        { name: 'Sem Código', support: true, level: 1, gameId: '' },
      ],
    },
    { label: 'off', enabled: false, gems: [{ name: 'Desligada', support: false, gameId: 'Metadata/Items/Gems/SkillGemX' }] },
    { label: 'só suportes', enabled: true, gems: [{ name: 'Heft', support: true, gameId: '' }] },
    { label: '', enabled: true, gems: [{ name: 'Hollow Focus', support: false, gameId: 'Metadata/Items/Gem/SkillGemAscendancyHollowFocus' }] },
  ],
  tree: { version: '0_5', nodes: [10, 11, 12, 99, 14], set1: [14] },
  items: [
    { slot: 'ring2', name: 'Amethyst Ring', base: 'Amethyst Ring', rarity: 'rare', mods: ['+16 to Strength', '+119 to maximum Life'], implicitCount: 1 },
    { slot: 'weapon', name: 'Doom Bite', base: 'Maji Talisman', rarity: 'rare', mods: ['18% increased Attack Speed', 'Adds 31 to 53 Physical Damage'], implicitCount: 0 },
    { slot: 'amulet', name: 'Defiance of Destiny', base: 'Gold Amulet', rarity: 'unique', mods: ['x'], implicitCount: 0 },
    { slot: 'flask2', name: 'Ultimate Mana Flask', base: 'Ultimate Mana Flask', rarity: 'magic', mods: ['54% increased Charges'], implicitCount: 0 },
    { slot: 'charm1', name: "Valako's Roar", base: 'Stone Charm', rarity: 'UNIQUE', mods: [], implicitCount: 0 },
    { slot: 'ring3', name: 'Ruby Ring', base: 'Ruby Ring', rarity: 'rare', mods: ['a'], implicitCount: 0 },
  ],
  notes: '',
};
const build = { id: 'b1', name: '[0.5] Shaman BEAR Druid Build', className: 'Druid', ascendancy: 'Shaman', source: { kind: 'mobalytics', url: 'https://mobalytics.gg/poe-2/builds/x' }, stages: [stage] };
const gemIdByName = (n) => ({ Heft: 'Metadata/Items/Gem/SupportGemHeft' })[n] || '';
const one = bp.stageToPlanner(build, stage, { ids, gemIdByName, title: 'Early Endgame', start: 59 });

test('etapa: mesmas chaves e ordem das amostras do jogo', () => {
  assert.deepEqual(Object.keys(one.json), ['author', 'link', 'ascendancy', 'inventory_slots', 'name', 'passives', 'skills']);
  assert.ok(!('link' in bp.stageToPlanner({ ...build, source: { kind: 'pob', url: '' } }, stage, { ids, title: 'x' }).json), 'sem link, sem a chave');
  assert.equal(one.json.author, bp.APP_AUTHOR);
  assert.equal(one.json.ascendancy, 'Druid2');
  assert.equal(one.json.link, 'https://mobalytics.gg/poe-2/builds/x');
});
test('etapa: passivas com id do jogo, set de arma marcado, sem id contadas', () => {
  assert.deepEqual(one.json.passives, [{ id: 'attack_speed25' }, { id: 'AscendancyDruid2Notable4' }, { id: 'AscendancyDruid2Start' }, { id: 'renamed_14', weapon_set: 1 }]);
  assert.equal(one.missing.passives, 1);
});
test('etapa: gemas e suportes com faixa da etapa; código pelo nome quando falta; o resto relatado', () => {
  assert.deepEqual(one.json.skills, [
    { id: 'Metadata/Items/Gems/SkillGemBearMaul', level_interval: [59, 100], support_skills: [{ id: 'Metadata/Items/Gem/SupportGemHeft', level_interval: [59, 100] }] },
    { id: 'Metadata/Items/Gem/SkillGemAscendancyHollowFocus', level_interval: [59, 100] },
  ]);
  assert.deepEqual([...one.missing.gems], ['Sem Código']);
});
test('etapa: itens na ordem e no formato do jogo (raro com texto, único pelo nome, frascos lado a lado)', () => {
  assert.deepEqual(one.json.inventory_slots, [
    { additional_text: 'Maji Talisman\n1. 18% increased Attack Speed\n2. Adds 31 to 53 Physical Damage', inventory_id: 'Weapon1', level_interval: [59, 100], slot_x: 0, slot_y: 0 },
    { inventory_id: 'Amulet1', slot_x: 0, slot_y: 0, unique_name: 'Defiance of Destiny' },
    { additional_text: 'Amethyst Ring\n1. +119 to maximum Life', inventory_id: 'Ring2', level_interval: [59, 100], slot_x: 0, slot_y: 0 },
    { additional_text: 'Ultimate Mana Flask\n1. 54% increased Charges', inventory_id: 'Flask1', level_interval: [59, 100], slot_x: 1, slot_y: 0 },
    { inventory_id: 'Charm1', slot_x: 0, slot_y: 0, unique_name: "Valako's Roar" },
  ]);
  assert.deepEqual([...one.missing.slots], ['ring3']);
});
test('etapa: ascendência sem código fica vazia e relatada', () => {
  const r = bp.stageToPlanner({ ...build, ascendancy: 'Knight' }, stage, { ids, title: 'x', start: 1 });
  assert.equal(r.json.ascendancy, '');
  assert.equal(r.missing.ascendancy, 'Knight');
});

// --- whole build ---
test('build: etapas puladas ficam de fora, nomes repetidos ganham número', () => {
  const long = 'Uma etapa com um título comprido demais para caber';
  const b = { ...build, name: 'B', stages: [{ ...stage, id: 'a', title: long }, { ...stage, id: 'b', title: long + ' 2' }, { ...stage, id: 'c', title: 'Pulada', skipped: true }, { ...stage, id: 'd', title: '', level: 70 }] };
  const out = bp.buildToPlanner(b, { ids, stageName: (n) => `Etapa ${n}` });
  assert.deepEqual(out.map((e) => e.stageId), ['a', 'b', 'd']);
  assert.equal(out[0].name, long.slice(0, 40));
  assert.equal(out[1].name, long.slice(0, 38).trimEnd() + ' 2');
  assert.ok(out.every((e) => e.name.length <= 40));
  assert.equal(out[2].name, 'Etapa 3 - B');
  assert.deepEqual(out[2].json.skills[0].level_interval, [70, 100]);
  assert.equal(new Set(out.map((e) => e.file)).size, 3);
});
test('resumo do que faltou', () => {
  const s = bp.missingSummary([one, one]);
  assert.deepEqual(s, { passives: 2, gems: ['Sem Código'], slots: ['ring3'], ascendancy: '' });
});

// --- file writer (temp folder; never the game folder) ---
test('gravação: arquivo de outro autor fica intacto e a etapa vai com outro nome', () => {
  const dir = path.join(tmp, 'BuildPlanner');
  fs.mkdirSync(dir, { recursive: true });
  const entries = bp.buildToPlanner(build, { ids, gemIdByName });
  const foreign = JSON.stringify({ author: 'Ronarray', name: entries[0].name });
  fs.writeFileSync(path.join(dir, entries[0].file), foreign);
  const r1 = writePlannerFiles(dir, entries, []);
  assert.equal(fs.readFileSync(path.join(dir, entries[0].file), 'utf8'), foreign);
  assert.equal(r1.written.length, 1);
  assert.match(r1.written[0], /\(GdE\)\.build$/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, r1.written[0]), 'utf8'));
  assert.equal(saved.author, bp.APP_AUTHOR);
  assert.ok(saved.name.length <= 40);
  // Second export: replaces its own file; an old file of this build goes away, a foreign one listed by mistake stays.
  fs.writeFileSync(path.join(dir, 'Velha.build'), JSON.stringify({ author: bp.APP_AUTHOR }));
  const r2 = writePlannerFiles(dir, entries, ['Velha.build', entries[0].file, '../fora.build']);
  assert.deepEqual(r2.written, r1.written);
  assert.deepEqual(r2.removed, ['Velha.build']);
  assert.ok(fs.existsSync(path.join(dir, entries[0].file)));
  assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')));
});

test('gravação: enviar uma build tira as etapas de outra build do app, e só as do app', () => {
  const dir = path.join(tmp, 'BuildPlanner-troca');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Cyclone 1.build'), JSON.stringify({ author: bp.APP_AUTHOR }));
  fs.writeFileSync(path.join(dir, 'Cyclone 2.build'), JSON.stringify({ author: bp.APP_AUTHOR }));
  fs.writeFileSync(path.join(dir, 'Do jogador.build'), JSON.stringify({ author: 'Ronarray' }));
  const entries = bp.buildToPlanner(build, { ids, gemIdByName });
  // follow-planner passes the whole folder as "previous".
  const r = writePlannerFiles(dir, entries, fs.readdirSync(dir).filter((f) => f.endsWith('.build')));
  assert.deepEqual(r.removed.sort(), ['Cyclone 1.build', 'Cyclone 2.build']);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...r.written, 'Do jogador.build'].sort());
});

// --- fixture build → example .build, same shape as the real files ---
const xml = fs.readFileSync(path.join(root, 'scripts/fixtures/follow/pob-zahduk.xml'), 'utf8');
const fixture = buildFromPobXml(xml, { id: 'zahduk', name: 'Zahduk Stormweaver' });
let realIds = null;
let realGems = null;
try {
  const pob2 = require('../main/src/pob/pob2-data.cjs');
  const r = pob2.plannerIds('');
  if (r.ok) realIds = r.data;
  const g = pob2.gemsInfo('');
  if (g.ok) realGems = g.data;
} catch {
  /* no PoB2 here: the example uses only what the build itself carries */
}
const example = bp.buildToPlanner(fixture, { ids: realIds || undefined, gemIdByName: (n) => realGems?.[n]?.gameId || '' });
const exampleDir = path.join(tmp, 'exemplo');
writePlannerFiles(exampleDir, example, []);
const exampleFile = path.join(exampleDir, example[0].file);

const SAMPLE_KEYS = {
  top: ['author', 'link', 'ascendancy', 'inventory_slots', 'name', 'passives', 'skills'],
  // The Mobalytics files (written as they come since 0.8.6-nuvy.7) leave level_interval out of rares, gems and supports.
  rare: [['additional_text', 'inventory_id', 'level_interval', 'slot_x', 'slot_y'], ['additional_text', 'inventory_id', 'slot_x', 'slot_y']],
  unique: ['inventory_id', 'slot_x', 'slot_y', 'unique_name'],
  passive: [['id'], ['id', 'weapon_set']],
  skill: [['id', 'level_interval', 'support_skills'], ['id', 'level_interval'], ['id', 'support_skills'], ['id']],
  support: [['id', 'level_interval'], ['id']],
};
const shapeErrors = (j) => {
  const out = [];
  // Real files leave "link" out when there is none.
  if (JSON.stringify(Object.keys(j)) !== JSON.stringify(SAMPLE_KEYS.top.filter((k) => k !== 'link' || 'link' in j))) out.push('chaves de topo ' + Object.keys(j));
  if (typeof j.ascendancy !== 'string' || (j.ascendancy && !/^[A-Za-z]+\d$/.test(j.ascendancy))) out.push('ascendancy ' + j.ascendancy);
  if (j.name.length > 40) out.push('nome longo');
  for (const s of j.inventory_slots) {
    const keys = JSON.stringify(Object.keys(s));
    if (!SAMPLE_KEYS.rare.some((k) => JSON.stringify(k) === keys) && keys !== JSON.stringify(SAMPLE_KEYS.unique)) out.push('item ' + keys);
    if (!/^(Weapon[12]|Offhand1|Helm1|BodyArmour1|Gloves1|Boots1|Amulet1|Belt1|Ring[12]|Flask1|Charm1)$/.test(s.inventory_id)) out.push('inventory_id ' + s.inventory_id);
  }
  for (const p of j.passives) if (!SAMPLE_KEYS.passive.some((k) => JSON.stringify(k) === JSON.stringify(Object.keys(p)))) out.push('passiva ' + JSON.stringify(p));
  for (const s of j.skills) {
    if (!SAMPLE_KEYS.skill.some((k) => JSON.stringify(k) === JSON.stringify(Object.keys(s)))) out.push('gema ' + JSON.stringify(Object.keys(s)));
    if (!/^Metadata\/Items\/Gems?\//.test(s.id)) out.push('id de gema ' + s.id);
    for (const x of s.support_skills || []) if (!SAMPLE_KEYS.support.some((k) => JSON.stringify(k) === JSON.stringify(Object.keys(x))) || !/^Metadata\/Items\/Gems?\//.test(x.id)) out.push('suporte ' + JSON.stringify(x));
  }
  return out;
};

test('exemplo da build de fixture: mesma forma das amostras', () => {
  const j = JSON.parse(fs.readFileSync(exampleFile, 'utf8'));
  assert.deepEqual(shapeErrors(j), []);
  assert.ok(j.inventory_slots.length >= 8, 'itens');
  if (realGems) assert.ok(j.skills.length >= 5, 'gemas');
  if (realIds) {
    assert.ok(j.passives.length >= 100, 'passivas ' + j.passives.length);
    assert.equal(j.ascendancy, 'Sorceress1');
  }
});

// Real planner files on this machine (read only): our checker accepts all of them, so it checks the same shape.
// GDE_PLANNER_SAMPLES = another folder with real .build files (e.g. the .zip exports unpacked), read recursively.
const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const realDirs = [path.join(os.homedir(), 'Documents', 'My Games', 'Path of Exile 2', 'BuildPlanner'), process.env.GDE_PLANNER_SAMPLES].filter(Boolean);
const realFiles = realDirs.flatMap(walk).filter((f) => f.endsWith('.build'));
for (const file of realFiles) {
  const f = path.basename(file);
  test(`amostra real "${f}" tem a forma que o teste confere`, () => {
    const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    assert.deepEqual(shapeErrors(j), []);
    assert.equal(bp.plannerFileName(j.name), f);
    // Mobalytics files carry the game's own ids, newer than the PoB2 on this machine may know (1.0 ascendancies): only the app's generated files are checked against PoB2.
    const fromMobalytics = /^https:\/\/mobalytics\.gg\//.test(j.link || '');
    if (realIds && !fromMobalytics) {
      const known = new Set(realIds.nodes.values());
      const unknown = j.passives.filter((p) => !known.has(p.id)).map((p) => p.id);
      assert.deepEqual(unknown, [], 'passivas que o PoB2 não conhece');
      assert.ok([...realIds.ascendancy.values()].includes(j.ascendancy) || /^[A-Z][a-z]+\d$/.test(j.ascendancy), 'ascendência ' + j.ascendancy);
    }
  });
}

// --- loot filter build rules ---
const FILTER = [
  'Show # $type->exoticbases $tier->superexotic !x',
  '\tRarity Normal Magic Rare',
  '\tBaseType == "Diamond" "Primordial Blade"',
  '\tSetFontSize 45',
  '',
  'Show # $type->exoticbases $tier->quiet !x',
  '\tRarity Normal Magic Rare',
  '\tBaseType == "Grasping Ring"',
  '\tSetFontSize 40',
  '',
  'Show # $type->exoticbases $tier->itemlevel !x',
  '\tItemLevel >= 82',
  '\tRarity Normal Magic Rare',
  '\tBaseType == "Breach Ring"',
  '',
  'Show # $type->exoticbases $tier->noRare !x',
  '\tRarity Normal Magic',
  '\tBaseType == "Breach Ring"',
  '',
  'Show # $type->gems->lineage $tier->s !x',
  '\tClass == "Skill Gems" "Support Gems"',
  '\tBaseType == "Dialla\'s Desire" "Uruk\'s Smelting"',
  '',
  'Show # $type->gems->lineage $tier->a !x',
  '\tClass == "Support Gems"',
  '\tBaseType == "Bhatair\'s Vengeance"',
  '',
  'Show # $type->endgame->normalcraft->any $tier->t1 !x',
  '\tRarity Normal Magic',
  '\tBaseType == "Maji Talisman" "Daggerfoot Shoes" "Vile Robe" "Sinister Quarterstaff"',
  '\tAreaLevel >= 65',
  '',
].join('\n');
const filter = parseFilter(FILTER);
const fBuild = {
  stages: [
    {
      skipped: false,
      items: [
        { slot: 'weapon', base: 'Maji Talisman', name: 'Doom Bite', rarity: 'rare' },
        { slot: 'boots', base: 'Runeforged Daggerfoot Shoes', name: 'x', rarity: 'rare' },
        { slot: 'helmet', base: 'Cursed Diamond', name: 'x', rarity: 'rare' },
        { slot: 'body', base: 'Vile Robe', name: 'Coisa Única', rarity: 'unique' },
        { slot: 'ring1', base: 'Grasping Ring', name: 'x', rarity: 'rare' },
        { slot: 'gloves', base: 'Luvas Inventadas', name: 'x', rarity: 'rare' },
      ],
      groups: [{ gems: [{ name: "Uruk's Smelting" }, { name: "Bhatair's Vengeance" }, { name: 'Bear Maul' }] }],
    },
    { skipped: true, items: [{ slot: 'weapon', base: 'Sinister Quarterstaff', rarity: 'rare' }], groups: [] },
  ],
};
const picks = rules.buildPicks(fBuild);
const res = rules.buildRuleIntents(filter, picks);

test('filtro: bases de arma/armadura (não únicas, não puladas) e gemas', () => {
  assert.deepEqual(picks.bases, ['Cursed Diamond', 'Luvas Inventadas', 'Maji Talisman', 'Runeforged Daggerfoot Shoes']);
  assert.deepEqual(picks.gems, ["Bear Maul", "Bhatair's Vengeance", "Uruk's Smelting"]);
});
test('filtro: bases vão para o último destaque exótico simples; gemas para a gema mais alta', () => {
  assert.deepEqual(res.tiers, { bases: { type: 'exoticbases', tier: 'quiet' }, gems: { type: 'gems->lineage', tier: 's' } });
  assert.deepEqual(
    res.intents.map((i) => `${i.target.tier}:${i.base}`),
    ['quiet:Maji Talisman', 'quiet:Daggerfoot Shoes', "s:Bhatair's Vengeance", "s:Uruk's Smelting"],
  );
});
test('filtro: base que o filtro não conhece e gema que não cai pelo nome ficam de fora', () => {
  assert.deepEqual(res.skipped.bases.map((b) => b.name), ['Cursed Diamond', 'Luvas Inventadas']);
  assert.deepEqual(res.skipped.gems, [{ name: 'Bear Maul', reason: 'not-named' }]);
});
test('filtro: as mudanças entram no filtro e saem de novo sem sobrar nada', () => {
  const { filter: changed, unresolved } = applyIntents(filter, res.intents);
  assert.deepEqual(unresolved, []);
  const text = serializeFilter(changed);
  assert.match(text, /\$tier->quiet[^\n]*\n[^\n]*\n\tBaseType == "Grasping Ring" "Maji Talisman" "Daggerfoot Shoes"/);
  // Uruk's Smelting is already in the top tier: merged as a change it adds nothing and is dropped.
  const list = mergeIntents(filter, [{ type: 'set-visibility', target: { type: 'gems->lineage', tier: 'a' }, visibility: 'Hide' }], res.intents, FILTER);
  assert.equal(list.length, 4);
  assert.ok(!list.some((i) => i.base === "Uruk's Smelting"));
  const back = rules.withoutBuildRules(list, res.intents);
  assert.deepEqual(back, [{ type: 'set-visibility', target: { type: 'gems->lineage', tier: 'a' }, visibility: 'Hide' }]);
});
test('filtro: sem tier de destaque, nada é inventado', () => {
  const plain = parseFilter('Show # $type->rr $tier->x !x\n\tBaseType == "Maji Talisman"\n');
  const r = rules.buildRuleIntents(plain, picks);
  assert.deepEqual(r.intents, []);
  assert.equal(r.tiers.bases, null);
  assert.ok(r.skipped.bases.every((b) => b.reason === 'no-tier'));
});

fs.rmSync(tmp, { recursive: true, force: true });
// `-- --exemplo <pasta>`: keeps the example files to look at (a temp folder, never the game's).
const exampleAt = process.argv.indexOf('--exemplo');
if (exampleAt > 0 && process.argv[exampleAt + 1]) {
  const keep = path.resolve(process.argv[exampleAt + 1]);
  fs.mkdirSync(keep, { recursive: true });
  for (const e of example) fs.writeFileSync(path.join(keep, e.file), JSON.stringify(e.json));
  console.log(`exemplo gravado em ${keep}`);
}
console.log(`${checked - errors}/${checked} ok${realIds ? '' : ' (sem PoB2: passivas e ascendência reais não conferidas)'}${realFiles.length ? `, ${realFiles.length} amostra(s) real(is) conferida(s)` : ''}`);
if (errors) process.exit(1);

// Ascendência nova (1.0) sem id no PoB2: "<Classe><n>" pela ordem da árvore.
{
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const { fallbackAscendancy } = req('../main/src/follow/build-planner.cjs');
  const classes = [{ name: 'Duelist', ascendancies: [{ id: 'MasterAtArms', name: 'Master at Arms' }, { name: 'Knight' }] }];
  const ok = (a, b, m) => { if (a !== b) { console.error('FALHOU:', m, a, '!=', b); process.exit(1); } };
  ok(fallbackAscendancy({ className: 'Duelist', ascendancy: 'Master at Arms' }, classes), 'Duelist1', 'Master at Arms');
  ok(fallbackAscendancy({ className: 'Duelist', ascendancy: 'Knight' }, classes), 'Duelist2', 'Knight');
  ok(fallbackAscendancy({ className: '', ascendancy: 'Knight' }, classes), 'Duelist2', 'sem classe');
  ok(fallbackAscendancy({ className: 'Duelist', ascendancy: 'X' }, classes), '', 'desconhecida');
  ok(fallbackAscendancy({ className: 'Duelist', ascendancy: 'Knight' }, undefined), '', 'sem árvore');
  console.log('ascendência de reserva: 5 ok');
}
