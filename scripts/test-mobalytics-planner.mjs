// Usage: npm run test:mobalytics-planner
// Mobalytics' own planner files (exportToGame of each build variant): request body, reply, checks, names, and the
// generated files they replace in the folder. Pure logic plus the file writer in a temp folder; no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mp = require('../main/src/follow/mobalytics-planner.cjs');
const bp = require('../main/src/follow/build-planner.cjs');
const { writePlannerFiles } = require('../main/src/follow/build-planner-files.cjs');
const { fetchText } = require('../main/src/follow/import-net.cjs');
const store = require('../main/src/follow/follow-store.cjs');
const { makeBuild } = require('../main/src/follow/follow-model.cjs');

let errors = 0;
let checked = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const DOC = '5e34fffe-0160-4b2d-bd17-dce56cacc467';
// Shape of a real exportToGame reply (cut down).
const plannerJson = (name) => ({
  ascendancy: 'Duelist1',
  inventory_slots: [
    {
      additional_text: 'Keen Greatsword\n1. 40% increased Physical Damage',
      inventory_id: 'Weapon1',
      level_interval: [45, 100],
      slot_x: 0,
      slot_y: 0,
    },
    { inventory_id: 'Helm1', slot_x: 0, slot_y: 0, unique_name: 'Blood Price' },
  ],
  name,
  passives: [{ id: 'projectiles18' }, { id: 'duelist_mercenary_notable2' }],
  skills: [
    {
      id: 'Metadata/Items/Gem/SkillGemTrinity',
      level_interval: [58, 100],
      support_skills: [{ id: 'Metadata/Items/Gems/SupportGemClarityTwo' }],
    },
  ],
});
const reply = (text) => ({
  data: {
    poe2: {
      documents: {
        userGeneratedDocumentById: {
          error: null,
          errorMessage: null,
          data: { exportToGame: text },
        },
      },
    },
  },
});
const build = {
  id: 'b1',
  name: '[1.0] Trinity Cyclone',
  source: {
    kind: 'mobalytics',
    url: 'https://mobalytics.gg/poe-2/builds/cyclone-duelist-build-leveling-starter',
    docId: DOC,
  },
  stages: [
    { id: 'default-variant', title: 'Act 1-3' },
    { id: '3', title: 'Endgame' },
    { id: '5', title: 'Skipped', skipped: true },
    { id: 'bad id!', title: 'Bad' },
  ],
};

await test('corpo do pedido', () => {
  const body = JSON.parse(mp.exportRequestBody(DOC.toUpperCase(), '3'));
  assert.equal(body.operationName, 'Poe2UgDocumentWidgetBuildPlannerExportQuery');
  assert.deepEqual(body.variables, { input: { id: DOC }, variantId: '3' });
  assert.match(body.query, /exportToGame\(variantId: \$variantId\)/);
  assert.equal(mp.exportRequestBody('nao-e-uuid', '3'), '');
  assert.equal(mp.exportRequestBody(DOC, '../x'), '');
  assert.equal(mp.API_URL, 'https://mobalytics.gg/api/poe-2/v1/graphql/query');
});

await test('resposta da API', () => {
  assert.equal(mp.exportTextOf(reply('{"a":1}')), '{"a":1}');
  assert.equal(
    mp.exportTextOf({
      data: {
        poe2: { documents: { userGeneratedDocumentById: { error: 'NOT_FOUND', data: null } } },
      },
    }),
    '',
  );
  assert.equal(mp.exportTextOf(reply(12)), '');
  assert.equal(mp.exportTextOf(reply('x'.repeat(mp.MAX_REPLY_BYTES + 1))), '');
  assert.equal(mp.exportTextOf(null), '');
});

