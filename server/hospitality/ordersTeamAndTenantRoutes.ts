import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { publishRealtimeEvent } from '../realtimeHub';
import { withTenantRlsTransaction } from '../rlsContext';
import {
  decryptGatewaySecret,
  encryptGatewaySecret,
  generatePosWebhookSecret,
  maskGatewayValue,
  signGatewayPayload,
} from '../payments/gateways';
import { customizationTotal } from '@shared/menuCustomization';
import {
  branchPaymentConfigs,
  guestOrders,
  pagerTickets,
  type OrderLineItem,
} from '@shared/schema';
import { computeOrderTotalsWithVenueFees, resolveVenueConfig } from '@shared/venueConfig';
import { resolveAndRedeemPromoInTx } from './menuCsvAndPromoRoutes';
import { branchLocalDate, nextDailyPagerCode } from './helpers';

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

          const { seq, code } = await nextDailyPagerCode(tx as any, cafe.id, ticketDate, cfg.pagerTicketPrefix);
          const orderNumber = `${cfg.posOrderPrefix}-${ticketDate.slice(5).replace('-', '')}-${String(seq).padStart(3, '0')}`;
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
      const { paymentStatus } = z
        .object({ paymentStatus: z.enum(['paid', 'pay_at_venue', 'refunded', 'failed']) })
        .strict()
        .parse(req.body);

      const [updated] = await db
        .update(guestOrders)
        .set({
          paymentStatus,
          ...(paymentStatus === 'paid' ? { paidAt: new Date() } : {}),
        })
        .where(and(eq(guestOrders.id, orderId), eq(guestOrders.restaurantId, cafe.id)))
        .returning();
      if (!updated) return res.status(404).json({ message: 'Order not found in this branch' });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'order.paid',
        branchId: cafe.id,
        data: { order: updated },
      });

      res.json({ order: updated });
    } catch (e) {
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
        })
        .strict()
        .parse(req.body);

      const updated = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(guestOrders)
          .where(and(eq(guestOrders.id, orderId), eq(guestOrders.restaurantId, cafe.id)))
          .for('update');
        if (!existing) {
          throw Object.assign(new Error('Order not found in this branch'), { status: 404 });
        }
        if (existing.paymentStatus !== 'paid' && existing.paymentStatus !== 'refunded') {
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
        return row;
      });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'order.paid',
        branchId: cafe.id,
        data: { order: updated },
      });

      res.json({ order: updated });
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
      const body = z
        .object({
          gatewayEnvironment: z.enum(['sandbox', 'live']).optional(),
          skipcashKeyId: z.string().trim().max(160).optional().nullable(),
          skipcashSecret: z.string().trim().max(240).optional().nullable(),
          skipcashCheckoutUrl: z.string().trim().url().max(400).or(z.literal('')).optional().nullable(),
          sadadMerchantId: z.string().trim().max(160).optional().nullable(),
          sadadSecret: z.string().trim().max(240).optional().nullable(),
          sadadCheckoutUrl: z.string().trim().url().max(400).or(z.literal('')).optional().nullable(),
          posProvider: z.enum(['generic', 'foodics', 'square', 'odoo']).optional(),
          posWebhookSecret: z.string().trim().max(240).optional().nullable(),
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

  // Helper endpoint for deterministic webhook signature generation in verified tests
  if (process.env.NODE_ENV !== 'production') {
    app.post('/api/public/dev-webhook-sign', (req, res) => {
      const { provider, payload } = z
        .object({ provider: z.enum(['skipcash', 'sadad']), payload: z.string() })
        .parse(req.body);
      res.json({ signature: signGatewayPayload(provider, payload) });
    });
  }
}
