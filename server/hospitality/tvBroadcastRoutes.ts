import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { attachSseStream, publishRealtimeEvent } from '../realtimeHub';
import { isVenuePubliclyActive } from './helpers';
import { pagerTickets, restaurants } from '@shared/schema';
import { resolveVenueConfig, type VenueConfig } from '@shared/venueConfig';
import type { TvLiveAnnouncement } from '@shared/menuShowcase';

const tvBroadcastInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pager_call'),
    ticketCode: z.string().trim().min(1).max(24),
    customerName: z.string().trim().max(80).optional(),
    counterLabel: z.string().trim().max(48).optional(),
    badge: z.string().trim().max(48).optional(),
    durationSecs: z.number().int().min(5).max(300).optional(),
    pin: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('custom_message'),
    message: z.string().trim().min(1).max(240),
    messageAr: z.string().trim().max(240).optional(),
    badge: z.string().trim().max(48).optional(),
    counterLabel: z.string().trim().max(48).optional(),
    durationSecs: z.number().int().min(5).max(3600).optional(),
    pin: z.boolean().optional(),
  }),
]);

function firstDisplayWord(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().split(/\s+/)[0];
  return clean ? clean.slice(0, 28) : undefined;
}

export function mountTvBroadcastRoutes(app: Express) {
  // Public TV realtime stream discovery / SSE (zero PII — only TV callouts, announcements & ready ticket codes)
  app.get('/api/public/stream/tv/:restaurantId', async (req, res, next) => {
    try {
      const restaurantId = String(req.params.restaurantId || '').trim();
      if (!z.string().uuid().safeParse(restaurantId).success) {
        return res.status(404).json({ message: 'TV stream not found' });
      }
      const [cafe] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
      if (!cafe || !(await isVenuePubliclyActive(cafe))) {
        return res.status(404).json({ message: 'TV stream unavailable' });
      }
      attachSseStream(res, `tv:${cafe.id}`, cafe.id);
    } catch (e) {
      next(e);
    }
  });

  // Public TV live queue & active announcement state
  app.get('/api/public/tv-live/:slugOrId', async (req, res, next) => {
    try {
      const raw = String(req.params.slugOrId || '').trim().toLowerCase();
      if (!raw || raw.length > 120) return res.status(404).json({ message: 'TV venue not found' });
      const isUuid = z.string().uuid().safeParse(raw).success;
      const [cafe] = isUuid
        ? await db
            .select()
            .from(restaurants)
            .where(sql`lower(${restaurants.id}) = ${raw} OR lower(${restaurants.slug}) = ${raw}`)
            .limit(1)
        : await db
            .select()
            .from(restaurants)
            .where(sql`lower(${restaurants.slug}) = ${raw}`)
            .limit(1);

      if (!cafe || !(await isVenuePubliclyActive(cafe))) {
        return res.status(404).json({ message: 'TV venue unavailable' });
      }

      const cfg = resolveVenueConfig(cafe.venueConfig);
      let liveAnnouncement = cfg.tvDisplay.liveAnnouncement;
      if (liveAnnouncement?.expiresAt && Date.parse(liveAnnouncement.expiresAt) <= Date.now()) {
        liveAnnouncement = null;
      }

      const readyRows = await db
        .select({
          id: pagerTickets.id,
          ticketCode: pagerTickets.ticketCode,
          customerName: pagerTickets.customerName,
          readyAt: pagerTickets.readyAt,
          lastBuzzedAt: pagerTickets.lastBuzzedAt,
        })
        .from(pagerTickets)
        .where(and(eq(pagerTickets.restaurantId, cafe.id), eq(pagerTickets.status, 'ready')))
        .orderBy(desc(pagerTickets.lastBuzzedAt), desc(pagerTickets.readyAt))
        .limit(12);

      res.json({
        restaurantId: cafe.id,
        readyTickets: readyRows.map(r => ({
          id: r.id,
          ticketCode: r.ticketCode,
          customerName: firstDisplayWord(r.customerName) || null,
          readyAt: r.lastBuzzedAt || r.readyAt,
        })),
        liveAnnouncement,
      });
    } catch (e) {
      next(e);
    }
  });

  // Staff: Push a live Counter/Pager Call OR Custom Broadcast Message straight to connected TV screens
  app.post('/api/hospitality/tv/broadcast', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const parsed = tvBroadcastInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.issues.map(i => i.message).join(', ') });
      }

      const cfg = resolveVenueConfig(cafe.venueConfig);
      const now = new Date();
      const input = parsed.data;
      const defaultSecs = input.kind === 'pager_call' ? 25 : 45;
      const pin = Boolean(input.pin);
      const durationSecs = input.durationSecs ?? defaultSecs;
      const expiresAt = pin ? null : new Date(now.getTime() + durationSecs * 1000).toISOString();

      const announcement: TvLiveAnnouncement =
        input.kind === 'pager_call'
          ? {
              id: randomUUID(),
              kind: 'pager_call',
              badge: input.badge || 'NOW SERVING',
              message: `Order ${input.ticketCode.toUpperCase()} is ready for pickup`,
              messageAr: `الطلب ${input.ticketCode.toUpperCase()} جاهز للاستلام`,
              ticketCode: input.ticketCode.toUpperCase(),
              customerName: firstDisplayWord(input.customerName),
              counterLabel: input.counterLabel || cfg.tvDisplay.counterCallLabel || 'Pickup Counter',
              pushedAt: now.toISOString(),
              expiresAt,
            }
          : {
              id: randomUUID(),
              kind: 'custom_message',
              badge: input.badge || 'ANNOUNCEMENT',
              message: input.message,
              messageAr: input.messageAr || undefined,
              counterLabel: input.counterLabel || undefined,
              pushedAt: now.toISOString(),
              expiresAt,
            };

      const existingCfg = (cafe.venueConfig && typeof cafe.venueConfig === 'object' ? cafe.venueConfig : {}) as VenueConfig;
      const nextCfg: VenueConfig = {
        ...existingCfg,
        tvDisplay: {
          ...(existingCfg.tvDisplay || {}),
          liveAnnouncement: announcement,
        },
      };

      await db
        .update(restaurants)
        .set({ venueConfig: nextCfg, updatedAt: now })
        .where(eq(restaurants.id, cafe.id));

      publishRealtimeEvent([`tv:${cafe.id}`, `branch:${cafe.id}`], {
        type: 'tv.callout',
        branchId: cafe.id,
        data: { announcement },
      });

      res.json({ ok: true, announcement });
    } catch (e) {
      next(e);
    }
  });

  // Staff: Clear active TV screen announcement / callout immediately
  app.delete('/api/hospitality/tv/broadcast', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const existingCfg = (cafe.venueConfig && typeof cafe.venueConfig === 'object' ? cafe.venueConfig : {}) as VenueConfig;
      const nextCfg: VenueConfig = {
        ...existingCfg,
        tvDisplay: {
          ...(existingCfg.tvDisplay || {}),
          liveAnnouncement: null,
        },
      };

      await db
        .update(restaurants)
        .set({ venueConfig: nextCfg, updatedAt: new Date() })
        .where(eq(restaurants.id, cafe.id));

      publishRealtimeEvent([`tv:${cafe.id}`, `branch:${cafe.id}`], {
        type: 'tv.announcement_cleared',
        branchId: cafe.id,
        data: {},
      });

      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });
}
