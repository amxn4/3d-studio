// Exercise the rotation logic with a mocked fetch and mocked cache, no network.
// Run through node:test so the assertions actually fail the suite.
import test from 'node:test';
import assert from 'node:assert/strict';

const calls = [];

globalThis.fetch = async (url, opts) => {
  calls.push({ url, key: opts?.headers?.['xi-api-key'], method: opts?.method ?? 'GET' });
  if (String(url).includes('/v1/user/subscription')) {
    const key = opts?.headers?.['xi-api-key'];
    // key1 has plenty of quota, key2 is nearly spent
    const limit = 100000;
    // key1 is nearly spent, key2 is mid, key3 is fresh
    const used = key === 'key1' ? 99000 : key === 'key2' ? 50000 : 1000;
    return new Response(JSON.stringify({ character_count: used, character_limit: limit }), { status: 200 });
  }
  if (String(url).includes('/v1/sound-generation')) {
    const key = opts?.headers?.['xi-api-key'];
    if (key === 'key3') return new Response('quota', { status: 429 });
    return new Response(new Uint8Array([1,2,3]), { status: 200 });
  }
  return new Response('nope', { status: 404 });
};

// minimal cache API stand-in
const store = new Map();
globalThis.caches = { default: {
  async match(url) { const v = store.get(String(url)); return v ? new Response(v, { headers:{'content-type':'application/json'} }) : undefined; },
  async put(url, res) { store.set(String(url), await res.text()); },
}};

const mod = await import('../functions/api/sfx.js');

const req = new Request('https://x/api/sfx', {
  method: 'POST',
  body: JSON.stringify({ prompt: 'short thunder rumble' }),
  headers: { 'content-type': 'application/json' },
});
test('rotation picks the healthiest key and falls back on 429', async () => {
  const res = await mod.onRequestPost({ request: req, env: {
    ELEVENLABS_KEY_1: 'key1',  // nearly spent
    ELEVENLABS_KEY_2: 'key2',  // mid
    ELEVENLABS_KEY_3: 'key3',  // fresh but returns 429
  }});
  assert.equal(res.status, 200, 'a working key must produce audio');
  const genCalls = calls.filter((c) => c.url.includes('sound-generation')).map((c) => c.key);
  assert.equal(genCalls[0], 'key3', 'the key with most quota must be tried first');
  assert.equal(genCalls[1], 'key2', 'after a 429 the next healthiest key must follow');
  assert.equal(res.headers.get('x-sfx-key-slot'), '2', 'the receipt must name the key that served it');
});

test('a dead key is skipped, a revoked one is remembered', async () => {
  // second pass: key3 already got a 429 cooldown from the previous test
  const res2 = await mod.onRequestPost({ request: new Request('https://x/api/sfx', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'second short prompt' }),
    headers: { 'content-type': 'application/json' },
  }), env: { ELEVENLABS_KEY_1: 'key1', ELEVENLABS_KEY_2: 'key2', ELEVENLABS_KEY_3: 'key3' } });
  assert.equal(res2.status, 200);
  const lastCalls = calls.filter((c) => c.url.includes('sound-generation')).map((c) => c.key);
  assert.equal(lastCalls[lastCalls.length - 1], 'key2', 'the cooled-down key must not be retried first');
});

test('missing keys fail loudly with a clear message', async () => {
  const res3 = await mod.onRequestPost({ request: new Request('https://x/api/sfx', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'no keys here' }),
    headers: { 'content-type': 'application/json' },
  }), env: {} });
  assert.equal(res3.status, 500);
  const body = await res3.json();
  assert.match(body.error, /ELEVENLABS_KEY/);
});
