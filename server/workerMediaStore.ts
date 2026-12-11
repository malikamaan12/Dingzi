import type { Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { eq, sql } from 'drizzle-orm';
import { mediaObjects } from '@shared/schema';
import { workerContext } from './workerContext';
import type { StoredMedia } from './mediaStore';

function useR2Backend(): boolean {
  const { env } = workerContext();
  if (!env.MEDIA_BUCKET) return false;
  return (env.MEDIA_STORAGE_PROVIDER || 'r2').toLowerCase() !== 'supabase';
}

export function activeMediaStorageBackend(): 'r2' | 'supabase' {
  try {
    return useR2Backend() ? 'r2' : 'supabase';
  } catch {
    return 'supabase';
  }
}

export function configuredOwnerQuotaBytes(): number {
  let raw = process.env.MEDIA_OWNER_QUOTA_MB || '';
  try {
    raw = workerContext().env.MEDIA_OWNER_QUOTA_MB || raw;
  } catch {
    // outside worker request
  }
  const mb = Number(raw);
  const effectiveMb = Number.isFinite(mb) && mb >= 5 && mb <= 10_000 ? mb : 150;
  return Math.round(effectiveMb * 1024 * 1024);
}

function storageRequest(path: string, options: RequestInit = {}) {
  const { env } = workerContext();
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`);
  headers.set('apikey', env.SUPABASE_SERVICE_ROLE_KEY);
  return fetch(`${env.SUPABASE_URL}/storage/v1/${path}`, {
    ...options,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
}

function objectPath(id: string) {
  return `${encodeURIComponent(workerContext().env.STORAGE_BUCKET)}/${id}`;
}

async function assertOwnerQuota(owner: string, incomingBytes: number): Promise<void> {
  const quotaBytes = configuredOwnerQuotaBytes();
  const { db } = workerContext();
  const [usage] = await db
    .select({ used: sql<string>`coalesce(sum(${mediaObjects.size}), 0)` })
    .from(mediaObjects)
    .where(eq(mediaObjects.ownerId, owner));
  const usedBytes = Number(usage?.used || 0);
  if (usedBytes + incomingBytes > quotaBytes) {
    const quotaMb = Math.round(quotaBytes / (1024 * 1024));
    throw Object.assign(
      new Error(`Branch media storage quota (${quotaMb} MB) reached. Remove unused photos or run orphan cleanup.`),
      { status: 413 },
    );
  }
}

export async function putMedia(id: string, body: Buffer, owner: string, mime: string) {
  await assertOwnerQuota(owner, body.length);
  const { env, db } = workerContext();

  if (useR2Backend() && env.MEDIA_BUCKET) {
    const existing = await env.MEDIA_BUCKET.head(id);
    if (existing) throw Object.assign(new Error('Upload already exists'), { code: 'EEXIST' });
    await env.MEDIA_BUCKET.put(id, body, {
      httpMetadata: {
        contentType: mime,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: { owner },
    });
    try {
      await db.insert(mediaObjects).values({ id, ownerId: owner, mime, size: body.length });
    } catch (error) {
      await env.MEDIA_BUCKET.delete(id).catch(() => {});
      throw error;
    }
    return;
  }

  const response = await storageRequest(`object/${objectPath(id)}`, {
    method: 'POST',
    body: new Uint8Array(body),
    headers: { 'Content-Type': mime, 'x-upsert': 'false', 'Cache-Control': '31536000' },
  });
  if (response.status === 409 || (response.status === 400 && (await response.clone().text()).includes('Duplicate'))) {
    throw Object.assign(new Error('Upload already exists'), { code: 'EEXIST' });
  }
  if (!response.ok) throw new Error('Media upload unavailable');
  try {
    await db.insert(mediaObjects).values({ id, ownerId: owner, mime, size: body.length });
  } catch (error) {
    await deleteStorageObject(id);
    throw error;
  }
}

export async function getMedia(id: string): Promise<StoredMedia> {
  const [meta] = await workerContext().db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
  if (!meta) throw Object.assign(new Error('Media not found'), { status: 404 });
  return { id, owner: meta.ownerId, mime: meta.mime };
}

export async function copyMedia(source: StoredMedia, id: string, owner: string) {
  const { env, db } = workerContext();
  const [meta] = await db.select().from(mediaObjects).where(eq(mediaObjects.id, source.id));
  if (!meta) throw new Error('Source photo not found');
  await assertOwnerQuota(owner, meta.size);

  if (useR2Backend() && env.MEDIA_BUCKET) {
    let sourceBuf: ArrayBuffer | null = null;
    const r2Obj = await env.MEDIA_BUCKET.get(source.id);
    if (r2Obj) {
      sourceBuf = await r2Obj.arrayBuffer();
    } else {
      // Transparent fallback read from Supabase Storage for pre-migration objects
      const supaRes = await storageRequest(`object/authenticated/${objectPath(source.id)}`);
      if (supaRes.ok) sourceBuf = await supaRes.arrayBuffer();
    }
    if (!sourceBuf) throw new Error('Unable to copy menu photo');
    await env.MEDIA_BUCKET.put(id, sourceBuf, {
      httpMetadata: {
        contentType: source.mime,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: { owner },
    });
    try {
      await db.insert(mediaObjects).values({ id, ownerId: owner, mime: source.mime, size: meta.size });
    } catch (error) {
      await env.MEDIA_BUCKET.delete(id).catch(() => {});
      throw error;
    }
    return;
  }

  const response = await storageRequest('object/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bucketId: env.STORAGE_BUCKET, sourceKey: source.id, destinationKey: id }),
  });
  if (!response.ok) throw new Error('Unable to copy menu photo');
  try {
    await db.insert(mediaObjects).values({ id, ownerId: owner, mime: source.mime, size: meta.size });
  } catch (error) {
    await deleteStorageObject(id);
    throw error;
  }
}

async function deleteStorageObject(id: string) {
  const { env } = workerContext();
  if (env.MEDIA_BUCKET) {
    await env.MEDIA_BUCKET.delete(id).catch(() => {});
  }
  if (!useR2Backend()) {
    const response = await storageRequest(`object/${encodeURIComponent(env.STORAGE_BUCKET)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [id] }),
    });
    if (!response.ok) throw new Error('Unable to remove photo');
  }
}

