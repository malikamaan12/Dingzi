import type { Express } from 'express';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { rateLimit } from '../httpSecurity';
import { consumeQuota } from '../distributedRateLimit';
import { attachSseStream, publishRealtimeEvent } from '../realtimeHub';
import { deferRequestTask } from '../workerContext';
import { dispatchPushAlertToScopes } from '../pushService';
import { enqueueOutboundPosSync } from './outboundPosSync';
import { checkBranchOrderingAvailability } from './operatingHours';
import {
  createPaymentCheckoutSession,
  verifyGatewaySignature,
  verifySadadNativeWebhookChecksum,
  verifySkipcashNativeWebhookSignature,
} from '../payments/gateways';
import { customizationTotal, missingModifierGroups, reconcileModifierSelections, selectedModifierOptions, type MenuModifierSelections } from '@shared/menuCustomization';
import { aggregatorLinks, diningTables, diningZones, guestOrders, menuItems, pagerTickets, promoCodes, restaurants, serviceBays, smartTags, tableReservations, waitlistEntries, type OrderLineItem, type SmartTag } from '@shared/schema';
import { computeOrderTotalsWithVenueFees, resolveVenueConfig } from '@shared/venueConfig';
import { resolveAndRedeemPromoInTx } from './menuCsvAndPromoRoutes';
import { buildPublicVenueBundle } from './posDomainsAndSaasRoutes';
import { branchLocalDate, busyTableIdsForWindow, isCategoryAvailableNow, isVenuePubliclyActive, loadBranchGatewaySecrets, nextDailyOrderNumber, nextDailyPagerCode, toPublicCafe, toPublicOrderSummary } from './helpers';
import { encodeTenderReference } from './tenderAccounting';
import { awardLoyaltyStamp } from './loyaltyService';

