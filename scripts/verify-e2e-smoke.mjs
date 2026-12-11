import assert from 'node:assert/strict';

const MENU_ORIGIN = (process.env.DINGZI_MENU_ORIGIN || 'https://dingzi-menu.amaanmalik12.workers.dev').replace(/\/$/, '');
const STAFF_ORIGIN = (process.env.DINGZI_STAFF_ORIGIN || 'https://dingzi-staff.amaanmalik12.workers.dev').replace(/\/$/, '');

async function fetchWithTimeout(url, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  return res;
}

async function run() {
  console.log(`Running Dingzi E2E Smoke Suite against:\n  Guest: ${MENU_ORIGIN}\n  Staff: ${STAFF_ORIGIN}`);

  // 1. Both Workers report healthy DB + split-origin role
  const [menuHealthRes, staffHealthRes] = await Promise.all([
    fetchWithTimeout(`${MENU_ORIGIN}/api/health`),
    fetchWithTimeout(`${STAFF_ORIGIN}/api/health`),
  ]);
  assert.equal(menuHealthRes.status, 200, 'Guest /api/health must return 200');
  assert.equal(staffHealthRes.status, 200, 'Staff /api/health must return 200');
  const menuHealth = await menuHealthRes.json();
  const staffHealth = await staffHealthRes.json();
  assert.equal(menuHealth.ready, true, 'Guest health ready=true');
  assert.equal(staffHealth.ready, true, 'Staff health ready=true');
  assert.ok((menuHealthRes.headers.get('cache-control') || '').includes('no-store'), 'Health must be no-store');

  // 2. Security headers & split-origin isolation (guest origin blocks staff login)
  assert.ok(menuHealthRes.headers.get('x-content-type-options') === 'nosniff', 'nosniff header required');
  const blockedLogin = await fetchWithTimeout(`${MENU_ORIGIN}/login`, { redirect: 'manual' });
  assert.ok([301, 302, 307, 308, 403, 404].includes(blockedLogin.status), `Guest /login must redirect or block (got ${blockedLogin.status})`);

  // 3. Public venue discovery & single-roundtrip menu bundle
  const cafesRes = await fetchWithTimeout(`${MENU_ORIGIN}/api/cafes`);
  assert.equal(cafesRes.status, 200, 'GET /api/cafes must return 200');
  const cafes = await cafesRes.json();
  assert.ok(Array.isArray(cafes) && cafes.length > 0, 'At least one active venue expected');
  const firstVenue = cafes.find(c => c.slug) || cafes[0];
  assert.ok(firstVenue?.slug, 'Active venue must have a slug');

  const bundleRes = await fetchWithTimeout(
    `${MENU_ORIGIN}/api/public/venue-by-slug/${encodeURIComponent(firstVenue.slug)}?bundle=1`,
  );
  assert.equal(bundleRes.status, 200, `Single-roundtrip menu bundle for ${firstVenue.slug} must return 200`);
  const bundle = await bundleRes.json();
  assert.ok(bundle.restaurant?.id, 'Bundle must include restaurant');
  assert.ok(Array.isArray(bundle.menu?.categories), 'Bundle must include menu.categories');
  assert.ok(Array.isArray(bundle.menu?.items), 'Bundle must include menu.items');

  // 4. Redaction check: public bundle must never leak sensitive operational config keys
  const cfg = bundle.restaurant.venueConfig || {};
  assert.equal('dailyOrderPin' in cfg, false, 'Public bundle must not leak dailyOrderPin');
  assert.equal('posOutboundWebhookUrl' in cfg, false, 'Public bundle must not leak posOutboundWebhookUrl');
  assert.equal('kitchenPrinterUrl' in cfg, false, 'Public bundle must not leak kitchenPrinterUrl');

  // 5. Guest SPA shell, Digital TV Menu Board, TV live queue API & Staff Login SPA shell load fast with HTTP 200
  const [guestPageRes, tvBoardRes, tvLiveRes, staffLoginRes] = await Promise.all([
    fetchWithTimeout(`${MENU_ORIGIN}/v/${encodeURIComponent(firstVenue.slug)}`),
    fetchWithTimeout(`${MENU_ORIGIN}/tv/${encodeURIComponent(firstVenue.slug)}`),
    fetchWithTimeout(`${MENU_ORIGIN}/api/public/tv-live/${encodeURIComponent(firstVenue.slug)}`),
    fetchWithTimeout(`${STAFF_ORIGIN}/login`),
  ]);
  assert.equal(guestPageRes.status, 200, 'Guest storefront slug route must return 200');
  assert.equal(tvBoardRes.status, 200, 'Public Digital TV Menu Board /tv/:slug must return 200');
  assert.equal(tvLiveRes.status, 200, 'Public TV live queue API /api/public/tv-live/:slug must return 200');
  const tvLive = await tvLiveRes.json();
  assert.ok(Array.isArray(tvLive.readyTickets), 'TV live endpoint must return readyTickets array');
  assert.equal(staffLoginRes.status, 200, 'Staff /login route must return 200');
  const guestHtml = await guestPageRes.text();
  assert.ok(guestHtml.includes('id="root"'), 'Guest SPA root container missing');

  // 6. Media ETag / 304 caching check if venue has an uploaded /objects/ image
  const mediaItem =
    (bundle.menu?.items || []).find(i => typeof i.imageUrl === 'string' && i.imageUrl.startsWith('/objects/')) ||
    (typeof bundle.restaurant.logoUrl === 'string' && bundle.restaurant.logoUrl.startsWith('/objects/')
      ? { imageUrl: bundle.restaurant.logoUrl }
      : null);
  if (mediaItem?.imageUrl) {
    const firstMediaRes = await fetchWithTimeout(`${MENU_ORIGIN}${mediaItem.imageUrl}`);
    assert.equal(firstMediaRes.status, 200, `Media ${mediaItem.imageUrl} must return 200`);
    const etag = firstMediaRes.headers.get('etag');
    const cacheCtl = firstMediaRes.headers.get('cache-control') || '';
    assert.ok(cacheCtl.includes('immutable') || cacheCtl.includes('max-age='), `Expected long Cache-Control, got: ${cacheCtl}`);
    if (etag) {
      const revalRes = await fetchWithTimeout(`${MENU_ORIGIN}${mediaItem.imageUrl}`, {
        headers: { 'If-None-Match': etag },
      });
      assert.equal(revalRes.status, 304, `Expected 304 Not Modified for matching ETag ${etag}, got ${revalRes.status}`);
    }
  }

  // 7. Unauthenticated staff endpoints remain strictly protected (401)
  const unauthOrders = await fetchWithTimeout(`${STAFF_ORIGIN}/api/hospitality/orders`);
  assert.equal(unauthOrders.status, 401, 'Unauthenticated staff orders endpoint must return 401');
  const unauthStorage = await fetchWithTimeout(`${STAFF_ORIGIN}/api/super-admin/storage/stats`);
  assert.equal(unauthStorage.status, 401, 'Unauthenticated storage telemetry endpoint must return 401');
  const unauthTvBroadcast = await fetchWithTimeout(`${STAFF_ORIGIN}/api/hospitality/tv/broadcast`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'custom_message', message: 'Test' }),
  });
  assert.equal(unauthTvBroadcast.status, 401, 'Unauthenticated TV broadcast POST must return 401');

  console.log(`PASS: All 7 Dingzi live E2E smoke checks succeeded (${cafes.length} active venues, tested slug "${firstVenue.slug}").`);
}

run().catch(err => {
  console.error('FAIL: Dingzi E2E smoke test failed:', err);
  process.exit(1);
});
