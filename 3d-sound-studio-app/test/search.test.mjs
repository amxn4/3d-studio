/**
 * Offline tests for GET /api/search.
 *
 * Every test injects a mock `fetch` through `createSearchHandler({ fetchImpl })`,
 * so nothing here touches the network. The mock inspects the request URL to
 * decide which source is being called and returns a realistic payload shape
 * (captured from the live APIs, see comments).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSearchHandler,
  classifyLicense,
  openverseUrl,
  wikimediaUrl,
  archiveUrl,
} from '../functions/api/search.js';

const REQUIRED_FIELDS = [
  'id',
  'title',
  'source',
  'url',
  'license',
  'attribution',
  'directAudio',
];
const ALLOWED_LICENSES = ['cc0', 'cc-by', 'cc-by-sa', 'public-domain'];

// ---------------------------------------------------------------------------
// fixtures — shapes mirror real responses
// ---------------------------------------------------------------------------

/** Openverse: { results: [ { id, title, license, license_url, url, creator, duration(ms), attribution } ] } */
const openversePayload = {
  result_count: 3,
  results: [
    {
      id: 'ov-cc0-1',
      title: 'Rain on a tin roof',
      license: 'cc0',
      license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      url: 'https://cdn.example.org/rain-cc0.mp3',
      creator: 'BlueDelta',
      duration: 122000, // milliseconds
      attribution: '"Rain on a tin roof" by BlueDelta is marked with CC0 1.0.',
      foreign_landing_url: 'https://example.org/sounds/1',
    },
    {
      id: 'ov-by-2',
      title: 'Thunder God',
      license: 'by',
      license_url: 'https://creativecommons.org/licenses/by/3.0/',
      url: 'https://cdn.example.org/thunder-by.mp3',
      creator: 'Ivan Tregub (BER)',
      duration: 368000,
      attribution: '"Thunder God" by Ivan Tregub (BER) is licensed under CC BY 3.0.',
      foreign_landing_url: 'https://example.org/track/2',
    },
    {
      id: 'ov-nc-3',
      title: 'Sad piano (non-commercial)',
      license: 'by-nc',
      license_url: 'https://creativecommons.org/licenses/by-nc/4.0/',
      url: 'https://cdn.example.org/sad-nc.mp3',
      creator: 'NC Person',
      duration: 90000,
      attribution: '"Sad piano" by NC Person is licensed under CC BY-NC 4.0.',
      foreign_landing_url: 'https://example.org/track/3',
    },
  ],
};

/** Wikimedia: { query: { pages: { <id>: { title, imageinfo: [ { url, mime, duration, descriptionurl, extmetadata } ] } } } } */
const wikimediaPayload = {
  batchcomplete: '',
  query: {
    pages: {
      '1197421': {
        pageid: 1197421,
        ns: 6,
        title: 'File:Thunder rumble.ogg',
        imageinfo: [
          {
            size: 11932,
            duration: 0.7894784580498866,
            mime: 'application/ogg',
            url: 'https://upload.example.org/commons/c/c8/Thunder_rumble.ogg?utm_source=commons.example.org&utm_campaign=imageinfo',
            descriptionurl: 'https://commons.example.org/wiki/File:Thunder_rumble.ogg',
            extmetadata: {
              ObjectName: { value: 'Thunder rumble' },
              LicenseShortName: { value: 'CC BY-SA 4.0' },
              LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0/' },
              License: { value: 'cc-by-sa-4.0' },
              Artist: { value: '<a href="//commons.example.org/wiki/User:Storm">Storm Chaser</a>' },
              Credit: { value: '<span class="int-own-work">Own work</span>' },
            },
          },
        ],
      },
      '2200002': {
        pageid: 2200002,
        ns: 6,
        title: 'File:No licence given.ogg',
        imageinfo: [
          {
            size: 4000,
            mime: 'audio/ogg',
            url: 'https://upload.example.org/commons/x/No_licence.ogg',
            descriptionurl: 'https://commons.example.org/wiki/File:No_licence.ogg',
            extmetadata: { ObjectName: { value: 'No licence given' } },
          },
        ],
      },
    },
  },
};

