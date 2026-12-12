'use strict';
// Plain HTTPS GET for the build sites that answer without a browser (paste hosts, Maxroll). Closed host list, size and time limits.
const { hostAllowed } = require('./import-input.cjs');
const { fail, FollowError } = require('./follow-errors.cjs');

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'GuiaDoExilado (build import)';

function statusError(status) {
  if (status === 404 || status === 410) return 'not-found';
  if (status === 401 || status === 403 || status === 429 || status === 503) return 'blocked';
  return 'network';
}

async function readLimited(resp, maxBytes) {
  const declared = Number(resp.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) fail('invalid');
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > maxBytes) fail('invalid');
    return buf.toString('utf8');
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      fail('invalid');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

// hosts = the allowed hosts for this request and its redirects.
async function fetchText(
  url,
  {
    hosts,
    accept = '*/*',
    body = null,
    fetchImpl = globalThis.fetch,
    timeoutMs = TIMEOUT_MS,
    maxBytes = MAX_BYTES,
  } = {},
) {
  // body (JSON text) makes it a POST, which never follows a redirect.
  const post = typeof body === 'string';
  let target = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (target.protocol !== 'https:' || !hostAllowed(target.hostname, hosts)) fail('unsupported');
    let resp;
    try {
      resp = await fetchImpl(target.toString(), {
        method: post ? 'POST' : 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT, Accept: accept, ...(post ? { 'Content-Type': 'application/json' } : {}) },
        ...(post ? { body } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      fail('network');
    }
    // A body not read keeps the connection busy: dropped before following a redirect or failing.
    if (!resp.ok) resp.body?.cancel?.().catch(() => undefined);
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc || post) fail('network');
      target = new URL(loc, target);
      continue;
    }
    if (!resp.ok) fail(statusError(resp.status));
    try {
      return await readLimited(resp, maxBytes);
    } catch (err) {
      if (err instanceof FollowError) throw err;
      fail('network');
    }
  }
  fail('network');
}

async function fetchJson(url, opts = {}) {
  const text = await fetchText(url, { accept: 'application/json', ...opts });
  try {
    return JSON.parse(text);
  } catch {
    return fail('invalid');
  }
}

Object.assign(exports, { fetchText, fetchJson, statusError, MAX_BYTES });
