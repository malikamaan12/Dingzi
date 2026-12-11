import type { Express } from 'express';
import { eq, or, sql } from 'drizzle-orm';
import { db } from '../db';
import { isSuperAdmin } from '../localAuth';
import { removeMedia } from '../mediaStore';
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
      .where(or(eq(restaurants.logoUrl, canonicalUrl), eq(restaurants.coverMediaUrl, canonicalUrl)))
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
        AND NOT EXISTS (SELECT 1 FROM restaurants r WHERE r.logo_url = '/objects/' || ${mediaObjects.id} OR r.cover_media_url = '/objects/' || ${mediaObjects.id})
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
