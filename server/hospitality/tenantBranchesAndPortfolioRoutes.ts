import type { Express } from 'express';
import { and, asc, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated, isSuperAdmin } from '../localAuth';
import { authUser, getAccessibleBranches, getManagedCafe } from '../accessControl';
import { loadPlatformConfig } from './platformSettingsRoutes';
import { branchLocalHour } from './helpers';
import {
  aggregatorClicks,
  categories,
  guestOrders,
  menuItems,
  pagerTickets,
  restaurants,
  sessions,
  smartTags,
  staffAssignments,
  tableReservations,
  tenants,
  users,
  waitlistEntries,
} from '@shared/schema';

export function mountTenantBranchesAndPortfolioRoutes(app: Express) {
  // ===== MULTI-BRANCH WORKSPACE SWITCHER =====
  app.post('/api/hospitality/switch-branch', isAuthenticated, async (req: any, res, next) => {
    try {
      const { restaurantId } = z.object({ restaurantId: z.string().uuid() }).strict().parse(req.body);
      const accessible = await getAccessibleBranches(req);
      if (!accessible.some(b => b.id === restaurantId)) {
        return res.status(403).json({ message: 'You do not have access to that branch.' });
      }
      req.session.cafeId = restaurantId;
      await new Promise<void>((resolve, reject) => req.session.save((err: Error) => (err ? reject(err) : resolve())));
      req.managedCafeResolved = false;
      res.json(await authUser(req));
    } catch (e) {
      next(e);
    }
  });

  // ===== MULTI-BRANCH PORTFOLIO ANALYTICS (SQL GROUP BY aggregates, O(branches) memory) =====
  app.get('/api/hospitality/tenant-analytics', isAuthenticated, async (req: any, res, next) => {
    try {
      const [accessible, activeCafe] = await Promise.all([getAccessibleBranches(req), getManagedCafe(req)]);
      const branchIds = accessible.map(b => b.id);
      if (!branchIds.length) return res.json({ totals: null, branches: [] });
      const since30d = new Date(Date.now() - 30 * 24 * 3_600_000);

      const [
        cafes,
        ticketAggs,
        recentTicketTimes,
        orderAggs,
        resAggs,
        clickAggs,
        tagAggs,
        waitAggs,
        itemAggs,
      ] = await Promise.all([
        db.select().from(restaurants).where(inArray(restaurants.id, branchIds)).orderBy(asc(restaurants.name)),
        db
          .select({
            restaurantId: pagerTickets.restaurantId,
            totalTickets: sql<number>`count(*)::int`,
            waitingCount: sql<number>`count(*) filter (where ${pagerTickets.status} = 'waiting')::int`,
            preparingCount: sql<number>`count(*) filter (where ${pagerTickets.status} = 'preparing')::int`,
            readyCount: sql<number>`count(*) filter (where ${pagerTickets.status} = 'ready')::int`,
            arrivedBaysCount: sql<number>`count(*) filter (where ${pagerTickets.status} in ('waiting','preparing','ready') and ${pagerTickets.etaStatus} = 'arrived')::int`,
            avgPrepMins: sql<number>`coalesce(avg(greatest(0, extract(epoch from (${pagerTickets.readyAt} - ${pagerTickets.queuedAt})) / 60.0)) filter (where ${pagerTickets.readyAt} is not null and ${pagerTickets.queuedAt} is not null), 0)`,
          })
          .from(pagerTickets)
          .where(inArray(pagerTickets.restaurantId, branchIds))
          .groupBy(pagerTickets.restaurantId),
        db
          .select({ restaurantId: pagerTickets.restaurantId, queuedAt: pagerTickets.queuedAt })
          .from(pagerTickets)
          .where(and(inArray(pagerTickets.restaurantId, branchIds), gte(pagerTickets.queuedAt, since30d)))
          .orderBy(desc(pagerTickets.queuedAt))
          .limit(5000),
        db
          .select({
            restaurantId: guestOrders.restaurantId,
            totalOrders: sql<number>`count(*)::int`,
            revenue: sql<string>`coalesce(sum(greatest(0, ${guestOrders.total} - ${guestOrders.refundedAmount})) filter (where ${guestOrders.paymentStatus} = 'paid'), 0)`,
          })
          .from(guestOrders)
          .where(and(inArray(guestOrders.restaurantId, branchIds), eq(guestOrders.isTest, false)))
          .groupBy(guestOrders.restaurantId),
        db
          .select({
            restaurantId: tableReservations.restaurantId,
            reservations: sql<number>`count(*) filter (where ${tableReservations.status} <> 'cancelled')::int`,
          })
          .from(tableReservations)
          .where(inArray(tableReservations.restaurantId, branchIds))
          .groupBy(tableReservations.restaurantId),
        db
          .select({
            restaurantId: aggregatorClicks.restaurantId,
            clicks: sql<number>`count(*)::int`,
          })
          .from(aggregatorClicks)
          .where(inArray(aggregatorClicks.restaurantId, branchIds))
          .groupBy(aggregatorClicks.restaurantId),
        db
          .select({
            restaurantId: smartTags.restaurantId,
            qrScans: sql<number>`coalesce(sum(${smartTags.qrScans}), 0)::int`,
            nfcTaps: sql<number>`coalesce(sum(${smartTags.nfcTaps}), 0)::int`,
          })
          .from(smartTags)
          .where(inArray(smartTags.restaurantId, branchIds))
          .groupBy(smartTags.restaurantId),
        db
          .select({
            restaurantId: waitlistEntries.restaurantId,
            waitlistWaitingCount: sql<number>`count(*) filter (where ${waitlistEntries.status} in ('waiting','ready'))::int`,
          })
          .from(waitlistEntries)
          .where(inArray(waitlistEntries.restaurantId, branchIds))
          .groupBy(waitlistEntries.restaurantId),
        db
          .select({
            restaurantId: categories.restaurantId,
            visibleMenuItems: sql<number>`count(*) filter (where ${menuItems.isAvailable} = true)::int`,
            soldOutItems: sql<number>`count(*) filter (where ${menuItems.isAvailable} = false)::int`,
          })
          .from(menuItems)
          .innerJoin(categories, eq(menuItems.categoryId, categories.id))
          .where(inArray(categories.restaurantId, branchIds))
          .groupBy(categories.restaurantId),
      ]);

      const tMap = new Map(ticketAggs.map(r => [r.restaurantId, r]));
      const oMap = new Map(orderAggs.map(r => [r.restaurantId, r]));
      const rMap = new Map(resAggs.map(r => [r.restaurantId, r]));
      const cMap = new Map(clickAggs.map(r => [r.restaurantId, r]));
      const gMap = new Map(tagAggs.map(r => [r.restaurantId, r]));
      const wMap = new Map(waitAggs.map(r => [r.restaurantId, r]));
      const iMap = new Map(itemAggs.map(r => [r.restaurantId, r]));

      const tzByCafe = new Map(cafes.map(c => [c.id, c.timezone || 'Asia/Qatar']));
      const hourlyByCafe = new Map<string, number[]>();
      for (const row of recentTicketTimes) {
        const arr = hourlyByCafe.get(row.restaurantId) || Array.from({ length: 24 }, () => 0);
        arr[branchLocalHour(row.queuedAt, tzByCafe.get(row.restaurantId))]++;
        hourlyByCafe.set(row.restaurantId, arr);
      }

      const branches = cafes.map(cafe => {
        const t = tMap.get(cafe.id);
        const o = oMap.get(cafe.id);
        const r = rMap.get(cafe.id);
        const c = cMap.get(cafe.id);
        const g = gMap.get(cafe.id);
        const w = wMap.get(cafe.id);
        const i = iMap.get(cafe.id);
        const waitingCount = Number(t?.waitingCount || 0);
        const preparingCount = Number(t?.preparingCount || 0);
        const readyCount = Number(t?.readyCount || 0);
        const activeTickets = waitingCount + preparingCount + readyCount;
        const hourlyCounts = hourlyByCafe.get(cafe.id);
        let peakHour = 0;
        let hasHourly = false;
        if (hourlyCounts) {
          for (let h = 0; h < 24; h++) {
            if (hourlyCounts[h] > 0) hasHourly = true;
            if (hourlyCounts[h] > hourlyCounts[peakHour]) peakHour = h;
          }
        }

        return {
          id: cafe.id,
          name: cafe.name,
          slug: cafe.slug,
          status: cafe.status,
          theme: cafe.theme,
          orderingMode: cafe.orderingMode,
          currency: cafe.currency,
          isCurrentBranch: cafe.id === activeCafe?.id,
          activeTickets,
          waitingCount,
          preparingCount,
          readyCount,
          arrivedBaysCount: Number(t?.arrivedBaysCount || 0),
          waitlistWaitingCount: Number(w?.waitlistWaitingCount || 0),
          totalTickets: Number(t?.totalTickets || 0),
          avgPrepMins: Number(Number(t?.avgPrepMins || 0).toFixed(1)),
          peakHour: hasHourly ? `${String(peakHour).padStart(2, '0')}:00` : '—',
          totalOrders: Number(o?.totalOrders || 0),
          revenue: Number(o?.revenue || 0).toFixed(2),
          reservations: Number(r?.reservations || 0),
          aggregatorClicks: Number(c?.clicks || 0),
          qrScans: Number(g?.qrScans || 0),
          nfcTaps: Number(g?.nfcTaps || 0),
          visibleMenuItems: Number(i?.visibleMenuItems || 0),
          soldOutItems: Number(i?.soldOutItems || 0),
        };
      });

      const tenantId = activeCafe?.tenantId || cafes[0]?.tenantId || null;
      const tenantRows = tenantId ? await db.select().from(tenants).where(eq(tenants.id, tenantId)) : [];
      const maxBranches = tenantRows[0]?.maxBranches ?? Math.max(1, branches.length);

      const prepBranches = branches.filter(b => b.avgPrepMins > 0);
      const totals = {
        branchesCount: branches.length,
        maxBranches,
        activeTicketsNow: branches.reduce((s, b) => s + b.activeTickets, 0),
        arrivedCurbsideNow: branches.reduce((s, b) => s + b.arrivedBaysCount, 0),
        waitingPartiesNow: branches.reduce((s, b) => s + b.waitlistWaitingCount, 0),
        totalTickets: branches.reduce((s, b) => s + b.totalTickets, 0),
        totalOrders: branches.reduce((s, b) => s + b.totalOrders, 0),
        combinedRevenue: branches.reduce((s, b) => s + Number(b.revenue), 0).toFixed(2),
        currency: branches[0]?.currency || 'QAR',
        totalQrScans: branches.reduce((s, b) => s + b.qrScans, 0),
        totalNfcTaps: branches.reduce((s, b) => s + b.nfcTaps, 0),
        avgPrepMins: prepBranches.length
          ? Number((prepBranches.reduce((s, b) => s + b.avgPrepMins, 0) / prepBranches.length).toFixed(1))
          : 0,
      };

      res.json({ totals, branches });
    } catch (e) {
      next(e);
    }
  });

  // ===== SUPER-ADMIN TENANT ORGANIZATIONS & QUOTA CONTROLS =====
  app.get('/api/super-admin/tenants', isSuperAdmin, async (_req, res, next) => {
    try {
      const [allTenants, allCafes, allUsers, allAssigns] = await Promise.all([
        db.select().from(tenants).orderBy(asc(tenants.name)),
        storage.getAllRestaurants(),
        storage.getAllUsers(),
        db.select().from(staffAssignments).where(eq(staffAssignments.isActive, true)),
      ]);
      const userMap = new Map(allUsers.map(u => [u.id, u]));
      res.json({
        tenants: allTenants.map(t => {
          const owner = t.ownerUserId ? userMap.get(t.ownerUserId) : undefined;
          const branches = allCafes
            .filter(c => c.tenantId === t.id)
            .map(c => ({ id: c.id, name: c.name, slug: c.slug, status: c.status }));
          const branchIdSet = new Set(branches.map(b => b.id));
          const staffUserIds = new Set(
            allAssigns
              .filter(a => a.tenantId === t.id || (a.restaurantId && branchIdSet.has(a.restaurantId)))
              .map(a => a.userId),
          );
          if (t.ownerUserId) staffUserIds.add(t.ownerUserId);
          return {
            ...t,
            ownerEmail: owner?.email || null,
            ownerName: owner ? [owner.firstName, owner.lastName].filter(Boolean).join(' ') : null,
            staffCount: staffUserIds.size,
            branches,
          };
        }),
      });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/super-admin/tenants', isSuperAdmin, async (req, res, next) => {
    try {
      const body = z
        .object({
          name: z.string().trim().min(1).max(150),
          slug: z
            .string()
            .trim()
            .toLowerCase()
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .max(120)
            .optional()
            .nullable(),
          ownerUserId: z.string().uuid().optional().nullable(),
          maxBranches: z.number().int().min(1).max(200).optional(),
          restaurantIds: z.array(z.string().uuid()).max(50).optional(),
        })
        .strict()
        .parse(req.body);

      const platformCfg = await loadPlatformConfig();
      const created = await db.transaction(async tx => {
        const effectiveMax = Math.max(body.maxBranches ?? platformCfg.defaultNewTenantMaxBranches, body.restaurantIds?.length || 1);
        const [tenant] = await tx
          .insert(tenants)
          .values({
            name: body.name,
            slug: body.slug || null,
            ownerUserId: body.ownerUserId || null,
            status: 'active',
            maxBranches: effectiveMax,
          })
          .returning();

        if (body.restaurantIds?.length) {
          await tx
            .update(restaurants)
            .set({ tenantId: tenant.id, updatedAt: new Date() })
            .where(inArray(restaurants.id, body.restaurantIds));
          await tx
            .update(staffAssignments)
            .set({ pinTenantId: tenant.id })
            .where(and(eq(staffAssignments.isActive, true), inArray(staffAssignments.restaurantId, body.restaurantIds)));
        }

        if (body.ownerUserId) {
          await tx.update(users).set({ tenantId: tenant.id }).where(eq(users.id, body.ownerUserId));
          await tx.insert(staffAssignments).values({
            userId: body.ownerUserId,
            tenantId: tenant.id,
            pinTenantId: tenant.id,
            staffRole: 'tenant_owner',
            isActive: true,
          });
        }

        return tenant;
      });

      res.status(201).json({ tenant: created });
    } catch (e) {
      next(e);
    }
  });

  app.patch('/api/super-admin/tenants/:id', isSuperAdmin, async (req, res, next) => {
    try {
      const tenantId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          name: z.string().trim().min(1).max(150).optional(),
          slug: z
            .string()
            .trim()
            .toLowerCase()
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .max(120)
            .nullable()
            .optional(),
          status: z.enum(['active', 'suspended']).optional(),
          maxBranches: z.number().int().min(1).max(200).optional(),
          ownerUserId: z.string().uuid().nullable().optional(),
        })
        .strict()
        .refine(v => Object.keys(v).length > 0, 'Provide a tenant field to update')
        .parse(req.body);

      const updated = await db.transaction(async tx => {
        const [existing] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).for('update');
        if (!existing) return null;

        const [saved] = await tx
          .update(tenants)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(tenants.id, tenantId))
          .returning();

        if (body.status === 'suspended') {
          const branchRows = await tx
            .select({ id: restaurants.id, userId: restaurants.userId })
            .from(restaurants)
            .where(eq(restaurants.tenantId, tenantId));
          const branchIds = branchRows.map(b => b.id);
          const [tenantUsers, assignRows] = await Promise.all([
            tx.select({ id: users.id }).from(users).where(eq(users.tenantId, tenantId)),
            tx
              .select({ userId: staffAssignments.userId })
              .from(staffAssignments)
              .where(
                branchIds.length > 0
                  ? or(eq(staffAssignments.tenantId, tenantId), inArray(staffAssignments.restaurantId, branchIds))
                  : eq(staffAssignments.tenantId, tenantId),
              ),
          ]);
          const affectedUserIds = new Set<string>([
            ...(existing.ownerUserId ? [existing.ownerUserId] : []),
            ...(saved.ownerUserId ? [saved.ownerUserId] : []),
            ...branchRows.map(b => b.userId),
            ...tenantUsers.map(u => u.id),
            ...assignRows.map(a => a.userId),
          ]);
          for (const uid of Array.from(affectedUserIds)) {
            await tx.delete(sessions).where(sql`${sessions.sess}->>'userId' = ${uid}`);
          }
        }
        return saved;
      });

      if (!updated) return res.status(404).json({ message: 'Tenant organization not found' });
      res.json({ tenant: updated });
    } catch (e) {
      next(e);
    }
  });

  app.put('/api/super-admin/restaurants/:id/tenant', isSuperAdmin, async (req, res, next) => {
    try {
      const restaurantId = z.string().uuid().parse(req.params.id);
      const { tenantId } = z
        .object({ tenantId: z.string().uuid().nullable() })
        .strict()
        .parse(req.body);

      const updated = await db.transaction(async tx => {
        const [existingCafe] = await tx
          .select()
          .from(restaurants)
          .where(eq(restaurants.id, restaurantId))
          .for('update');
        if (!existingCafe) return null;

        let targetOwnerId: string | null = null;
        if (tenantId) {
          const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
          if (!t) throw Object.assign(new Error('Tenant group not found'), { status: 404 });
          targetOwnerId = t.ownerUserId || null;
        }

        const oldAssigns = await tx
          .select({ id: staffAssignments.id, userId: staffAssignments.userId })
          .from(staffAssignments)
          .where(and(eq(staffAssignments.restaurantId, restaurantId), eq(staffAssignments.isActive, true)));

        if (existingCafe.tenantId !== tenantId && oldAssigns.length > 0) {
          await tx
            .update(staffAssignments)
            .set({ isActive: false, pinLookupHash: null, pinTenantId: null, updatedAt: new Date() })
            .where(inArray(staffAssignments.id, oldAssigns.map(a => a.id)));
        }

        const [saved] = await tx
          .update(restaurants)
          .set({
            tenantId,
            ...(targetOwnerId ? { userId: targetOwnerId } : {}),
            updatedAt: new Date(),
          })
          .where(eq(restaurants.id, restaurantId))
          .returning();

        const revokeUserIds = new Set<string>([existingCafe.userId, ...oldAssigns.map(a => a.userId)]);
        for (const uid of Array.from(revokeUserIds)) {
          await tx.delete(sessions).where(sql`${sessions.sess}->>'userId' = ${uid}`);
        }
        await tx.delete(sessions).where(sql`${sessions.sess}->>'cafeId' = ${restaurantId}`);
        return saved;
      });

      if (!updated) return res.status(404).json({ message: 'Restaurant not found' });
      res.json({ restaurant: updated });
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ message: e.message });
      next(e);
    }
  });
}