export function mountPublicGuestOrdersRoutes(app: Express) {
  app.get('/api/public/stream/pager/:token', async (req, res, next) => {
    try {
      const token = z.string().uuid().parse(req.params.token);
      const [ticket] = await db
        .select({ id: pagerTickets.id, restaurantId: pagerTickets.restaurantId })
        .from(pagerTickets)
        .where(eq(pagerTickets.trackingToken, token));
      if (!ticket) return res.status(404).json({ message: 'Pager ticket not found' });
      attachSseStream(res, `pager:${token}`, ticket.restaurantId);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  app.get('/api/public/stream/waitlist/:token', async (req, res, next) => {
    try {
      const token = z.string().uuid().parse(req.params.token);
      const [entry] = await db
        .select({ id: waitlistEntries.id, restaurantId: waitlistEntries.restaurantId })
        .from(waitlistEntries)
        .where(eq(waitlistEntries.trackingToken, token));
      if (!entry) return res.status(404).json({ message: 'Waitlist ticket not found' });
      attachSseStream(res, `waitlist:${token}`, entry.restaurantId);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  app.get('/api/public/stream/coaster/:token', async (req, res, next) => {
    try {
      const token = z.string().uuid().parse(req.params.token);
      const [tag] = await db
        .select({ id: smartTags.id, restaurantId: smartTags.restaurantId, isActive: smartTags.isActive })
        .from(smartTags)
        .where(eq(smartTags.token, token));
      if (!tag || !tag.isActive) return res.status(404).json({ message: 'Smart tag not found' });
      attachSseStream(res, `coaster:${token}`, tag.restaurantId);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  app.get('/api/hospitality/stream', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      attachSseStream(res, `branch:${cafe.id}`);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // ===== PUBLIC GUEST ENDPOINTS (PILLARS 1–5) =====

  // Resolve permanent branded slug (/v/:slug)
  app.get('/api/public/venue-by-slug/:slug', async (req, res, next) => {
    try {
      const slug = z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .parse(req.params.slug);
      const [restaurant] = await db
        .select()
        .from(restaurants)
        .where(and(sql`lower(${restaurants.slug}) = ${slug}`, eq(restaurants.status, 'active'), eq(restaurants.hidden, false)));
      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) return res.status(404).json({ message: 'Venue not found' });
      if (req.query.bundle === '1') {
        return res.json(await buildPublicVenueBundle(restaurant));
      }
      res.json({ restaurant: toPublicCafe(restaurant) });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Resolve permanent Curbside / Drive-Thru Bay QR (/bay/:qrToken)
  app.get('/api/public/bay/:qrToken', async (req, res, next) => {
    try {
      const qrToken = z.string().uuid().parse(req.params.qrToken);
      const [bay] = await db
        .select()
        .from(serviceBays)
        .where(and(eq(serviceBays.qrToken, qrToken), eq(serviceBays.isActive, true)));
      if (!bay) return res.status(404).json({ message: 'Service bay not found' });
      const restaurant = await storage.getRestaurantById(bay.restaurantId);
      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'Venue unavailable' });
      }
      res.json({ restaurant: toPublicCafe(restaurant), bay });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Resolve permanent Dine-In Table QR (/table/:qrToken)
  app.get('/api/public/table/:qrToken', async (req, res, next) => {
    try {
      const qrToken = z.string().uuid().parse(req.params.qrToken);
      const [table] = await db
        .select()
        .from(diningTables)
        .where(and(eq(diningTables.qrToken, qrToken), eq(diningTables.isActive, true)));
      if (!table) return res.status(404).json({ message: 'Dining table QR not found' });
      const restaurant = await storage.getRestaurantById(table.restaurantId);
      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'Venue unavailable' });
      }
      const [zone] = table.zoneId
        ? await db.select().from(diningZones).where(and(eq(diningZones.id, table.zoneId), eq(diningZones.restaurantId, restaurant.id)))
        : [];
      res.json({ restaurant: toPublicCafe(restaurant), table, zone: zone || null });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Resolve Dynamic QR & NFC Smart Tags + Reusable Counter Pager Coasters (/tag/:token)
  async function resolvePublicSmartTagPayload(tag: SmartTag) {
    const restaurant = await storage.getRestaurantById(tag.restaurantId);
    if (!restaurant || !(await isVenuePubliclyActive(restaurant))) return null;
    const publicCafe = toPublicCafe(restaurant);

    if (tag.targetType === 'waitlist_join') {
      return { destination: `/menu/${restaurant.id}?action=waitlist`, tag, restaurant: publicCafe, coasterStatus: null };
    }
    if (tag.targetType === 'reservations') {
      return { destination: `/menu/${restaurant.id}?action=reserve`, tag, restaurant: publicCafe, coasterStatus: null };
    }
    if (tag.targetType === 'dining_table') {
      if (tag.tableId) {
        const [table] = await db
          .select()
          .from(diningTables)
          .where(and(eq(diningTables.id, tag.tableId), eq(diningTables.restaurantId, restaurant.id), eq(diningTables.isActive, true)));
        if (table) {
          return {
            destination: `/menu/${restaurant.id}?table=${encodeURIComponent(table.tableCode)}`,
            tag,
            restaurant: publicCafe,
            table,
            coasterStatus: null,
          };
        }
      }
      return { destination: `/menu/${restaurant.id}`, tag, restaurant: publicCafe, coasterStatus: null };
    }
    if (tag.targetType === 'curbside_bay') {
      if (tag.bayId) {
        const [bay] = await db
          .select()
          .from(serviceBays)
          .where(and(eq(serviceBays.id, tag.bayId), eq(serviceBays.restaurantId, restaurant.id), eq(serviceBays.isActive, true)));
        if (bay) {
          const actionSuffix = restaurant.orderingMode === 'browse_and_pager' ? '&action=curbside' : '';
          return {
            destination: `/menu/${restaurant.id}?bay=${bay.id}${actionSuffix}`,
            tag,
            restaurant: publicCafe,
            bay,
            coasterStatus: null,
          };
        }
      }
      return { destination: `/menu/${restaurant.id}`, tag, restaurant: publicCafe, coasterStatus: null };
    }
    if (tag.targetType === 'reusable_pager') {
      if (tag.activeTicketId) {
        const [ticket] = await db
          .select()
          .from(pagerTickets)
          .where(and(eq(pagerTickets.id, tag.activeTicketId), eq(pagerTickets.restaurantId, restaurant.id)));
        if (ticket && ['waiting', 'preparing', 'ready'].includes(ticket.status)) {
          return {
            destination: `/pager/${ticket.trackingToken}`,
            tag,
            restaurant: publicCafe,
            ticket: {
              id: ticket.id,
              ticketCode: ticket.ticketCode,
              status: ticket.status,
              trackingToken: ticket.trackingToken,
            },
            coasterStatus: 'assigned' as const,
          };
        }
      }
      return {
        destination: null,
        tag,
        restaurant: publicCafe,
        ticket: null,
        coasterStatus: 'idle' as const,
      };
    }

    return { destination: `/menu/${restaurant.id}`, tag, restaurant: publicCafe, coasterStatus: null };
  }

  app.get('/api/public/tag/:token', async (req, res, next) => {
    try {
      const token = z.string().uuid().parse(req.params.token);
      const src = req.query.src === 'nfc' ? 'nfc' : req.query.src === 'poll' ? 'poll' : 'qr';
      const [existing] = await db
        .select()
        .from(smartTags)
        .where(and(eq(smartTags.token, token), eq(smartTags.isActive, true)));
      if (!existing) return res.status(404).json({ message: 'Smart QR/NFC tag not found or inactive' });

      const resolved = await resolvePublicSmartTagPayload(existing);
      if (!resolved) return res.status(404).json({ message: 'Venue unavailable' });

      if (src !== 'poll') {
        const [updated] = await db
          .update(smartTags)
          .set({
            qrScans: src === 'qr' ? sql`${smartTags.qrScans} + 1` : smartTags.qrScans,
            nfcTaps: src === 'nfc' ? sql`${smartTags.nfcTaps} + 1` : smartTags.nfcTaps,
            lastScannedAt: new Date(),
          })
          .where(eq(smartTags.id, existing.id))
          .returning();
        if (updated) resolved.tag = updated;
      }

      res.json(resolved);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  app.post('/api/public/tag/lookup', rateLimit(25, 5 * 60 * 1000, req => req.ip || 'unknown'), async (req, res, next) => {
    try {
      const { restaurantId, code } = z
        .object({
          restaurantId: z.string().uuid(),
          code: z.string().trim().min(1).max(40),
        })
        .strict()
        .parse(req.body);
      const normalized = code.toUpperCase();
      const [tag] = await db
        .select()
        .from(smartTags)
        .where(
          and(
            eq(smartTags.restaurantId, restaurantId),
            eq(smartTags.isActive, true),
            sql`upper(${smartTags.tagCode}) = ${normalized}`,
          ),
        )
        .limit(1);
      if (!tag) return res.status(404).json({ message: 'No smart tag or coaster found for that code.' });
      const resolved = await resolvePublicSmartTagPayload(tag);
      if (!resolved) return res.status(404).json({ message: 'Venue unavailable' });
      const [updated] = await db
        .update(smartTags)
        .set({ qrScans: sql`${smartTags.qrScans} + 1`, lastScannedAt: new Date() })
        .where(eq(smartTags.id, tag.id))
        .returning();
      if (updated) resolved.tag = updated;
      res.json(resolved);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Fetch public hospitality capabilities (zones, tables, bays, active delivery aggregators)
  app.get('/api/public/hospitality/:restaurantId', async (req, res, next) => {
    try {
      const restaurantId = z.string().uuid().parse(req.params.restaurantId);
      const restaurant = await storage.getRestaurantById(restaurantId);
      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'Venue unavailable' });
      }
      const [zones, tables, bays, aggregators] = await Promise.all([
        db.select().from(diningZones).where(eq(diningZones.restaurantId, restaurantId)).orderBy(asc(diningZones.order)),
        db
          .select({
            id: diningTables.id,
            zoneId: diningTables.zoneId,
            tableCode: diningTables.tableCode,
            minCovers: diningTables.minCovers,
            maxCovers: diningTables.maxCovers,
            isCombinable: diningTables.isCombinable,
          })
          .from(diningTables)
          .where(and(eq(diningTables.restaurantId, restaurantId), eq(diningTables.isActive, true)))
          .orderBy(asc(diningTables.tableCode)),
        db
          .select({
            id: serviceBays.id,
            code: serviceBays.code,
            label: serviceBays.label,
            bayType: serviceBays.bayType,
            qrToken: serviceBays.qrToken,
          })
          .from(serviceBays)
          .where(and(eq(serviceBays.restaurantId, restaurantId), eq(serviceBays.isActive, true)))
          .orderBy(asc(serviceBays.order), asc(serviceBays.code)),
        db
          .select()
          .from(aggregatorLinks)
          .where(and(eq(aggregatorLinks.restaurantId, restaurantId), eq(aggregatorLinks.isActive, true)))
          .orderBy(asc(aggregatorLinks.order)),
      ]);
      res.json({ restaurant: toPublicCafe(restaurant), zones, tables, bays, aggregators });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Pillar 1 & 2: Guest Order Placement (Mode B: cart_pay_at_venue & Mode C: full_online_checkout)
  const orderSubmissionSchema = z
    .object({
      restaurantId: z.string().uuid(),
      channel: z.enum(['dine_in', 'counter_pickup', 'curbside', 'drive_thru']).default('counter_pickup'),
      customerName: z.string().trim().min(1).max(120),
      customerPhone: z.string().trim().max(40).optional().nullable(),
      tableCode: z.string().trim().max(40).optional().nullable(),
      bayId: z.string().uuid().optional().nullable(),
      vehicleColor: z.string().trim().max(40).optional().nullable(),
      vehicleType: z.string().trim().min(1).max(40).optional().nullable(),
      licensePlate: z.string().trim().max(32).optional().nullable(),
      notes: z.string().trim().max(500).optional().nullable(),
      promoCode: z.string().trim().max(40).optional().nullable(),
      orderPin: z.string().trim().max(12).optional().nullable(),
      scheduledFor: z.string().datetime().optional().nullable(),
      tipAmount: z.number().min(0).max(10_000).optional().nullable(),
      idempotencyKey: z.string().trim().min(8).max(120).optional(),
      items: z
        .array(
          z
            .object({
              menuItemId: z.string().uuid(),
              quantity: z.number().int().min(1).max(25),
              variantId: z.string().uuid().optional().nullable(),
              modifiers: z.record(z.string(), z.array(z.string())).default({}),
              notes: z.string().trim().max(240).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(40),
    })
    .strict();

  app.post('/api/public/orders', rateLimit(30, 10 * 60 * 1000, req => req.ip || 'unknown'), async (req, res, next) => {
    try {
      const payload = orderSubmissionSchema.parse(req.body);
      const restaurant = await storage.getRestaurantById(payload.restaurantId);
      if (!(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'Venue unavailable' });
      }
      const activeRestaurant = restaurant!;
      if (activeRestaurant.orderingMode === 'browse_and_pager') {
        return res.status(403).json({
          message: 'Online cart ordering is disabled for this branch. Place your order at the counter and scan your pager.',
        });
      }
      const availability = checkBranchOrderingAvailability(activeRestaurant);
      if (!availability.allowed) {
        return res.status(409).json({
          message: availability.message || 'Ordering is currently unavailable for this branch.',
          code: availability.code,
          resumeAt: availability.resumeAt,
        });
      }

      if (payload.idempotencyKey && /^pos:/i.test(payload.idempotencyKey)) {
        return res.status(400).json({ message: 'Invalid idempotency key prefix.' });
      }
      const scopedIdempotencyKey = payload.idempotencyKey
        ? `web:${activeRestaurant.id}:${payload.idempotencyKey}`
        : randomUUID();

      if (payload.idempotencyKey) {
        const [existingOrder] = await db
          .select()
          .from(guestOrders)
          .where(
            and(
              eq(guestOrders.restaurantId, activeRestaurant.id),
              eq(guestOrders.paymentIdempotencyKey, scopedIdempotencyKey),
            ),
          );
        if (existingOrder) {
          const [existingPager] = await db
            .select()
            .from(pagerTickets)
            .where(and(eq(pagerTickets.orderId, existingOrder.id), eq(pagerTickets.restaurantId, activeRestaurant.id)));
          return res.json({
            order: toPublicOrderSummary(existingOrder),
            pager: existingPager || null,
            idempotentReplay: true,
          });
        }
      }

      const [allCats, allItems, allVariants] = await Promise.all([
        storage.getCategoriesByRestaurantId(activeRestaurant.id),
        storage.getMenuItemsByRestaurantId(activeRestaurant.id),
        storage.getPriceVariantsByRestaurantId(activeRestaurant.id),
      ]);
      const visibleCats = new Set(
        allCats.filter(c => isCategoryAvailableNow(c, activeRestaurant.timezone)).map(c => c.id),
      );
      const itemMap = new Map(
        allItems.filter(i => i.isAvailable && visibleCats.has(i.categoryId)).map(i => [i.id, i]),
      );

      const cfg = resolveVenueConfig(activeRestaurant.venueConfig);
      const isPayAtVenueOrder = activeRestaurant.orderingMode !== 'full_online_checkout';

      // Mode B / Anti-Spam Venue Verification Guards
      if (cfg.requireOrderPin && cfg.dailyOrderPin) {
        const expectedDigest = createHash('sha256').update(cfg.dailyOrderPin.toUpperCase()).digest();
        const providedDigest = createHash('sha256')
          .update(String(payload.orderPin || '').trim().toUpperCase())
          .digest();
        if (!payload.orderPin?.trim() || !timingSafeEqual(expectedDigest, providedDigest)) {
          return res.status(403).json({
            message: "Enter today's venue ordering PIN displayed at the table or counter.",
            requiresOrderPin: true,
          });
        }
      }
      if (isPayAtVenueOrder && cfg.requirePhoneForPayAtVenue && !payload.customerPhone?.trim()) {
        return res.status(400).json({
          message: 'Enter your mobile number to verify your pay-at-venue order and receive a Ready alert.',
        });
      }
      if (isPayAtVenueOrder) {
        const quota = await consumeQuota(
          'mode_b_unpaid_burst',
          `${req.ip || 'anon'}:${activeRestaurant.id}`,
          cfg.maxActiveUnpaidOrdersPerIp,
          15 * 60 * 1000,
        );
        if (!quota.allowed) {
          return res
            .status(429)
            .set('Retry-After', String(quota.retryAfterSec))
            .json({
              message: 'Order burst limit reached for pay-at-venue orders. Please settle at the counter or wait a few minutes.',
            });
        }
      }

      let totalCents = 0;
      let maxPrepMins = cfg.defaultPrepMins;
      const computedLines: OrderLineItem[] = [];

      for (const entry of payload.items) {
        const menuItem = itemMap.get(entry.menuItemId);
        if (!menuItem) {
          return res.status(409).json({ message: 'One or more items in your cart are currently unavailable.' });
        }
        const itemVariants = allVariants.filter(v => v.menuItemId === menuItem.id);
        let chosenVariant = undefined;
        if (menuItem.hasMultiplePricing) {
          if (entry.variantId) {
            chosenVariant = itemVariants.find(v => v.id === entry.variantId);
            if (!chosenVariant) {
              return res.status(409).json({ message: `The selected size for ${menuItem.name} is no longer available. Please refresh the menu.` });
            }
          } else {
            chosenVariant = itemVariants[0];
          }
          if (!chosenVariant) {
            return res.status(400).json({ message: `Select a size option for ${menuItem.name}` });
          }
        }
        const groups = menuItem.modifierGroups || [];
        const reconciled: MenuModifierSelections = reconcileModifierSelections(groups, entry.modifiers);
        const missing = missingModifierGroups(groups, reconciled);
        if (missing.length > 0) {
          return res.status(400).json({
            message: `Complete required choices (${missing.map(g => g.title).join(', ')}) for ${menuItem.name}`,
          });
        }
        const chosenMods = selectedModifierOptions(groups, reconciled);
        const unitTotal = customizationTotal(
          chosenVariant ? chosenVariant.price : menuItem.price,
          chosenVariant ? chosenVariant.discount : menuItem.discount,
          chosenMods,
        );
        const unitCents = Math.round(Number(unitTotal) * 100);
        const lineCents = unitCents * entry.quantity;
        totalCents += lineCents;
        maxPrepMins = Math.max(maxPrepMins, menuItem.prepTimeMins || cfg.defaultPrepMins);

        computedLines.push({
          menuItemId: menuItem.id,
          name: menuItem.name,
          quantity: entry.quantity,
          variantId: chosenVariant?.id || null,
          variantLabel: chosenVariant?.label || null,
          modifiers: chosenMods.map(m => ({ id: m.id, label: m.label, labelAr: m.labelAr, price: m.price })),
          unitTotal,
          lineTotal: (lineCents / 100).toFixed(2),
          notes: entry.notes,
        });
      }

      if (payload.bayId) {
        const [bay] = await db
          .select()
          .from(serviceBays)
          .where(and(eq(serviceBays.id, payload.bayId), eq(serviceBays.restaurantId, activeRestaurant.id)));
        if (!bay) return res.status(400).json({ message: 'Selected parking bay does not belong to this branch' });
      }

      const isOnlineCheckout = activeRestaurant.orderingMode === 'full_online_checkout';
      const gateway: 'skipcash' | 'sadad' =
        activeRestaurant.paymentGateway === 'sadad' ? 'sadad' : 'skipcash';
      const ticketDate = branchLocalDate(activeRestaurant.timezone);

      // Optional Scheduled Future Pickup validation (zero hardcoded lead/max hours)
      let mergedOrderNotes = payload.notes?.trim() || null;
      if (payload.scheduledFor) {
        if (!cfg.scheduledOrdersEnabled) {
          return res.status(400).json({ message: 'Scheduled pre-orders are not enabled for this branch.' });
        }
        const schedMs = Date.parse(payload.scheduledFor);
        const minMs = Date.now() + cfg.scheduledOrderLeadMins * 60_000;
        const maxMs = Date.now() + cfg.scheduledOrderMaxHoursAhead * 60 * 60_000;
        if (!Number.isFinite(schedMs) || schedMs < minMs || schedMs > maxMs) {
          return res.status(400).json({
            message: `Pickup time must be between ${cfg.scheduledOrderLeadMins} minutes and ${cfg.scheduledOrderMaxHoursAhead} hours from now.`,
          });
        }
        const schedLabel = new Date(schedMs).toISOString().slice(0, 16).replace('T', ' ');
        const tag = `[SCHEDULED:${schedLabel}Z]`;
        mergedOrderNotes = mergedOrderNotes ? `${tag} ${mergedOrderNotes}`.slice(0, 500) : tag;
      }

      const validTipAmount =
        cfg.tippingEnabled && payload.tipAmount && Number(payload.tipAmount) > 0
          ? Number(payload.tipAmount)
          : null;

      const created = await db.transaction(async tx => {
        // Atomic daily batch stock decrement & auto-86 when venueConfig.itemDailyStock tracks ordered items
        const requestedByItem = new Map<string, number>();
        for (const line of computedLines) {
          requestedByItem.set(line.menuItemId, (requestedByItem.get(line.menuItemId) || 0) + line.quantity);
        }
        const trackedIds = Array.from(requestedByItem.keys()).filter(
          id => cfg.itemDailyStock[id] !== undefined,
        );
        const autoSoldOutIds: string[] = [];
        if (trackedIds.length > 0) {
          const [lockedBranch] = await tx
            .select({ venueConfig: restaurants.venueConfig })
            .from(restaurants)
            .where(eq(restaurants.id, activeRestaurant.id))
            .for('update');
          const liveCfg = { ...(lockedBranch?.venueConfig || {}) } as Record<string, any>;
          const liveStock: Record<string, number> = { ...(liveCfg.itemDailyStock || {}) };
          for (const itemId of trackedIds) {
            const avail = Number(liveStock[itemId]);
            const reqQty = requestedByItem.get(itemId) || 0;
            if (!Number.isFinite(avail) || avail < reqQty) {
              const itemName = itemMap.get(itemId)?.name || 'Item';
              throw Object.assign(
                new Error(
                  avail > 0
                    ? `Only ${avail} left of ${itemName} today.`
                    : `${itemName} just sold out for today.`,
                ),
                { status: 409 },
              );
            }
            const nextCount = avail - reqQty;
            liveStock[itemId] = nextCount;
            if (nextCount === 0) autoSoldOutIds.push(itemId);
          }
          liveCfg.itemDailyStock = liveStock;
          await tx
            .update(restaurants)
            .set({ venueConfig: liveCfg as any, updatedAt: new Date() })
            .where(eq(restaurants.id, activeRestaurant.id));
          if (autoSoldOutIds.length > 0) {
            await tx
              .update(menuItems)
              .set({ isAvailable: false, updatedAt: new Date() })
              .where(inArray(menuItems.id, autoSoldOutIds));
          }
        }

        let appliedPromo: { code: string; discountCents: number; discountAmount: string } | null = null;
        if (payload.promoCode?.trim()) {
          appliedPromo = await resolveAndRedeemPromoInTx(
            tx,
            activeRestaurant.id,
            payload.promoCode,
            totalCents,
            activeRestaurant.currency,
          );
        }
        const feeTotals = computeOrderTotalsWithVenueFees(
          totalCents,
          cfg,
          appliedPromo ? appliedPromo.discountCents : 0,
        );

        const zeroTotalOnline = isOnlineCheckout && Number(feeTotals.total) <= 0;
        const needsOnlineGateway = isOnlineCheckout && !zeroTotalOnline;
        const { orderNumber } = await nextDailyOrderNumber(tx as any, activeRestaurant.id, ticketDate);
        const initialRef = validTipAmount
          ? encodeTenderReference(null, { tipAmount: validTipAmount })
          : null;

        const [order] = await tx
          .insert(guestOrders)
          .values({
            restaurantId: activeRestaurant.id,
            orderNumber,
            channel: payload.channel,
            orderingMode: activeRestaurant.orderingMode,
            paymentStatus: zeroTotalOnline ? 'paid' : needsOnlineGateway ? 'pending_online' : 'pay_at_venue',
            paymentProvider: needsOnlineGateway ? gateway : 'venue',
            paymentReference: initialRef,
            paymentIdempotencyKey: scopedIdempotencyKey,
            customerName: payload.customerName,
            customerPhone: payload.customerPhone || null,
            tableCode: payload.tableCode || null,
            bayId: payload.bayId || null,
            vehicleColor: payload.vehicleColor || null,
            vehicleType: payload.vehicleType || null,
            licensePlate: payload.licensePlate?.toUpperCase() || null,
            notes: mergedOrderNotes,
            currency: activeRestaurant.currency,
            subtotal: feeTotals.subtotal,
            promoCode: appliedPromo?.code || null,
            discountAmount: feeTotals.discountAmount,
            taxAmount: feeTotals.taxAmount,
            serviceChargeAmount: feeTotals.serviceChargeAmount,
            total: feeTotals.total,
            lineItems: computedLines,
            paidAt: zeroTotalOnline ? new Date() : null,
          })
          .returning();

        // In Mode B (cart_pay_at_venue) or 100%-promo-covered Mode C, immediately release pager ticket.
        let pager = null;
        if (!needsOnlineGateway) {
          const { seq, code } = await nextDailyPagerCode(tx as any, activeRestaurant.id, ticketDate, cfg.pagerTicketPrefix);
          const [ticket] = await tx
            .insert(pagerTickets)
            .values({
              restaurantId: activeRestaurant.id,
              orderId: order.id,
              bayId: payload.bayId || null,
              ticketCode: code,
              ticketDate,
              dailySeq: seq,
              source: payload.channel === 'curbside' || payload.channel === 'drive_thru' ? 'curbside' : 'online_order',
              status: 'waiting',
              customerName: payload.customerName,
              notes: mergedOrderNotes,
              estimatedPrepMins: maxPrepMins,
              vehicleColor: payload.vehicleColor || null,
              vehicleType: payload.vehicleType || null,
              licensePlate: payload.licensePlate?.toUpperCase() || null,
              etaStatus: payload.bayId ? 'arrived' : null,
              arrivedAt: payload.bayId ? new Date() : null,
            })
            .returning();
          pager = ticket;
        }
        return { order, pager, maxPrepMins, needsOnlineGateway, autoSoldOutIds };
      });

      if (created.needsOnlineGateway) {
        const origin = `${req.protocol}://${req.get('host')}`;
        const branchSecrets = await loadBranchGatewaySecrets(activeRestaurant.id);
        const checkout = await createPaymentCheckoutSession({
          targetKind: 'order',
          orderId: created.order.id,
          orderNumber: created.order.orderNumber,
          restaurantId: activeRestaurant.id,
          amount: created.order.total,
          currency: activeRestaurant.currency,
          provider: gateway,
          customerName: payload.customerName,
          customerPhone: payload.customerPhone,
          returnOrigin: origin,
          branchSecrets,
        });
        await db
          .update(guestOrders)
          .set({ paymentReference: checkout.paymentReference })
          .where(eq(guestOrders.id, created.order.id));
        return res.status(201).json({
          order: { ...toPublicOrderSummary(created.order), paymentReference: checkout.paymentReference },
          pager: null,
          checkout,
        });
      }

      publishRealtimeEvent([`branch:${activeRestaurant.id}`], {
        type: 'order.created',
        branchId: activeRestaurant.id,
        data: { order: created.order, pager: created.pager },
      });
      enqueueOutboundPosSync(activeRestaurant, 'order.created', created.order, created.pager);
      deferRequestTask(
        dispatchPushAlertToScopes([`staff:${activeRestaurant.id}`], {
          title: `${activeRestaurant.name} · New Order ${created.order.orderNumber}`,
          body: `${payload.customerName} (${payload.channel.replace('_', ' ')}) · ${created.order.total} ${activeRestaurant.currency}`,
          tag: `order-${created.order.orderNumber}`,
          url: '/admin/pagers',
        }),
      );

      res.status(201).json({ order: toPublicOrderSummary(created.order), pager: created.pager, checkout: null });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Sandbox / Signed Webhook confirmation for Mode C (SkipCash & Sadad)
  async function finalizePaidOrder(orderId: string, provider: 'skipcash' | 'sadad', paymentReference: string) {
    return await db.transaction(async tx => {
      const [order] = await tx.select().from(guestOrders).where(eq(guestOrders.id, orderId)).for('update');
      if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
      if (order.paymentStatus === 'paid') {
        const [existingPager] = await tx.select().from(pagerTickets).where(eq(pagerTickets.orderId, order.id));
        return { order, pager: existingPager, alreadyPaid: true };
      }
      if (order.paymentStatus !== 'pending_online') {
        throw Object.assign(
          new Error(`Order cannot be settled online from status ${order.paymentStatus}.`),
          { status: 409 },
        );
      }
      const [restaurant] = await tx
        .select({ timezone: restaurants.timezone, venueConfig: restaurants.venueConfig })
        .from(restaurants)
        .where(eq(restaurants.id, order.restaurantId));
      const cfg = resolveVenueConfig(restaurant?.venueConfig);
      const ticketDate = branchLocalDate(restaurant?.timezone);
      const { seq, code } = await nextDailyPagerCode(tx as any, order.restaurantId, ticketDate, cfg.pagerTicketPrefix);

      const [updatedOrder] = await tx
        .update(guestOrders)
        .set({
          paymentStatus: 'paid',
          paymentProvider: provider,
          paymentReference,
          paidAt: new Date(),
        })
        .where(eq(guestOrders.id, order.id))
        .returning();

      const [ticket] = await tx
        .insert(pagerTickets)
        .values({
          restaurantId: order.restaurantId,
          orderId: order.id,
          bayId: order.bayId,
          ticketCode: code,
          ticketDate,
          dailySeq: seq,
          source: order.channel === 'curbside' || order.channel === 'drive_thru' ? 'curbside' : 'online_order',
          status: 'waiting',
          customerName: order.customerName,
          notes: order.notes,
          estimatedPrepMins: cfg.defaultPrepMins,
          vehicleColor: order.vehicleColor,
          vehicleType: order.vehicleType,
          licensePlate: order.licensePlate,
          etaStatus: order.bayId ? 'arrived' : null,
          arrivedAt: order.bayId ? new Date() : null,
        })
        .returning();

      return { order: updatedOrder, pager: ticket, alreadyPaid: false };
    });
  }

  app.post('/api/public/payments/:orderId/confirm-sandbox', async (req, res, next) => {
    try {
      const orderId = z.string().uuid().parse(req.params.orderId);
      const body = z
        .object({
          provider: z.enum(['skipcash', 'sadad']),
          paymentReference: z.string().min(4).max(120),
          signatureToken: z.string().length(64),
        })
        .strict()
        .parse(req.body);

      const [order] = await db.select().from(guestOrders).where(eq(guestOrders.id, orderId));
      if (!order) return res.status(404).json({ message: 'Order not found' });
      const branchSecrets = await loadBranchGatewaySecrets(order.restaurantId);
      if (branchSecrets?.gatewayEnvironment === 'live') {
        return res.status(403).json({ message: 'Sandbox payment confirmation is disabled in live gateway mode.' });
      }
      if (order.paymentProvider && order.paymentProvider !== body.provider) {
        return res.status(400).json({ message: 'Payment provider mismatch for this order.' });
      }
      if (order.paymentReference && order.paymentReference !== body.paymentReference) {
        return res.status(403).json({ message: 'Payment reference mismatch for this order.' });
      }
      const canonical = `${order.id}:${body.paymentReference}:${order.total}:${order.currency}`;
      if (!verifyGatewaySignature(body.provider, canonical, body.signatureToken, branchSecrets)) {
        return res.status(403).json({ message: 'Invalid payment signature' });
      }
      const result = await finalizePaidOrder(order.id, body.provider, body.paymentReference);
      if (!result.alreadyPaid) {
        publishRealtimeEvent([`branch:${order.restaurantId}`], {
          type: 'order.paid',
          branchId: order.restaurantId,
          data: { order: result.order, pager: result.pager },
        });
        const branchForSync = await storage.getRestaurantById(order.restaurantId);
        if (branchForSync) {
          enqueueOutboundPosSync(branchForSync, 'order.paid', result.order, result.pager);
          if (result.order.customerPhone) deferRequestTask(awardLoyaltyStamp(branchForSync, result.order.customerPhone));
        }
      }
      res.json({ ...result, order: toPublicOrderSummary(result.order) });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  app.post('/api/webhooks/payments/:provider', async (req: any, res, next) => {
    try {
      const provider = z.enum(['skipcash', 'sadad']).parse(req.params.provider);
      const rawBodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawPayload = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(rawBodyObj);

      // Detect native SkipCash IPN (`PaymentId` + `StatusId`) or native Sadad IPN (`transactionStatus` + `checksumhash`)
      const isNativeSkipcash =
        provider === 'skipcash' &&
        (rawBodyObj.PaymentId !== undefined || rawBodyObj.StatusId !== undefined);
      const isNativeSadad =
        provider === 'sadad' &&
        (rawBodyObj.transactionStatus !== undefined || rawBodyObj.checksumhash !== undefined);

      let body: {
        orderId?: string;
        reservationId?: string;
        paymentReference: string;
        amount: string;
        currency: string;
        status: 'paid' | 'failed';
      };
      let nativeVerified = false;
      let restaurantIdForSecret: string | undefined;

      if (isNativeSkipcash) {
        const paymentId = String(rawBodyObj.PaymentId || rawBodyObj.TransactionId || '').trim();
        const transactionId = String(rawBodyObj.TransactionId || '').trim();
        const statusId = Number(rawBodyObj.StatusId);
        const custom1 = String(rawBodyObj.Custom1 || '').trim();
        const amountStr = Number(rawBodyObj.Amount ?? 0).toFixed(2);
        if (!paymentId) return res.status(400).json({ message: 'Missing SkipCash PaymentId' });

        let targetOrderId: string | undefined;
        let targetReservationId: string | undefined;
        let targetCurrency = 'QAR';

        const customMatch = custom1.match(/^(order|reservation):([a-f0-9-]{36})$/i);
        if (customMatch) {
          if (customMatch[1].toLowerCase() === 'order') targetOrderId = customMatch[2];
          else targetReservationId = customMatch[2];
        }

        if (targetOrderId) {
          const [o] = await db
            .select({ id: guestOrders.id, restaurantId: guestOrders.restaurantId, currency: guestOrders.currency })
            .from(guestOrders)
            .where(eq(guestOrders.id, targetOrderId));
          if (o) {
            restaurantIdForSecret = o.restaurantId;
            targetCurrency = o.currency;
          }
        } else if (targetReservationId) {
          const [r] = await db
            .select({ id: tableReservations.id, restaurantId: tableReservations.restaurantId })
            .from(tableReservations)
            .where(eq(tableReservations.id, targetReservationId));
          if (r) restaurantIdForSecret = r.restaurantId;
        } else {
          const refCandidates = [paymentId, transactionId].filter(Boolean);
          const [o] = await db
            .select({ id: guestOrders.id, restaurantId: guestOrders.restaurantId, currency: guestOrders.currency })
            .from(guestOrders)
            .where(inArray(guestOrders.paymentReference, refCandidates))
            .limit(1);
          if (o) {
            targetOrderId = o.id;
            restaurantIdForSecret = o.restaurantId;
            targetCurrency = o.currency;
          } else {
            const [r] = await db
              .select({ id: tableReservations.id, restaurantId: tableReservations.restaurantId })
              .from(tableReservations)
              .where(inArray(tableReservations.paymentReference, refCandidates))
              .limit(1);
            if (r) {
              targetReservationId = r.id;
              restaurantIdForSecret = r.restaurantId;
            }
          }
        }

        if (!restaurantIdForSecret || (!targetOrderId && !targetReservationId)) {
          return res.status(404).json({ message: 'Payment target not found' });
        }

        const branchSecrets = await loadBranchGatewaySecrets(restaurantIdForSecret);
        const secret = branchSecrets?.skipcashSecret || process.env.SKIPCASH_WEBHOOK_SECRET || '';
        const headerSig = req.get('Authorization') || req.get('X-Signature') || req.get('X-Gateway-Signature') || '';
        if (!verifySkipcashNativeWebhookSignature(rawBodyObj, rawPayload, headerSig, secret)) {
          return res.status(401).json({ message: 'Invalid SkipCash webhook signature' });
        }
        nativeVerified = true;

        // SkipCash StatusId: 0=New, 1=Pending, 2=Paid, 3=Canceled, 4=Failed, 5=Rejected
        if (statusId === 0 || statusId === 1) {
          return res.json({ received: true, status: 'pending' });
        }
        const mappedStatus: 'paid' | 'failed' = statusId === 2 ? 'paid' : 'failed';
        body = {
          orderId: targetOrderId,
          reservationId: targetReservationId,
          paymentReference: paymentId,
          amount: amountStr,
          currency: targetCurrency,
          status: mappedStatus,
        };
      } else if (isNativeSadad) {
        const websiteRefNo = String(rawBodyObj.websiteRefNo || '').trim();
        const invoiceNumber = String(rawBodyObj.invoiceNumber || rawBodyObj.transactionNumber || '').trim();
        const txnStatus = Number(rawBodyObj.transactionStatus);
        const amountStr = Number(rawBodyObj.txnAmount ?? 0).toFixed(2);
        if (!invoiceNumber) return res.status(400).json({ message: 'Missing Sadad invoiceNumber' });

        let targetOrderId: string | undefined;
        let targetReservationId: string | undefined;
        let targetCurrency = 'QAR';

        const refMatch = websiteRefNo.match(/^(order|reservation):([a-f0-9-]{36})$/i);
        if (refMatch) {
          if (refMatch[1].toLowerCase() === 'order') targetOrderId = refMatch[2];
          else targetReservationId = refMatch[2];
        }

        if (targetOrderId) {
          const [o] = await db
            .select({ id: guestOrders.id, restaurantId: guestOrders.restaurantId, currency: guestOrders.currency })
            .from(guestOrders)
            .where(eq(guestOrders.id, targetOrderId));
          if (o) {
            restaurantIdForSecret = o.restaurantId;
            targetCurrency = o.currency;
          }
        } else if (targetReservationId) {
          const [r] = await db
            .select({ id: tableReservations.id, restaurantId: tableReservations.restaurantId })
            .from(tableReservations)
            .where(eq(tableReservations.id, targetReservationId));
          if (r) restaurantIdForSecret = r.restaurantId;
        } else {
          const refCandidates = [websiteRefNo, invoiceNumber].filter(Boolean);
          const [o] = await db
            .select({ id: guestOrders.id, restaurantId: guestOrders.restaurantId, currency: guestOrders.currency })
            .from(guestOrders)
            .where(inArray(guestOrders.paymentReference, refCandidates))
            .limit(1);
          if (o) {
            targetOrderId = o.id;
            restaurantIdForSecret = o.restaurantId;
            targetCurrency = o.currency;
          } else {
            const [r] = await db
              .select({ id: tableReservations.id, restaurantId: tableReservations.restaurantId })
              .from(tableReservations)
              .where(inArray(tableReservations.paymentReference, refCandidates))
              .limit(1);
            if (r) {
              targetReservationId = r.id;
              restaurantIdForSecret = r.restaurantId;
            }
          }
        }

        if (!restaurantIdForSecret || (!targetOrderId && !targetReservationId)) {
          return res.status(404).json({ message: 'Payment target not found' });
        }

        const branchSecrets = await loadBranchGatewaySecrets(restaurantIdForSecret);
        const secret = branchSecrets?.sadadSecret || process.env.SADAD_WEBHOOK_SECRET || '';
        if (!verifySadadNativeWebhookChecksum(rawBodyObj, secret)) {
          return res.status(401).json({ message: 'Invalid Sadad webhook checksumhash' });
        }
        nativeVerified = true;

        // Sadad transactionStatus: 1=In Progress, 2=Failed, 3=Success
        if (txnStatus === 1) {
          return res.json({ received: true, status: 'pending' });
        }
        const mappedStatus: 'paid' | 'failed' = txnStatus === 3 ? 'paid' : 'failed';
        body = {
          orderId: targetOrderId,
          reservationId: targetReservationId,
          paymentReference: invoiceNumber,
          amount: amountStr,
          currency: targetCurrency,
          status: mappedStatus,
        };
      } else {
        const signature = req.get('X-Gateway-Signature') || '';
        body = z
          .object({
            orderId: z.string().uuid().optional(),
            reservationId: z.string().uuid().optional(),
            paymentReference: z.string().min(4).max(120),
            amount: z.string(),
            currency: z.string(),
            status: z.enum(['paid', 'failed']),
          })
          .strict()
          .refine(v => Boolean(v.orderId) !== Boolean(v.reservationId), 'Specify exactly one of orderId or reservationId')
          .parse(req.body);

        const targetId = (body.orderId || body.reservationId)!;
        if (body.orderId) {
          const [o] = await db
            .select({ restaurantId: guestOrders.restaurantId })
            .from(guestOrders)
            .where(eq(guestOrders.id, body.orderId));
          restaurantIdForSecret = o?.restaurantId;
        } else if (body.reservationId) {
          const [r] = await db
            .select({ restaurantId: tableReservations.restaurantId })
            .from(tableReservations)
            .where(eq(tableReservations.id, body.reservationId));
          restaurantIdForSecret = r?.restaurantId;
        }
        if (!restaurantIdForSecret) {
          return res.status(404).json({ message: 'Payment target not found' });
        }
        const branchSecrets = await loadBranchGatewaySecrets(restaurantIdForSecret);
        const canonical = `${targetId}:${body.paymentReference}:${body.amount}:${body.currency}:${body.status}`;
        if (!verifyGatewaySignature(provider, canonical, signature, branchSecrets)) {
          return res.status(401).json({ message: 'Invalid webhook signature' });
        }
      }

      const skipReferenceMatch = nativeVerified;

      if (body.reservationId) {
        const outcome = await db.transaction(async tx => {
          const [existingRes] = await tx
            .select()
            .from(tableReservations)
            .where(eq(tableReservations.id, body.reservationId!))
            .for('update');
          if (!existingRes) throw Object.assign(new Error('Reservation not found'), { status: 404 });
          const [branch] = await tx
            .select({ currency: restaurants.currency, venueConfig: restaurants.venueConfig })
            .from(restaurants)
            .where(eq(restaurants.id, existingRes.restaurantId));
          if (!branch) throw Object.assign(new Error('Venue not found'), { status: 404 });
          if (existingRes.paymentProvider && existingRes.paymentProvider !== provider) {
            throw Object.assign(new Error('Webhook provider does not match reservation gateway.'), { status: 400 });
          }
          if (!skipReferenceMatch && existingRes.paymentReference && existingRes.paymentReference !== body.paymentReference) {
            throw Object.assign(new Error('Webhook paymentReference does not match reservation.'), { status: 400 });
          }
          const expectedCents = Math.round(Number(existingRes.depositAmount || 0) * 100);
          const gotCents = Math.round(Number(body.amount) * 100);
          if (!Number.isFinite(gotCents) || gotCents !== expectedCents || body.currency.toUpperCase() !== branch.currency.toUpperCase()) {
            throw Object.assign(new Error('Webhook amount or currency mismatch.'), { status: 400 });
          }

          if (body.status === 'failed') {
            if (existingRes.status !== 'pending_deposit') {
              return { status: 'ignored' as const, reservation: existingRes };
            }
            const [cancelled] = await tx
              .update(tableReservations)
              .set({
                status: 'cancelled',
                depositStatus: 'failed',
                paymentProvider: provider,
                paymentReference: body.paymentReference,
                cancelledAt: new Date(),
              })
              .where(eq(tableReservations.id, existingRes.id))
              .returning();
            return { status: 'failed' as const, reservation: cancelled };
          }

          if (existingRes.status === 'confirmed' && existingRes.depositStatus === 'paid') {
            return { status: 'already_paid' as const, reservation: existingRes };
          }
          if (existingRes.status !== 'pending_deposit') {
            throw Object.assign(
              new Error(`Reservation cannot be confirmed from status ${existingRes.status}.`),
              { status: 409 },
            );
          }
          const cfg = resolveVenueConfig(branch.venueConfig);
          await tx
            .select({ id: diningTables.id })
            .from(diningTables)
            .where(eq(diningTables.restaurantId, existingRes.restaurantId))
            .for('update');
          const holdCutoff = new Date(Date.now() - cfg.depositHoldMins * 60_000);
          await tx
            .update(tableReservations)
            .set({ status: 'cancelled', depositStatus: 'expired', cancelledAt: new Date() })
            .where(
              and(
                eq(tableReservations.restaurantId, existingRes.restaurantId),
                eq(tableReservations.status, 'pending_deposit'),
                lt(tableReservations.createdAt, holdCutoff),
                sql`${tableReservations.id} <> ${existingRes.id}`,
              ),
            );
          const overlapping = await tx
            .select({
              id: tableReservations.id,
              tableId: tableReservations.tableId,
              combinedTableIds: tableReservations.combinedTableIds,
              status: tableReservations.status,
              startAt: tableReservations.startAt,
              endAt: tableReservations.endAt,
              createdAt: tableReservations.createdAt,
            })
            .from(tableReservations)
            .where(
              and(
                eq(tableReservations.restaurantId, existingRes.restaurantId),
                inArray(tableReservations.status, ['confirmed', 'seated', 'pending_deposit']),
                lt(tableReservations.startAt, existingRes.endAt),
                gt(tableReservations.endAt, existingRes.startAt),
                sql`${tableReservations.id} <> ${existingRes.id}`,
              ),
            );
          const busyIds = busyTableIdsForWindow(overlapping, existingRes.startAt, existingRes.endAt, cfg.depositHoldMins * 60_000);
          const neededTables =
            existingRes.combinedTableIds && existingRes.combinedTableIds.length > 0
              ? existingRes.combinedTableIds
              : [existingRes.tableId];
          if (neededTables.some(tid => busyIds.has(tid))) {
            throw Object.assign(new Error('Reservation hold expired and table was reassigned.'), { status: 409 });
          }

          const [confirmedRes] = await tx
            .update(tableReservations)
            .set({
              status: 'confirmed',
              depositStatus: 'paid',
              paymentProvider: provider,
              paymentReference: body.paymentReference,
            })
            .where(eq(tableReservations.id, existingRes.id))
            .returning();
          return { status: 'paid' as const, reservation: confirmedRes };
        });

        if (outcome.status === 'paid') {
          publishRealtimeEvent([`branch:${outcome.reservation.restaurantId}`], {
            type: 'reservation.updated',
            branchId: outcome.reservation.restaurantId,
            data: { reservation: outcome.reservation },
          });
        }
        return res.json({
          received: true,
          status: outcome.status === 'already_paid' ? 'paid' : outcome.status,
          trackingToken: outcome.reservation.trackingToken,
        });
      }

      // Order payment webhook: validate amount, currency, provider, and reference inside row lock
      const orderValidation = await db.transaction(async tx => {
        const [order] = await tx
          .select()
          .from(guestOrders)
          .where(eq(guestOrders.id, body.orderId!))
          .for('update');
        if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
        if (order.paymentProvider && order.paymentProvider !== provider) {
          throw Object.assign(new Error('Webhook provider does not match order gateway.'), { status: 400 });
        }
        if (!skipReferenceMatch && order.paymentReference && order.paymentReference !== body.paymentReference) {
          throw Object.assign(new Error('Webhook paymentReference does not match order.'), { status: 400 });
        }
        const expectedCents = Math.round(Number(order.total) * 100);
        const gotCents = Math.round(Number(body.amount) * 100);
        if (!Number.isFinite(gotCents) || gotCents !== expectedCents || body.currency.toUpperCase() !== order.currency.toUpperCase()) {
          throw Object.assign(new Error('Webhook amount or currency mismatch.'), { status: 400 });
        }

        if (body.status === 'failed') {
          if (order.paymentStatus !== 'pending_online') {
            return { failedHandled: true, ignored: true };
          }
          await tx
            .update(guestOrders)
            .set({ paymentStatus: 'failed', paymentReference: body.paymentReference })
            .where(eq(guestOrders.id, order.id));
          if (order.promoCode) {
            await tx
              .update(promoCodes)
              .set({ usedCount: sql`GREATEST(0, ${promoCodes.usedCount} - 1)` })
              .where(
                and(
                  eq(promoCodes.restaurantId, order.restaurantId),
                  sql`upper(btrim(${promoCodes.code})) = ${order.promoCode.toUpperCase()}`,
                ),
              );
          }
          return { failedHandled: true, ignored: false };
        }
        return { failedHandled: false, ignored: false };
      });

      if (orderValidation.failedHandled) {
        return res.json({ received: true, status: orderValidation.ignored ? 'ignored' : 'failed' });
      }
      const result = await finalizePaidOrder(body.orderId!, provider, body.paymentReference);
      if (!result.alreadyPaid) {
        publishRealtimeEvent([`branch:${result.order.restaurantId}`], {
          type: 'order.paid',
          branchId: result.order.restaurantId,
          data: { order: result.order, pager: result.pager },
        });
        const branchForSync = await storage.getRestaurantById(result.order.restaurantId);
        if (branchForSync) {
          enqueueOutboundPosSync(branchForSync, 'order.paid', result.order, result.pager);
          if (result.order.customerPhone) deferRequestTask(awardLoyaltyStamp(branchForSync, result.order.customerPhone));
        }
      }
      res.json({ received: true, status: 'paid', trackingToken: result.pager?.trackingToken });
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  // Pillar 2: Public Virtual Pager Screen & Ticket Lookup & Reputation Feedback
}
