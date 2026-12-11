import type { Express } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated, isSuperAdmin } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { rateLimit } from '../httpSecurity';
import { publishRealtimeEvent, type RealtimeChannelScope } from '../realtimeHub';
import { workerRequests } from '../workerContext';
import { verifyPosWebhookAuth } from '../payments/gateways';
import {
  aggregatorLinks,
  diningTables,
  diningZones,
  guestOrders,
  pagerTickets,
  restaurants,
  saasInvoices,
  serviceBays,
  smartTags,
  tenants,
  users,
  type OrderLineItem,
  type Restaurant,
} from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';
import { branchLocalDate, isVenuePubliclyActive, loadBranchGatewaySecrets, nextDailyOrderNumber, nextDailyPagerCode, toPublicCafe } from './helpers';

const finiteNonNegativeMoneySchema = z
  .union([z.number(), z.string()])
  .transform(v => Number(v))
  .refine(n => Number.isFinite(n) && n >= 0 && n <= 9_999_999.99, 'Enter a valid non-negative amount');

function assertFiniteCents(raw: unknown, field: string, multiplyBy100 = true): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 9_999_999.99) {
    throw Object.assign(new Error(`Invalid numeric value for ${field}.`), { status: 400 });
  }
  return multiplyBy100 ? Math.round(num * 100) : Math.round(num);
}

function isBlockedPrivateDomain(domain: string): boolean {
  const lower = domain.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.lan') ||
    lower.endsWith('.home') ||
    lower.endsWith('.arpa') ||
    lower.endsWith('.workers.dev') ||
    lower.endsWith('.supabase.co') ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower) ||
    lower.includes(':')
  ) {
    return true;
  }
  return false;
}

export const SAAS_PLAN_DEFAULTS: Record<
  'starter' | 'growth' | 'scale',
  { label: string; monthlyRateQar: string; defaultMaxBranches: number }
> = {
  starter: { label: 'Starter Venue', monthlyRateQar: '299.00', defaultMaxBranches: 1 },
  growth: { label: 'Growth Multi-Channel', monthlyRateQar: '599.00', defaultMaxBranches: 3 },
  scale: { label: 'Scale Enterprise', monthlyRateQar: '1199.00', defaultMaxBranches: 10 },
};

export async function buildPublicVenueBundle(restaurant: Restaurant) {
  const id = restaurant.id;
  const publicCafe = toPublicCafe(restaurant);
  const [allCats, allItems, allVariants, zones, tables, bays, aggregators] = await Promise.all([
    storage.getCategoriesByRestaurantId(id),
    storage.getMenuItemsByRestaurantId(id),
    storage.getPriceVariantsByRestaurantId(id),
    db.select().from(diningZones).where(eq(diningZones.restaurantId, id)).orderBy(asc(diningZones.order)),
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
      .where(and(eq(diningTables.restaurantId, id), eq(diningTables.isActive, true)))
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
      .where(and(eq(serviceBays.restaurantId, id), eq(serviceBays.isActive, true)))
      .orderBy(asc(serviceBays.order), asc(serviceBays.code)),
    db
      .select()
      .from(aggregatorLinks)
      .where(and(eq(aggregatorLinks.restaurantId, id), eq(aggregatorLinks.isActive, true)))
      .orderBy(asc(aggregatorLinks.order)),
  ]);

  const cats = allCats.filter(c => c.isVisible !== false);
  const visibleCatIds = new Set(cats.map(c => c.id));
  const items = allItems.filter(item => item.isAvailable && visibleCatIds.has(item.categoryId));
  const visibleIds = new Set(items.map(item => item.id));
  const variants = allVariants.filter(v => visibleIds.has(v.menuItemId));

  return {
    restaurant: publicCafe,
    menu: {
      restaurant: publicCafe,
      categories: cats,
      items,
      variants,
    },
    hospitality: {
      restaurant: publicCafe,
      zones,
      tables,
      bays,
      aggregators,
    },
  };
}

interface NormalizedPosPayload {
  invoiceNumber: string;
  customerName: string;
  customerPhone: string | null;
  channel: 'dine_in' | 'counter_pickup' | 'curbside' | 'drive_thru';
  tableCode: string | null;
  coasterTagCode: string | null;
  notes: string | null;
  estimatedPrepMins: number | null;
  lineItems: OrderLineItem[];
  subtotal: string;
  total: string;
}

function sanitizeChannel(raw?: unknown): 'dine_in' | 'counter_pickup' | 'curbside' | 'drive_thru' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'dine_in' || s === 'dine-in' || s === '1' || s === 'table') return 'dine_in';
  if (s === 'curbside' || s === 'car' || s === '3') return 'curbside';
  if (s === 'drive_thru' || s === 'drive-thru' || s === 'drivethru' || s === '4') return 'drive_thru';
  return 'counter_pickup';
}

