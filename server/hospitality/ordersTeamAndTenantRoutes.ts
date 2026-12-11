import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { publishRealtimeEvent } from '../realtimeHub';
import { withTenantRlsTransaction } from '../rlsContext';
import {
  decryptGatewaySecret,
  dispatchLiveGatewayRefund,
  encryptGatewaySecret,
  generatePosWebhookSecret,
  maskGatewayValue,
  signGatewayPayload,
} from '../payments/gateways';
import { customizationTotal } from '@shared/menuCustomization';
import { isSafeHttpUrl } from '@shared/safeUrl';
import {
  branchPaymentConfigs,
  guestOrders,
  pagerTickets,
  promoCodes,
  smartTags,
  type OrderLineItem,
  type PagerTicket,
  type SmartTag,
} from '@shared/schema';
import { computeOrderTotalsWithVenueFees, resolveVenueConfig } from '@shared/venueConfig';
import { resolveAndRedeemPromoInTx } from './menuCsvAndPromoRoutes';
import { branchLocalDate, loadBranchGatewaySecrets, nextDailyOrderNumber, nextDailyPagerCode } from './helpers';
import { enqueueOutboundPosSync } from './outboundPosSync';
import { encodeTenderReference } from './tenderAccounting';
import { awardLoyaltyStamp } from './loyaltyService';
import { deferRequestTask } from '../workerContext';