await test('variantes seguidas (puladas e ids estranhos de fora)', () => {
  assert.deepEqual(
    mp.variantsOf(build).map((v) => v.variantId),
    ['default-variant', '3'],
  );
  assert.deepEqual(mp.variantsOf({ ...build, source: { ...build.source, kind: 'maxroll' } }), []);
  assert.deepEqual(mp.variantsOf({ ...build, source: { kind: 'mobalytics', url: '' } }), []);
  const many = { ...build, stages: Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1) })) };
  assert.equal(mp.variantsOf(many).length, mp.MAX_FILES);
});

await test('conferência do arquivo', () => {
  const ok = mp.checkPlannerJson(
    JSON.stringify({ ...plannerJson('Endgame - [1.0] Trinity Cyclone / Worldc'), extra: { x: 1 } }),
  );
  assert.deepEqual(Object.keys(ok), [
    'ascendancy',
    'inventory_slots',
    'name',
    'passives',
    'skills',
  ]);
  assert.equal(ok.name, 'Endgame - [1.0] Trinity Cyclone / Worldc');
  for (const bad of [
    'não é json',
    '[]',
    JSON.stringify({ ...plannerJson('x'), passives: 'x' }),
    JSON.stringify({ ...plannerJson('x'), passives: [{ id: '../x' }] }),
    JSON.stringify({ ...plannerJson('x'), skills: [{}] }),
    JSON.stringify({ ...plannerJson('x'), inventory_slots: [{ slot_x: 0 }] }),
    JSON.stringify({ ...plannerJson('x'), ascendancy: 'Duelist 1; rm' }),
    JSON.stringify({ ...plannerJson('x'), skills: [{ id: 'a', deep: [[[[[[[[1]]]]]]]] }] }),
    JSON.stringify({
      ...plannerJson('x'),
      passives: Array.from({ length: 1001 }, () => ({ id: 'a' })),
    }),
  ])
    assert.equal(mp.checkPlannerJson(bad), null, bad.slice(0, 60));
  // Control characters in the name become spaces; cut at 40 like the game.
  assert.equal(
    mp.checkPlannerJson(JSON.stringify(plannerJson('A\u0000B\n' + 'c'.repeat(60)))).name.length,
    bp.NAME_MAX,
  );
});

await test('entradas: nome, marca do app, link e nomes repetidos', () => {
  const e = mp.entriesFromExports(build, [
    {
      stageId: 'default-variant',
      title: 'Act 1-3',
      text: JSON.stringify(plannerJson('Act 1-3 - [1.0] Trinity Cyclone / Worldc')),
    },
    {
      stageId: '3',
      title: 'Endgame',
      text: JSON.stringify(plannerJson('Act 1-3 - [1.0] Trinity Cyclone / Worldc')),
    },
    {
      stageId: '4',
      title: 'Sem nome',
      text: JSON.stringify({ ...plannerJson(''), name: undefined }),
    },
  ]);
  assert.equal(e.length, 3);
  assert.equal(e[0].file, 'Act 1-3 - [1.0] Trinity Cyclone  Worldc.build');
  assert.equal(e[1].name, 'Act 1-3 - [1.0] Trinity Cyclone / Worl 2');
  assert.equal(e[2].name, 'Sem nome - [1.0] Trinity Cyclone');
  assert.deepEqual(Object.keys(e[0].json), [
    'author',
    'link',
    'ascendancy',
    'inventory_slots',
    'name',
    'passives',
    'skills',
  ]);
  assert.ok(bp.isAppFile(JSON.stringify(e[0].json)));
  assert.equal(e[0].json.link, build.source.url);
  assert.equal(e[0].json.skills[0].id, 'Metadata/Items/Gem/SkillGemTrinity');
  assert.deepEqual(bp.missingSummary(e), { passives: 0, gems: [], slots: [], ascendancy: '' });
});

