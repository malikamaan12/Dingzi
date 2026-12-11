import type { Express } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { publishRealtimeEvent } from '../realtimeHub';
import { restaurants, type Restaurant } from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';
import { resolveBranchOperatingMinutes } from './helpers';

export interface OrderingAvailabilityResult {
  allowed: boolean;
  code: 'OPEN' | 'ORDERS_PAUSED' | 'OUTSIDE_HOURS';
  message?: string;
  resumeAt?: string | null;
}

function branchLocalMinutesNow(timezone = 'Asia/Qatar', now = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const h = Number(parts.find(p => p.type === 'hour')?.value ?? '12') % 24;
    const m = Number(parts.find(p => p.type === 'minute')?.value ?? '0');
    return h * 60 + m;
  } catch {
    return now.getUTCHours() * 60 + now.getUTCMinutes();
  }
}

/**
 * Modular operating-hours & busy-pause policy check.
 * Supports overnight hours (e.g. 18:00 -> 03:00), timed busy pauses (15/30/60m),
 * and manual indefinite pauses driven entirely by venueConfig (zero hardcoding).
 */
export function checkBranchOrderingAvailability(
  restaurant: Pick<Restaurant, 'openTime' | 'closeTime' | 'openingHours' | 'timezone' | 'venueConfig'>,
  now = new Date(),
): OrderingAvailabilityResult {
  const cfg = resolveVenueConfig(restaurant.venueConfig);

  if (cfg.ordersPaused) {
    return {
      allowed: false,
      code: 'ORDERS_PAUSED',
      resumeAt: null,
      message:
        cfg.ordersPausedReason ||
        'This branch has temporarily paused incoming orders. Please check with the counter.',
    };
  }

  if (cfg.ordersPausedUntil) {
    const resumeMs = Date.parse(cfg.ordersPausedUntil);
    if (Number.isFinite(resumeMs) && resumeMs > now.getTime()) {
      const minsLeft = Math.max(1, Math.ceil((resumeMs - now.getTime()) / 60_000));
      return {
        allowed: false,
        code: 'ORDERS_PAUSED',
        resumeAt: new Date(resumeMs).toISOString(),
        message:
          cfg.ordersPausedReason ||
          `Kitchen is temporarily paused during rush. Ordering resumes in ~${minsLeft} min.`,
      };
    }
  }

  if (cfg.enforceOperatingHours) {
    const { openMins, closeMins } = resolveBranchOperatingMinutes(restaurant);
    const localMins = branchLocalMinutesNow(restaurant.timezone, now);
    const isOvernight = closeMins > 24 * 60;
    const isOpen = isOvernight
      ? localMins >= openMins || localMins < closeMins - 24 * 60
      : localMins >= openMins && localMins < closeMins;

    if (!isOpen) {
      const openLabel = restaurant.openTime || '08:00';
      const closeLabel = restaurant.closeTime || '23:00';
      return {
        allowed: false,
        code: 'OUTSIDE_HOURS',
        resumeAt: null,
        message: `Ordering is currently closed. Operating hours: ${openLabel} - ${closeLabel}.`,
      };
    }
  }

  return { allowed: true, code: 'OPEN', resumeAt: null };
}

export function mountOperatingHoursRoutes(app: Express) {
  // Staff 1-Tap Busy / Pause Incoming Orders (0 = resume, number = timed minutes, 'indefinite' = until resumed)
  app.post('/api/hospitality/ordering-pause', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const body = z
        .object({
          minutes: z.union([z.number().int().min(0).max(480), z.literal('indefinite')]),
          reason: z.string().trim().max(160).optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const nextCfg = { ...(cafe.venueConfig || {}) };
      if (body.minutes === 'indefinite') {
        nextCfg.ordersPaused = true;
        nextCfg.ordersPausedUntil = '';
        nextCfg.ordersPausedReason = body.reason || 'Kitchen busy — orders temporarily paused.';
      } else if (body.minutes === 0) {
        nextCfg.ordersPaused = false;
        nextCfg.ordersPausedUntil = '';
        nextCfg.ordersPausedReason = '';
      } else {
        nextCfg.ordersPaused = false;
        nextCfg.ordersPausedUntil = new Date(Date.now() + body.minutes * 60_000).toISOString();
        nextCfg.ordersPausedReason =
          body.reason || `Kitchen busy — ordering resumes in ${body.minutes} minutes.`;
      }

      const [updated] = await db
        .update(restaurants)
        .set({ venueConfig: nextCfg as any, updatedAt: new Date() })
        .where(eq(restaurants.id, cafe.id))
        .returning();

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'menu.updated',
        branchId: cafe.id,
        data: { orderingAvailability: checkBranchOrderingAvailability(updated) },
      });

      res.json({
        restaurant: updated,
        availability: checkBranchOrderingAvailability(updated),
      });
    } catch (e) {
      next(e);
    }
  });
}
