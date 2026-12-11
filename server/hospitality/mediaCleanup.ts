import type { Express } from 'express';
import { eq, or, sql } from 'drizzle-orm';
import { db } from '../db';
import { isAuthenticated, isSuperAdmin } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { removeMedia } from '../mediaStore';
import { workerRequests } from '../workerContext';
import { globalMenuItems, mediaObjects, menuItems, restaurants } from '@shared/schema';

const OBJECT_URL_RE = /^\/objects\/([a-f0-9-]{36})$/i;

export function extractMediaId(url?: string | null): string | null {
  if (!url) return null;
  const m = url.trim().match(OBJECT_URL_RE);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Safely deletes a replaced or deleted `/objects/<uuid>` asset from storage ONLY when
 * zero restaurants, menu items, or global library items still reference it.
 */
export async function cleanupUnusedMediaUrl(oldUrl?: string | null, replacementUrl?: string | null): Promise<boolean> {
  const oldId = extractMediaId(oldUrl);
  if (!oldId) return false;
  if (oldId === extractMediaId(replacementUrl)) return false;
  const canonicalUrl = `/objects/${oldId}`;

  const [inRestaurant, inItems, inGlobal] = await Promise.all([
    db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(
        or(
          eq(restaurants.logoUrl, canonicalUrl),
          eq(restaurants.coverMediaUrl, canonicalUrl),
          sql`${restaurants.venueConfig}::text LIKE ${'%' + canonicalUrl + '%'}`,
        ),
      )
      .limit(1),
    db.select({ id: menuItems.id }).from(menuItems).where(eq(menuItems.imageUrl, canonicalUrl)).limit(1),
    db.select({ id: globalMenuItems.id }).from(globalMenuItems).where(eq(globalMenuItems.imageUrl, canonicalUrl)).limit(1),
  ]);

  if (inRestaurant.length > 0 || inItems.length > 0 || inGlobal.length > 0) {
    return false;
  }

  try {
    await removeMedia(oldId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sweeps orphaned media objects older than `minAgeHours` (default 24h) that are no longer
 * referenced by any café logo, cover image, menu item, or global library entry.
 */
export async function pruneOrphanMediaObjects(minAgeHours = 24, maxBatch = 80): Promise<{ scanned: number; deleted: number }> {
  const cutoff = new Date(Date.now() - Math.max(1, minAgeHours) * 60 * 60 * 1000);
  const candidates = await db
    .select({ id: mediaObjects.id })
    .from(mediaObjects)
    .where(
      sql`${mediaObjects.createdAt} < ${cutoff}
        AND NOT EXISTS (SELECT 1 FROM restaurants r WHERE r.logo_url = '/objects/' || ${mediaObjects.id} OR r.cover_media_url = '/objects/' || ${mediaObjects.id} OR coalesce(r.venue_config::text, '') LIKE '%/objects/' || ${mediaObjects.id} || '%')
        AND NOT EXISTS (SELECT 1 FROM menu_items m WHERE m.image_url = '/objects/' || ${mediaObjects.id})
        AND NOT EXISTS (SELECT 1 FROM global_menu_items g WHERE g.image_url = '/objects/' || ${mediaObjects.id})`,
    )
    .limit(Math.min(200, Math.max(1, maxBatch)));

  let deleted = 0;
  for (const row of candidates) {
    try {
      await removeMedia(row.id);
      deleted++;
    } catch {
      // Skip objects already deleted upstream; ensure DB row doesn't linger on 404
    }
  }
  return { scanned: candidates.length, deleted };
}

export function mountMediaCleanupRoutes(app: Express) {
  app.get('/api/super-admin/storage/stats', isSuperAdmin, async (_req, res, next) => {
    try {
      const workerEnv = workerRequests.getStore()?.env;
      const backend =
        workerEnv?.MEDIA_BUCKET && (workerEnv.MEDIA_STORAGE_PROVIDER || 'r2').toLowerCase() !== 'supabase'
          ? 'r2'
          : process.env.CAFE_RUNTIME === 'workers'
            ? 'supabase'
            : 'local_disk';
      const quotaMb = Number(workerEnv?.MEDIA_OWNER_QUOTA_MB || process.env.MEDIA_OWNER_QUOTA_MB || 150) || 150;

      const [[totals], [orphans]] = await Promise.all([
        db
          .select({
            count: sql<number>`count(*)::int`,
            totalBytes: sql<string>`coalesce(sum(${mediaObjects.size}), 0)`,
          })
          .from(mediaObjects),
        db
          .select({
            count: sql<number>`count(*)::int`,
            totalBytes: sql<string>`coalesce(sum(${mediaObjects.size}), 0)`,
          })
          .from(mediaObjects)
          .where(
            sql`NOT EXISTS (SELECT 1 FROM restaurants r WHERE r.logo_url = '/objects/' || ${mediaObjects.id} OR r.cover_media_url = '/objects/' || ${mediaObjects.id} OR coalesce(r.venue_config::text, '') LIKE '%/objects/' || ${mediaObjects.id} || '%')
              AND NOT EXISTS (SELECT 1 FROM menu_items m WHERE m.image_url = '/objects/' || ${mediaObjects.id})
              AND NOT EXISTS (SELECT 1 FROM global_menu_items g WHERE g.image_url = '/objects/' || ${mediaObjects.id})`,
          ),
      ]);

      res.json({
        backend,
        totalObjects: totals?.count || 0,
        totalMb: Number((Number(totals?.totalBytes || 0) / (1024 * 1024)).toFixed(2)),
        orphanObjects: orphans?.count || 0,
        reclaimableMb: Number((Number(orphans?.totalBytes || 0) / (1024 * 1024)).toFixed(2)),
        ownerQuotaMb: quotaMb,
      });
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/hospitality/storage/stats', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const workerEnv = workerRequests.getStore()?.env;
      const quotaMb = Number(workerEnv?.MEDIA_OWNER_QUOTA_MB || process.env.MEDIA_OWNER_QUOTA_MB || 150) || 150;
      const [usage] = await db
        .select({
          count: sql<number>`count(*)::int`,
          totalBytes: sql<string>`coalesce(sum(${mediaObjects.size}), 0)`,
        })
        .from(mediaObjects)
        .where(eq(mediaObjects.ownerId, cafe.userId));
      const usedMb = Number((Number(usage?.totalBytes || 0) / (1024 * 1024)).toFixed(2));
      res.json({
        objectCount: usage?.count || 0,
        usedMb,
        quotaMb,
        percentUsed: Math.min(100, Math.round((usedMb / Math.max(1, quotaMb)) * 100)),
      });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/super-admin/media/prune-orphans', isSuperAdmin, async (req, res, next) => {
    try {
      const minAgeHours = Number(req.body?.minAgeHours ?? 24);
      const result = await pruneOrphanMediaObjects(Number.isFinite(minAgeHours) ? minAgeHours : 24, 100);
      res.json({ ok: true, ...result });
    } catch (e) {
      next(e);
    }
  });
}
