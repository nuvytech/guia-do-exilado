// Usage: npm run test:notes-translate
// Build notes translation (DeepL): gem names protected in <x> tags and restored, request and reply handling (simulated fetch, no network).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nt = require('../main/src/follow/notes-translate.cjs');

let errors = 0;
let checked = 0;
async function test(name, fn) {
  checked++;
  try {
    await fn();
  } catch (e) {
    errors++;
    console.error('FALHOU:', name, '\n ', e.message);
  }
}

const TERMS = ['Bloodied Blade', 'Brutality I', 'Rage', 'Blood Rage'];

const KEY = 'abc123:fx';

await test('protege termos com espaço em <x> e restaura igual', () => {
  const src = 'Use Bloodied Blade with Brutality I for damage.';
  const text = nt.protectTerms(src, TERMS);
  assert.equal(text, 'Use <x>Bloodied Blade</x> with <x>Brutality I</x> for damage.');
  assert.equal(nt.restoreTerms(text), src);
});

await test('sobreposição: Blood Rage inteiro ganha de Rage', () => {
  const text = nt.protectTerms('Cast Blood Rage, then Rage again.', TERMS);
  assert.equal(text, 'Cast <x>Blood Rage</x>, then <x>Rage</x> again.');
  assert.equal(nt.restoreTerms(text), 'Cast Blood Rage, then Rage again.');
});

await test('sem diferenciar maiúsculas; mantém a grafia do texto', () => {
  const text = nt.protectTerms('keep BLOODIED blade up', TERMS);
  assert.equal(text, 'keep <x>BLOODIED blade</x> up');
  assert.equal(nt.restoreTerms(text), 'keep BLOODIED blade up');
});

await test('limite de palavra: não troca dentro de outra palavra', () => {
  assert.equal(nt.protectTerms('Enraged and Rageful foes', TERMS), 'Enraged and Rageful foes');
});

await test('texto sem termos só é escapado; lista vazia também', () => {
  assert.equal(nt.protectTerms('nothing here', TERMS), 'nothing here');
  assert.equal(nt.protectTerms('Rage', []), 'Rage');
  assert.equal(nt.protectTerms('A & B < C > D <x>', []), 'A &amp; B &lt; C &gt; D &lt;x&gt;');
  const src = 'A & B < C > D <x> &amp;';
  assert.equal(nt.restoreTerms(nt.protectTerms(src, TERMS)), src);
});

await test('termo com caracteres especiais e & dentro do termo', () => {
  const terms = ["Ancestral Warrior's (Totem)", 'Fire & Ice'];
  const src = "Use Ancestral Warrior's (Totem) and Fire & Ice now";
  const text = nt.protectTerms(src, terms);
  assert.ok(text.includes('<x>Fire &amp; Ice</x>'));
  assert.equal(nt.restoreTerms(text), src);
});

await test('splitBlocks e batchBlocks: layout preservado, limites de 50 textos e de caracteres', () => {
  const { blocks, seps } = nt.splitBlocks('a\nb\n\nc\n \nd');
  assert.deepEqual(blocks, ['a\nb', 'c', 'd']);
  assert.deepEqual(seps, ['\n\n', '\n \n']);
  const many = Array.from({ length: 120 }, () => 'x');
  assert.deepEqual(nt.batchBlocks(many).map((b) => b.length), [50, 50, 20]);
  assert.equal(nt.batchBlocks(['a'.repeat(60000), 'b'.repeat(60000)]).length, 2);
});

await test('readReply lê translations[i].text e confere a quantidade', () => {
  assert.deepEqual(nt.readReply({ translations: [{ text: 'Olá' }, { text: 'mundo' }] }, 2), ['Olá', 'mundo']);
  assert.equal(nt.readReply({ translations: [{ text: 'Olá' }] }, 2), null);
  assert.equal(nt.readReply({}, 1), null);
  assert.equal(nt.readReply('<html>', 1), null);
});

// Fake DeepL: "translates" by upper-casing the text outside the <x> tags; records the requests.
function fakeDeepl(log, { status = 200, dropTags = false } = {}) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    log.push({ url, method: opts.method, auth: opts.headers.Authorization, body });
    if (status !== 200) return { ok: false, status };
    const translations = body.text.map((t) => ({
      text: dropTags ? t.replace(/<\/?x>/g, '') : t.split(/(<x>.*?<\/x>)/).map((p) => (p.startsWith('<x>') ? p : p.replace(/[a-z]+(?![a-z]*;)/g, (m) => m.toUpperCase()))).join(''),
    }));
    return { ok: true, status: 200, json: async () => ({ translations }) };
  };
}

