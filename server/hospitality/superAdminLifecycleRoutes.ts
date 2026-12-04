import type { Express } from 'express';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isSuperAdmin } from '../localAuth';
import { provisionTurnkeySchema, provisionTurnkeyVenue } from './onboardingRoutes';
import {
  accessAudit,
  aggregatorLinks,
  diningTables,
  diningZones,
  guestOrders,
  pagerTickets,
  restaurants,
  serviceBays,
  sessions,
  smartTags,
  staffAssignments,
  tableReservations,
  tenants,
  users,
  waitlistEntries,
} from '@shared/schema';

export function mountSuperAdminLifecycleRoutes(app: Express) {
  // ===== 1. TURNKEY CAFÉ / RESTAURANT ONBOARDING PROVISIONER =====
  app.post('/api/super-admin/onboarding/provision', isSuperAdmin, async (req: any, res, next) => {
    try {
      const body = provisionTurnkeySchema.parse(req.body);
      const created = await provisionTurnkeyVenue(body, {
        id: req.user.id,
        email: req.user.email,
        role: 'super_admin',
        actionLabel: 'POST /api/super-admin/onboarding/provision',
      });
      res.status(201).json(created);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      if (e.code === '23505' || e.cause?.code === '23505') {
        return res.status(409).json({ message: 'Duplicate email, slug, or station PIN conflict.' });
      }
      next(e);
    }
  });

  // ===== 2. VENUE ONBOARDING READINESS & OFFBOARDING IMPACT SUMMARY =====
  app.get('/api/super-admin/restaurants/:id/lifecycle', isSuperAdmin, async (req, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const cafe = await storage.getRestaurantById(id);
      if (!cafe) return res.status(404).json({ message: 'Venue not found' });

      const [
        cats,
        items,
        [orderAgg],
        [ticketAgg],
        [resAgg],
        [zoneAgg],
        [tableAgg],
        [bayAgg],
        [tagAgg],
        tenantRows,
      ] = await Promise.all([
        storage.getCategoriesByRestaurantId(id),
        storage.getMenuItemsByRestaurantId(id),
        db
          .select({
            ordersCount: sql<number>`count(*)::int`,
            settledRevenue: sql<string>`coalesce(sum(greatest(0, ${guestOrders.total} - ${guestOrders.refundedAmount})) filter (where ${guestOrders.paymentStatus} = 'paid'), 0)`,
          })
          .from(guestOrders)
          .where(and(eq(guestOrders.restaurantId, id), eq(guestOrders.isTest, false))),
        db
          .select({
            activeTicketsCount: sql<number>`count(*) filter (where ${pagerTickets.status} in ('waiting','preparing','ready'))::int`,
          })
          .from(pagerTickets)
          .where(eq(pagerTickets.restaurantId, id)),
        db.select({ n: sql<number>`count(*)::int` }).from(tableReservations).where(eq(tableReservations.restaurantId, id)),
        db.select({ n: sql<number>`count(*)::int` }).from(diningZones).where(eq(diningZones.restaurantId, id)),
        db.select({ n: sql<number>`count(*)::int` }).from(diningTables).where(eq(diningTables.restaurantId, id)),
        db.select({ n: sql<number>`count(*)::int` }).from(serviceBays).where(eq(serviceBays.restaurantId, id)),
        db.select({ n: sql<number>`count(*)::int` }).from(smartTags).where(eq(smartTags.restaurantId, id)),
        cafe.tenantId ? db.select().from(tenants).where(eq(tenants.id, cafe.tenantId)) : Promise.resolve([]),
      ]);

      const zonesCount = Number(zoneAgg?.n || 0);
      const tablesCount = Number(tableAgg?.n || 0);
      const baysCount = Number(bayAgg?.n || 0);
      const smartTagsCount = Number(tagAgg?.n || 0);

      const tenant = tenantRows[0] || null;
      const otherTenantBranches = cafe.tenantId
        ? await db
            .select({ id: restaurants.id })
            .from(restaurants)
            .where(and(eq(restaurants.tenantId, cafe.tenantId), ne(restaurants.id, id)))
        : [];

      const staffAssigns = await db
        .select()
        .from(staffAssignments)
        .where(
          and(
            eq(staffAssignments.isActive, true),
            or(
              eq(staffAssignments.restaurantId, id),
              ...(cafe.tenantId
                ? [and(isNull(staffAssignments.restaurantId), eq(staffAssignments.tenantId, cafe.tenantId))]
                : []),
            ),
          ),
        );
      const uniqueStaffIds = new Set([cafe.userId, ...staffAssigns.map(a => a.userId)]);
      const hasAnyPin = staffAssigns.some(a => Boolean(a.pinHash));

      const checklist = [
        {
          id: 'identity',
          label: 'Venue name, opening hours & contact info',
          done: Boolean(cafe.name && (cafe.openingHours || cafe.openTime)),
        },
        {
          id: 'slug',
          label: `Short guest link (/v/${cafe.slug || 'slug'}) configured`,
          done: Boolean(cafe.slug),
        },
        {
          id: 'menu',
          label: 'Menu categories & available items published',
          done: cats.length > 0 && items.some(i => i.isAvailable),
        },
        {
          id: 'floor',
          label: 'Dining zones & tables (or counter mode) ready',
          done: !cafe.reservationsEnabled || (zonesCount > 0 && tablesCount > 0),
        },
        {
          id: 'qr_nfc',
          label: 'QR / NFC smart tags or counter coasters created',
          done: smartTagsCount > 0,
        },
        {
          id: 'team_pins',
          label: 'Owner & staff Station PINs ready for tablets',
          done: uniqueStaffIds.size >= 1 && hasAnyPin,
        },
      ];
      const completedCount = checklist.filter(c => c.done).length;
      const settledRevenue = Number(orderAgg?.settledRevenue || 0).toFixed(2);

      res.json({
        onboarding: {
          completedCount,
          totalCount: checklist.length,
          completionPct: Math.round((completedCount / checklist.length) * 100),
          checklist,
        },
        impact: {
          tenantName: tenant?.name || null,
          otherTenantBranchesCount: otherTenantBranches.length,
          categoriesCount: cats.length,
          menuItemsCount: items.length,
          ordersCount: Number(orderAgg?.ordersCount || 0),
          settledRevenue,
          currency: cafe.currency,
          activeTicketsCount: Number(ticketAgg?.activeTicketsCount || 0),
          reservationsCount: Number(resAgg?.n || 0),
          tablesCount,
          baysCount,
          smartTagsCount,
          staffMembersCount: uniqueStaffIds.size,
        },
      });
    } catch (e) {
      next(e);
    }
  });

  // ===== 3. COMPLETE PORTABLE OFFBOARDING ARCHIVE DOWNLOAD (.JSON) =====
  app.get('/api/super-admin/restaurants/:id/offboarding-archive', isSuperAdmin, async (req: any, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const cafe = await storage.getRestaurantById(id);
      if (!cafe) return res.status(404).json({ message: 'Venue not found' });

      const [cats, items, variants, zones, tables, bays, aggregators, tags, orders, reservations, waitlist, tenantRows] =
        await Promise.all([
          storage.getCategoriesByRestaurantId(id),
          storage.getMenuItemsByRestaurantId(id),
          storage.getPriceVariantsByRestaurantId(id),
          db.select().from(diningZones).where(eq(diningZones.restaurantId, id)),
          db.select().from(diningTables).where(eq(diningTables.restaurantId, id)),
          db.select().from(serviceBays).where(eq(serviceBays.restaurantId, id)),
          db.select().from(aggregatorLinks).where(eq(aggregatorLinks.restaurantId, id)),
          db.select().from(smartTags).where(eq(smartTags.restaurantId, id)),
          db.select().from(guestOrders).where(eq(guestOrders.restaurantId, id)).orderBy(desc(guestOrders.createdAt)),
          db.select().from(tableReservations).where(eq(tableReservations.restaurantId, id)),
          db.select().from(waitlistEntries).where(eq(waitlistEntries.restaurantId, id)),
          cafe.tenantId ? db.select().from(tenants).where(eq(tenants.id, cafe.tenantId)) : Promise.resolve([]),
        ]);

      const rosterRows = await db
        .select({
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          accountStatus: users.accountStatus,
          staffRole: staffAssignments.staffRole,
          capabilities: staffAssignments.capabilities,
        })
        .from(staffAssignments)
        .innerJoin(users, eq(staffAssignments.userId, users.id))
        .where(
          and(
            eq(staffAssignments.isActive, true),
            or(
              eq(staffAssignments.restaurantId, id),
              ...(cafe.tenantId
                ? [and(isNull(staffAssignments.restaurantId), eq(staffAssignments.tenantId, cafe.tenantId))]
                : []),
            ),
          ),
        );

      await db.insert(accessAudit).values({
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: 'super_admin',
        tenantId: cafe.tenantId,
        cafeId: cafe.id,
        cafeName: cafe.name,
        action: 'GET /api/super-admin/restaurants/:id/offboarding-archive',
        status: 200,
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      const safeSlug = cafe.slug || cafe.id.slice(0, 8);
      res.attachment(`dingzi-offboarding-archive-${safeSlug}-${dateTag}.json`).json({
        archiveVersion: 1,
        exportedAt: new Date().toISOString(),
        exportedBy: req.user.email,
        tenant: tenantRows[0] || null,
        restaurant: cafe,
        teamRoster: rosterRows,
        catalog: {
          categories: cats,
          menuItems: items,
          priceVariants: variants,
        },
        floorAndHardware: {
          diningZones: zones,
          diningTables: tables,
          serviceBays: bays,
          smartTags: tags.map(({ activeTicketId: _a, ...rest }) => rest),
          aggregatorLinks: aggregators,
        },
        history: {
          ordersCount: orders.length,
          orders,
          reservations,
          waitlist,
        },
      });
    } catch (e) {
      next(e);
    }
  });

  // ===== 4. STRUCTURED 3-STAGE OFFBOARDING & REACTIVATION =====
  app.post('/api/super-admin/restaurants/:id/offboard', isSuperAdmin, async (req: any, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          stage: z.enum(['hide_public', 'pause_venue', 'decommission']),
          reason: z.string().trim().max(300).optional(),
          freezeExclusiveStaff: z.boolean().default(true),
          confirmName: z.string().trim().max(200).optional(),
        })
        .strict()
        .parse(req.body);

      const cafe = await storage.getRestaurantById(id);
      if (!cafe) return res.status(404).json({ message: 'Venue not found' });

      if (body.stage === 'hide_public') {
        const updated = await storage.updateRestaurant(cafe.id, { hidden: true });
        await db.insert(accessAudit).values({
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: 'super_admin',
          tenantId: cafe.tenantId,
          cafeId: cafe.id,
          cafeName: cafe.name,
          action: 'POST /api/super-admin/restaurants/:id/offboard [hide_public]',
          status: 200,
        });
        return res.json({ stage: 'hide_public', restaurant: updated });
      }

      if (body.stage === 'pause_venue') {
        const reason = (body.reason || '').trim();
        if (reason.length < 5) {
          return res.status(400).json({ message: 'Provide an offboarding / pause reason (at least 5 characters).' });
        }

        const result = await db.transaction(async tx => {
          const [updated] = await tx
            .update(restaurants)
            .set({ status: 'suspended', suspensionReason: reason, updatedAt: new Date() })
            .where(eq(restaurants.id, cafe.id))
            .returning();

          // Close dangling active pagers & detach reusable coasters cleanly
          await tx
            .update(pagerTickets)
            .set({ status: 'no_show', collectedAt: new Date() })
            .where(
              and(
                eq(pagerTickets.restaurantId, cafe.id),
                inArray(pagerTickets.status, ['waiting', 'preparing', 'ready']),
              ),
            );
          await tx
            .update(smartTags)
            .set({ activeTicketId: null })
            .where(eq(smartTags.restaurantId, cafe.id));

          // Revoke PIN/branch sessions pinned to this venue
          await tx.delete(sessions).where(sql`${sessions.sess}->>'cafeId' = ${cafe.id}`);

          let frozenStaffCount = 0;
          if (body.freezeExclusiveStaff) {
            const candidatePauseIds = new Set<string>([cafe.userId]);
            const branchAssigns = await tx
              .select({ userId: staffAssignments.userId })
              .from(staffAssignments)
              .where(
                and(
                  eq(staffAssignments.isActive, true),
                  or(
                    eq(staffAssignments.restaurantId, cafe.id),
                    ...(cafe.tenantId
                      ? [and(isNull(staffAssignments.restaurantId), eq(staffAssignments.tenantId, cafe.tenantId))]
                      : []),
                  ),
                ),
              );
            for (const a of branchAssigns) candidatePauseIds.add(a.userId);

            const otherActiveTenantBranches = cafe.tenantId
              ? await tx
                  .select({ id: restaurants.id })
                  .from(restaurants)
                  .where(
                    and(
                      eq(restaurants.tenantId, cafe.tenantId),
                      ne(restaurants.id, cafe.id),
                      eq(restaurants.status, 'active'),
                    ),
                  )
                  .limit(1)
              : [];

            for (const userId of Array.from(candidatePauseIds)) {
              const [u] = await tx.select().from(users).where(eq(users.id, userId));
              if (!u || u.role === 'super_admin' || u.id === req.user.id) continue;

              const otherOwned = await tx
                .select({ id: restaurants.id })
                .from(restaurants)
                .where(and(eq(restaurants.userId, userId), ne(restaurants.id, cafe.id), eq(restaurants.status, 'active')))
                .limit(1);
              const otherBranchAssign = await tx
                .select({ id: staffAssignments.id })
                .from(staffAssignments)
                .where(
                  and(
                    eq(staffAssignments.userId, userId),
                    eq(staffAssignments.isActive, true),
                    sql`${staffAssignments.restaurantId} IS NOT NULL`,
                    ne(staffAssignments.restaurantId, cafe.id),
                  ),
                )
                .limit(1);
              const hasTenantWideOnActiveSibling =
                otherActiveTenantBranches.length > 0 &&
                (
                  await tx
                    .select({ id: staffAssignments.id })
                    .from(staffAssignments)
                    .where(
                      and(
                        eq(staffAssignments.userId, userId),
                        eq(staffAssignments.isActive, true),
                        isNull(staffAssignments.restaurantId),
                        eq(staffAssignments.tenantId, cafe.tenantId!),
                      ),
                    )
                    .limit(1)
                ).length > 0;

              if (!otherOwned.length && !otherBranchAssign.length && !hasTenantWideOnActiveSibling) {
                await tx.update(users).set({ accountStatus: 'frozen', updatedAt: new Date() }).where(eq(users.id, userId));
                await tx.delete(sessions).where(sql`${sessions.sess}->>'userId' = ${userId}`);
                frozenStaffCount++;
              }
            }
          }

          await tx.insert(accessAudit).values({
            actorId: req.user.id,
            actorEmail: req.user.email,
            actorRole: 'super_admin',
            tenantId: cafe.tenantId,
            cafeId: cafe.id,
            cafeName: cafe.name,
            action: 'POST /api/super-admin/restaurants/:id/offboard [pause_venue]',
            status: 200,
          });

          return { restaurant: updated, frozenStaffCount };
        });

        return res.json({ stage: 'pause_venue', ...result });
      }

      // Stage 3: Permanent Decommission (Irreversible)
      if ((body.confirmName || '').trim() !== cafe.name.trim()) {
        return res.status(400).json({
          message: `Type the exact venue name "${cafe.name}" to confirm permanent decommissioning.`,
        });
      }

      const decommissioned = await db.transaction(async tx => {
        const candidateUserIds = new Set<string>([cafe.userId]);
        const branchAssigns = await tx
          .select({ userId: staffAssignments.userId })
          .from(staffAssignments)
          .where(
            or(
              eq(staffAssignments.restaurantId, cafe.id),
              ...(cafe.tenantId
                ? [and(isNull(staffAssignments.restaurantId), eq(staffAssignments.tenantId, cafe.tenantId))]
                : []),
            ),
          );
        for (const a of branchAssigns) candidateUserIds.add(a.userId);

        await tx.delete(sessions).where(sql`${sessions.sess}->>'cafeId' = ${cafe.id}`);
        await tx.delete(restaurants).where(eq(restaurants.id, cafe.id));

        let tenantDeleted = false;
        if (cafe.tenantId) {
          const remainingInTenant = await tx
            .select({ id: restaurants.id })
            .from(restaurants)
            .where(eq(restaurants.tenantId, cafe.tenantId))
            .limit(1);
          if (remainingInTenant.length === 0) {
            await tx.delete(staffAssignments).where(eq(staffAssignments.tenantId, cafe.tenantId));
            await tx.update(users).set({ tenantId: null }).where(eq(users.tenantId, cafe.tenantId));
            await tx.delete(tenants).where(eq(tenants.id, cafe.tenantId));
            tenantDeleted = true;
          }
        }

        let removedUsers = 0;
        for (const uid of Array.from(candidateUserIds)) {
          const [u] = await tx.select().from(users).where(eq(users.id, uid));
          if (!u || u.role === 'super_admin' || u.id === req.user.id) continue;

          const stillOwns = await tx
            .select({ id: restaurants.id })
            .from(restaurants)
            .where(eq(restaurants.userId, uid))
            .limit(1);
          const stillAssigned = await tx
            .select({ id: staffAssignments.id })
            .from(staffAssignments)
            .where(and(eq(staffAssignments.userId, uid), eq(staffAssignments.isActive, true)))
            .limit(1);

          if (!stillOwns.length && !stillAssigned.length) {
            await tx.delete(sessions).where(sql`${sessions.sess}->>'userId' = ${uid}`);
            await tx.delete(users).where(and(eq(users.id, uid), eq(users.role, 'admin')));
            removedUsers++;
          }
        }

        await tx.insert(accessAudit).values({
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: 'super_admin',
          tenantId: tenantDeleted ? null : cafe.tenantId,
          cafeId: null,
          cafeName: cafe.name,
          action: 'POST /api/super-admin/restaurants/:id/offboard [decommission]',
          status: 200,
        });

        return { deletedVenueName: cafe.name, tenantDeleted, removedUsers };
      });

      return res.json({ stage: 'decommission', ...decommissioned });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/super-admin/restaurants/:id/reactivate', isSuperAdmin, async (req: any, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const cafe = await storage.getRestaurantById(id);
      if (!cafe) return res.status(404).json({ message: 'Venue not found' });

      const updated = await db.transaction(async tx => {
        const [restored] = await tx
          .update(restaurants)
          .set({ status: 'active', hidden: false, suspensionReason: null, updatedAt: new Date() })
          .where(eq(restaurants.id, cafe.id))
          .returning();

        // Only unfreeze staff if caller explicitly opts in, avoiding unfreezing individually disciplined staff
        const unfreezeStaff = req.body?.unfreezeStaff === true;
        if (unfreezeStaff) {
          await tx
            .update(users)
            .set({ accountStatus: 'active', updatedAt: new Date() })
            .where(and(eq(users.id, cafe.userId), eq(users.accountStatus, 'frozen')));
        }

        await tx.insert(accessAudit).values({
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: 'super_admin',
          tenantId: cafe.tenantId,
          cafeId: cafe.id,
          cafeName: cafe.name,
          action: 'POST /api/super-admin/restaurants/:id/reactivate',
          status: 200,
        });

        return restored;
      });

      res.json({ restaurant: updated });
    } catch (e) {
      next(e);
    }
  });
}
