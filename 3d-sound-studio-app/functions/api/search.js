/**
 * Keyless sound search for 3D Sound Studio: GET /api/search?q=<term>&limit=<1..20>
 *
 * Three sources, all without API keys:
 *   - Openverse Audio    https://api.openverse.org/v1/audio/
 *   - Wikimedia Commons  https://commons.wikimedia.org/w/api.php
 *   - Internet Archive   https://archive.org/advancedsearch.php
 *
 * Why this exists: the agent layer used to be able to "find" sounds only by
 * paying ElevenLabs for generation. This endpoint lets the agent look up real,
 * licensed recordings first and spend credits only when nothing fits.
 *
 * License policy (hard requirement, the app is used commercially):
 *   deliver  -> CC0, CC BY, CC BY-SA, public domain
 *   reject   -> anything with NC (non-commercial) or ND (no derivatives),
 *               GFDL/GPL/"other", and everything without a readable licence.
 *   Unlicensed/unknown hits never enter `results`; they land in `excluded`
 *   with a `reason` so the UI/agent can still show "found, but not usable".
 *
 * Robustness: every source gets its own AbortController with a ~6 s budget and
 * a Promise.race fallback, so a hanging upstream can never hold the request.
 * One dead source degrades to a warning; all three dead still returns HTTP 200
 * with empty `results` and three warnings. This endpoint never answers 500.
 *
 * Openverse allows roughly 20 anonymous requests/minute and ~200/day, so there
 * are deliberately NO retries here (a retry storm would burn the quota) and the
 * response is cacheable for 5 minutes.
 */

const USER_AGENT = '3d-sound-studio/1.0 (https://3d-sound-studio.pages.dev)';
const FETCH_TIMEOUT_MS = 6000;
const MAX_LIMIT = 20;
const DEFAULT_LIMIT = 10;
const MAX_QUERY_LENGTH = 120;
const CACHE_CONTROL = 'public, max-age=300';

const OPENVERSE_ENDPOINT = 'https://api.openverse.org/v1/audio/';
const WIKIMEDIA_ENDPOINT = 'https://commons.wikimedia.org/w/api.php';
const ARCHIVE_ENDPOINT = 'https://archive.org/advancedsearch.php';

const SOURCE_NAMES = /** @type {const} */ (['openverse', 'wikimedia', 'archive']);

/** Extensions we treat as directly playable audio files. */
const AUDIO_EXTENSIONS = ['mp3', 'ogg', 'oga', 'opus', 'wav', 'flac', 'm4a', 'aac', 'aif', 'aiff', 'wma', 'mp4', 'webm'];

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const json = (body, status = 200, cacheControl = 'no-store') =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
    },
  });