/** Internet Archive: { response: { numFound, docs: [ { identifier, title, licenseurl, format } ] } } */
const archivePayload = {
  response: {
    numFound: 3,
    docs: [
      {
        identifier: 'thunder-public-domain',
        title: 'Thunder Sound Library',
        licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/',
        format: ['VBR MP3', 'Ogg Vorbis'],
      },
      {
        identifier: 'thunder-by-nc-nd',
        title: 'Thunder (Demo)',
        licenseurl: 'http://creativecommons.org/licenses/by-nc-nd/3.0/',
        format: ['VBR MP3'],
      },
      {
        identifier: 'thunder-no-licence',
        title: 'Mystery Thunder',
        format: ['VBR MP3'],
      },
    ],
  },
};

/** Wikimedia search-busy answer: HTTP 200, no query, warnings only. */
const wikimediaBusyPayload = {
  batchcomplete: '',
  warnings: { main: { code: 'cirrussearch-too-busy-error', info: 'Search is currently too busy.' } },
};

// ---------------------------------------------------------------------------
// mock fetch
// ---------------------------------------------------------------------------

const okJson = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * @param {{ openverse?: Response|Error, wikimedia?: Response|Error, archive?: Response|Error, onCall?: Function }} routes
 */
function mockFetch(routes = {}) {
  const calls = [];
  const impl = async (input) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    calls.push(url);
    const pick = url.includes('openverse.org')
      ? routes.openverse
      : url.includes('commons.wikimedia.org')
        ? routes.wikimedia
        : url.includes('archive.org')
          ? routes.archive
          : undefined;
    if (pick instanceof Error) throw pick;
    if (pick === undefined) throw new Error(`unexpected URL in test: ${url}`);
    return pick;
  };
  impl.calls = calls;
  return impl;
}

const defaultRoutes = () => ({
  openverse: okJson(openversePayload),
  wikimedia: okJson(wikimediaPayload),
  archive: okJson(archivePayload),
});

const get = (handler, query) =>
  handler({ request: new Request(`https://example.org/api/search${query}`) });

// ---------------------------------------------------------------------------
// (a) NC is excluded — the core commercial-safety test
// ---------------------------------------------------------------------------

test('(a) non-commercial hits are never delivered', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const response = await get(handler, '?q=thunder&limit=20');
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.ok(!body.results.some((r) => r.id === 'openverse:ov-nc-3'), 'CC BY-NC must not be in results');
  assert.ok(!body.results.some((r) => /by-nc/i.test(r.licenseUrl ?? '')), 'no NC licence URL may survive');
  assert.ok(
    body.results.every((r) => !/nc/i.test(r.license)),
    `delivered licences must not contain NC: ${body.results.map((r) => r.license).join(',')}`,
  );

  const excludedNc = body.excluded.find((r) => r.id === 'openverse:ov-nc-3');
  assert.ok(excludedNc, 'the NC hit should be reported in `excluded`');
  assert.equal(excludedNc.license, 'cc-by-nc');
  assert.equal(excludedNc.reason, 'non-commercial');

  const excludedArchiveNc = body.excluded.find((r) => r.id === 'archive:thunder-by-nc-nd');
  assert.ok(excludedArchiveNc, 'archive BY-NC-ND must be excluded');
  assert.equal(excludedArchiveNc.license, 'cc-by-nc-nd');
  assert.equal(excludedArchiveNc.reason, 'non-commercial');
});

test('(a2) unknown licence (no licence field at all) goes to excluded, not results', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const body = await (await get(handler, '?q=thunder&limit=20')).json();

  assert.ok(!body.results.some((r) => r.id === 'archive:thunder-no-licence'));
  assert.ok(!body.results.some((r) => r.id === 'wikimedia:2200002'));
  const unknown = body.excluded.filter((r) => r.license === 'unknown');
  assert.equal(unknown.length, 2, 'both licence-less hits must be marked unknown');
  assert.ok(unknown.every((r) => r.reason === 'unknown-license'));
});

