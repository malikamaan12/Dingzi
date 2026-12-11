import type { Client } from 'pg';
import type { ExecutionContext } from '@cloudflare/workers-types';
import type { WorkerEnvironment } from './workerContext';

// UUID photo URLs are immutable (new uploads always receive fresh UUIDs).
// Stream reads natively through Cloudflare Edge Cache + ETag 304 + optional R2 zero-egress bucket.
export function publicMediaId(request: Request) {
  return ['GET', 'HEAD'].includes(request.method)
    ? new URL(request.url).pathname.match(/^\/objects\/([a-f0-9-]{36})$/)?.[1]
    : undefined;
}

function photoCache() {
  return (caches as unknown as { default: Cache }).default;
}

function cacheKey(request: Request) {
  return new Request(new URL(request.url).origin + new URL(request.url).pathname);
}

export async function cachedPublicMedia(request: Request) {
  const id = publicMediaId(request);
  const etag = id ? `"obj-${id}"` : null;
  if (etag && request.headers.get('If-None-Match') === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // Pass original request (including Range) to Cache API so Cloudflare natively slices 206 responses from cached 200 objects
  const matchReq = request.headers.has('Range')
    ? new Request(new URL(request.url).origin + new URL(request.url).pathname, {
        method: request.method,
        headers: { Range: request.headers.get('Range')! },
      })
    : cacheKey(request);
  const cached = await photoCache().match(matchReq);
  if (!cached) return undefined;
  return new Response(request.method === 'HEAD' ? null : cached.body, cached);
}

export async function streamPublicMedia(
  request: Request,
  id: string,
  client: Client,
  env: WorkerEnvironment,
  ctx: ExecutionContext,
) {
  const etag = `"obj-${id}"`;
  const { rows } = await client.query('SELECT mime FROM media_objects WHERE id=$1', [id]);
  if (!rows.length) {
    return Response.json({ message: 'Media not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const range = request.headers.get('Range');

  // 1) Zero-egress Cloudflare R2 fast-path when MEDIA_BUCKET is bound
  if (env.MEDIA_BUCKET && (env.MEDIA_STORAGE_PROVIDER || 'r2').toLowerCase() !== 'supabase') {
    const r2Obj = await env.MEDIA_BUCKET.get(id);
    if (r2Obj) {
      const outgoing = new Headers({
        'Content-Type': rows[0].mime,
        'Content-Length': String(r2Obj.size),
        ETag: etag,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Accept-Ranges': 'bytes',
      });
      const response = new Response(request.method === 'HEAD' ? null : (r2Obj.body as unknown as BodyInit), {
        status: 200,
        headers: outgoing,
      });
      if (request.method === 'GET' && !range) {
        ctx.waitUntil(photoCache().put(cacheKey(request), response.clone()).catch(() => {}));
      }
      return response;
    }
  }

  // 2) Authenticated Supabase Storage fallback + 1-year immutable Cloudflare Edge Cache
  const headers = new Headers({
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
  });
  if (range) headers.set('Range', range);
  const upstream = await fetch(
    `${env.SUPABASE_URL}/storage/v1/object/authenticated/${encodeURIComponent(env.STORAGE_BUCKET)}/${id}`,
    { method: request.method, headers, redirect: 'manual', signal: AbortSignal.timeout(20_000) },
  );
  if (![200, 206, 304, 416].includes(upstream.status)) {
    await upstream.body?.cancel();
    return Response.json(
      { message: 'Photo unavailable' },
      { status: upstream.status === 404 ? 404 : 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const outgoing = new Headers({
    'Content-Type': rows[0].mime,
    ETag: etag,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Accept-Ranges': 'bytes',
  });
  for (const name of ['Content-Length', 'Content-Range', 'Last-Modified']) {
    const value = upstream.headers.get(name);
    if (value) outgoing.set(name, value);
  }
  const response = new Response(upstream.body, { status: upstream.status, headers: outgoing });
  if (request.method === 'GET' && !range && upstream.status === 200) {
    ctx.waitUntil(photoCache().put(cacheKey(request), response.clone()).catch(() => {}));
  }
  return response;
}