/** Strip HTML tags/entities that Wikimedia metadata embeds (`Artist`, `Credit`). */
function stripHtml(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Drop tracking params (`?utm_source=…`) that Wikimedia appends to file URLs. */
function stripTracking(url) {
  if (typeof url !== 'string' || url.length === 0) return undefined;
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_')) parsed.searchParams.delete(key);
    }
    const query = parsed.searchParams.toString();
    return query ? `${parsed.origin}${parsed.pathname}?${query}` : `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function extensionOf(url) {
  if (typeof url !== 'string') return '';
  const clean = url.split('?')[0].split('#')[0];
  const match = /\.([a-z0-9]+)$/i.exec(clean);
  return match ? match[1].toLowerCase() : '';
}

/** "https://x.tld/a.ogg" -> true; landing pages and images -> false. */
function looksLikeAudioFile(url, mime) {
  if (typeof mime === 'string' && mime.length > 0) {
    const normalized = mime.toLowerCase();
    if (normalized.startsWith('audio/')) return true;
    if (normalized === 'application/ogg' || normalized === 'application/x-ogg') return true;
    if (normalized.startsWith('video/')) return false;
  }
  return AUDIO_EXTENSIONS.includes(extensionOf(url));
}

function toSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return undefined;
  return Math.round(number * 1000) / 1000;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
    // Wikimedia hands back `pageid` as a number, Archive sometimes too.
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (Array.isArray(value)) {
      const found = value.find(
        (entry) => (typeof entry === 'string' && entry.trim().length > 0) || typeof entry === 'number',
      );
      if (found !== undefined) return String(found).trim();
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// licence classification
// ---------------------------------------------------------------------------

/**
 * Normalise whatever a source calls its licence into a small, checkable set.
 *
 * Returns `{ license, allowed, licenseUrl, reason }` where `license` is one of
 * 'cc0' | 'cc-by' | 'cc-by-sa' | 'public-domain' | 'cc-by-nc' | 'cc-by-nd' |
 * 'cc-by-nc-sa' | 'cc-by-nc-nd' | 'gfdl' | 'other' | 'unknown'.
 *
 * NC/ND are tested before BY/SA because "CC BY-NC-SA" also contains "by" and
 * "sa"; testing BY first would let a non-commercial track through.
 */
export function classifyLicense(...rawValues) {
  const parts = [];
  let licenseUrl;

  for (const raw of rawValues) {
    if (raw == null) continue;
    if (typeof raw === 'string') {
      if (raw.trim().length > 0) parts.push(raw.trim());
      if (/^https?:\/\//i.test(raw.trim())) licenseUrl = licenseUrl ?? raw.trim();
    } else if (typeof raw === 'object') {
      // extmetadata-style { value, ... } entries
      if (raw.value != null) {
        const inner = classifyLicense(raw.value);
        if (inner.allowed && !licenseUrl) licenseUrl = inner.licenseUrl;
        parts.push(inner.license === 'unknown' ? '' : inner.license);
      }
    }
  }

  const haystack = parts.join(' | ').toLowerCase().replace(/\s+/g, ' ');
  if (haystack.length === 0) return { license: 'unknown', allowed: false, licenseUrl, reason: 'unknown-license' };

  const has = (pattern) => pattern.test(haystack);

  if (has(/cc[- ]?0|cc-zero|publicdomain\/zero|zero\/1\.0/)) {
    return { license: 'cc0', allowed: true, licenseUrl: licenseUrl ?? 'https://creativecommons.org/publicdomain/zero/1.0/' };
  }

  const nonCommercial = has(/by-nc|nc-|non-?commercial|(^|[^a-z])nc([^a-z]|$)/);
  const noDerivatives = has(/by-nd|nd-|no-?deriv|(^|[^a-z])nd([^a-z]|$)/);
  const shareAlike = has(/by-sa|sa-|share-?alike|(^|[^a-z])sa([^a-z]|$)/);
  const attribution = has(/by-|(^|[^a-z])by([^a-z]|$)|cc[- ]?by|attribution/);

  if (nonCommercial && noDerivatives) return { license: 'cc-by-nc-nd', allowed: false, licenseUrl, reason: 'non-commercial' };
  if (nonCommercial && shareAlike) return { license: 'cc-by-nc-sa', allowed: false, licenseUrl, reason: 'non-commercial' };
  if (nonCommercial) return { license: 'cc-by-nc', allowed: false, licenseUrl, reason: 'non-commercial' };
  if (noDerivatives) return { license: 'cc-by-nd', allowed: false, licenseUrl, reason: 'no-derivatives' };
  if (shareAlike && attribution) return { license: 'cc-by-sa', allowed: true, licenseUrl };
  if (shareAlike) return { license: 'cc-by-sa', allowed: true, licenseUrl };
  if (attribution) return { license: 'cc-by', allowed: true, licenseUrl };
  if (has(/public[ -]?domain|publicdomain\/mark|(^|[^a-z])pdm?([^a-z]|$)/)) {
    return { license: 'public-domain', allowed: true, licenseUrl: licenseUrl ?? 'https://creativecommons.org/publicdomain/mark/1.0/' };
  }
  if (has(/gfdl|gpl|fdl|fal/)) return { license: 'gfdl', allowed: false, licenseUrl, reason: 'copyleft-license' };
  return { license: 'unknown', allowed: false, licenseUrl, reason: 'unknown-license' };
}

function buildAttribution(title, creator, license, licenseUrl, landingUrl) {
  const by = creator ? ` von ${creator}` : '';
  const lic = licenseUrl ? ` — ${license} (${licenseUrl})` : ` — ${license}`;
  const where = landingUrl ? ` | ${landingUrl}` : '';
  return `"${title}"${by}${lic}${where}`;
}

// ---------------------------------------------------------------------------
// network helper: one request, own AbortController, hard time budget
// ---------------------------------------------------------------------------

class SourceError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'SourceError';
    this.status = status;
    this.code = code;
  }
}

async function fetchJson(fetchImpl, url, { timeoutMs, label }) {
  const controller = new AbortController();
  let timer;
  let timedOut = false;

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        /* older runtimes: abort is best effort */
      }
      reject(new SourceError(`Zeitüberschreitung nach ${Math.round(timeoutMs / 100) / 10} s`, { code: 'timeout' }));
    }, timeoutMs);
    // Deliberately NOT unref'd: while a request hangs, this timer is the only
    // thing that will ever settle the promise, so it must keep the runtime alive.
  });

  const request = (async () => {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response || typeof response !== 'object') {
      throw new SourceError('Leere Antwort');
    }
    if (!response.ok) {
      const status = Number(response.status);
      const hint =
        status === 429
          ? 'Rate-Limit erreicht (HTTP 429) — bitte später erneut versuchen, kein Retry-Sturm'
          : `HTTP ${status}`;
      throw new SourceError(hint, { status, code: status === 429 ? 'rate-limit' : 'http' });
    }
    const text = typeof response.text === 'function' ? await response.text() : '';
    try {
      return JSON.parse(text);
    } catch {
      throw new SourceError('Antwort ist kein gültiges JSON', { code: 'invalid-json' });
    }
  })();

  // The loser of the race may still settle later (e.g. abort surfaces as a
  // rejection after the timeout won). Swallow it so Node never logs an
  // unhandled rejection.
  request.catch(() => {});

  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (timedOut) throw new SourceError(`${label}: Zeitüberschreitung`, { code: 'timeout' });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// source adapters: remote payload -> normalised candidates + meta
// ---------------------------------------------------------------------------

export function openverseUrl(query, limit) {
  const params = new URLSearchParams({
    q: query,
    license_type: 'commercial,modification',
    page_size: String(limit),
  });
  return `${OPENVERSE_ENDPOINT}?${params.toString()}`;
}

export function wikimediaUrl(query, limit) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: `filetype:audio ${query}`,
    gsrnamespace: '6',
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|mime|size|extmetadata',
  });
  return `${WIKIMEDIA_ENDPOINT}?${params.toString()}`;
}

export function archiveUrl(query, limit) {
  const params = new URLSearchParams();
  params.set('q', `${query} AND mediatype:audio`);
  for (const field of ['identifier', 'title', 'licenseurl', 'format']) params.append('fl[]', field);
  params.set('rows', String(limit));
  params.set('output', 'json');
  return `${ARCHIVE_ENDPOINT}?${params.toString()}`;
}

function adaptOpenverse(payload) {
  const items = Array.isArray(payload?.results) ? payload.results : [];
  return items.map((item) => {
    const title = firstString(item?.title) ?? 'Openverse-Audio';
    const licenseInfo = classifyLicense(item?.license, item?.license_url, item?.license_version);
    const audioUrl = firstString(item?.url);
    const landing = firstString(item?.foreign_landing_url, item?.detail_url);
    const durationSec = toSeconds(typeof item?.duration === 'number' ? item.duration / 1000 : item?.duration);
    return {
      id: `openverse:${firstString(item?.id) ?? audioUrl ?? title}`,
      title,
      source: 'openverse',
      url: audioUrl ?? landing,
      durationSec,
      license: licenseInfo.license,
      licenseUrl: licenseInfo.licenseUrl ?? firstString(item?.license_url),
      attribution:
        firstString(item?.attribution) ??
        buildAttribution(title, firstString(item?.creator), licenseInfo.license, licenseInfo.licenseUrl, landing),
      directAudio: Boolean(audioUrl),
      // internal, stripped before the response leaves the function
      _reason: licenseInfo.reason,
      _allowed: licenseInfo.allowed,
    };
  });
}

function adaptWikimedia(payload) {
  const pages = payload?.query?.pages;
  if (!pages || typeof pages !== 'object') return [];
  const candidates = [];
  for (const page of Object.values(pages)) {
    const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : undefined;
    if (!info) continue;

    const url = stripTracking(firstString(info.url, info.descriptionurl));
    const mime = firstString(info.mime);
    const isAudio = looksLikeAudioFile(url, mime);
    if (!isAudio) continue; // filetype:audio should prevent this, but never trust it

    const meta = info.extmetadata ?? {};
    const value = (key) => meta?.[key]?.value;
    const licenseInfo = classifyLicense(
      value('LicenseShortName'),
      value('LicenseUrl'),
      value('License'),
      value('UsageTerms'),
    );

    const title =
      firstString(value('ObjectName'), String(page?.title ?? '').replace(/^File:/, '')) ?? 'Wikimedia-Audio';
    const creator = stripHtml(value('Artist') ?? value('Credit')) || undefined;
    const durationSec = toSeconds(info.duration ?? value('Length'));

    candidates.push({
      id: `wikimedia:${firstString(page?.pageid, page?.title) ?? url ?? title}`,
      title,
      source: 'wikimedia',
      url: url ?? firstString(info.descriptionurl),
      durationSec,
      license: licenseInfo.license,
      licenseUrl: licenseInfo.licenseUrl ?? firstString(value('LicenseUrl')),
      attribution: buildAttribution(
        title,
        creator,
        firstString(value('LicenseShortName')) ?? licenseInfo.license,
        licenseInfo.licenseUrl ?? firstString(value('LicenseUrl')),
        firstString(info.descriptionurl),
      ),
      directAudio: isAudio,
      _reason: licenseInfo.reason,
      _allowed: licenseInfo.allowed,
    });
  }
  return candidates;
}

function adaptArchive(payload) {
  const docs = payload?.response?.docs;
  if (!Array.isArray(docs)) return [];
  return docs.map((doc) => {
    const identifier = firstString(doc?.identifier);
    const title = firstString(doc?.title) ?? identifier ?? 'Internet-Archive-Audio';
    const licenseInfo = classifyLicense(doc?.licenseurl);
    const landing = identifier ? `https://archive.org/details/${encodeURIComponent(identifier)}` : undefined;
    return {
      id: `archive:${identifier ?? title}`,
      title,
      source: 'archive',
      url: landing,
      // Advanced Search knows item metadata only; the concrete file name lives in
      // https://archive.org/metadata/<identifier>, so this is not a direct file URL.
      durationSec: undefined,
      license: licenseInfo.license,
      licenseUrl: licenseInfo.licenseUrl,
      attribution: buildAttribution(title, undefined, licenseInfo.license, licenseInfo.licenseUrl, landing),
      directAudio: false,
      _reason: licenseInfo.reason,
      _allowed: licenseInfo.allowed,
    };
  });
}