export function normalizeInboundPosPayload(rawBody: any, defaultPrepMins: number): NormalizedPosPayload {
  const squareOrder = rawBody?.data?.object?.order_created?.order || rawBody?.data?.object?.order || rawBody?.order;
  if (squareOrder && Array.isArray(squareOrder.line_items)) {
    const ref = String(squareOrder.reference_id || squareOrder.ticket_name || squareOrder.id || '').trim();
    if (!ref) {
      throw Object.assign(new Error('Square POS payload missing order reference_id or id.'), { status: 400 });
    }
    let sumCents = 0;
    const lines: OrderLineItem[] = squareOrder.line_items.slice(0, 60).map((li: any) => {
      const qty = Math.max(1, Math.min(99, Math.round(Number(li.quantity || 1))));
      if (!Number.isFinite(qty) || qty < 1) {
        throw Object.assign(new Error('Invalid Square line item quantity.'), { status: 400 });
      }
      const baseMinor = assertFiniteCents(li.base_price_money?.amount ?? 0, 'base_price_money', false);
      const totalMinor = assertFiniteCents(li.total_money?.amount ?? baseMinor * qty, 'total_money', false);
      const unitCents = qty > 0 ? Math.round(totalMinor / qty) : baseMinor;
      sumCents += totalMinor;
      return {
        menuItemId: randomUUID(),
        name: String(li.name || 'POS Item').trim().slice(0, 120),
        quantity: qty,
        variantId: null,
        variantLabel: li.variation_name ? String(li.variation_name).trim().slice(0, 60) : null,
        modifiers: [],
        unitTotal: (unitCents / 100).toFixed(2),
        lineTotal: (totalMinor / 100).toFixed(2),
        notes: li.note ? String(li.note).trim().slice(0, 240) : undefined,
      };
    });
    if (lines.length === 0) {
      throw Object.assign(new Error('POS webhook must include at least one line item.'), { status: 400 });
    }
    const orderTotalMinor = assertFiniteCents(squareOrder.total_money?.amount ?? sumCents, 'total_money', false);
    return {
      invoiceNumber: ref.slice(0, 40),
      customerName: String(squareOrder.ticket_name || rawBody.customerName || 'Walk-in Guest').trim().slice(0, 120),
      customerPhone: rawBody.customerPhone ? String(rawBody.customerPhone).trim().slice(0, 40) : null,
      channel: sanitizeChannel(rawBody.channel),
      tableCode: rawBody.tableCode ? String(rawBody.tableCode).trim().slice(0, 40) : null,
      coasterTagCode: rawBody.coasterTagCode ? String(rawBody.coasterTagCode).trim().slice(0, 40) : null,
      notes: squareOrder.note ? String(squareOrder.note).trim().slice(0, 400) : null,
      estimatedPrepMins: defaultPrepMins,
      lineItems: lines,
      subtotal: (sumCents / 100).toFixed(2),
      total: (Math.max(0, orderTotalMinor) / 100).toFixed(2),
    };
  }

  // Foodics webhook format (`order.products` or top-level `products` + `reference`)
  const foodicsRoot = rawBody?.order && Array.isArray(rawBody.order.products) ? rawBody.order : rawBody;
  if (Array.isArray(foodicsRoot?.products) && (foodicsRoot.reference || foodicsRoot.number || foodicsRoot.id)) {
    const ref = String(foodicsRoot.reference || foodicsRoot.number || foodicsRoot.id).trim();
    let sumCents = 0;
    const lines: OrderLineItem[] = foodicsRoot.products.slice(0, 60).map((p: any) => {
      const qty = Math.max(1, Math.min(99, Math.round(Number(p.quantity || 1))));
      const unitCents = assertFiniteCents(p.unit_price ?? p.price ?? 0, 'unit_price');
      const lineCents =
        p.total_price !== undefined ? assertFiniteCents(p.total_price, 'total_price') : unitCents * qty;
      sumCents += lineCents;
      return {
        menuItemId: randomUUID(),
        name: String(p.product?.name || p.name || 'POS Item').trim().slice(0, 120),
        quantity: qty,
        variantId: null,
        variantLabel: null,
        modifiers: [],
        unitTotal: (unitCents / 100).toFixed(2),
        lineTotal: (lineCents / 100).toFixed(2),
        notes: p.notes ? String(p.notes).trim().slice(0, 240) : undefined,
      };
    });
    if (lines.length === 0) {
      throw Object.assign(new Error('POS webhook must include at least one product.'), { status: 400 });
    }
    const totalCents =
      foodicsRoot.total_price !== undefined ? assertFiniteCents(foodicsRoot.total_price, 'total_price') : sumCents;
    return {
      invoiceNumber: ref.slice(0, 40),
      customerName: String(foodicsRoot.customer?.name || foodicsRoot.customer_name || 'Counter Guest')
        .trim()
        .slice(0, 120),
      customerPhone: foodicsRoot.customer?.phone ? String(foodicsRoot.customer.phone).trim().slice(0, 40) : null,
      channel: sanitizeChannel(foodicsRoot.type ?? foodicsRoot.channel),
      tableCode: foodicsRoot.table?.name ? String(foodicsRoot.table.name).trim().slice(0, 40) : null,
      coasterTagCode: foodicsRoot.coasterTagCode ? String(foodicsRoot.coasterTagCode).trim().slice(0, 40) : null,
      notes: foodicsRoot.notes ? String(foodicsRoot.notes).trim().slice(0, 400) : null,
      estimatedPrepMins: defaultPrepMins,
      lineItems: lines,
      subtotal: (sumCents / 100).toFixed(2),
      total: (Math.max(0, totalCents) / 100).toFixed(2),
    };
  }

  // Odoo POS format (`pos_reference` + `lines`)
  if (Array.isArray(rawBody?.lines) && (rawBody.pos_reference || rawBody.name)) {
    const ref = String(rawBody.pos_reference || rawBody.name).trim();
    let sumCents = 0;
    const lines: OrderLineItem[] = rawBody.lines.slice(0, 60).map((l: any) => {
      const qty = Math.max(1, Math.min(99, Math.round(Number(l.qty || l.quantity || 1))));
      const unitCents = assertFiniteCents(l.price_unit ?? l.unitPrice ?? 0, 'price_unit');
      const lineCents =
        l.price_subtotal_incl !== undefined ? assertFiniteCents(l.price_subtotal_incl, 'price_subtotal_incl') : unitCents * qty;
      sumCents += lineCents;
      return {
        menuItemId: randomUUID(),
        name: String(l.full_product_name || l.name || 'POS Item').trim().slice(0, 120),
        quantity: qty,
        variantId: null,
        variantLabel: null,
        modifiers: [],
        unitTotal: (unitCents / 100).toFixed(2),
        lineTotal: (lineCents / 100).toFixed(2),
        notes: l.customer_note ? String(l.customer_note).trim().slice(0, 240) : undefined,
      };
    });
    if (lines.length === 0) {
      throw Object.assign(new Error('Odoo POS webhook must include at least one order line.'), { status: 400 });
    }
    const totalCents =
      rawBody.amount_total !== undefined ? assertFiniteCents(rawBody.amount_total, 'amount_total') : sumCents;
    return {
      invoiceNumber: ref.slice(0, 40),
      customerName: String(rawBody.partner_name || rawBody.customerName || 'Walk-in Guest').trim().slice(0, 120),
      customerPhone: rawBody.customerPhone ? String(rawBody.customerPhone).trim().slice(0, 40) : null,
      channel: sanitizeChannel(rawBody.table_number ? 'dine_in' : rawBody.channel),
      tableCode: rawBody.table_number ? String(rawBody.table_number).trim().slice(0, 40) : null,
      coasterTagCode: rawBody.coasterTagCode ? String(rawBody.coasterTagCode).trim().slice(0, 40) : null,
      notes: rawBody.note ? String(rawBody.note).trim().slice(0, 400) : null,
      estimatedPrepMins: defaultPrepMins,
      lineItems: lines,
      subtotal: (sumCents / 100).toFixed(2),
      total: (Math.max(0, totalCents) / 100).toFixed(2),
    };
  }

  // Generic Dingzi POS Webhook schema
  const parsed = z
    .object({
      invoiceNumber: z.string().trim().min(1).max(40),
      customerName: z.string().trim().min(1).max(120).default('Counter Guest'),
      customerPhone: z.string().trim().max(40).optional().nullable(),
      channel: z.enum(['dine_in', 'counter_pickup', 'curbside', 'drive_thru']).optional(),
      tableCode: z.string().trim().max(40).optional().nullable(),
      coasterTagCode: z.string().trim().max(40).optional().nullable(),
      notes: z.string().trim().max(500).optional().nullable(),
      estimatedPrepMins: z.number().int().min(1).max(180).optional().nullable(),
      total: finiteNonNegativeMoneySchema.optional(),
      items: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(120),
            quantity: z.number().int().min(1).max(99).default(1),
            unitPrice: finiteNonNegativeMoneySchema.default(0),
            variantLabel: z.string().trim().max(60).optional().nullable(),
            notes: z.string().trim().max(240).optional(),
          }),
        )
        .min(1, 'Include at least one item in the POS order')
        .max(60),
    })
    .parse(rawBody);

  let sumCents = 0;
  const lines: OrderLineItem[] = parsed.items.map(item => {
    const unitCents = Math.round(item.unitPrice * 100);
    const lineCents = unitCents * item.quantity;
    sumCents += lineCents;
    return {
      menuItemId: randomUUID(),
      name: item.name,
      quantity: item.quantity,
      variantId: null,
      variantLabel: item.variantLabel || null,
      modifiers: [],
      unitTotal: (unitCents / 100).toFixed(2),
      lineTotal: (lineCents / 100).toFixed(2),
      notes: item.notes,
    };
  });

  const explicitTotalCents =
    parsed.total !== undefined ? Math.round(parsed.total * 100) : sumCents;

  return {
    invoiceNumber: parsed.invoiceNumber,
    customerName: parsed.customerName,
    customerPhone: parsed.customerPhone || null,
    channel: parsed.channel || (parsed.tableCode ? 'dine_in' : 'counter_pickup'),
    tableCode: parsed.tableCode || null,
    coasterTagCode: parsed.coasterTagCode || null,
    notes: parsed.notes || null,
    estimatedPrepMins: parsed.estimatedPrepMins || defaultPrepMins,
    lineItems: lines,
    subtotal: (sumCents / 100).toFixed(2),
    total: (explicitTotalCents / 100).toFixed(2),
  };
}

