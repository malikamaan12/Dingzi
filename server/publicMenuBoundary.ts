// Enforced before static SPA fallback and before sessions/DB access on the public Worker.
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const slug = '[a-z0-9]+(?:-[a-z0-9]+)*';
const guestPage = new RegExp(
  `^/(?:menu/${uuid}|v/${slug}|screen/${slug}|screen/${uuid}|tv/${slug}|tv/${uuid}|pager/${uuid}|waitlist/${uuid}|booking/${uuid}|bay/${uuid}|table/${uuid}|tag/${uuid})/?$`,
  'i',
);
const legacyPublicApi = new RegExp(
  `^/api/(?:(?:menu|restaurant|categories|menu-items)/public/${uuid}|price-variants/public/(?:restaurant/)?${uuid})/?$`,
  'i',
);
const hospitalityPublicGet = /^\/api\/public\/[a-z0-9/_-]+$/i;
const hospitalityPublicPost =
  /^\/api\/(?:public\/(?:orders|promo\/validate|onboarding\/apply|pager\/lookup|tag\/lookup|pager\/[a-f0-9-]{36}\/(?:feedback|arm|ack)|payments\/[a-f0-9-]{36}\/confirm-sandbox|reservations\/[a-f0-9-]{36}|reservations\/[a-f0-9-]{36}\/confirm-deposit|booking\/[a-f0-9-]{36}\/cancel|waitlist\/[a-f0-9-]{36}|waitlist-ticket\/[a-f0-9-]{36}\/(?:respond|arm)|table-service\/[a-f0-9-]{36}|curbside\/checkin|aggregator-click|push\/subscribe|push\/unsubscribe|push\/test)|webhooks\/(?:payments\/(?:skipcash|sadad)|pos\/[a-f0-9-]{36}))\/?$/i;
const photo = new RegExp(`^/objects/${uuid}$`, 'i');
const pwaStatic = new Set([
  '/manifest.webmanifest',
  '/sw.js',
  '/icon-192.svg',
  '/icon-512.svg',
  '/apple-touch-icon.svg',
]);
const brandStatic = /^\/brand\/[a-z0-9._-]+\.(?:svg|png)$/i;

export function publicMenuRequestAllowed(request: Request): boolean {
  const path = new URL(request.url).pathname;
  if (['GET', 'HEAD'].includes(request.method)) {
    return (
      path === '/' ||
      path === '/apply' ||
      path === '/apply/' ||
      path === '/index.html' ||
      path === '/favicon.svg' ||
      pwaStatic.has(path) ||
      brandStatic.test(path) ||
      path.startsWith('/assets/') ||
      guestPage.test(path) ||
      photo.test(path) ||
      path === '/api/cafes' ||
      path === '/api/health' ||
      legacyPublicApi.test(path) ||
      hospitalityPublicGet.test(path) ||
      path.startsWith('/api/ws/public/')
    );
  }
  if (request.method === 'POST') {
    return hospitalityPublicPost.test(path);
  }
  return false;
}

export function blockedPublicMenuRequest(request: Request): Response {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  };
  const pathname = new URL(request.url).pathname;
  if (pathname.startsWith('/api/') || pathname.startsWith('/objects/')) {
    return Response.json({ message: 'This address serves customer menus only.' }, { status: 404, headers });
  }
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>dingzi · Customer Menus</title><style>body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#F6F5FC;color:#17132E;font-family:"Plus Jakarta Sans",system-ui,-apple-system,sans-serif}main{width:100%;max-width:380px;background:#FFFFFF;border:1px solid #E5E2F2;border-radius:24px;padding:32px 28px;text-align:center;box-shadow:0 12px 32px rgba(23,19,46,.08)}.mark{width:48px;height:48px;border-radius:14px;background:#6236FF;display:grid;place-items:center;margin:0 auto 18px}h1{margin:0 0 8px;font-size:24px;letter-spacing:-0.025em;font-weight:700}p{margin:0 0 20px;font-size:14px;line-height:1.6;color:#57507A}a{display:inline-flex;align-items:center;justify-content:center;width:100%;box-sizing:border-box;min-height:46px;padding:12px 20px;border-radius:14px;background:#6236FF;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600}a:hover{background:#4B1FE0}</style><main><div class="mark" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M12 3a6 6 0 0 0-6 6v3.5L4.5 15h15L18 12.5V9a6 6 0 0 0-6-6Z" fill="#FFFFFF"/><circle cx="12" cy="18.5" r="2" fill="#C8FF42"/></svg></div><h1>Customer menus only.</h1><p>This page isn’t available here. Explore a venue on dingzi or scan its menu QR.</p><a href="/">Browse venues</a></main></html>';
  return new Response(request.method === 'HEAD' ? null : html, {
    status: 404,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
}
