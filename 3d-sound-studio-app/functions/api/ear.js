/**
 * "Ear" endpoint: asks a model that can actually HEAR an audio clip what it is.
 *
 * Why this exists: the agent could measure numbers (LUFS, spectrum) but could not
 * tell whether a generated clip sounds like the thing it is supposed to be. A
 * sound agent that cannot listen is half blind.
 *
 * Model: google/gemini-3.1-flash-lite over MartLLM — it was verified to hear a
 * two-tone test correctly ("zwei Töne, der zweite höher") at about $0.0000024 per
 * check, so an ear check costs less than a thousandth of a cent.
 *
 * IMPORTANT — reachability: MartLLM listens on 127.0.0.1:3198 on the host, which
 * Cloudflare cannot reach. This endpoint therefore only works when MARTLLM_URL
 * points at a publicly reachable instance (tunnel or reverse proxy). Without
 * that it returns a clear error instead of pretending the ear is available.
 */

const DEFAULT_GATEWAY = 'http://127.0.0.1:3198';
const MODEL = 'google/gemini-3.1-flash-lite';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function onRequestPost({ request, env }) {
  const gateway = (env?.MARTLLM_URL || DEFAULT_GATEWAY).replace(/\/$/, '');
  const key = env?.MARTLLM_KEY;
  if (!key) {
    return json({ error: 'MARTLLM_KEY fehlt. Als Pages-Secret setzen.' }, 500);
  }
  // A loopback gateway is unreachable from Cloudflare; say so plainly instead of
  // failing with an opaque timeout.
  if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(gateway)) {
    return json(
      {
        error:
          'MARTLLM_URL zeigt auf localhost — von Cloudflare aus nicht erreichbar. ' +
          'Setze MARTLLM_URL auf eine öffentlich erreichbare Adresse (Tunnel/Proxy).',
        gateway,
      },
      503,
    );
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'multipart/form-data mit Feld "audio" erwartet.' }, 400);
  }

  const file = form.get('audio');
  const question =
    typeof form.get('question') === 'string' && form.get('question').trim()
      ? String(form.get('question')).slice(0, 400)
      : 'Was hörst du? Beschreibe das Geräusch in einem kurzen Satz.';

  if (!(file instanceof File) || file.size === 0) {
    return json({ error: 'Keine Audiodatei übermittelt.' }, 400);
  }
  if (file.size > 6 * 1024 * 1024) {
    return json({ error: 'Audiodatei zu gross (max. 6 MB).' }, 413);
  }

  const buffer = await file.arrayBuffer();
  const base64 = base64FromBuffer(buffer);
  // The API wants the container, not the MIME subtype chain.
  const format = (file.type.split('/')[1] || 'wav').split(';')[0].replace('mpeg', 'mp3');

  const body = JSON.stringify({
    model: MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: question },
          { type: 'input_audio', input_audio: { data: base64, format } },
        ],
      },
    ],
    max_tokens: 120,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(`${gateway}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body,
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text();
      return json({ error: `Hör-Modell ${response.status}: ${detail.slice(0, 180)}` }, 502);
    }
    const data = await response.json();
    const answer = data?.choices?.[0]?.message?.content ?? '';
    return json({
      answer: String(answer).trim(),
      model: MODEL,
      costUsd: Number(response.headers.get('x-martllm-cost-usd')) || null,
    });
  } catch (error) {
    return json({ error: `Hör-Modell nicht erreichbar: ${String(error?.message ?? error)}` }, 502);
  } finally {
    clearTimeout(timer);
  }
}

/** Base64 without Node's Buffer, which Pages Functions may not expose. */
function base64FromBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
