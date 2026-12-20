/**
 * ElevenLabs sound-effect generation for 3D Sound Studio.
 *
 * Keys live ONLY in Cloudflare Pages secrets (ELEVENLABS_KEY_1..7), never in
 * this source file and never in the browser bundle, so visitors cannot read
 * them from the app JS. Calls go straight to ElevenLabs — no ORBE hop, no
 * proxy chain.
 *
 * Nothing is generated on load; every job is an explicit user action because
 * each request consumes paid credits.
 */
const ELEVEN_BASE = 'https://api.elevenlabs.io';
const MODEL = 'eleven_text_to_sound_v3';

/**
 * Collect the key pool from Pages secrets. Only configured, non-empty secrets
 * end up in the pool.
 */
function readKeyPool(env) {
  const scope = env ?? {};
  return [1, 2, 3, 4, 5, 6, 7]
    .map((n) => ({ slot: n, key: scope[`ELEVENLABS_KEY_${n}`] }))
    .filter((entry) => typeof entry.key === 'string' && entry.key.trim().length > 0)
    .map((entry) => ({ slot: entry.slot, key: entry.key.trim() }));
}

/**
 * Key rotation state, kept in the Cache API because Pages Functions run in
 * short-lived isolates (a module-level Map resets between requests, which is
 * exactly how the earlier rate limit silently failed).
 *
 * Per key we remember:
 *  - `cooldownUntil`: set on 429 (quota) so we stop hammering a spent key.
 *  - `deadUntil`: set on 401/403 (key revoked/invalid) so we skip it for a day.
 *  - `creditsLeft` / `checkedAt`: last known quota, refreshed rarely.
 */
const KEY_STATE_ORIGIN = 'https://elevenlabs-keys.internal';
const QUOTA_TTL_MS = 5 * 60 * 1000;
const COOLDOWN_QUOTA_MS = 10 * 60 * 1000;
const DEAD_MS = 24 * 60 * 60 * 1000;

function cacheStore() {
  return globalThis.caches?.default ?? null;
}

async function readKeyState(slot) {
  const cache = cacheStore();
  if (!cache) return {};
  try {
    const hit = await cache.match(`${KEY_STATE_ORIGIN}/${slot}`);
    if (!hit) return {};
    return (await hit.json()) ?? {};
  } catch {
    return {};
  }
}

async function writeKeyState(slot, state) {
  const cache = cacheStore();
  if (!cache) return;
  try {
    await cache.put(
      `${KEY_STATE_ORIGIN}/${slot}`,
      new Response(JSON.stringify(state), {
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' },
      }),
    );
  } catch {
    // A cache failure must never break generation.
  }
}

/**
 * Ask ElevenLabs how much quota a key has left.
 * The endpoint returns character_count / character_limit for the account, which
 * is the only quota signal the public API exposes.
 */
