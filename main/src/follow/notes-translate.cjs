'use strict';
// Build notes (Mobalytics etc.) come in English: translated to Portuguese with DeepL API Free (the player's own key), gem names kept.
// Cached on disk; any failure gives null and the tab shows the original. The text itself is never logged.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { dlog } = require('../app/debug-log.cjs');

const ENDPOINT_FREE = 'https://api-free.deepl.com/v2/translate';
const ENDPOINT_PRO = 'https://api.deepl.com/v2/translate';
const TIMEOUT_MS = 8000;
// DeepL accepts up to 50 texts and about 128 KiB per request.
const MAX_TEXTS = 50;
const MAX_REQUEST_CHARS = 100000;
const MAX_TEXT = 12000;
const MAX_TERMS = 400;
const CACHE_MAX = 500;
const TAG_OPEN = '<x>';
const TAG_CLOSE = '</x>';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Terms (biggest first, case-insensitive, whole words) are wrapped in <x>..</x>, which DeepL leaves untouched (ignore_tags).
// The rest of the text is XML-escaped because tag_handling is on.
function protectTerms(text, terms) {
  const list = [...new Set((terms || []).map((t) => String(t || '').trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!list.length) return escapeXml(text);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += escapeXml(text.slice(last, m.index)) + TAG_OPEN + escapeXml(m[0]) + TAG_CLOSE;
    last = m.index + m[0].length;
  }
  return out + escapeXml(text.slice(last));
}

// Tags off, entities back.
function restoreTerms(text) {
  return unescapeXml(text.replace(/<\/?x>/g, ''));
}

const countTags = (s) => (s.match(/<x>/g) || []).length;

// Paragraph blocks (blank-line separated) and the separators between them, so the layout comes back as it was.
function splitBlocks(text) {
  const parts = text.split(/(\n\s*\n)/);
  const blocks = [];
  const seps = [];
  parts.forEach((p, i) => (i % 2 ? seps : blocks).push(p));
  return { blocks, seps };
}

// Requests of at most MAX_TEXTS texts and MAX_REQUEST_CHARS characters; each item is an index into the blocks.
function batchBlocks(blocks) {
  const batches = [];
  let cur = [];
  let chars = 0;
  blocks.forEach((b, i) => {
    if (cur.length && (cur.length >= MAX_TEXTS || chars + b.length > MAX_REQUEST_CHARS)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(i);
    chars += b.length;
  });
  if (cur.length) batches.push(cur);
  return batches;
}

// The reply is { translations: [{ text }] }, one per text sent, in order.
function readReply(data, expected) {
  const list = data?.translations;
  if (!Array.isArray(list) || list.length !== expected) return null;
  const out = list.map((t) => t?.text);
  return out.every((t) => typeof t === 'string') ? out : null;
}

class DeeplError extends Error {}

const codeOf = (status) => (status === 403 ? 'bad-key' : status === 456 ? 'quota' : status === 429 ? 'rate' : `http-${status}`);

async function requestBatch(texts, key, fetchImpl) {
  const resp = await fetchImpl(key.endsWith(':fx') ? ENDPOINT_FREE : ENDPOINT_PRO, {
    method: 'POST',
    headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: texts, source_lang: 'EN', target_lang: 'PT-BR', tag_handling: 'xml', ignore_tags: ['x'], preserve_formatting: true }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!resp.ok) throw new DeeplError(codeOf(resp.status));
  const out = readReply(await resp.json(), texts.length);
  if (!out) throw new DeeplError('shape');
  return out;
}

// null on any failure or without a key (the caller shows the original). Never logs the text or the key.
async function translateToPt(text, terms, { fetchImpl = globalThis.fetch, key = '' } = {}) {
  const src = String(text || '');
  const apiKey = String(key || '').trim();
  if (!apiKey || !src.trim() || src.length > MAX_TEXT) return null;
  const list = Array.isArray(terms) ? terms.slice(0, MAX_TERMS) : [];
  try {
    const { blocks, seps } = splitBlocks(src.replace(/\r\n?/g, '\n'));
    const protectedBlocks = blocks.map((b) => protectTerms(b, list));
    const done = [...protectedBlocks];
    // Blank blocks are not sent.
    const sendable = protectedBlocks.map((b, i) => (b.trim() ? i : -1)).filter((i) => i >= 0);
    for (const batch of batchBlocks(sendable.map((i) => protectedBlocks[i]))) {
      const idx = batch.map((n) => sendable[n]);
      const out = await requestBatch(idx.map((i) => protectedBlocks[i]), apiKey, fetchImpl);
      idx.forEach((i, n) => (done[i] = out[n]));
    }
    // A lost tag would let a gem name be translated: better to show the original.
    if (countTags(done.join('')) < countTags(protectedBlocks.join(''))) {
      dlog('notas: tradução descartada', { code: 'tag-lost' });
      return null;
    }
    return done.map((b, i) => restoreTerms(b) + (seps[i] ?? '')).join('');
  } catch (err) {
    dlog('notas: tradução falhou', { code: err instanceof DeeplError ? err.message : err?.name === 'TimeoutError' ? 'timeout' : 'error' });
    return null;
  }
}

// --- disk cache (userData/notes-pt-cache.json): oldest entries go first ---
let cacheFile = '';
let cache = null;

function initCache(file) {
  cacheFile = file;
  cache = null;
}

function loadCache() {
  if (cache) return cache;
  cache = [];
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (Array.isArray(raw)) cache = raw.filter((e) => e && typeof e.k === 'string' && typeof e.v === 'string').slice(-CACHE_MAX);
  } catch {
    /* no cache yet or damaged: starts empty */
  }
  return cache;
}

function saveCache() {
  const tmp = cacheFile + '.tmp';
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(cache), 'utf8');
    fs.renameSync(tmp, cacheFile);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* never written */
    }
  }
}

const cacheKey = (text, terms) =>
  crypto.createHash('sha1').update(String(text)).update('\0').update([...new Set(terms)].sort().join('\n')).digest('hex');

async function translateCached(text, terms, opts) {
  const list = Array.isArray(terms) ? terms.map((t) => String(t || '')).filter(Boolean) : [];
  // No key: no network and no cache lookup.
  if (!String(opts?.key || '').trim()) return null;
  if (!cacheFile) return translateToPt(text, list, opts);
  const key = cacheKey(text, list);
  const entries = loadCache();
  const hit = entries.find((e) => e.k === key);
  if (hit) return hit.v;
  const out = await translateToPt(text, list, opts);
  if (out != null) {
    entries.push({ k: key, v: out });
    if (entries.length > CACHE_MAX) entries.splice(0, entries.length - CACHE_MAX);
    saveCache();
  }
  return out;
}

Object.assign(exports, { protectTerms, restoreTerms, splitBlocks, batchBlocks, readReply, translateToPt, translateCached, initCache });