await test('translateToPt: uma requisição JSON, termos intactos, quebras preservadas', async () => {
  const log = [];
  const src = 'Use Bloodied Blade then Brutality I.\n\nSecond & last block.\nSame paragraph.\n\n\nThird';
  const out = await nt.translateToPt(src, TERMS, { fetchImpl: fakeDeepl(log), key: KEY });
  assert.equal(log.length, 1);
  const r = log[0];
  assert.equal(r.url, 'https://api-free.deepl.com/v2/translate');
  assert.equal(r.method, 'POST');
  assert.equal(r.auth, `DeepL-Auth-Key ${KEY}`);
  assert.equal(r.body.text.length, 3);
  assert.equal(r.body.source_lang, 'EN');
  assert.equal(r.body.target_lang, 'PT-BR');
  assert.equal(r.body.tag_handling, 'xml');
  assert.deepEqual(r.body.ignore_tags, ['x']);
  assert.equal(r.body.preserve_formatting, true);
  assert.equal(out, 'USE Bloodied Blade THEN Brutality I.\n\nSECOND & LAST BLOCK.\nSAME PARAGRAPH.\n\n\nTHIRD');
});

await test('translateToPt: chave sem :fx usa o endpoint pago', async () => {
  const log = [];
  await nt.translateToPt('Hello', [], { fetchImpl: fakeDeepl(log), key: 'abc-pro' });
  assert.equal(log[0].url, 'https://api.deepl.com/v2/translate');
});

await test('translateToPt: sem chave não chama a rede; 403, 456, 429, tag perdida e rede caída dão null', async () => {
  const log = [];
  assert.equal(await nt.translateToPt('Use Rage now', TERMS, { fetchImpl: fakeDeepl(log), key: '' }), null);
  assert.equal(log.length, 0);
  for (const status of [403, 456, 429, 500]) assert.equal(await nt.translateToPt('Use Rage now', TERMS, { fetchImpl: fakeDeepl([], { status }), key: KEY }), null);
  assert.equal(await nt.translateToPt('Use Rage now', TERMS, { fetchImpl: fakeDeepl([], { dropTags: true }), key: KEY }), null);
  assert.equal(await nt.translateToPt('Use Rage now', TERMS, { fetchImpl: async () => { throw new Error('offline'); }, key: KEY }), null);
  assert.equal(await nt.translateToPt('   ', TERMS, { fetchImpl: fakeDeepl([]), key: KEY }), null);
});

await test('cache: a chave do DeepL não entra nele; segunda chamada não vai à rede; limite de 500', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-pt-'));
  const file = path.join(dir, 'notes-pt-cache.json');
  try {
    nt.initCache(file);
    const log = [];
    const f = fakeDeepl(log);
    const a = await nt.translateCached('Use Rage now', ['Rage'], { fetchImpl: f, key: KEY });
    assert.equal(await nt.translateCached('Use Rage now', ['Rage'], { fetchImpl: f, key: 'other:fx' }), a);
    assert.equal(log.length, 1);
    assert.ok(fs.existsSync(file) && !fs.existsSync(file + '.tmp'));
    assert.ok(!fs.readFileSync(file, 'utf8').includes('abc123'));
    nt.initCache(file);
    assert.equal(await nt.translateCached('Use Rage now', ['Rage'], { fetchImpl: f, key: KEY }), a);
    assert.equal(log.length, 1);
    // A failure is not cached; no key means no network.
    assert.equal(await nt.translateCached('Other text', [], { fetchImpl: fakeDeepl([], { status: 456 }), key: KEY }), null);
    assert.equal(await nt.translateCached('Other text', [], { fetchImpl: f, key: '' }), null);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1);
    for (let i = 0; i < 520; i++) await nt.translateCached(`Text number ${i}`, [], { fetchImpl: f, key: KEY });
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.length, 500);
    assert.ok(!saved.some((e) => e.v === a));
  } finally {
    nt.initCache('');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`${checked - errors}/${checked} ok`);
if (errors) process.exit(1);