async function syncPosOrderToBranch(
  restaurant: Restaurant,
  normalized: NormalizedPosPayload,
  opts?: { isTest?: boolean },
) {
  const cfg = resolveVenueConfig(restaurant.venueConfig);
  const ticketDate = branchLocalDate(restaurant.timezone);
  const cleanInvoice = normalized.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  const invoiceDigest = createHash('sha256')
    .update(`${ticketDate}:${normalized.invoiceNumber.trim()}`)
    .digest('hex')
    .slice(0, 48);
  const idempotencyKey = `pos:${restaurant.id}:${invoiceDigest}`;

  const synced = await db.transaction(async tx => {
    const [existingOrder] = await tx
      .select()
      .from(guestOrders)
      .where(and(eq(guestOrders.restaurantId, restaurant.id), eq(guestOrders.paymentIdempotencyKey, idempotencyKey)))
      .limit(1);

    if (existingOrder) {
      const [existingPager] = await tx
        .select()
        .from(pagerTickets)
        .where(and(eq(pagerTickets.orderId, existingOrder.id), eq(pagerTickets.restaurantId, restaurant.id)))
        .limit(1);
      return {
        order: existingOrder,
        pager: existingPager || null,
        boundCoasterToken: null as string | null,
        idempotentReplay: true,
      };
    }

    const { seq: orderSeq } = await nextDailyOrderNumber(tx as any, restaurant.id, ticketDate);
    const { seq, code } = await nextDailyPagerCode(tx as any, restaurant.id, ticketDate, cfg.pagerTicketPrefix);
    const shortInvoice = cleanInvoice.slice(0, 14);
    const ticketCode = shortInvoice.length >= 2 ? shortInvoice : code;
    const candidateOrderNumber = shortInvoice.length >= 2 ? `POS-${shortInvoice}` : `${cfg.posOrderPrefix}-${code}`;
    const [orderNumCollision] = await tx
      .select({ id: guestOrders.id })
      .from(guestOrders)
      .where(and(eq(guestOrders.restaurantId, restaurant.id), eq(guestOrders.orderNumber, candidateOrderNumber)))
      .limit(1);
    const orderNumber = orderNumCollision
      ? `${candidateOrderNumber.slice(0, 22)}-${ticketDate.slice(5).replace('-', '')}${orderSeq}`
      : candidateOrderNumber;

    const insertedOrders = await tx
      .insert(guestOrders)
      .values({
        restaurantId: restaurant.id,
        orderNumber,
        channel: normalized.channel,
        orderingMode: restaurant.orderingMode,
        paymentStatus: 'paid',
        paymentProvider: 'external_pos',
        paymentReference: normalized.invoiceNumber,
        paymentIdempotencyKey: idempotencyKey,
        customerName: normalized.customerName,
        customerPhone: normalized.customerPhone,
        tableCode: normalized.tableCode,
        notes: normalized.notes,
        currency: restaurant.currency,
        subtotal: normalized.subtotal,
        total: normalized.total,
        isTest: Boolean(opts?.isTest),
        lineItems: normalized.lineItems,
        paidAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();

    const order = insertedOrders[0];
    if (!order) {
      // Concurrent webhook replay hit the unique constraint; return the winning row cleanly.
      const [winner] = await tx
        .select()
        .from(guestOrders)
        .where(and(eq(guestOrders.restaurantId, restaurant.id), eq(guestOrders.paymentIdempotencyKey, idempotencyKey)))
        .limit(1);
      const [winnerPager] = winner
        ? await tx.select().from(pagerTickets).where(eq(pagerTickets.orderId, winner.id)).limit(1)
        : [];
      return {
        order: winner!,
        pager: winnerPager || null,
        boundCoasterToken: null as string | null,
        idempotentReplay: true,
      };
    }

    const [pager] = await tx
      .insert(pagerTickets)
      .values({
        restaurantId: restaurant.id,
        orderId: order.id,
        ticketCode,
        ticketDate,
        dailySeq: seq,
        source: 'pos_invoice',
        status: 'waiting',
        customerName: normalized.customerName,
        notes: normalized.notes,
        estimatedPrepMins: normalized.estimatedPrepMins || cfg.defaultPrepMins,
      })
      .returning();

    let boundCoasterToken: string | null = null;
    if (normalized.coasterTagCode) {
      const targetCode = normalized.coasterTagCode.trim().toUpperCase();
      const [coaster] = await tx
        .select()
        .from(smartTags)
        .where(
          and(
            eq(smartTags.restaurantId, restaurant.id),
            eq(smartTags.targetType, 'reusable_pager'),
            eq(smartTags.isActive, true),
            sql`upper(${smartTags.tagCode}) = ${targetCode}`,
          ),
        )
        .for('update')
        .limit(1);
      if (coaster) {
        let coasterBusy = false;
        if (coaster.activeTicketId) {
          const [boundTicket] = await tx
            .select({ status: pagerTickets.status })
            .from(pagerTickets)
            .where(eq(pagerTickets.id, coaster.activeTicketId));
          if (boundTicket && ['waiting', 'preparing', 'ready'].includes(boundTicket.status)) {
            coasterBusy = true;
          }
        }
        if (!coasterBusy) {
          await tx
            .update(smartTags)
            .set({ activeTicketId: pager.id, lastScannedAt: new Date() })
            .where(eq(smartTags.id, coaster.id));
          await tx
            .update(pagerTickets)
            .set({ lastCoasterId: coaster.id })
            .where(eq(pagerTickets.id, pager.id));
          boundCoasterToken = coaster.token;
        }
      }
    }

    return { order, pager, boundCoasterToken, idempotentReplay: false };
  });

  if (!synced.idempotentReplay && synced.pager) {
    const scopes: RealtimeChannelScope[] = [
      `branch:${restaurant.id}`,
      `pager:${synced.pager.trackingToken}`,
    ];
    if (synced.boundCoasterToken) {
      scopes.push(`coaster:${synced.boundCoasterToken}`);
    }
    publishRealtimeEvent(scopes, {
      type: 'order.created',
      branchId: restaurant.id,
      data: { order: synced.order, pager: synced.pager },
    });
  }

  return synced;
}

function cleanCustomDomainInput(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
}

export function mountPosDomainsAndSaasRoutes(app: Express) {
  // ===== 1. INBOUND POS AUTO-SYNC WEBHOOK (FOODICS / SQUARE / ODOO / GENERIC) =====
  app.post(
    '/api/webhooks/pos/:restaurantId',
    rateLimit(180, 60 * 1000, req => `${req.ip || 'pos'}:${req.params.restaurantId}`),
    async (req: any, res, next) => {
      try {
        const restaurantId = z.string().uuid().parse(req.params.restaurantId);
        const restaurant = await storage.getRestaurantById(restaurantId);
        if (!restaurant || restaurant.status !== 'active') {
          return res.status(404).json({ message: 'Target branch not found or inactive.' });
        }
        if (restaurant.tenantId) {
          const [tenant] = await db
            .select({ status: tenants.status, subscriptionStatus: tenants.subscriptionStatus })
            .from(tenants)
            .where(eq(tenants.id, restaurant.tenantId));
          if (tenant && (tenant.status === 'suspended' || tenant.subscriptionStatus === 'cancelled')) {
            return res.status(403).json({ message: 'Target venue subscription is inactive.' });
          }
        }

        const secrets = await loadBranchGatewaySecrets(restaurant.id);
        const rawPayload = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
        const notificationUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
        const verified = verifyPosWebhookAuth(
          rawPayload,
          {
            signature:
              req.get('x-dingzi-signature') ||
              req.get('x-hub-signature-256') ||
              req.get('x-foodics-signature'),
            squareSignature: req.get('x-square-hmacsha256-signature'),
            notificationUrl,
            authorization: req.get('authorization'),
            posSecretHeader: req.get('x-pos-secret'),
          },
          secrets?.posWebhookSecret,
        );

        if (!verified) {
          return res.status(401).json({
            message: 'Invalid or missing POS webhook signature. Verify your branch POS Webhook Secret.',
          });
        }

        const cfg = resolveVenueConfig(restaurant.venueConfig);
        const normalized = normalizeInboundPosPayload(req.body, cfg.defaultPrepMins);
        const synced = await syncPosOrderToBranch(restaurant, normalized);

        res.status(synced.idempotentReplay ? 200 : 201).json({
          order: synced.order,
          pager: synced.pager,
          idempotentReplay: synced.idempotentReplay,
          pagerPath: synced.pager ? `/pager/${synced.pager.trackingToken}` : null,
        });
      } catch (e: any) {
        if (e?.status) return res.status(e.status).json({ message: e.message });
        next(e);
      }
    },
  );

  // Staff 1-Tap Test POS Webhook -> KDS + Silent Kitchen Printer
  app.post('/api/hospitality/pos/test-webhook', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const sampleItems = await storage.getMenuItemsByRestaurantId(cafe.id);
      const picked = sampleItems.filter(i => i.isAvailable).slice(0, 2);
      const suffix = randomBytes(2).toString('hex').toUpperCase();
      const invoiceNumber = `TEST-${suffix}`;
      const cfg = resolveVenueConfig(cafe.venueConfig);

      const testBody = {
        invoiceNumber,
        customerName: 'POS Sync Test Guest',
        channel: 'counter_pickup' as const,
        notes: 'Automated POS Bridge test ticket — verify KDS & Silent Kitchen Printer',
        items:
          picked.length > 0
            ? picked.map((item, idx) => ({
                name: item.name,
                quantity: idx === 0 ? 2 : 1,
                unitPrice: Number(item.price || 18),
              }))
            : [
                { name: 'Spanish Latte (Iced)', quantity: 2, unitPrice: 24 },
                { name: 'Cardamom Croissant', quantity: 1, unitPrice: 18 },
              ],
      };

      const normalized = normalizeInboundPosPayload(testBody, cfg.defaultPrepMins);
      const synced = await syncPosOrderToBranch(cafe, normalized, { isTest: true });
      res.status(201).json({
        order: synced.order,
        pager: synced.pager,
        pagerPath: synced.pager ? `/pager/${synced.pager.trackingToken}` : null,
      });
    } catch (e) {
      next(e);
    }
  });

  // ===== 2. CUSTOM VENUE DOMAINS (PUBLIC RESOLUTION + STAFF DNS/SSL CHECK) =====
  app.get('/api/public/venue-by-domain', async (req, res, next) => {
    try {
      const rawDomain = typeof req.query.domain === 'string' ? req.query.domain : '';
      const domain = cleanCustomDomainInput(rawDomain);
      if (!domain || domain.length < 4 || domain.length > 160 || !domain.includes('.')) {
        return res.status(400).json({ message: 'Valid domain parameter required.' });
      }

      const [restaurant] = await db
        .select()
        .from(restaurants)
        .where(
          and(
            sql`lower(btrim(${restaurants.customDomain})) = ${domain}`,
            eq(restaurants.status, 'active'),
            eq(restaurants.hidden, false),
          ),
        )
        .limit(1);

      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'No active venue mapped to this custom domain.' });
      }

      if (req.query.bundle === '1') {
        return res.json(await buildPublicVenueBundle(restaurant));
      }

      res.json({ restaurant: toPublicCafe(restaurant) });
    } catch (e) {
      next(e);
    }
  });

  app.get(
    '/api/hospitality/domain-check',
    isAuthenticated,
    rateLimit(20, 60 * 1000, (req: any) => String(req.user?.id || req.ip || 'domain')),
    async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const candidateRaw =
        typeof req.query.domain === 'string' && req.query.domain.trim()
          ? req.query.domain
          : cafe.customDomain || '';
      const domain = cleanCustomDomainInput(candidateRaw);
      const workerEnv = workerRequests.getStore()?.env;
      const cfCustomTarget =
        (workerEnv?.CF_CUSTOM_DOMAIN_TARGET || process.env.CF_CUSTOM_DOMAIN_TARGET || '').trim();
      const cfApiToken = (workerEnv?.CF_API_TOKEN || process.env.CF_API_TOKEN || '').trim();
      const cfZoneId = (workerEnv?.CF_ZONE_ID || process.env.CF_ZONE_ID || '').trim();
      const platformRootConfigured = Boolean(cfCustomTarget && !/\.workers\.dev$/i.test(cfCustomTarget));
      const resolvedCnameTarget = platformRootConfigured
        ? cfCustomTarget
        : 'dingzi-menu.amaanmalik12.workers.dev';
      const domainSetupWarning = platformRootConfigured
        ? null
        : 'Platform currently runs on *.workers.dev. Attach a custom root domain with Cloudflare for SaaS (CF_CUSTOM_DOMAIN_TARGET, CF_API_TOKEN, CF_ZONE_ID) before pointing café CNAME records, since Cloudflare blocks external CNAMEs to *.workers.dev (Error 1014).';

      if (!domain) {
        return res.json({
          domain: null,
          available: true,
          savedOnBranch: false,
          liveHttpsReachable: false,
          platformRootConfigured,
          warning: domainSetupWarning,
          cnameTarget: resolvedCnameTarget,
        });
      }
      if (isBlockedPrivateDomain(domain)) {
        return res.status(400).json({ message: 'Enter a public custom domain (private or platform hosts are not allowed).' });
      }

      const [conflict] = await db
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(
          and(
            sql`lower(btrim(${restaurants.customDomain})) = ${domain}`,
            ne(restaurants.id, cafe.id),
          ),
        )
        .limit(1);

      let cloudflareSslStatus: string | null = null;
      if (!conflict && platformRootConfigured && cfApiToken && cfZoneId && (cafe.customDomain || '').trim().toLowerCase() === domain) {
        try {
          const cfRes = await fetch(
            `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(cfZoneId)}/custom_hostnames`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${cfApiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                hostname: domain,
                ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
              }),
              signal: AbortSignal.timeout(5_000),
            },
          );
          const cfJson: any = await cfRes.json().catch(() => null);
          cloudflareSslStatus = cfJson?.result?.ssl?.status || (cfRes.status === 409 ? 'already_registered' : null);
        } catch {
          cloudflareSslStatus = null;
        }
      }

      let liveHttpsReachable = false;
      if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(domain)) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);
        try {
          const probe = await fetch(`https://${domain}/api/health`, {
            method: 'GET',
            redirect: 'manual',
            signal: ctrl.signal,
          });
          liveHttpsReachable = probe.status >= 200 && probe.status < 500;
          await probe.body?.cancel().catch(() => {});
        } catch {
          liveHttpsReachable = false;
        } finally {
          clearTimeout(timer);
        }
      }

      res.json({
        domain,
        available: !conflict,
        savedOnBranch: (cafe.customDomain || '').trim().toLowerCase() === domain,
        liveHttpsReachable,
        platformRootConfigured,
        cloudflareSslStatus,
        warning: domainSetupWarning,
        cnameTarget: resolvedCnameTarget,
      });
    } catch (e) {
      next(e);
    }
    },
  );

  // ===== 3. SAAS SUBSCRIPTION BILLING & TAX INVOICES (SUPER-ADMIN + TENANT OWNER) =====
  app.get('/api/super-admin/saas-billing', isSuperAdmin, async (_req, res, next) => {
    try {
      const [allTenants, allBranches, allOwners, invoices] = await Promise.all([
        db.select().from(tenants).orderBy(asc(tenants.name)),
        db.select({ id: restaurants.id, tenantId: restaurants.tenantId, name: restaurants.name }).from(restaurants),
        db.select({ id: users.id, email: users.email, firstName: users.firstName, lastName: users.lastName }).from(users),
        db.select().from(saasInvoices).orderBy(desc(saasInvoices.createdAt)).limit(250),
      ]);

      const ownerMap = new Map(allOwners.map(u => [u.id, u]));
      const branchesByTenant = new Map<string, number>();
      for (const b of allBranches) {
        if (b.tenantId) {
          branchesByTenant.set(b.tenantId, (branchesByTenant.get(b.tenantId) || 0) + 1);
        }
      }

      let mrrCents = 0;
      const countsByStatus: Record<string, number> = { active: 0, trial: 0, past_due: 0, cancelled: 0 };
      const enrichedTenants = allTenants.map(t => {
        const subStatus = t.subscriptionStatus || 'active';
        countsByStatus[subStatus] = (countsByStatus[subStatus] || 0) + 1;
        if (subStatus === 'active' || subStatus === 'past_due') {
          mrrCents += Math.round(Number(t.monthlyRateQar || 0) * 100);
        }
        const owner = t.ownerUserId ? ownerMap.get(t.ownerUserId) : undefined;
        return {
          ...t,
          branchCount: branchesByTenant.get(t.id) || 0,
          ownerEmail: owner?.email || null,
          ownerName: owner ? [owner.firstName, owner.lastName].filter(Boolean).join(' ') || owner.email : null,
        };
      });

      const tenantNameMap = new Map(allTenants.map(t => [t.id, t.name]));
      let paidRevenueCents = 0;
      let openReceivablesCents = 0;
      const enrichedInvoices = invoices.map(inv => {
        const cents = Math.round(Number(inv.amount || 0) * 100);
        if (inv.status === 'paid') paidRevenueCents += cents;
        if (inv.status === 'open') openReceivablesCents += cents;
        return {
          ...inv,
          tenantName: tenantNameMap.get(inv.tenantId) || 'Organization',
        };
      });

      res.json({
        kpis: {
          mrrQar: (mrrCents / 100).toFixed(2),
          arrQar: ((mrrCents * 12) / 100).toFixed(2),
          paidRevenueQar: (paidRevenueCents / 100).toFixed(2),
          openReceivablesQar: (openReceivablesCents / 100).toFixed(2),
          countsByStatus,
        },
        planDefaults: SAAS_PLAN_DEFAULTS,
        tenants: enrichedTenants,
        invoices: enrichedInvoices,
      });
    } catch (e) {
      next(e);
    }
  });

  app.patch('/api/super-admin/tenants/:id/billing', isSuperAdmin, async (req, res, next) => {
    try {
      const tenantId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          planTier: z.enum(['starter', 'growth', 'scale']).optional(),
          billingCycle: z.enum(['monthly', 'annual']).optional(),
          monthlyRateQar: finiteNonNegativeMoneySchema.optional(),
          maxBranches: z.number().int().min(1).max(200).optional(),
          subscriptionStatus: z.enum(['trial', 'active', 'past_due', 'cancelled']).optional(),
          trialEndsAt: z.string().datetime().optional().nullable(),
          nextBillingAt: z.string().datetime().optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const [existing] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
      if (!existing) return res.status(404).json({ message: 'Tenant organization not found' });

      const nextTier = (body.planTier || existing.planTier || 'growth') as 'starter' | 'growth' | 'scale';
      const tierDefaults = SAAS_PLAN_DEFAULTS[nextTier];
      const nextRate =
        body.monthlyRateQar !== undefined
          ? Math.max(0, Number(body.monthlyRateQar)).toFixed(2)
          : body.planTier && body.planTier !== existing.planTier
            ? tierDefaults.monthlyRateQar
            : existing.monthlyRateQar;
      const nextQuota =
        body.maxBranches !== undefined
          ? body.maxBranches
          : body.planTier && body.planTier !== existing.planTier
            ? Math.max(existing.maxBranches, tierDefaults.defaultMaxBranches)
            : existing.maxBranches;

      const [updated] = await db
        .update(tenants)
        .set({
          planTier: nextTier,
          billingCycle: body.billingCycle || existing.billingCycle || 'monthly',
          monthlyRateQar: nextRate,
          maxBranches: nextQuota,
          subscriptionStatus: body.subscriptionStatus || existing.subscriptionStatus || 'active',
          trialEndsAt:
            body.trialEndsAt !== undefined
              ? body.trialEndsAt
                ? new Date(body.trialEndsAt)
                : null
              : existing.trialEndsAt,
          nextBillingAt:
            body.nextBillingAt !== undefined
              ? body.nextBillingAt
                ? new Date(body.nextBillingAt)
                : null
              : existing.nextBillingAt,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, tenantId))
        .returning();

      res.json({ tenant: updated });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/super-admin/tenants/:id/invoices', isSuperAdmin, async (req, res, next) => {
    try {
      const tenantId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          amount: finiteNonNegativeMoneySchema.optional(),
          status: z.enum(['open', 'paid']).default('open'),
          paymentMethod: z.string().trim().max(40).optional().nullable(),
          notes: z.string().trim().max(400).optional().nullable(),
        })
        .strict()
        .parse(req.body || {});

      const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
      if (!tenant) return res.status(404).json({ message: 'Tenant organization not found' });

      const now = new Date();
      const cycle = tenant.billingCycle === 'annual' ? 'annual' : 'monthly';
      const periodStart = now;
      const periodEnd = new Date(now);
      if (cycle === 'annual') {
        periodEnd.setFullYear(periodEnd.getFullYear() + 1);
      } else {
        periodEnd.setMonth(periodEnd.getMonth() + 1);
      }
      const dueAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      const defaultAmount =
        cycle === 'annual'
          ? (Number(tenant.monthlyRateQar || 599) * 10).toFixed(2)
          : Number(tenant.monthlyRateQar || 599).toFixed(2);
      const finalAmount =
        body.amount !== undefined
          ? body.amount.toFixed(2)
          : defaultAmount;

      const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const invoiceNumber = `INV-${ym}-${randomBytes(4).toString('hex').toUpperCase()}`;

      const [invoice] = await db
        .insert(saasInvoices)
        .values({
          tenantId: tenant.id,
          invoiceNumber,
          planTier: tenant.planTier || 'growth',
          billingCycle: cycle,
          amount: finalAmount,
          currency: 'QAR',
          status: body.status,
          periodStart,
          periodEnd,
          dueAt,
          paidAt: body.status === 'paid' ? now : null,
          notes: body.notes || null,
        })
        .returning();

      if (body.status === 'paid') {
        await db
          .update(tenants)
          .set({ subscriptionStatus: 'active', nextBillingAt: periodEnd, updatedAt: now })
          .where(eq(tenants.id, tenant.id));
      }

      res.status(201).json({ invoice });
    } catch (e) {
      next(e);
    }
  });

  app.patch('/api/super-admin/saas-invoices/:id', isSuperAdmin, async (req, res, next) => {
    try {
      const invoiceId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          status: z.enum(['open', 'paid', 'void']),
          paymentMethod: z.string().trim().max(40).optional().nullable(),
          notes: z.string().trim().max(400).optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const [existing] = await db.select().from(saasInvoices).where(eq(saasInvoices.id, invoiceId));
      if (!existing) return res.status(404).json({ message: 'Invoice not found' });
      if (existing.status === 'paid' && body.status !== 'paid') {
        return res.status(409).json({ message: 'Paid invoices cannot be voided or reopened directly. Issue a credit adjustment instead.' });
      }
      if (existing.status === 'void' && body.status !== 'void') {
        return res.status(409).json({ message: 'Voided invoices cannot be reactivated. Issue a new invoice instead.' });
      }

      const now = new Date();
      const [updated] = await db
        .update(saasInvoices)
        .set({
          status: body.status,
          paidAt: body.status === 'paid' ? existing.paidAt || now : null,
          notes: body.notes !== undefined ? body.notes : existing.notes,
        })
        .where(eq(saasInvoices.id, invoiceId))
        .returning();

      if (body.status === 'paid') {
        await db
          .update(tenants)
          .set({
            subscriptionStatus: 'active',
            nextBillingAt: existing.periodEnd,
            updatedAt: now,
          })
          .where(eq(tenants.id, existing.tenantId));
      }

      res.json({ invoice: updated });
    } catch (e) {
      next(e);
    }
  });

  // Tenant Owner / Branch Manager read-only view of their own SaaS Subscription & Invoices
  app.get('/api/hospitality/saas-billing', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      const tenantId = req.tenantContext?.id || cafe?.tenantId || req.user?.tenantId || null;
      if (!tenantId) {
        return res.json({ tenant: null, branchCount: cafe ? 1 : 0, invoices: [], planDefaults: SAAS_PLAN_DEFAULTS });
      }

      const [[tenant], branchRows, invoices] = await Promise.all([
        db.select().from(tenants).where(eq(tenants.id, tenantId)),
        db.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.tenantId, tenantId)),
        db
          .select()
          .from(saasInvoices)
          .where(eq(saasInvoices.tenantId, tenantId))
          .orderBy(desc(saasInvoices.createdAt))
          .limit(50),
      ]);

      res.json({
        tenant: tenant || null,
        branchCount: branchRows.length,
        invoices,
        planDefaults: SAAS_PLAN_DEFAULTS,
      });
    } catch (e) {
      next(e);
    }
  });
}