// ---------------------------------------------------------------------------
// (b) CC0 / CC-BY / CC-BY-SA / public domain come through
// ---------------------------------------------------------------------------

test('(b) CC0 and CC-BY pass the filter', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const body = await (await get(handler, '?q=thunder&limit=20')).json();

  const cc0 = body.results.find((r) => r.id === 'openverse:ov-cc0-1');
  assert.ok(cc0, 'CC0 hit must be delivered');
  assert.equal(cc0.license, 'cc0');
  assert.equal(cc0.source, 'openverse');
  assert.equal(cc0.directAudio, true);
  assert.equal(cc0.durationSec, 122, 'Openverse milliseconds must become seconds');
  assert.match(cc0.attribution, /BlueDelta/);

  const by = body.results.find((r) => r.id === 'openverse:ov-by-2');
  assert.ok(by, 'CC BY hit must be delivered');
  assert.equal(by.license, 'cc-by');
  assert.equal(by.durationSec, 368);

  const bySa = body.results.find((r) => r.source === 'wikimedia' && r.id === 'wikimedia:1197421');
  assert.ok(bySa, 'CC BY-SA hit must be delivered');
  assert.equal(bySa.license, 'cc-by-sa');
  assert.equal(bySa.directAudio, true, 'ogg file URL is directly usable');
  assert.ok(!/\?utm_/i.test(bySa.url), 'tracking params must be stripped from the media URL');
  assert.match(bySa.attribution, /Storm Chaser/, 'HTML must be stripped out of the artist name');
  assert.ok(!/<a /.test(bySa.attribution));

  const pd = body.results.find((r) => r.id === 'archive:thunder-public-domain');
  assert.ok(pd, 'public-domain hit must be delivered');
  assert.equal(pd.license, 'public-domain');
  assert.equal(pd.directAudio, false, 'archive advancedsearch yields an item page, not a file');
  assert.equal(pd.url, 'https://archive.org/details/thunder-public-domain');
});

test('(b2) every delivered licence is in the allow-list', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const body = await (await get(handler, '?q=thunder&limit=20')).json();
  assert.ok(body.results.length >= 4, `expected at least 4 safe hits, got ${body.results.length}`);
  for (const result of body.results) {
    assert.ok(
      ALLOWED_LICENSES.includes(result.license),
      `licence "${result.license}" of ${result.id} is not commercially safe`,
    );
  }
});

test('(b3) classifyLicense maps the messy real-world spellings correctly', () => {
  assert.equal(classifyLicense('cc0').allowed, true);
  assert.equal(classifyLicense('CC0').license, 'cc0');
  assert.equal(classifyLicense('Public domain').license, 'public-domain');
  assert.equal(classifyLicense('CC BY 4.0').license, 'cc-by');
  assert.equal(classifyLicense('CC-BY-SA-4.0').license, 'cc-by-sa');
  assert.equal(classifyLicense('Creative Commons Attribution 3.0').license, 'cc-by');

  // NC wins over BY/SA — the trap this filter exists for
  assert.equal(classifyLicense('CC BY-NC-SA 4.0').license, 'cc-by-nc-sa');
  assert.equal(classifyLicense('CC BY-NC-SA 4.0').allowed, false);
  assert.equal(classifyLicense('CC BY-NC 4.0').allowed, false);
  assert.equal(classifyLicense('by-nc-nd').allowed, false);
  assert.equal(classifyLicense('CC BY-ND 4.0').allowed, false);
  assert.equal(classifyLicense('GFDL').allowed, false);
  assert.equal(classifyLicense('').license, 'unknown');
  assert.equal(classifyLicense(undefined, null).allowed, false);
});