async function fetchQuota(key) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${ELEVEN_BASE}/v1/user/subscription`, {
      headers: { 'xi-api-key': key },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    const used = Number(data?.character_count);
    const limit = Number(data?.character_limit);
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return null;
    return { used, limit, left: Math.max(0, limit - used) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Order the pool so the healthiest key is tried first.
 *
 * This is real rotation, not just error fallback: keys on cooldown or marked
 * dead go last, and among the rest the one with the most remaining quota wins.
 * Quota lookups are cached for five minutes so a burst of generations does not
 * turn into a burst of subscription calls.
 */
async function orderKeyPool(pool) {
  const now = Date.now();
  const scored = [];
  for (const entry of pool) {
    const state = await readKeyState(entry.slot);
    let creditsLeft = state.creditsLeft;
    const stale = !state.checkedAt || now - state.checkedAt > QUOTA_TTL_MS;
    if (stale) {
      const quota = await fetchQuota(entry.key);
      if (quota) {
        creditsLeft = quota.left;
        await writeKeyState(entry.slot, {
          ...state,
          creditsLeft: quota.left,
          creditsLimit: quota.limit,
          checkedAt: now,
        });
      }
    }
    const dead = state.deadUntil && state.deadUntil > now;
    const cooling = state.cooldownUntil && state.cooldownUntil > now;
    // Lower rank sorts first: healthy keys before cooling, cooling before dead.
    const rank = dead ? 2 : cooling ? 1 : 0;
    scored.push({ ...entry, rank, creditsLeft: creditsLeft ?? -1, state });
  }
  scored.sort((a, b) => a.rank - b.rank || b.creditsLeft - a.creditsLeft);
  return scored;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function generateOne(prompt, durationSeconds, orderedPool) {
  let lastError = 'Kein ElevenLabs-Key verfügbar.';
  const tried = [];
  for (const entry of orderedPool) {
    // Skip keys we know are dead; still try cooled-down keys as a last resort.
    if (entry.rank === 2 && orderedPool.some((other) => other.rank === 0)) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    try {
      const body = { text: prompt, model_id: MODEL };
      if (typeof durationSeconds === 'number') body.duration_seconds = durationSeconds;

      const response = await fetch(
        `${ELEVEN_BASE}/v1/sound-generation?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: { 'xi-api-key': entry.key, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        },
      );

      if (response.ok) {
        const buffer = await response.arrayBuffer();
        // Refresh the quota estimate: this call just spent some.
        const state = await readKeyState(entry.slot);
        await writeKeyState(entry.slot, {
          ...state,
          cooldownUntil: 0,
          lastUsedAt: Date.now(),
          creditsLeft: Math.max(0, (state.creditsLeft ?? 1) - prompt.length),
        });
        return { ok: true, buffer, contentType: 'audio/mpeg', slot: entry.slot, tried };
      }

      const detail = await response.text();
      lastError = `ElevenLabs ${response.status}: ${detail.slice(0, 180)}`;
      tried.push(entry.slot);
      const now = Date.now();
      const state = await readKeyState(entry.slot);
      if (response.status === 401 || response.status === 403) {
        // Revoked or invalid: do not retry this one for a day.
        await writeKeyState(entry.slot, { ...state, deadUntil: now + DEAD_MS, lastStatus: response.status });
      } else if (response.status === 429) {
        await writeKeyState(entry.slot, {
          ...state,
          cooldownUntil: now + COOLDOWN_QUOTA_MS,
          lastStatus: 429,
        });
      } else {
        // Any other status is a request problem, not a key problem: stop here.
        break;
      }
    } catch (error) {
      lastError = `Netzwerkfehler: ${String(error?.message ?? error)}`;
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: lastError, tried };
}

export async function onRequestPost({ request, env }) {
  // No keys configured means the deployment is misconfigured — fail loudly with
  // JSON instead of throwing on an empty pool.
  const keyPool = readKeyPool(env);
  if (keyPool.length === 0) {
    return json(
      {
        error:
          'Keine ElevenLabs-Keys konfiguriert. Bitte ELEVENLABS_KEY_1..7 als Cloudflare-Pages-Secrets setzen.',
      },
      500,
    );
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Ungültiger JSON-Body.' }, 400);
  }

  const prompt = typeof payload?.prompt === 'string' ? payload.prompt.trim() : '';
  if (prompt.length < 3 || prompt.length > 450) {
    return json({ error: 'Prompt muss zwischen 3 und 450 Zeichen lang sein.' }, 400);
  }

  const duration = Number(payload?.duration_seconds);
  const durationSeconds =
    Number.isFinite(duration) && duration >= 0.5 && duration <= 22 ? duration : undefined;

  const ordered = await orderKeyPool(keyPool);
  const result = await generateOne(prompt, durationSeconds, ordered);
  if (!result.ok) return json({ error: result.error, triedSlots: result.tried ?? [] }, 502);

  return new Response(result.buffer, {
    status: 200,
    headers: {
      'content-type': result.contentType,
      'cache-control': 'no-store',
      'x-sfx-prompt': encodeURIComponent(prompt.slice(0, 120)),
      // Which secret slot served this request — lets the owner see rotation at work.
      'x-sfx-key-slot': String(result.slot ?? ''),
    },
  });
}