export async function removeMedia(id: string) {
  await deleteStorageObject(id);
  await workerContext().db.delete(mediaObjects).where(eq(mediaObjects.id, id));
}

export async function sendMedia(file: StoredMedia, res: Response) {
  const etag = `"obj-${file.id}"`;
  if (res.req.get('If-None-Match') === etag) {
    res.status(304).set({ ETag: etag, 'Cache-Control': 'public, max-age=31536000, immutable' }).end();
    return;
  }

  const { env } = workerContext();
  if (useR2Backend() && env.MEDIA_BUCKET) {
    const r2Obj = await env.MEDIA_BUCKET.get(file.id);
    if (r2Obj) {
      res.status(200).set({
        'Content-Type': file.mime,
        'Content-Length': String(r2Obj.size),
        ETag: etag,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Accept-Ranges': 'bytes',
      });
      if (res.req.method === 'HEAD' || !r2Obj.body) {
        res.end();
        return;
      }
      await pipeline(Readable.fromWeb(r2Obj.body as any), res);
      return;
    }
  }

  const range = res.req.get('Range');
  const response = await storageRequest(`object/authenticated/${objectPath(file.id)}`, {
    headers: range ? { Range: range } : {},
  });
  if (![200, 206, 304, 416].includes(response.status)) {
    throw Object.assign(new Error('Photo unavailable'), { status: response.status === 404 ? 404 : 503 });
  }
  res.status(response.status);
  res.set({
    'Content-Type': file.mime,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
  });
  for (const name of ['Content-Length', 'Content-Range', 'Last-Modified']) {
    const value = response.headers.get(name);
    if (value) res.set(name, value);
  }
  if (!response.body || res.req.method === 'HEAD') {
    await response.body?.cancel();
    res.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as any), res);
}
