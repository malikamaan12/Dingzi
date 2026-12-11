import { handleAsNodeRequest } from 'cloudflare:node';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ExecutionContext, ScheduledController } from '@cloudflare/workers-types';
import { Client, types } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '@shared/schema';
import { createApiApplication, mountErrorHandler } from './apiApplication';
import { workerRequests, type WorkerEnvironment } from './workerContext';
import { publicMediaId, cachedPublicMedia, streamPublicMedia } from './workerPublicMedia';
import { publicMenuRequestAllowed, blockedPublicMenuRequest } from './publicMenuBoundary';
import { secureWorkerResponse } from './securityHeaders';
import { guestMenuId, serveGuestMenu } from './workerGuestMenu';
import { runRawSqlHousekeeping } from './hospitality/housekeeping';
import { reportOperationalError } from './errorAlerting';
export { BranchRealtimeDO } from './durable-objects/branch-hub';

types.setTypeParser(1114, value => new Date(value + 'Z'));
let application: Promise<void> | undefined;
let lastCleanup = 0;
async function cleanExpired(client: Client) {
  // Runs throttled every 15 minutes during API traffic so expired sessions, abandoned
  // online checkouts, stuck coasters, and overnight overdue tickets self-clean even without crons.
  if (Date.now() - lastCleanup < 15 * 60 * 1000) return;
  lastCleanup = Date.now();
  try {
    await client.query('DELETE FROM rate_limit_buckets WHERE id IN (SELECT id FROM rate_limit_buckets WHERE reset_at < now() LIMIT 500)');
    await client.query('DELETE FROM sessions WHERE sid IN (SELECT sid FROM sessions WHERE expire < now() LIMIT 500)');
    await runRawSqlHousekeeping(client);
  } catch (error: any) {
    lastCleanup = 0;
    console.error('Expiry cleanup failed', { type: error?.name, code: error?.code });
  }
}
function initializeApplication() {
  if (!application) application = createApiApplication().then(({ app, server }) => {
    mountErrorHandler(app);
    server.listen(8080);
  }).catch(error => { application = undefined; throw error; });
  return application;
}
function configured(env: WorkerEnvironment) {
  return env.HYPERDRIVE?.connectionString && env.SESSION_SECRET?.length >= 48 &&
    /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.SUPABASE_URL || '') &&
    env.SUPABASE_SERVICE_ROLE_KEY && /^[a-z0-9-]+$/.test(env.STORAGE_BUCKET || '') &&
    /^[a-f0-9]{64}$/.test(env.PASSWORD_SERVICE_SECRET || '');
}
function verifySignedSessionCookie(cookieHeader: string | null, secret: string, secureCookie: boolean): string | null {
  if (!cookieHeader || !secret) return null;
  const targetName = secureCookie ? '__Host-cafe.sid' : 'connect.sid';
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== targetName) continue;
    let raw = part.slice(eqIdx + 1).trim();
    try { raw = decodeURIComponent(raw); } catch { return null; }
    if (!raw.startsWith('s:')) return null;
    const unsigned = raw.slice(2);
    const dotIdx = unsigned.lastIndexOf('.');
    if (dotIdx <= 0) return null;
    const sid = unsigned.slice(0, dotIdx);
    const providedSig = unsigned.slice(dotIdx + 1);
    const expectedSig = createHmac('sha256', secret).update(sid).digest('base64').replace(/=+$/, '');
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length === b.length && timingSafeEqual(a, b)) return sid;
    return null;
  }
  return null;
}