// ---------------------------------------------------------------------------
// handler
// ---------------------------------------------------------------------------

function parseLimit(raw) {
  if (raw == null || raw === '') return { limit: DEFAULT_LIMIT, clamped: false };
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return { limit: DEFAULT_LIMIT, clamped: true };
  if (parsed < 1) return { limit: 1, clamped: true };
  if (parsed > MAX_LIMIT) return { limit: MAX_LIMIT, clamped: true };
  return { limit: parsed, clamped: false };
}

/** Round-robin so one fast source cannot starve the others in `results`. */
function interleave(groups, limit) {
  const out = [];
  const longest = groups.reduce((max, group) => Math.max(max, group.length), 0);
  for (let index = 0; index < longest && out.length < limit; index += 1) {
    for (const group of groups) {
      if (out.length >= limit) break;
      if (index < group.length) out.push(group[index]);
    }
  }
  return out;
}

function publicShape(candidate) {
  const { _allowed, _reason, ...rest } = candidate;
  return rest;
}

/**
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 *   `fetchImpl` exists so tests run fully offline against a mock.
 */
export function createSearchHandler(options = {}) {
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : FETCH_TIMEOUT_MS;

  const runSource = async (name, url, adapt) => {
    try {
      const payload = await fetchJson(fetchImpl, url, { timeoutMs, label: name });
      if (payload && payload.error && !payload.query && !payload.response) {
        const info = firstString(payload.error?.info, payload.error?.code) ?? 'unbekannter Fehler';
        throw new SourceError(info, { code: String(payload.error?.code ?? 'api-error') });
      }
      if (payload && payload.warnings && !payload.query && !payload.response) {
        const warning = Array.isArray(payload.warnings) ? payload.warnings[0] : Object.values(payload.warnings)[0];
        const info = firstString(warning?.info, warning?.code) ?? 'Suchdienst nicht verfügbar';
        throw new SourceError(info, { code: String(warning?.code ?? 'upstream-busy') });
      }
      return { ok: true, name, candidates: adapt(payload) };
    } catch (error) {
      const message =
        error instanceof SourceError
          ? error.message
          : `Netzwerkfehler: ${String(error?.message ?? error)}`.slice(0, 160);
      return { ok: false, name, error: message, code: error?.code };
    }
  };

  return async function onRequestGet(context) {
    const request = typeof context?.url === 'string' ? context : context?.request;
    let url;
    try {
      url = new URL(request?.url ?? 'https://localhost/api/search');
    } catch {
      return json({ error: 'Ungültige Anfrage.' }, 400);
    }

    const rawQuery = (url.searchParams.get('q') ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (rawQuery.length === 0) {
      return json(
        { error: 'Parameter "q" fehlt oder ist leer. Beispiel: /api/search?q=thunder&limit=10' },
        400,
      );
    }
    const query = rawQuery.slice(0, MAX_QUERY_LENGTH);
    const { limit, clamped } = parseLimit(url.searchParams.get('limit'));

    const warnings = [];
    if (query.length !== rawQuery.length) {
      warnings.push(`Suchbegriff auf ${MAX_QUERY_LENGTH} Zeichen gekürzt.`);
    }
    if (clamped) {
      warnings.push(`Parameter "limit" ungültig — auf ${limit} gesetzt (erlaubt: 1..${MAX_LIMIT}).`);
    }

    const [openverse, wikimedia, archive] = await Promise.all([
      runSource('openverse', openverseUrl(query, limit), adaptOpenverse),
      runSource('wikimedia', wikimediaUrl(query, limit), adaptWikimedia),
      runSource('archive', archiveUrl(query, limit), adaptArchive),
    ]);

    const runs = [openverse, wikimedia, archive];
    const labels = { openverse: 'Openverse', wikimedia: 'Wikimedia Commons', archive: 'Internet Archive' };

    const delivered = [];
    const excluded = [];
    const perSource = { openverse: [], wikimedia: [], archive: [] };

    for (const run of runs) {
      if (!run.ok) {
        warnings.push(`${labels[run.name]} nicht erreichbar: ${run.error}`);
        continue;
      }
      let filteredOut = 0;
      for (const candidate of run.candidates) {
        if (candidate._allowed && candidate.url) {
          perSource[run.name].push(candidate);
        } else {
          filteredOut += 1;
          excluded.push({
            id: candidate.id,
            title: candidate.title,
            source: candidate.source,
            license: candidate.license,
            licenseUrl: candidate.licenseUrl,
            reason: candidate._allowed ? 'missing-url' : candidate._reason ?? 'unknown-license',
          });
        }
      }
      if (run.candidates.length > 0 && perSource[run.name].length === 0) {
        warnings.push(
          `${labels[run.name]}: ${run.candidates.length} Treffer, aber keiner mit kommerziell nutzbarer Lizenz (${filteredOut} ausgeschlossen).`,
        );
      }
    }

    const merged = interleave([perSource.openverse, perSource.wikimedia, perSource.archive], limit);

    // last line of defence: no duplicate URL, no duplicate id
    const seenUrls = new Set();
    const seenIds = new Set();
    const results = [];
    for (const candidate of merged) {
      if (seenIds.has(candidate.id) || seenUrls.has(candidate.url)) continue;
      seenIds.add(candidate.id);
      seenUrls.add(candidate.url);
      results.push(publicShape(candidate));
    }

    const sources = { openverse: 0, wikimedia: 0, archive: 0 };
    for (const result of results) sources[result.source] += 1;

    if (results.length === 0) {
      const failed = runs.filter((run) => !run.ok);
      if (failed.length === runs.length) {
        warnings.push('Alle drei Quellen sind ausgefallen — leeres Ergebnis statt Fehler. Bitte später erneut versuchen.');
      } else if (excluded.length > 0) {
        warnings.push('Es gab Treffer, aber keine mit kommerziell nutzbarer Lizenz (CC0/CC BY/CC BY-SA/Public Domain).');
      } else {
        warnings.push('Keine Treffer für diesen Suchbegriff.');
      }
    }

    return json(
      {
        query,
        results,
        excluded: excluded.slice(0, MAX_LIMIT * 2),
        warnings,
        sources,
      },
      200,
      CACHE_CONTROL,
    );
  };
}

export const onRequestGet = createSearchHandler();

export const __testing = { SOURCE_NAMES, MAX_LIMIT, CACHE_CONTROL, USER_AGENT, interleave, parseLimit };