export function mountOrdersTeamAndTenantRoutes(app: Express) {
  app.get('/api/hospitality/orders', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const [orders, tickets] = await Promise.all([
        db
          .select()
          .from(guestOrders)
          .where(eq(guestOrders.restaurantId, cafe.id))
          .orderBy(desc(guestOrders.createdAt))
          .limit(250),
        db
          .select()
          .from(pagerTickets)
          .where(eq(pagerTickets.restaurantId, cafe.id))
          .orderBy(desc(pagerTickets.queuedAt))
          .limit(250),
      ]);
      res.json({ orders, tickets, currency: cafe.currency });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/orders', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const body = z
        .object({
          channel: z.enum(['dine_in', 'counter_pickup', 'curbside', 'drive_thru']).default('counter_pickup'),
          customerName: z.string().trim().min(1).max(120),
          customerPhone: z.string().trim().max(40).optional().nullable(),
          tableCode: z.string().trim().max(40).optional().nullable(),
          paymentStatus: z.enum(['paid', 'pay_at_venue']).default('paid'),
          notes: z.string().trim().max(500).optional().nullable(),
          promoCode: z.string().trim().max(40).optional().nullable(),
          items: z
            .array(
              z
                .object({
                  menuItemId: z.string().uuid(),
                  quantity: z.number().int().min(1).max(25),
                  variantId: z.string().uuid().optional().nullable(),
                  notes: z.string().trim().max(240).optional(),
                })
                .strict(),
            )
            .min(1)
            .max(40),
        })
        .strict()
        .parse(req.body);

      const [allItems, allVariants] = await Promise.all([
        storage.getMenuItemsByRestaurantId(cafe.id),
        storage.getPriceVariantsByRestaurantId(cafe.id),
      ]);
      const itemMap = new Map(allItems.map(i => [i.id, i]));

      const cfg = resolveVenueConfig(cafe.venueConfig);
      let totalCents = 0;
      let maxPrepMins = cfg.defaultPrepMins;
      const computedLines: OrderLineItem[] = [];

      for (const entry of body.items) {
        const menuItem = itemMap.get(entry.menuItemId);
        if (!menuItem) {
          return res.status(400).json({ message: 'Selected item does not belong to this branch.' });
        }
        const itemVariants = allVariants.filter(v => v.menuItemId === menuItem.id);
        const chosenVariant = menuItem.hasMultiplePricing
          ? itemVariants.find(v => v.id === entry.variantId) || itemVariants[0]
          : undefined;
        const unitTotal = customizationTotal(
          chosenVariant ? chosenVariant.price : menuItem.price,
          chosenVariant ? chosenVariant.discount : menuItem.discount,
          [],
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
          modifiers: [],
          unitTotal,
          lineTotal: (lineCents / 100).toFixed(2),
          notes: entry.notes,
        });
      }

      const ticketDate = branchLocalDate(cafe.timezone);

      const created = await withTenantRlsTransaction(
        { userId: req.user.id, role: req.effectiveStaffRole, tenantId: cafe.tenantId, branchId: cafe.id },
        async tx => {
          let appliedPromo: { code: string; discountCents: number; discountAmount: string } | null = null;
          if (body.promoCode?.trim()) {
            appliedPromo = await resolveAndRedeemPromoInTx(
              tx,
              cafe.id,
              body.promoCode,
              totalCents,
              cafe.currency,
            );
          }
          const feeTotals = computeOrderTotalsWithVenueFees(
            totalCents,
            cfg,
            appliedPromo ? appliedPromo.discountCents : 0,
          );

          const { seq: orderSeq } = await nextDailyOrderNumber(tx as any, cafe.id, ticketDate);
          const { seq, code } = await nextDailyPagerCode(tx as any, cafe.id, ticketDate, cfg.pagerTicketPrefix);
          const orderNumber = `${cfg.posOrderPrefix}-${ticketDate.slice(5).replace('-', '')}-${String(orderSeq).padStart(3, '0')}`;
          const [order] = await tx
            .insert(guestOrders)
            .values({
              restaurantId: cafe.id,
              orderNumber,
              channel: body.channel,
              orderingMode: cafe.orderingMode,
              paymentStatus: body.paymentStatus,
              paymentProvider: 'venue',
              paymentIdempotencyKey: randomUUID(),
              customerName: body.customerName,
              customerPhone: body.customerPhone || null,
              tableCode: body.tableCode || null,
              notes: body.notes || null,
              currency: cafe.currency,
              subtotal: feeTotals.subtotal,
              promoCode: appliedPromo?.code || null,
              discountAmount: feeTotals.discountAmount,
              taxAmount: feeTotals.taxAmount,
              serviceChargeAmount: feeTotals.serviceChargeAmount,
              total: feeTotals.total,
              lineItems: computedLines,
              paidAt: body.paymentStatus === 'paid' ? new Date() : null,
            })
            .returning();

          const [pager] = await tx
            .insert(pagerTickets)
            .values({
              restaurantId: cafe.id,
              orderId: order.id,
              ticketCode: code,
              ticketDate,
              dailySeq: seq,
              source: 'pos_invoice',
              status: 'waiting',
              customerName: body.customerName,
              notes: body.notes || null,
              estimatedPrepMins: maxPrepMins,
            })
            .returning();

          return { order, pager };
        },
      );

      publishRealtimeEvent([`branch:${cafe.id}`, `pager:${created.pager.trackingToken}`], {
        type: 'order.created',
        branchId: cafe.id,
        data: created,
      });

      res.status(201).json(created);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      next(e);
    }
  });

  app.post('/api/hospitality/orders/:id/payment-status', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const orderId = z.string().uuid().parse(req.params.id);
      const { paymentStatus, tenderMethod, splitTenders, tipAmount } = z
        .object({
          paymentStatus: z.enum(['paid', 'pay_at_venue', 'failed']),
          tenderMethod: z.string().trim().min(1).max(32).optional().nullable(),
          splitTenders: z
            .array(z.object({ method: z.string().trim().min(1).max(32), amount: z.number().positive().max(1_000_000) }).strict())
            .max(6)
            .optional(),
          tipAmount: z.number().min(0).max(100_000).optional(),
        })
        .strict()
        .parse(req.body);

      const cfg = resolveVenueConfig(cafe.venueConfig);
      const outcome = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(guestOrders)
          .where(and(eq(guestOrders.id, orderId), eq(guestOrders.restaurantId, cafe.id)))
          .for('update');
        if (!existing) throw Object.assign(new Error('Order not found in this branch'), { status: 404 });
        if (existing.paymentStatus === 'refunded') {
          throw Object.assign(new Error('Refunded orders cannot have their payment status changed.'), { status: 409 });
        }

        const nextRef =
          paymentStatus === 'paid' && (tenderMethod || splitTenders?.length || tipAmount)
            ? encodeTenderReference(existing.paymentReference, { tenderMethod, splitTenders, tipAmount })
            : existing.paymentReference;
        const [updated] = await tx
          .update(guestOrders)
          .set({
            paymentStatus,
            paymentReference: nextRef,
            ...(paymentStatus === 'paid' ? { paidAt: existing.paidAt || new Date() } : {}),
          })
          .where(eq(guestOrders.id, existing.id))
          .returning();

        let createdPager: PagerTicket | null = null;
        if (paymentStatus === 'paid' && existing.paymentStatus === 'pending_online') {
          const [existingPager] = await tx
            .select()
            .from(pagerTickets)
            .where(eq(pagerTickets.orderId, existing.id));
          if (!existingPager) {
            const ticketDate = branchLocalDate(cafe.timezone);
            const { seq, code } = await nextDailyPagerCode(tx as any, cafe.id, ticketDate, cfg.pagerTicketPrefix);
            const [ticket] = await tx
              .insert(pagerTickets)
              .values({
                restaurantId: cafe.id,
                orderId: existing.id,
                bayId: existing.bayId,
                ticketCode: code,
                ticketDate,
                dailySeq: seq,
                source: existing.channel === 'curbside' || existing.channel === 'drive_thru' ? 'curbside' : 'online_order',
                status: 'waiting',
                customerName: existing.customerName,
                notes: existing.notes,
                estimatedPrepMins: cfg.defaultPrepMins,
                vehicleColor: existing.vehicleColor,
                vehicleType: existing.vehicleType,
                licensePlate: existing.licensePlate,
                etaStatus: existing.bayId ? 'arrived' : null,
                arrivedAt: existing.bayId ? new Date() : null,
              })
              .returning();
            createdPager = ticket;
          }
        } else if (paymentStatus === 'failed' && existing.paymentStatus !== 'failed' && existing.promoCode) {
          await tx
            .update(promoCodes)
            .set({ usedCount: sql`GREATEST(0, ${promoCodes.usedCount} - 1)` })
            .where(
              and(
                eq(promoCodes.restaurantId, cafe.id),
                sql`upper(btrim(${promoCodes.code})) = ${existing.promoCode.toUpperCase()}`,
              ),
            );
        }

        return { order: updated, pager: createdPager };
      });

      if (paymentStatus === 'paid' && outcome.order.customerPhone) {
        deferRequestTask(awardLoyaltyStamp(cafe, outcome.order.customerPhone));
      }
      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'order.paid',
        branchId: cafe.id,
        data: outcome,
      });

      res.json(outcome);
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ message: e.message });
      next(e);
    }
  });

  app.post('/api/hospitality/orders/:id/refund', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const orderId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          refundAmount: z.union([z.number(), z.string()]).optional(),
          reason: z.string().trim().min(2).max(300),
          manualPortalConfirmed: z.boolean().optional(),
        })
        .strict()
        .parse(req.body);

      const branchSecrets = await loadBranchGatewaySecrets(cafe.id);
      const [preOrder] = await db
        .select()
        .from(guestOrders)
        .where(and(eq(guestOrders.id, orderId), eq(guestOrders.restaurantId, cafe.id)));
      if (!preOrder) return res.status(404).json({ message: 'Order not found in this branch' });

      const preTotalCents = Math.round(Number(preOrder.total || 0) * 100);
      const preAlreadyCents = Math.round(Number(preOrder.refundedAmount || 0) * 100);
      const preRemainingCents = Math.max(0, preTotalCents - preAlreadyCents);
      const preRequestedCents =
        body.refundAmount !== undefined && String(body.refundAmount).trim() !== ''
          ? Math.round(Number(body.refundAmount) * 100)
          : preRemainingCents;

      let gatewayRefundStatus: string = 'ledger_only';
      if (
        preOrder.paymentStatus === 'paid' &&
        preOrder.paidAt &&
        preRemainingCents > 0 &&
        Number.isFinite(preRequestedCents) &&
        preRequestedCents > 0 &&
        preRequestedCents <= preRemainingCents
      ) {
        const gwResult = await dispatchLiveGatewayRefund({
          provider: preOrder.paymentProvider,
          paymentReference: preOrder.paymentReference,
          refundAmount: (preRequestedCents / 100).toFixed(2),
          reason: body.reason,
          branchSecrets,
        });
        gatewayRefundStatus = gwResult.status;
        if (
          (gwResult.status === 'gateway_failed' || gwResult.status === 'manual_portal_required') &&
          !body.manualPortalConfirmed
        ) {
          return res.status(gwResult.status === 'gateway_failed' ? 502 : 409).json({
            message:
              gwResult.message ||
              'Live gateway refund did not settle automatically. Complete the reversal in your merchant portal, then confirm.',
            requiresManualPortalConfirmation: true,
            gatewayRefundStatus: gwResult.status,
          });
        }
        if (body.manualPortalConfirmed && gwResult.status !== 'gateway_settled') {
          gatewayRefundStatus = 'manual_portal_confirmed';
        }
      }

      const outcome = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(guestOrders)
          .where(and(eq(guestOrders.id, orderId), eq(guestOrders.restaurantId, cafe.id)))
          .for('update');
        if (!existing) {
          throw Object.assign(new Error('Order not found in this branch'), { status: 404 });
        }
        if (existing.paymentStatus === 'refunded') {
          throw Object.assign(new Error('This order has already been refunded in full.'), { status: 409 });
        }
        if (existing.paymentStatus !== 'paid' || !existing.paidAt) {
          throw Object.assign(new Error('Only paid orders can be refunded.'), { status: 400 });
        }

        const totalCents = Math.round(Number(existing.total || 0) * 100);
        const alreadyRefundedCents = Math.round(Number(existing.refundedAmount || 0) * 100);
        const remainingCents = Math.max(0, totalCents - alreadyRefundedCents);
        if (remainingCents <= 0) {
          throw Object.assign(new Error('This order has already been refunded in full.'), { status: 409 });
        }

        const requestedCents =
          body.refundAmount !== undefined && String(body.refundAmount).trim() !== ''
            ? Math.round(Number(body.refundAmount) * 100)
            : remainingCents;

        if (!Number.isFinite(requestedCents) || requestedCents <= 0) {
          throw Object.assign(new Error('Refund amount must be greater than zero.'), { status: 400 });
        }
        if (requestedCents > remainingCents) {
          throw Object.assign(
            new Error(`Refund exceeds remaining balance (${(remainingCents / 100).toFixed(2)} ${existing.currency}).`),
            { status: 400 },
          );
        }

        const nextRefundedCents = alreadyRefundedCents + requestedCents;
        const isFullRefund = nextRefundedCents >= totalCents;
        const combinedReason = existing.refundReason
          ? `${existing.refundReason} · ${body.reason}`
          : body.reason;

        const [row] = await tx
          .update(guestOrders)
          .set({
            refundedAmount: (nextRefundedCents / 100).toFixed(2),
            refundReason: combinedReason.slice(0, 500),
            refundedAt: new Date(),
            paymentStatus: isFullRefund ? 'refunded' : 'paid',
          })
          .where(eq(guestOrders.id, existing.id))
          .returning();

        let cancelledTickets: PagerTicket[] = [];
        let releasedCoasters: SmartTag[] = [];
        if (isFullRefund) {
          if (existing.promoCode) {
            await tx
              .update(promoCodes)
              .set({ usedCount: sql`GREATEST(0, ${promoCodes.usedCount} - 1)` })
              .where(
                and(
                  eq(promoCodes.restaurantId, cafe.id),
                  sql`upper(btrim(${promoCodes.code})) = ${existing.promoCode.toUpperCase()}`,
                ),
              );
          }
          cancelledTickets = await tx
            .update(pagerTickets)
            .set({ status: 'cancelled', collectedAt: new Date() })
            .where(
              and(
                eq(pagerTickets.orderId, existing.id),
                eq(pagerTickets.restaurantId, cafe.id),
                inArray(pagerTickets.status, ['waiting', 'preparing', 'ready']),
              ),
            )
            .returning();
          if (cancelledTickets.length) {
            releasedCoasters = await tx
              .update(smartTags)
              .set({ activeTicketId: null })
              .where(
                and(
                  eq(smartTags.restaurantId, cafe.id),
                  inArray(smartTags.activeTicketId, cancelledTickets.map(t => t.id)),
                ),
              )
              .returning();
          }
        }

        return { order: row, cancelledTickets, releasedCoasters };
      });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'order.refunded',
        branchId: cafe.id,
        data: { order: outcome.order },
      });
      for (const ticket of outcome.cancelledTickets) {
        publishRealtimeEvent([`branch:${cafe.id}`, `pager:${ticket.trackingToken}`], {
          type: 'pager.updated',
          branchId: cafe.id,
          data: { ticket },
        });
      }
      for (const coaster of outcome.releasedCoasters) {
        publishRealtimeEvent([`branch:${cafe.id}`, `coaster:${coaster.token}`], {
          type: 'coaster.updated',
          branchId: cafe.id,
          data: { tag: coaster, ticket: null },
        });
      }

      enqueueOutboundPosSync(cafe, 'order.refunded', outcome.order);
      res.json({ order: outcome.order, gatewayRefundStatus });
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ message: e.message });
      next(e);
    }
  });

  // ===== ISOLATED ENCRYPTED MERCHANT PAYMENT CREDENTIALS VAULT =====

  app.get('/api/hospitality/payment-config', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const [cfg] = await db
        .select()
        .from(branchPaymentConfigs)
        .where(eq(branchPaymentConfigs.restaurantId, cafe.id));

      const plainPosSecret = decryptGatewaySecret(cfg?.posWebhookSecretEnc);
      res.json({
        gatewayEnvironment: cfg?.gatewayEnvironment === 'live' ? 'live' : 'sandbox',
        skipcashKeyMasked: maskGatewayValue(cfg?.skipcashKeyId),
        hasSkipcashSecret: Boolean(cfg?.skipcashSecretEnc),
        skipcashCheckoutUrl: cfg?.skipcashCheckoutUrl || '',
        sadadMerchantMasked: maskGatewayValue(cfg?.sadadMerchantId),
        hasSadadSecret: Boolean(cfg?.sadadSecretEnc),
        sadadCheckoutUrl: cfg?.sadadCheckoutUrl || '',
        posProvider: cfg?.posProvider || 'generic',
        hasPosWebhookSecret: Boolean(cfg?.posWebhookSecretEnc),
        posWebhookSecretMasked: maskGatewayValue(plainPosSecret),
        updatedAt: cfg?.updatedAt || null,
      });
    } catch (e) {
      next(e);
    }
  });

  app.put('/api/hospitality/payment-config', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const optionalSecretSchema = z
        .string()
        .trim()
        .max(240)
        .refine(v => v === '' || v.length >= 16, 'Webhook and gateway secrets must be at least 16 characters.')
        .optional()
        .nullable();
      const optionalHttpsUrl = z
        .string()
        .trim()
        .max(400)
        .refine(v => v === '' || isSafeHttpUrl(v, { requireHttps: true }), 'Checkout URL must use https://')
        .optional()
        .nullable();
      const body = z
        .object({
          gatewayEnvironment: z.enum(['sandbox', 'live']).optional(),
          skipcashKeyId: z.string().trim().max(160).optional().nullable(),
          skipcashSecret: optionalSecretSchema,
          skipcashCheckoutUrl: optionalHttpsUrl,
          sadadMerchantId: z.string().trim().max(160).optional().nullable(),
          sadadSecret: optionalSecretSchema,
          sadadCheckoutUrl: optionalHttpsUrl,
          posProvider: z.enum(['generic', 'foodics', 'square', 'odoo']).optional(),
          posWebhookSecret: optionalSecretSchema,
          generatePosSecret: z.boolean().optional(),
        })
        .strict()
        .parse(req.body);

      const [existing] = await db
        .select()
        .from(branchPaymentConfigs)
        .where(eq(branchPaymentConfigs.restaurantId, cafe.id));

      let generatedPosSecretPlain: string | null = null;
      let nextPosSecretEnc = existing?.posWebhookSecretEnc || null;
      if (body.generatePosSecret) {
        generatedPosSecretPlain = generatePosWebhookSecret();
        nextPosSecretEnc = encryptGatewaySecret(generatedPosSecretPlain);
      } else if (body.posWebhookSecret !== undefined) {
        nextPosSecretEnc =
          body.posWebhookSecret && body.posWebhookSecret.length > 0
            ? encryptGatewaySecret(body.posWebhookSecret)
            : body.posWebhookSecret === ''
              ? null
              : existing?.posWebhookSecretEnc || null;
      }

      const values = {
        restaurantId: cafe.id,
        gatewayEnvironment: body.gatewayEnvironment || (existing?.gatewayEnvironment === 'live' ? 'live' : 'sandbox'),
        skipcashKeyId:
          body.skipcashKeyId !== undefined ? body.skipcashKeyId || null : existing?.skipcashKeyId || null,
        skipcashSecretEnc:
          body.skipcashSecret && body.skipcashSecret.length > 0
            ? encryptGatewaySecret(body.skipcashSecret)
            : body.skipcashSecret === ''
              ? null
              : existing?.skipcashSecretEnc || null,
        skipcashCheckoutUrl:
          body.skipcashCheckoutUrl !== undefined
            ? body.skipcashCheckoutUrl || null
            : existing?.skipcashCheckoutUrl || null,
        sadadMerchantId:
          body.sadadMerchantId !== undefined ? body.sadadMerchantId || null : existing?.sadadMerchantId || null,
        sadadSecretEnc:
          body.sadadSecret && body.sadadSecret.length > 0
            ? encryptGatewaySecret(body.sadadSecret)
            : body.sadadSecret === ''
              ? null
              : existing?.sadadSecretEnc || null,
        sadadCheckoutUrl:
          body.sadadCheckoutUrl !== undefined ? body.sadadCheckoutUrl || null : existing?.sadadCheckoutUrl || null,
        posProvider: body.posProvider || (existing?.posProvider as any) || 'generic',
        posWebhookSecretEnc: nextPosSecretEnc,
        updatedAt: new Date(),
      };

      await db
        .insert(branchPaymentConfigs)
        .values(values)
        .onConflictDoUpdate({ target: branchPaymentConfigs.restaurantId, set: values });

      const resolvedPosPlain = generatedPosSecretPlain || decryptGatewaySecret(values.posWebhookSecretEnc);
      res.json({
        gatewayEnvironment: values.gatewayEnvironment,
        skipcashKeyMasked: maskGatewayValue(values.skipcashKeyId),
        hasSkipcashSecret: Boolean(values.skipcashSecretEnc),
        skipcashCheckoutUrl: values.skipcashCheckoutUrl || '',
        sadadMerchantMasked: maskGatewayValue(values.sadadMerchantId),
        hasSadadSecret: Boolean(values.sadadSecretEnc),
        sadadCheckoutUrl: values.sadadCheckoutUrl || '',
        posProvider: values.posProvider,
        hasPosWebhookSecret: Boolean(values.posWebhookSecretEnc),
        posWebhookSecretMasked: maskGatewayValue(resolvedPosPlain),
        generatedPosSecretPlain,
        updatedAt: values.updatedAt,
      });
    } catch (e) {
      next(e);
    }
  });

  // Helper endpoint for deterministic webhook signature generation only when explicitly opted in during tests
  if (process.env.NODE_ENV !== 'production' && process.env.ENABLE_TEST_WEBHOOK_SIGNER === 'true') {
    app.post('/api/public/dev-webhook-sign', (req, res) => {
      const { provider, payload } = z
        .object({ provider: z.enum(['skipcash', 'sadad']), payload: z.string() })
        .parse(req.body);
      res.json({ signature: signGatewayPayload(provider, payload) });
    });
  }
}