// ---------------------------------------------------------------------------
// (c) one failing source must not block the others
// ---------------------------------------------------------------------------

test('(c) a dead source does not block the surviving ones', async () => {
  const routes = defaultRoutes();
  routes.openverse = okJson({ detail: 'boom' }, 500); // hard 500
  const handler = createSearchHandler({ fetchImpl: mockFetch(routes) });
  const response = await get(handler, '?q=thunder&limit=20');
  assert.equal(response.status, 200, 'must not turn a single-source outage into a 5xx');

  const body = await response.json();
  assert.equal(body.sources.openverse, 0);
  assert.ok(body.sources.wikimedia > 0, 'wikimedia results must survive');
  assert.ok(body.sources.archive > 0, 'archive results must survive');
  assert.ok(body.results.length > 0);
  assert.ok(
    body.warnings.some((w) => /Openverse/i.test(w) && /500/.test(w)),
    `warning must name the dead source and reason: ${JSON.stringify(body.warnings)}`,
  );
});

test('(c2) a rejected fetch (DNS/socket error) is contained too', async () => {
  const routes = defaultRoutes();
  routes.archive = new Error('getaddrinfo ENOTFOUND archive.org');
  const handler = createSearchHandler({ fetchImpl: mockFetch(routes) });
  const body = await (await get(handler, '?q=thunder&limit=20')).json();

  assert.equal(body.sources.archive, 0);
  assert.ok(body.results.length > 0);
  assert.ok(body.warnings.some((w) => /Internet Archive/i.test(w)));
});

test('(c3) a hanging source times out and the rest still answer', async () => {
  const routes = defaultRoutes();
  // never resolves on its own; only the AbortController can end it
  routes.openverse = new Response('{}', { status: 200 });
  const hanging = (input, init) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (!url.includes('openverse.org')) return mockFetch(routes)(input, init);
    return new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    });
  };

  const handler = createSearchHandler({ fetchImpl: hanging, timeoutMs: 120 });
  const started = Date.now();
  const response = await get(handler, '?q=thunder&limit=20');
  const elapsed = Date.now() - started;

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(elapsed < 3000, `timeout must fire fast, took ${elapsed}ms`);
  assert.equal(body.sources.openverse, 0);
  assert.ok(body.results.length > 0, 'other sources must still deliver');
  assert.ok(body.warnings.some((w) => /Openverse/i.test(w)));
});

test('(c4) 429 rate limit is reported as such and never retried', async () => {
  const routes = defaultRoutes();
  routes.openverse = new Response('{"detail":"throttled"}', { status: 429 });
  const fetchImpl = mockFetch(routes);
  const handler = createSearchHandler({ fetchImpl });
  const body = await (await get(handler, '?q=thunder&limit=20')).json();

  const openverseCalls = fetchImpl.calls.filter((u) => u.includes('openverse.org'));
  assert.equal(openverseCalls.length, 1, 'no retry storm against a rate-limited source');
  assert.ok(body.warnings.some((w) => /Openverse/i.test(w) && /429/i.test(w)));
  assert.ok(body.results.length > 0);
});

test('(c5) all three sources down: 200, empty results, one warning per source', async () => {
  const handler = createSearchHandler({
    fetchImpl: mockFetch({
      openverse: new Error('ECONNRESET'),
      wikimedia: okJson(wikimediaBusyPayload),
      archive: okJson({ error: { code: 'timeout', info: 'upstream timed out' } }),
    }),
  });
  const response = await get(handler, '?q=thunder&limit=5');
  assert.equal(response.status, 200, 'never a 500 when nothing is deliverable');

  const body = await response.json();
  assert.deepEqual(body.results, []);
  assert.deepEqual(body.sources, { openverse: 0, wikimedia: 0, archive: 0 });
  assert.ok(body.warnings.length >= 3, `expected a warning per source, got ${JSON.stringify(body.warnings)}`);
  assert.ok(body.warnings.some((w) => /alle drei quellen/i.test(w)));
});