await test('qualquer arquivo ruim: nenhum do Mobalytics (fica o gerador do app)', () => {
  const good = { stageId: '1', title: 'A', text: JSON.stringify(plannerJson('A')) };
  assert.deepEqual(
    mp.entriesFromExports(build, [good, { stageId: '2', title: 'B', text: '' }]),
    [],
  );
  assert.deepEqual(mp.entriesFromExports(build, []), []);
  const big = {
    stageId: '1',
    title: 'A',
    text: JSON.stringify({
      ...plannerJson('A'),
      skills: [{ id: 'a', pad: 'x'.repeat(400 * 1024) }],
    }),
  };
  assert.equal(mp.entriesFromExports(build, [big]).length, 1);
  assert.deepEqual(
    mp.entriesFromExports(
      build,
      Array.from({ length: 6 }, (_, i) => ({ ...big, stageId: String(i) })),
    ),
    [],
  );
});

await test('troca os arquivos gerados pelo app sem duplicar e sem tocar nos do jogador', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-moba-'));
  try {
    const generated = bp.buildToPlanner({
      name: '[1.0] Trinity Cyclone',
      source: build.source,
      stages: [{ id: '3', title: 'Endgame', groups: [], items: [], tree: null }],
    });
    const first = writePlannerFiles(dir, generated, []);
    // The player's own download of the same build (author = the build's author): never replaced.
    const theirs = JSON.stringify({
      ...plannerJson('Endgame - [1.0] Trinity Cyclone / Worldc'),
      author: 'Tesdey',
    });
    fs.writeFileSync(path.join(dir, 'Endgame - [1.0] Trinity Cyclone  Worldc.build'), theirs);
    const moba = mp.entriesFromExports(build, [
      {
        stageId: '3',
        title: 'Endgame',
        text: JSON.stringify(plannerJson('Endgame - [1.0] Trinity Cyclone / Worldc')),
      },
    ]);
    const res = writePlannerFiles(dir, moba, first.written);
    assert.deepEqual(res.removed, first.written);
    assert.deepEqual(res.written, ['Endgame - [1.0] Trinity Cyclone  (GdE).build']);
    assert.equal(
      fs.readFileSync(path.join(dir, 'Endgame - [1.0] Trinity Cyclone  Worldc.build'), 'utf8'),
      theirs,
    );
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      'Endgame - [1.0] Trinity Cyclone  (GdE).build',
      'Endgame - [1.0] Trinity Cyclone  Worldc.build',
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('id do documento guardado com a build', () => {
  const b = makeBuild({
    id: 'x',
    sourceKind: 'mobalytics',
    sourceUrl: build.source.url,
    sourceDocId: DOC,
    stages: [{ id: '1', title: 'A', groups: [], items: [], tree: null, notes: 'n' }],
  });
  assert.equal(b.source.docId, DOC);
  assert.equal(makeBuild({ id: 'x' }).source.docId, undefined);
  assert.equal(mp.validDocId('../../x'), false);
  const saved = store.cleanBuild({ ...b, id: 'abcdef12' });
  assert.equal(saved?.source.docId, DOC);
  assert.equal(
    store.cleanBuild({ ...b, id: 'abcdef12', source: { ...b.source, docId: '../x' } })?.source
      .docId,
    undefined,
  );
});

await test('POST só para hosts da lista, sem seguir redirecionamento', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, type: init.headers['Content-Type'] });
    return new Response('', { status: 302, headers: { location: 'https://mobalytics.gg/outro' } });
  };
  await assert.rejects(
    fetchText(mp.API_URL, { hosts: mp.API_HOSTS, body: '{}', fetchImpl }),
    (e) => e.code === 'network',
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    url: mp.API_URL,
    method: 'POST',
    body: '{}',
    type: 'application/json',
  });
  await assert.rejects(
    fetchText('https://evil.example/api', { hosts: mp.API_HOSTS, body: '{}', fetchImpl }),
    (e) => e.code === 'unsupported',
  );
  await assert.rejects(
    fetchText('http://mobalytics.gg/api', { hosts: mp.API_HOSTS, body: '{}', fetchImpl }),
    (e) => e.code === 'unsupported',
  );
  assert.equal(calls.length, 1);
});

console.log(`${checked - errors}/${checked} ok`);
if (errors) process.exit(1);