async function handleRequest(request: Request, env: WorkerEnvironment, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (env.APPLICATION_SURFACE === 'public') {
      if (!publicMenuRequestAllowed(request)) return blockedPublicMenuRequest(request);
      // Ignore manually replayed staff credentials on the customer origin.
      const headers = new Headers(request.headers);
      headers.delete('Cookie');
      if (!url.pathname.startsWith('/api/webhooks/pos/')) {
        headers.delete('Authorization');
      }
      headers.delete('X-Cafe-Context');
      request = new Request(request, { headers });
    } else if (env.APPLICATION_SURFACE !== 'management') {
      return Response.json({ message: 'Application surface is not configured' }, { status: 503 });
    }
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/objects/') && !url.pathname.startsWith('/public-objects/')) {
      const assetRes = await env.ASSETS.fetch(request);
      // Never return SPA index.html for missing hashed /assets/* JS/CSS bundles (triggers clean chunk recovery)
      if (url.pathname.startsWith('/assets/') && assetRes.headers.get('Content-Type')?.includes('text/html')) {
        await assetRes.body?.cancel();
        return new Response('Asset not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      }
      return assetRes;
    }
    if (!configured(env)) return Response.json({ message: 'Deployment setup is incomplete' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    const photo = publicMediaId(request);
    if (photo) { const cached = await cachedPublicMedia(request); if (cached) return cached; }
    const client = new Client({ connectionString: env.HYPERDRIVE.connectionString, connectionTimeoutMillis: 10000, statement_timeout: 20000 });
    const pending: Promise<unknown>[] = [];
    try {
      await client.connect();
      if (photo) {
        const response = await streamPublicMedia(request,photo,client,env,ctx);
        await client.end(); return response;
      }
      if (url.pathname === '/api/health') {
        await client.query('SELECT 1'); await client.end();
        return Response.json({ ready: true }, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (url.pathname.startsWith('/api/ws/public/') && env.BRANCH_HUB) {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
          await client.end();
          return Response.json({ message: 'Expected WebSocket upgrade' }, { status: 426 });
        }
        const match = url.pathname.match(/^\/api\/ws\/public\/([a-f0-9-]{36})\/?$/i);
        if (!match) {
          await client.end();
          return Response.json({ message: 'Invalid branch realtime room' }, { status: 400 });
        }
        const branchId = match[1].toLowerCase();
        const scope = (url.searchParams.get('scope') || '').toLowerCase();
        const scopeMatch = scope.match(/^(pager|waitlist|coaster|tv):([a-f0-9-]{36})$/);
        if (!scopeMatch) {
          await client.end();
          return Response.json({ message: 'Guest sockets require a valid tracking scope' }, { status: 403 });
        }
        const [, scopeKind, scopeToken] = scopeMatch;
        const verifySql =
          scopeKind === 'pager'
            ? `SELECT EXISTS(SELECT 1 FROM pager_tickets pt JOIN restaurants r ON r.id = pt.restaurant_id LEFT JOIN tenants t ON t.id = r.tenant_id WHERE pt.restaurant_id = $1 AND pt.tracking_token = $2 AND r.status = 'active' AND r.hidden = false AND (t.id IS NULL OR t.status = 'active')) AS ok`
            : scopeKind === 'waitlist'
              ? `SELECT EXISTS(SELECT 1 FROM waitlist_entries we JOIN restaurants r ON r.id = we.restaurant_id LEFT JOIN tenants t ON t.id = r.tenant_id WHERE we.restaurant_id = $1 AND we.tracking_token = $2 AND r.status = 'active' AND r.hidden = false AND (t.id IS NULL OR t.status = 'active')) AS ok`
              : scopeKind === 'tv'
                ? `SELECT EXISTS(SELECT 1 FROM restaurants r LEFT JOIN tenants t ON t.id = r.tenant_id WHERE r.id = $1 AND r.id = $2 AND r.status = 'active' AND r.hidden = false AND (t.id IS NULL OR t.status = 'active')) AS ok`
                : `SELECT EXISTS(SELECT 1 FROM smart_tags st JOIN restaurants r ON r.id = st.restaurant_id LEFT JOIN tenants t ON t.id = r.tenant_id WHERE st.restaurant_id = $1 AND st.token = $2 AND st.is_active = true AND r.status = 'active' AND r.hidden = false AND (t.id IS NULL OR t.status = 'active')) AS ok`;
        const { rows: pubRows } = await client.query<{ ok: boolean }>(verifySql, [branchId, scopeToken]);
        await client.end();
        if (!pubRows[0]?.ok) {
          return Response.json({ message: 'Invalid or inactive tracking scope' }, { status: 404 });
        }
        const stub = env.BRANCH_HUB.get(env.BRANCH_HUB.idFromName(branchId));
        return stub.fetch(request as any) as unknown as Response;
      }
      if (env.APPLICATION_SURFACE === 'management' && url.pathname.startsWith('/api/ws/staff/') && env.BRANCH_HUB) {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
          await client.end();
          return Response.json({ message: 'Expected WebSocket upgrade' }, { status: 426 });
        }
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) {
          await client.end();
          return Response.json({ message: 'Cross-origin WebSocket rejected' }, { status: 403 });
        }
        const match = url.pathname.match(/^\/api\/ws\/staff\/([a-f0-9-]{36})\/?$/i);
        if (!match) {
          await client.end();
          return Response.json({ message: 'Invalid branch realtime room' }, { status: 400 });
        }
        const branchId = match[1].toLowerCase();
        const sid = verifySignedSessionCookie(
          request.headers.get('Cookie'),
          env.SESSION_SECRET,
          (env as any).COOKIE_SECURE !== 'false',
        );
        if (!sid) {
          await client.end();
          return Response.json({ message: 'Unauthorized staff socket' }, { status: 401 });
        }
        const { rows } = await client.query<{ user_id: string }>(
          `SELECT u.id AS user_id
           FROM sessions s
           JOIN users u ON u.id = (s.sess->>'userId')
           JOIN restaurants r ON r.id = $2
           LEFT JOIN tenants t ON t.id = r.tenant_id
           WHERE s.sid = $1
             AND s.expire > now()
             AND u.account_status = 'active'
             AND u.role IN ('admin', 'super_admin')
             AND (
               u.role = 'super_admin'
               OR (
                 r.status = 'active'
                 AND (t.id IS NULL OR (t.status = 'active' AND t.subscription_status <> 'cancelled'))
                 AND (
                   r.user_id = u.id
                   OR EXISTS (
                     SELECT 1 FROM staff_assignments sa
                     WHERE sa.user_id = u.id AND sa.is_active = true
                       AND (sa.restaurant_id = $2 OR (sa.restaurant_id IS NULL AND r.tenant_id IS NOT NULL AND sa.tenant_id = r.tenant_id))
                   )
                   OR (t.id IS NOT NULL AND t.owner_user_id = u.id)
                 )
               )
             )
           LIMIT 1`,
          [sid, branchId],
        );
        await client.end();
        if (!rows[0]?.user_id) {
          return Response.json({ message: 'Forbidden branch socket' }, { status: 403 });
        }
        const doUrl = new URL(request.url);
        doUrl.searchParams.set('scope', 'staff');
        doUrl.searchParams.set('uid', rows[0].user_id);
        const stub = env.BRANCH_HUB.get(env.BRANCH_HUB.idFromName(branchId));
        return stub.fetch(new Request(doUrl.toString(), request) as any) as unknown as Response;
      }
      const menuId = guestMenuId(request);
      if (menuId) {
        const response = await serveGuestMenu(request, menuId, client);
        await client.end();
        return response;
      }
      return await workerRequests.run({ db: drizzle(client, { schema }), env, pending, ctx }, async () => {
        await initializeApplication();
        const headers = new Headers(request.headers);
        // Never trust client-supplied forwarding headers for cookies, CSRF or rate limits.
        headers.set('X-Forwarded-Proto', url.protocol.slice(0,-1));
        headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') || '127.0.0.1');
        headers.set('Host', url.host);
        const forwarded = new Request(request, { headers });
        const response = await handleAsNodeRequest(8080, forwarded);
        // API responses are JSON. Drain DB-dependent tasks (session/audit writes) before closing client.
        if (url.pathname.startsWith('/api/')) {
          const body = await response.arrayBuffer();
          while (pending.length > 0) {
            const batch = pending.splice(0, pending.length);
            await Promise.allSettled(batch);
          }
          await cleanExpired(client);
          await client.end();
          return new Response(body, response);
        }
        // GET/PUT media metadata finishes before body streaming; ensure deferred tasks settle too.
        ctx.waitUntil(Promise.allSettled([...pending]).finally(() => client.end()));
        return response;
      });
    } catch (error: any) {
      console.error('Worker request failed', { type: error?.name, code: error?.code });
      ctx.waitUntil(
        Promise.allSettled([
          ...pending,
          client.end(),
          reportOperationalError({ source: env.APPLICATION_SURFACE || 'worker', path: url.pathname, status: 503, error }),
        ]),
      );
      return Response.json({ message: 'Service temporarily unavailable. Please try again.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
}
export default {
  async fetch(request: Request, env: WorkerEnvironment, ctx: ExecutionContext): Promise<Response> {
    const surface = env.APPLICATION_SURFACE === 'management' ? 'management' : 'public';
    try { return secureWorkerResponse(request, await handleRequest(request, env, ctx), surface); }
    catch (error: any) {
      console.error('Worker request failed', { type: error?.name, code: error?.code });
      ctx.waitUntil(reportOperationalError({ source: surface, path: new URL(request.url).pathname, status: 503, error }));
      return secureWorkerResponse(request, Response.json({ message: 'Service temporarily unavailable. Please try again.' }, { status: 503 }), surface);
    }
  },
  async scheduled(_event: ScheduledController, env: WorkerEnvironment, ctx: ExecutionContext) {
    if (!configured(env)) return;
    ctx.waitUntil((async () => {
      const client = new Client({ connectionString: env.HYPERDRIVE.connectionString, connectionTimeoutMillis: 10000 });
      try {
        await client.connect();
        await client.query('DELETE FROM rate_limit_buckets WHERE reset_at < now()');
        await client.query('DELETE FROM sessions WHERE expire < now()');
        await runRawSqlHousekeeping(client);
      }
      finally { await client.end(); }
    })());
  },
};