test('(c6) Wikimedia "search too busy" (200 + warnings) is a failed source, not an empty success', async () => {
  const routes = defaultRoutes();
  routes.wikimedia = okJson(wikimediaBusyPayload);
  const handler = createSearchHandler({ fetchImpl: mockFetch(routes) });
  const body = await (await get(handler, '?q=thunder&limit=10')).json();

  assert.equal(body.sources.wikimedia, 0);
  assert.ok(body.results.length > 0);
  assert.ok(
    body.warnings.some((w) => /Wikimedia/i.test(w)),
    `busy upstream must surface as a warning, got ${JSON.stringify(body.warnings)}`,
  );
});

// ---------------------------------------------------------------------------
// (d) parameter validation
// ---------------------------------------------------------------------------

test('(d) empty or missing q returns 400', async () => {
  const fetchImpl = mockFetch(defaultRoutes());
  const handler = createSearchHandler({ fetchImpl });

  for (const query of ['', '?q=', '?q=%20%20%20', '?limit=5']) {
    const response = await get(handler, query);
    assert.equal(response.status, 400, `query "${query}" must be rejected`);
    const body = await response.json();
    assert.match(body.error, /"q"/);
  }
  assert.equal(fetchImpl.calls.length, 0, 'a 400 must not hit any upstream');
});

test('(d2) limit is clamped to 1..20 and a bad limit warns', async () => {
  const fetchImpl = mockFetch(defaultRoutes());
  const handler = createSearchHandler({ fetchImpl });

  const tooBig = await (await get(handler, '?q=thunder&limit=999')).json();
  assert.ok(tooBig.results.length <= 20);
  assert.ok(tooBig.warnings.some((w) => /limit/i.test(w)));
  assert.ok(
    fetchImpl.calls.some((u) => /page_size=20/.test(u)),
    'upstream must be asked for at most 20 rows',
  );

  const tooSmall = await (await get(handler, '?q=thunder&limit=0')).json();
  assert.ok(tooSmall.results.length <= 1);
  assert.ok(tooSmall.warnings.some((w) => /limit/i.test(w)));
});

test('(d3) limit=2 caps the merged result list at 2 across all sources', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const body = await (await get(handler, '?q=thunder&limit=2')).json();
  assert.equal(body.results.length, 2);
  assert.equal(body.sources.openverse + body.sources.wikimedia + body.sources.archive, 2);
});

// ---------------------------------------------------------------------------
// (e) contract: JSON-serialisable, required fields, headers, query echo
// ---------------------------------------------------------------------------

test('(e) response is JSON-serialisable and every result carries the required fields', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const response = await get(handler, '?q=thunder&limit=20');
  const body = await response.json();

  // survives a round trip (no cycles, no BigInt, no undefined-only objects)
  const roundTripped = JSON.parse(JSON.stringify(body));
  assert.deepEqual(roundTripped, body);

  assert.equal(body.query, 'thunder');
  assert.ok(Array.isArray(body.results));
  assert.ok(Array.isArray(body.warnings));
  assert.deepEqual(Object.keys(body.sources).sort(), ['archive', 'openverse', 'wikimedia']);

  for (const result of body.results) {
    for (const field of REQUIRED_FIELDS) {
      assert.ok(field in result, `result ${result.id} is missing "${field}"`);
    }
    assert.ok(['openverse', 'wikimedia', 'archive'].includes(result.source));
    assert.equal(typeof result.id, 'string');
    assert.equal(typeof result.title, 'string');
    assert.equal(typeof result.url, 'string');
    assert.equal(typeof result.attribution, 'string');
    assert.equal(typeof result.directAudio, 'boolean');
    assert.ok(result.durationSec === undefined || typeof result.durationSec === 'number');
    assert.ok(result.licenseUrl === undefined || /^https?:\/\//.test(result.licenseUrl));
    // no internal bookkeeping fields may leak
    assert.ok(!('_allowed' in result) && !('_reason' in result));
  }

  assert.equal(body.sources.openverse + body.sources.wikimedia + body.sources.archive, body.results.length);
});

