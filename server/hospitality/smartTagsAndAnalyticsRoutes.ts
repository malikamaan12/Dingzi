import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated, isSuperAdmin } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { publishRealtimeEvent } from '../realtimeHub';
import { aggregatorClicks, aggregatorLinks, diningTables, diningZones, guestOrders, pagerTickets, serviceBays, smartTagHardwareKinds, smartTags, smartTagTargetTypes, tableReservations, tenants, users, waitlistEntries } from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';
import { branchLocalDate, branchLocalDayBounds, branchLocalHour } from './helpers';

export function mountSmartTagsAndAnalyticsRoutes(app: Express) {
  app.get('/api/hospitality/smart-tags', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const [tags, tables, bays, activeTickets] = await Promise.all([
        db
          .select()
          .from(smartTags)
          .where(eq(smartTags.restaurantId, cafe.id))
          .orderBy(asc(smartTags.tagCode)),
        db
          .select()
          .from(diningTables)
          .where(eq(diningTables.restaurantId, cafe.id))
          .orderBy(asc(diningTables.tableCode)),
        db
          .select()
          .from(serviceBays)
          .where(eq(serviceBays.restaurantId, cafe.id))
          .orderBy(asc(serviceBays.order), asc(serviceBays.code)),
        db
          .select()
          .from(pagerTickets)
          .where(
            and(
              eq(pagerTickets.restaurantId, cafe.id),
              inArray(pagerTickets.status, ['waiting', 'preparing', 'ready']),
            ),
          )
          .orderBy(asc(pagerTickets.queuedAt)),
      ]);
      const activeTicketIds = new Set(activeTickets.map(t => t.id));
      const reusableCoasters = tags.filter(t => t.targetType === 'reusable_pager');
      res.json({
        tags,
        tables,
        bays,
        activeTickets,
        summary: {
          totalTags: tags.length,
          reusableCoasters: reusableCoasters.length,
          activeCoasters: reusableCoasters.filter(t => t.activeTicketId && activeTicketIds.has(t.activeTicketId)).length,
          totalQrScans: tags.reduce((s, t) => s + (t.qrScans || 0), 0),
          totalNfcTaps: tags.reduce((s, t) => s + (t.nfcTaps || 0), 0),
        },
      });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/smart-tags', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const body = z
        .object({
          tagCode: z
            .string()
            .trim()
            .min(1)
            .max(40)
            .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens, or underscores for the tag code'),
          label: z.string().trim().min(1).max(120),
          hardwareKind: z.enum(smartTagHardwareKinds).default('dual_qr_nfc'),
          targetType: z.enum(smartTagTargetTypes).default('venue_menu'),
          tableId: z.string().uuid().optional().nullable(),
          bayId: z.string().uuid().optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const normalizedCode = body.tagCode.toUpperCase();
      const [dup] = await db
        .select({ id: smartTags.id })
        .from(smartTags)
        .where(and(eq(smartTags.restaurantId, cafe.id), sql`upper(${smartTags.tagCode}) = ${normalizedCode}`));
      if (dup) {
        return res.status(409).json({ message: `Smart tag code ${normalizedCode} already exists in this branch.` });
      }

      if (body.targetType === 'dining_table') {
        if (!body.tableId) return res.status(400).json({ message: 'Select a dining table for this smart tag.' });
        const [tbl] = await db
          .select({ id: diningTables.id })
          .from(diningTables)
          .where(and(eq(diningTables.id, body.tableId), eq(diningTables.restaurantId, cafe.id)));
        if (!tbl) return res.status(400).json({ message: 'Selected table does not belong to this branch.' });
      }
      if (body.targetType === 'curbside_bay') {
        if (!body.bayId) return res.status(400).json({ message: 'Select a curbside or drive-thru bay for this smart tag.' });
        const [bay] = await db
          .select({ id: serviceBays.id })
          .from(serviceBays)
          .where(and(eq(serviceBays.id, body.bayId), eq(serviceBays.restaurantId, cafe.id)));
        if (!bay) return res.status(400).json({ message: 'Selected bay does not belong to this branch.' });
      }

      const [tag] = await db
        .insert(smartTags)
        .values({
          restaurantId: cafe.id,
          tagCode: normalizedCode,
          label: body.label,
          hardwareKind: body.hardwareKind,
          targetType: body.targetType,
          tableId: body.targetType === 'dining_table' ? body.tableId || null : null,
          bayId: body.targetType === 'curbside_bay' ? body.bayId || null : null,
        })
        .returning();

      res.status(201).json({ tag });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/smart-tags/bulk-coasters', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const body = z
        .object({
          prefix: z
            .string()
            .trim()
            .min(2)
            .max(20)
            .regex(/^[A-Za-z0-9]+$/, 'Prefix may contain letters and digits only')
            .default('COASTER'),
          count: z.number().int().min(1).max(50).default(5),
        })
        .strict()
        .parse(req.body);

      const prefixUpper = body.prefix.toUpperCase();
      const existing = await db
        .select({ tagCode: smartTags.tagCode })
        .from(smartTags)
        .where(eq(smartTags.restaurantId, cafe.id));
      const existingSet = new Set(existing.map(r => r.tagCode.toUpperCase()));

      const toInsert: (typeof smartTags.$inferInsert)[] = [];
      let seq = 1;
      while (toInsert.length < body.count && seq <= 999) {
        const candidate = `${prefixUpper}-${String(seq).padStart(2, '0')}`;
        if (!existingSet.has(candidate)) {
          existingSet.add(candidate);
          toInsert.push({
            restaurantId: cafe.id,
            tagCode: candidate,
            label: `Reusable Pager Coaster #${String(seq).padStart(2, '0')}`,
            hardwareKind: 'coaster_puck',
            targetType: 'reusable_pager',
          });
        }
        seq++;
      }

      const created = toInsert.length
        ? await db.insert(smartTags).values(toInsert).returning()
        : [];
      res.status(201).json({ tags: created });
    } catch (e) {
      next(e);
    }
  });

  app.put('/api/hospitality/smart-tags/:id', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const tagId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          label: z.string().trim().min(1).max(120).optional(),
          hardwareKind: z.enum(smartTagHardwareKinds).optional(),
          targetType: z.enum(smartTagTargetTypes).optional(),
          tableId: z.string().uuid().nullable().optional(),
          bayId: z.string().uuid().nullable().optional(),
          isActive: z.boolean().optional(),
          rotateToken: z.boolean().optional(),
        })
        .strict()
        .parse(req.body);

      const [existing] = await db
        .select()
        .from(smartTags)
        .where(and(eq(smartTags.id, tagId), eq(smartTags.restaurantId, cafe.id)));
      if (!existing) return res.status(404).json({ message: 'Smart tag not found in this branch' });

      const nextTarget = body.targetType ?? existing.targetType;
      const nextTableId = body.tableId !== undefined ? body.tableId : existing.tableId;
      const nextBayId = body.bayId !== undefined ? body.bayId : existing.bayId;

      if (nextTarget === 'dining_table' && nextTableId) {
        const [tbl] = await db
          .select({ id: diningTables.id })
          .from(diningTables)
          .where(and(eq(diningTables.id, nextTableId), eq(diningTables.restaurantId, cafe.id)));
        if (!tbl) return res.status(400).json({ message: 'Selected table does not belong to this branch.' });
      }
      if (nextTarget === 'curbside_bay' && nextBayId) {
        const [bay] = await db
          .select({ id: serviceBays.id })
          .from(serviceBays)
          .where(and(eq(serviceBays.id, nextBayId), eq(serviceBays.restaurantId, cafe.id)));
        if (!bay) return res.status(400).json({ message: 'Selected bay does not belong to this branch.' });
      }

      const patch: Partial<typeof smartTags.$inferInsert> = {};
      if (body.label !== undefined) patch.label = body.label;
      if (body.hardwareKind !== undefined) patch.hardwareKind = body.hardwareKind;
      if (body.targetType !== undefined) patch.targetType = body.targetType;
      if (body.isActive !== undefined) patch.isActive = body.isActive;
      patch.tableId = nextTarget === 'dining_table' ? nextTableId || null : null;
      patch.bayId = nextTarget === 'curbside_bay' ? nextBayId || null : null;
      if (nextTarget !== 'reusable_pager') patch.activeTicketId = null;
      if (body.rotateToken) patch.token = randomUUID();

      const [updated] = await db
        .update(smartTags)
        .set(patch)
        .where(and(eq(smartTags.id, tagId), eq(smartTags.restaurantId, cafe.id)))
        .returning();

      res.json({ tag: updated });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/smart-tags/:id/assign-ticket', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const tagId = z.string().uuid().parse(req.params.id);
      const { ticketId } = z
        .object({ ticketId: z.string().uuid().nullable() })
        .strict()
        .parse(req.body);

      const [existing] = await db
        .select()
        .from(smartTags)
        .where(and(eq(smartTags.id, tagId), eq(smartTags.restaurantId, cafe.id)));
      if (!existing) return res.status(404).json({ message: 'Smart tag not found in this branch' });
      if (existing.targetType !== 'reusable_pager') {
        return res.status(400).json({ message: 'Only Reusable Pager Coaster tags can bind live tickets.' });
      }

      const result = await db.transaction(async tx => {
        let targetTicket = null;
        if (ticketId) {
          const [found] = await tx
            .select()
            .from(pagerTickets)
            .where(and(eq(pagerTickets.id, ticketId), eq(pagerTickets.restaurantId, cafe.id)));
          if (!found || !['waiting', 'preparing', 'ready'].includes(found.status)) {
            throw Object.assign(new Error('Active pager ticket not found in this branch.'), { status: 400 });
          }
          targetTicket = found;
          await tx
            .update(smartTags)
            .set({ activeTicketId: null })
            .where(and(eq(smartTags.restaurantId, cafe.id), eq(smartTags.activeTicketId, ticketId)));
          await tx
            .update(pagerTickets)
            .set({ lastCoasterId: tagId })
            .where(and(eq(pagerTickets.id, ticketId), eq(pagerTickets.restaurantId, cafe.id)));
        }
        const [updated] = await tx
          .update(smartTags)
          .set({ activeTicketId: ticketId })
          .where(and(eq(smartTags.id, tagId), eq(smartTags.restaurantId, cafe.id)))
          .returning();
        return { tag: updated, ticket: targetTicket };
      });

      publishRealtimeEvent([`branch:${cafe.id}`, `coaster:${result.tag.token}`], {
        type: 'coaster.updated',
        branchId: cafe.id,
        data: result,
      });

      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  app.delete('/api/hospitality/smart-tags/:id', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const tagId = z.string().uuid().parse(req.params.id);
      const deleted = await db
        .delete(smartTags)
        .where(and(eq(smartTags.id, tagId), eq(smartTags.restaurantId, cafe.id)))
        .returning({ id: smartTags.id });
      if (!deleted.length) return res.status(404).json({ message: 'Smart tag not found in this branch' });
      res.json({ success: true });
    } catch (e) {
      next(e);
    }
  });

  // Live Restaurant Operations Command Center Snapshot (/admin)
  app.get('/api/hospitality/dashboard', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const todayIso = branchLocalDate(cafe.timezone);
      const { startUtc: todayStartUtc, endUtc: todayEndUtc } = branchLocalDayBounds(todayIso, cafe.timezone);

      const [
        cats,
        items,
        activeTickets,
        todayOrders,
        orderStatsRow,
        zones,
        tables,
        reservations,
        waitlist,
        bays,
        tags,
        aggregators,
      ] = await Promise.all([
        storage.getCategoriesByRestaurantId(cafe.id),
        storage.getMenuItemsByRestaurantId(cafe.id),
        db
          .select()
          .from(pagerTickets)
          .where(
            and(
              eq(pagerTickets.restaurantId, cafe.id),
              inArray(pagerTickets.status, ['waiting', 'preparing', 'ready']),
            ),
          )
          .orderBy(asc(pagerTickets.queuedAt)),
        db
          .select()
          .from(guestOrders)
          .where(
            and(
              eq(guestOrders.restaurantId, cafe.id),
              eq(guestOrders.isTest, false),
              gte(guestOrders.createdAt, todayStartUtc),
              lt(guestOrders.createdAt, todayEndUtc),
            ),
          )
          .orderBy(desc(guestOrders.createdAt))
          .limit(300),
        db
          .select({
            totalCount: sql<number>`count(*)::int`,
            unpaidVenueCount: sql<number>`count(*) filter (where ${guestOrders.paymentStatus} = 'pay_at_venue')::int`,
            unpaidVenueTotal: sql<string>`coalesce(sum(${guestOrders.total}) filter (where ${guestOrders.paymentStatus} = 'pay_at_venue'), 0)`,
            todayPaidNet: sql<string>`coalesce(sum(greatest(0, ${guestOrders.total} - ${guestOrders.refundedAmount})) filter (where ${guestOrders.paymentStatus} = 'paid' and ${guestOrders.paidAt} >= ${todayStartUtc} and ${guestOrders.paidAt} < ${todayEndUtc}), 0)`,
          })
          .from(guestOrders)
          .where(and(eq(guestOrders.restaurantId, cafe.id), eq(guestOrders.isTest, false))),
        db.select().from(diningZones).where(eq(diningZones.restaurantId, cafe.id)),
        db.select().from(diningTables).where(eq(diningTables.restaurantId, cafe.id)),
        db
          .select()
          .from(tableReservations)
          .where(
            and(
              eq(tableReservations.restaurantId, cafe.id),
              inArray(tableReservations.status, ['confirmed', 'seated']),
            ),
          )
          .orderBy(asc(tableReservations.startAt))
          .limit(50),
        db
          .select()
          .from(waitlistEntries)
          .where(
            and(
              eq(waitlistEntries.restaurantId, cafe.id),
              inArray(waitlistEntries.status, ['waiting', 'ready']),
            ),
          )
          .orderBy(asc(waitlistEntries.joinedAt))
          .limit(50),
        db.select().from(serviceBays).where(eq(serviceBays.restaurantId, cafe.id)),
        db.select().from(smartTags).where(eq(smartTags.restaurantId, cafe.id)),
        db.select().from(aggregatorLinks).where(eq(aggregatorLinks.restaurantId, cafe.id)),
      ]);

      const nowMs = Date.now();
      const ordersById = new Map(todayOrders.map(o => [o.id, o]));
      const baysById = new Map(bays.map(b => [b.id, b]));
      const tablesById = new Map(tables.map(t => [t.id, t]));

      const activeTicketIds = new Set(activeTickets.map(t => t.id));
      const overdueCount = activeTickets.filter(
        t => nowMs - new Date(t.queuedAt).getTime() >= 15 * 60_000,
      ).length;

      const stats = orderStatsRow[0];
      const todayRevenue = Number(stats?.todayPaidNet || 0).toFixed(2);
      const unpaidVenueCount = Number(stats?.unpaidVenueCount || 0);
      const unpaidVenueTotal = Number(stats?.unpaidVenueTotal || 0).toFixed(2);
      const totalOrdersCount = Number(stats?.totalCount || 0);

      const arrivedVehicles = activeTickets
        .filter(t => t.bayId || t.licensePlate)
        .map(t => ({
          id: t.id,
          ticketCode: t.ticketCode,
          status: t.status,
          bayCode: t.bayId ? baysById.get(t.bayId)?.code || null : null,
          vehicleColor: t.vehicleColor,
          vehicleType: t.vehicleType,
          licensePlate: t.licensePlate,
          etaStatus: t.etaStatus,
          arrivedAt: t.arrivedAt,
        }));

      const reusableCoasters = tags.filter(t => t.targetType === 'reusable_pager' && t.isActive);
      const activeCoasters = reusableCoasters.filter(
        t => t.activeTicketId && activeTicketIds.has(t.activeTicketId),
      ).length;

      const checklist = [
        {
          id: 'profile',
          label: 'Brand identity, logo & hours configured',
          done: Boolean(cafe.logoUrl && (cafe.openingHours || cafe.openTime)),
          href: '/admin/restaurant',
        },
        {
          id: 'slug',
          label: 'Branded short link (/v/:slug) published',
          done: Boolean(cafe.slug),
          href: '/admin/restaurant',
        },
        {
          id: 'menu',
          label: 'Menu categories & available items published',
          done: cats.length > 0 && items.some(i => i.isAvailable),
          href: '/admin/menu',
        },
        {
          id: 'floor',
          label: 'Dining zones & permanent table QRs configured',
          done: zones.length > 0 && tables.length > 0,
          href: '/admin/tables',
        },
        {
          id: 'curbside',
          label: 'Curbside bays or drive-thru lanes configured',
          done: !cafe.driveThruEnabled || bays.length > 0,
          href: '/admin/drive-thru',
        },
        {
          id: 'qr_nfc',
          label: 'QR & NFC smart tags or reusable coasters ready',
          done: tags.length > 0,
          href: '/admin/qr-code',
        },
      ];
      const completedSteps = checklist.filter(c => c.done).length;

      const venueCfg = resolveVenueConfig(cafe.venueConfig);
      res.json({
        liveOps: {
          pagers: {
            activeTotal: activeTickets.length,
            waiting: activeTickets.filter(t => t.status === 'waiting').length,
            preparing: activeTickets.filter(t => t.status === 'preparing').length,
            ready: activeTickets.filter(t => t.status === 'ready').length,
            overdue: overdueCount,
            topActive: activeTickets.slice(0, 5).map(t => {
              const linkedOrder = t.orderId ? ordersById.get(t.orderId) : null;
              const lines = linkedOrder?.lineItems || [];
              return {
                id: t.id,
                ticketCode: t.ticketCode,
                status: t.status,
                customerName: t.customerName,
                queuedAt: t.queuedAt,
                orderNumber: linkedOrder?.orderNumber || null,
                preparedCount: lines.filter(l => Boolean(l.prepared)).length,
                totalLines: lines.length,
              };
            }),
          },
          orders: {
            todayCount: todayOrders.length,
            totalCount: totalOrdersCount,
            todayRevenue,
            unpaidVenueCount,
            unpaidVenueTotal,
            currency: cafe.currency,
          },
          floor: {
            zonesCount: zones.length,
            tablesCount: tables.length,
            upcomingReservationsCount: reservations.length,
            waitingPartiesCount: waitlist.length,
            nextFloorItems: [
              ...waitlist.slice(0, 3).map(w => ({
                kind: 'waitlist' as const,
                id: w.id,
                code: w.ticketCode,
                guestName: w.guestName,
                partySize: w.partySize,
                status: w.status,
                timeLabel: 'Walk-in waiting',
              })),
              ...reservations.slice(0, 3).map(r => ({
                kind: 'reservation' as const,
                id: r.id,
                code: tablesById.get(r.tableId)?.tableCode || 'Table',
                guestName: r.guestName,
                partySize: r.partySize,
                status: r.status,
                timeLabel: new Date(r.startAt).toLocaleString('en-GB', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })),
            ].slice(0, 5),
          },
          curbside: {
            driveThruEnabled: cafe.driveThruEnabled,
            baysCount: bays.length,
            arrivedCount: arrivedVehicles.length,
            arrivedVehicles: arrivedVehicles.slice(0, 4),
          },
          qrNfc: {
            totalSmartTags: tags.length,
            reusableCoasters: reusableCoasters.length,
            activeCoasters,
            totalQrScans: tags.reduce((s, t) => s + (t.qrScans || 0), 0),
            totalNfcTaps: tags.reduce((s, t) => s + (t.nfcTaps || 0), 0),
          },
          catalog: {
            categoriesCount: cats.length,
            totalItems: items.length,
            visibleItems: items.filter(i => i.isAvailable).length,
            soldOutItems: items.filter(i => !i.isAvailable).length,
            todaySpecials: items.filter(i => i.isAvailable && i.specialDate === todayIso).length,
            aggregatorsCount: aggregators.filter(a => a.isActive).length,
          },
        },
        readiness: {
          completedSteps,
          totalSteps: checklist.length,
          completionPct: Math.round((completedSteps / checklist.length) * 100),
          checklist,
          testRingVerifiedAt: venueCfg.onboardingTestRingVerifiedAt || null,
          guideDismissedAt: venueCfg.onboardingGuideDismissedAt || null,
        },
      });
    } catch (e) {
      next(e);
    }
  });

  // Branch SLA, Congestion, Channel & QR/NFC Analytics (SQL-aggregated + branch-timezone hourly bucketing)
  app.get('/api/hospitality/analytics', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const windowDays = Math.min(365, Math.max(1, Number(req.query.days) || 30));
      const sinceDate = new Date(Date.now() - windowDays * 24 * 3_600_000);
      const tz = cafe.timezone || 'Asia/Qatar';

      const [
        [ticketAgg],
        [orderAgg],
        channelRows,
        [resAgg],
        [waitlistAgg],
        clickPlatformRows,
        clickItemRows,
        tags,
        allItems,
        recentTicketsForHours,
        recentOrdersForHours,
      ] = await Promise.all([
        db
          .select({
            totalTickets: sql<number>`count(*)::int`,
            activeTickets: sql<number>`count(*) filter (where ${pagerTickets.status} in ('waiting','preparing','ready'))::int`,
            readyCount: sql<number>`count(*) filter (where ${pagerTickets.readyAt} is not null and ${pagerTickets.queuedAt} is not null)::int`,
            withinSlaCount: sql<number>`count(*) filter (where ${pagerTickets.readyAt} is not null and ${pagerTickets.queuedAt} is not null and extract(epoch from (${pagerTickets.readyAt} - ${pagerTickets.queuedAt})) <= 600)::int`,
            avgPrepMins: sql<number>`coalesce(avg(greatest(0, extract(epoch from (${pagerTickets.readyAt} - ${pagerTickets.queuedAt})) / 60.0)) filter (where ${pagerTickets.readyAt} is not null and ${pagerTickets.queuedAt} is not null), 0)`,
            avgRating: sql<number | null>`avg(${pagerTickets.rating})`,
            ratingsCount: sql<number>`count(${pagerTickets.rating})::int`,
          })
          .from(pagerTickets)
          .where(and(eq(pagerTickets.restaurantId, cafe.id), gte(pagerTickets.queuedAt, sinceDate))),
        db
          .select({
            totalOrders: sql<number>`count(*)::int`,
            paidRevenue: sql<string>`coalesce(sum(greatest(0, ${guestOrders.total} - ${guestOrders.refundedAmount})) filter (where ${guestOrders.paymentStatus} = 'paid'), 0)`,
          })
          .from(guestOrders)
          .where(and(eq(guestOrders.restaurantId, cafe.id), eq(guestOrders.isTest, false), gte(guestOrders.createdAt, sinceDate))),
        db
          .select({
            channel: guestOrders.channel,
            count: sql<number>`count(*)::int`,
            revenue: sql<string>`coalesce(sum(greatest(0, ${guestOrders.total} - ${guestOrders.refundedAmount})) filter (where ${guestOrders.paymentStatus} = 'paid'), 0)`,
          })
          .from(guestOrders)
          .where(and(eq(guestOrders.restaurantId, cafe.id), eq(guestOrders.isTest, false), gte(guestOrders.createdAt, sinceDate)))
          .groupBy(guestOrders.channel),
        db
          .select({
            reservationsCount: sql<number>`count(*) filter (where ${tableReservations.status} <> 'cancelled')::int`,
          })
          .from(tableReservations)
          .where(and(eq(tableReservations.restaurantId, cafe.id), gte(tableReservations.createdAt, sinceDate))),
        db
          .select({ waitlistCount: sql<number>`count(*)::int` })
          .from(waitlistEntries)
          .where(and(eq(waitlistEntries.restaurantId, cafe.id), gte(waitlistEntries.joinedAt, sinceDate))),
        db
          .select({ platform: aggregatorClicks.platform, count: sql<number>`count(*)::int` })
          .from(aggregatorClicks)
          .where(and(eq(aggregatorClicks.restaurantId, cafe.id), gte(aggregatorClicks.clickedAt, sinceDate)))
          .groupBy(aggregatorClicks.platform),
        db
          .select({ menuItemId: aggregatorClicks.menuItemId, count: sql<number>`count(*)::int` })
          .from(aggregatorClicks)
          .where(
            and(
              eq(aggregatorClicks.restaurantId, cafe.id),
              gte(aggregatorClicks.clickedAt, sinceDate),
              sql`${aggregatorClicks.menuItemId} IS NOT NULL`,
            ),
          )
          .groupBy(aggregatorClicks.menuItemId)
          .orderBy(desc(sql`count(*)`))
          .limit(8),
        db.select().from(smartTags).where(eq(smartTags.restaurantId, cafe.id)),
        storage.getMenuItemsByRestaurantId(cafe.id),
        db
          .select({ queuedAt: pagerTickets.queuedAt, readyAt: pagerTickets.readyAt })
          .from(pagerTickets)
          .where(and(eq(pagerTickets.restaurantId, cafe.id), gte(pagerTickets.queuedAt, sinceDate)))
          .orderBy(desc(pagerTickets.queuedAt))
          .limit(5000),
        db
          .select({ createdAt: guestOrders.createdAt })
          .from(guestOrders)
          .where(and(eq(guestOrders.restaurantId, cafe.id), eq(guestOrders.isTest, false), gte(guestOrders.createdAt, sinceDate)))
          .orderBy(desc(guestOrders.createdAt))
          .limit(5000),
      ]);

      const readyCount = Number(ticketAgg?.readyCount || 0);
      const withinSlaCount = Number(ticketAgg?.withinSlaCount || 0);
      const avgPrepMins = readyCount > 0 ? Number(Number(ticketAgg?.avgPrepMins || 0).toFixed(1)) : 0;
      const slaCompliancePct = readyCount > 0 ? Math.round((withinSlaCount / readyCount) * 100) : 100;
      const ratingsCount = Number(ticketAgg?.ratingsCount || 0);
      const avgRating = ratingsCount > 0 && ticketAgg?.avgRating != null ? Number(Number(ticketAgg.avgRating).toFixed(2)) : null;

      const hourlyPrepSums = Array.from({ length: 24 }, () => ({ sum: 0, count: 0 }));
      const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, tickets: 0, orders: 0, avgPrepMins: 0 }));
      for (const t of recentTicketsForHours) {
        const hour = branchLocalHour(t.queuedAt, tz);
        hourlyBuckets[hour].tickets++;
        if (t.readyAt && t.queuedAt) {
          hourlyPrepSums[hour].sum += Math.max(0, (new Date(t.readyAt).getTime() - new Date(t.queuedAt).getTime()) / 60_000);
          hourlyPrepSums[hour].count++;
        }
      }
      for (const o of recentOrdersForHours) {
        const hour = branchLocalHour(o.createdAt, tz);
        hourlyBuckets[hour].orders++;
      }
      for (let h = 0; h < 24; h++) {
        if (hourlyPrepSums[h].count > 0) {
          hourlyBuckets[h].avgPrepMins = Number((hourlyPrepSums[h].sum / hourlyPrepSums[h].count).toFixed(1));
        }
      }

      const clicksByPlatform: Record<string, number> = {};
      let aggregatorClicksTotal = 0;
      for (const c of clickPlatformRows) {
        clicksByPlatform[c.platform] = Number(c.count || 0);
        aggregatorClicksTotal += Number(c.count || 0);
      }
      const itemNameById = new Map(allItems.map(i => [i.id, i.name]));
      const topClickedItems = clickItemRows.map(c => ({
        itemId: c.menuItemId!,
        name: itemNameById.get(c.menuItemId!) || 'Menu Item',
        clicks: Number(c.count || 0),
      }));

      const ordersByChannel: Record<string, { count: number; revenue: string }> = {};
      for (const row of channelRows) {
        ordersByChannel[row.channel] = {
          count: Number(row.count || 0),
          revenue: Number(row.revenue || 0).toFixed(2),
        };
      }

      const totalQrScans = tags.reduce((s, t) => s + (t.qrScans || 0), 0);
      const totalNfcTaps = tags.reduce((s, t) => s + (t.nfcTaps || 0), 0);
      const topSmartTags = [...tags]
        .sort((a, b) => (b.qrScans + b.nfcTaps) - (a.qrScans + a.nfcTaps))
        .slice(0, 6)
        .map(t => ({
          id: t.id,
          tagCode: t.tagCode,
          label: t.label,
          targetType: t.targetType,
          qrScans: t.qrScans,
          nfcTaps: t.nfcTaps,
        }));

      res.json({
        windowDays,
        summary: {
          totalTickets: Number(ticketAgg?.totalTickets || 0),
          activeTickets: Number(ticketAgg?.activeTickets || 0),
          avgPrepMins,
          slaCompliancePct,
          avgRating,
          ratingsCount,
          totalOrders: Number(orderAgg?.totalOrders || 0),
          paidRevenue: Number(orderAgg?.paidRevenue || 0).toFixed(2),
          currency: cafe.currency,
          reservationsCount: Number(resAgg?.reservationsCount || 0),
          waitlistCount: Number(waitlistAgg?.waitlistCount || 0),
          aggregatorClicksTotal,
          totalQrScans,
          totalNfcTaps,
          smartTagsCount: tags.length,
        },
        ordersByChannel,
        topSmartTags,
        clicksByPlatform,
        topClickedItems,
        hourlyBuckets,
      });
    } catch (e) {
      next(e);
    }
  });

  // Super Admin Platform Network & Multi-Branch Comparison Analytics (SQL GROUP BY aggregates, O(branches) memory)
  app.get('/api/super-admin/portfolio-analytics', isSuperAdmin, async (_req, res, next) => {
    try {
      const [
        cafes,
        ticketRows,
        orderRows,
        resRows,
        clickRows,
        tagRows,
        waitlistRows,
        [tenantCountRow],
        [userCountRow],
      ] = await Promise.all([
        storage.getAllRestaurants(),
        db
          .select({
            restaurantId: pagerTickets.restaurantId,
            totalTickets: sql<number>`count(*)::int`,
            activeTickets: sql<number>`count(*) filter (where ${pagerTickets.status} in ('waiting','preparing','ready'))::int`,
            avgPrepMins: sql<number>`coalesce(avg(greatest(0, extract(epoch from (${pagerTickets.readyAt} - ${pagerTickets.queuedAt})) / 60.0)) filter (where ${pagerTickets.readyAt} is not null and ${pagerTickets.queuedAt} is not null), 0)`,
          })
          .from(pagerTickets)
          .groupBy(pagerTickets.restaurantId),
        db
          .select({
            restaurantId: guestOrders.restaurantId,
            totalOrders: sql<number>`count(*)::int`,
            revenue: sql<string>`coalesce(sum(greatest(0, ${guestOrders.total} - ${guestOrders.refundedAmount})) filter (where ${guestOrders.paymentStatus} = 'paid'), 0)`,
          })
          .from(guestOrders)
          .where(eq(guestOrders.isTest, false))
          .groupBy(guestOrders.restaurantId),
        db
          .select({
            restaurantId: tableReservations.restaurantId,
            reservations: sql<number>`count(*) filter (where ${tableReservations.status} <> 'cancelled')::int`,
          })
          .from(tableReservations)
          .groupBy(tableReservations.restaurantId),
        db
          .select({
            restaurantId: aggregatorClicks.restaurantId,
            clicks: sql<number>`count(*)::int`,
          })
          .from(aggregatorClicks)
          .groupBy(aggregatorClicks.restaurantId),
        db
          .select({
            restaurantId: smartTags.restaurantId,
            smartTagsCount: sql<number>`count(*)::int`,
            qrScans: sql<number>`coalesce(sum(${smartTags.qrScans}), 0)::int`,
            nfcTaps: sql<number>`coalesce(sum(${smartTags.nfcTaps}), 0)::int`,
          })
          .from(smartTags)
          .groupBy(smartTags.restaurantId),
        db
          .select({
            restaurantId: waitlistEntries.restaurantId,
            waitlistWaiting: sql<number>`count(*) filter (where ${waitlistEntries.status} in ('waiting','ready'))::int`,
          })
          .from(waitlistEntries)
          .groupBy(waitlistEntries.restaurantId),
        db.select({ n: sql<number>`count(*)::int` }).from(tenants),
        db.select({ n: sql<number>`count(*)::int` }).from(users),
      ]);

      const ticketsByCafe = new Map(ticketRows.map(r => [r.restaurantId, r]));
      const ordersByCafe = new Map(orderRows.map(r => [r.restaurantId, r]));
      const resByCafe = new Map(resRows.map(r => [r.restaurantId, r]));
      const clicksByCafe = new Map(clickRows.map(r => [r.restaurantId, r]));
      const tagsByCafe = new Map(tagRows.map(r => [r.restaurantId, r]));
      const waitByCafe = new Map(waitlistRows.map(r => [r.restaurantId, r]));

      const branches = cafes.map(cafe => {
        const t = ticketsByCafe.get(cafe.id);
        const o = ordersByCafe.get(cafe.id);
        const r = resByCafe.get(cafe.id);
        const c = clicksByCafe.get(cafe.id);
        const g = tagsByCafe.get(cafe.id);
        const w = waitByCafe.get(cafe.id);
        return {
          id: cafe.id,
          name: cafe.name,
          slug: cafe.slug,
          status: cafe.status,
          hidden: cafe.hidden,
          tenantId: cafe.tenantId,
          orderingMode: cafe.orderingMode,
          currency: cafe.currency,
          activeTickets: Number(t?.activeTickets || 0),
          totalTickets: Number(t?.totalTickets || 0),
          avgPrepMins: Number(Number(t?.avgPrepMins || 0).toFixed(1)),
          totalOrders: Number(o?.totalOrders || 0),
          revenue: Number(o?.revenue || 0).toFixed(2),
          reservations: Number(r?.reservations || 0),
          waitlistWaiting: Number(w?.waitlistWaiting || 0),
          aggregatorClicks: Number(c?.clicks || 0),
          smartTagsCount: Number(g?.smartTagsCount || 0),
          qrScans: Number(g?.qrScans || 0),
          nfcTaps: Number(g?.nfcTaps || 0),
        };
      });

      const totals = {
        totalRestaurants: cafes.length,
        livePublicMenus: cafes.filter(c => c.status === 'active' && !c.hidden).length,
        pausedRestaurants: cafes.filter(c => c.status !== 'active').length,
        tenantGroupsCount: Number(tenantCountRow?.n || 0),
        totalUsers: Number(userCountRow?.n || 0),
        activeTicketsNow: branches.reduce((s, b) => s + b.activeTickets, 0),
        totalTickets: branches.reduce((s, b) => s + b.totalTickets, 0),
        totalOrders: branches.reduce((s, b) => s + b.totalOrders, 0),
        settledRevenueTotal: branches.reduce((s, b) => s + Number(b.revenue), 0).toFixed(2),
        reservationsCount: branches.reduce((s, b) => s + b.reservations, 0),
        waitlistWaitingNow: branches.reduce((s, b) => s + b.waitlistWaiting, 0),
        smartTagsCount: branches.reduce((s, b) => s + b.smartTagsCount, 0),
        totalQrScans: branches.reduce((s, b) => s + b.qrScans, 0),
        totalNfcTaps: branches.reduce((s, b) => s + b.nfcTaps, 0),
      };

      res.json({ totals, branches });
    } catch (e) {
      next(e);
    }
  });

  // ===== ORDERS & RECEIPTS CONSOLE + POS COUNTER ENTRY =====

}