test('(e2) response is cacheable for 5 minutes and typed as JSON', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const response = await get(handler, '?q=thunder&limit=10');
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
  assert.match(response.headers.get('content-type'), /application\/json/);
});

test('(e3) source URLs use the documented endpoints and parameters', () => {
  const ov = new URL(openverseUrl('thunder storm', 5));
  assert.equal(ov.origin + ov.pathname, 'https://api.openverse.org/v1/audio/');
  assert.equal(ov.searchParams.get('q'), 'thunder storm');
  assert.equal(ov.searchParams.get('license_type'), 'commercial,modification');
  assert.equal(ov.searchParams.get('page_size'), '5');

  const wm = new URL(wikimediaUrl('thunder', 7));
  assert.equal(wm.origin + wm.pathname, 'https://commons.wikimedia.org/w/api.php');
  assert.equal(wm.searchParams.get('action'), 'query');
  assert.equal(wm.searchParams.get('format'), 'json');
  assert.equal(wm.searchParams.get('generator'), 'search');
  assert.equal(wm.searchParams.get('gsrsearch'), 'filetype:audio thunder');
  assert.equal(wm.searchParams.get('gsrlimit'), '7');
  assert.equal(wm.searchParams.get('prop'), 'imageinfo');
  assert.equal(wm.searchParams.get('iiprop'), 'url|mime|size|extmetadata');

  const ia = new URL(archiveUrl('thunder', 9));
  assert.equal(ia.origin + ia.pathname, 'https://archive.org/advancedsearch.php');
  assert.equal(ia.searchParams.get('q'), 'thunder AND mediatype:audio');
  assert.deepEqual(ia.searchParams.getAll('fl[]'), ['identifier', 'title', 'licenseurl', 'format']);
  assert.equal(ia.searchParams.get('rows'), '9');
  assert.equal(ia.searchParams.get('output'), 'json');
});

test('(e4) Wikimedia requests carry a descriptive User-Agent', async () => {
  const seen = [];
  const fetchImpl = (input, init) => {
    seen.push({ url: String(input), ua: init?.headers?.['user-agent'] });
    return mockFetch(defaultRoutes())(input, init);
  };
  const handler = createSearchHandler({ fetchImpl });
  await get(handler, '?q=thunder&limit=5');

  for (const call of seen) {
    assert.ok(call.ua, `missing User-Agent for ${call.url}`);
    assert.match(call.ua, /^3d-sound-studio\/1\.0 \(https:\/\/3d-sound-studio\.pages\.dev\)$/);
  }
});

test('(e5) results are spread across sources instead of one source filling the list', async () => {
  const handler = createSearchHandler({ fetchImpl: mockFetch(defaultRoutes()) });
  const body = await (await get(handler, '?q=thunder&limit=6')).json();

  const order = body.results.map((r) => r.source);
  assert.ok(new Set(order).size >= 2, `expected interleaved sources, got ${order.join(',')}`);
  assert.equal(order[0], 'openverse');
  assert.equal(order[1], 'wikimedia');
  assert.equal(order[2], 'archive');
});

test('(e6) duplicate URLs are collapsed', async () => {
  const duplicated = {
    results: [
      { ...openversePayload.results[0] },
      { ...openversePayload.results[0], id: 'ov-cc0-1-copy' },
    ],
  };
  const routes = defaultRoutes();
  routes.openverse = okJson(duplicated);
  const handler = createSearchHandler({ fetchImpl: mockFetch(routes) });
  const body = await (await get(handler, '?q=thunder&limit=20')).json();

  const urls = body.results.filter((r) => r.source === 'openverse').map((r) => r.url);
  assert.equal(urls.length, new Set(urls).size, 'the same file must not appear twice');
});
