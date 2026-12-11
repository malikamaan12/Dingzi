import type { Express } from 'express';
import { and, asc, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { rateLimit } from '../httpSecurity';
import { publishRealtimeEvent } from '../realtimeHub';
import { deferRequestTask } from '../workerContext';
import { dispatchPushAlertToScopes } from '../pushService';
import {
  diningTables,
  guestOrders,
  pagerTickets,
  tableServiceRequests,
  tableServiceRequestTypes,
  type OrderLineItem,
  type Restaurant,
} from '@shared/schema';
import { computeOrderTotalsWithVenueFees, resolveVenueConfig } from '@shared/venueConfig';
import { branchLocalDate, branchLocalDayBounds, isVenuePubliclyActive, toPublicCafe, toPublicOrderSummary } from './helpers';
import { encodeTenderReference, extractOrderTenderBreakdown, type ZReportPayload } from './tenderAccounting';

export async function computeBranchZReport(cafe: Restaurant, targetDate: string): Promise<ZReportPayload> {
  const { startUtc, endUtc } = branchLocalDayBounds(targetDate, cafe.timezone);

  const [dayOrders, dayTickets] = await Promise.all([
    db
      .select()
      .from(guestOrders)
      .where(
        and(
          eq(guestOrders.restaurantId, cafe.id),
          eq(guestOrders.isTest, false),
          or(
            and(gte(guestOrders.createdAt, startUtc), lt(guestOrders.createdAt, endUtc)),
            and(gte(guestOrders.paidAt, startUtc), lt(guestOrders.paidAt, endUtc)),
            and(gte(guestOrders.refundedAt, startUtc), lt(guestOrders.refundedAt, endUtc)),
          ),
        ),
      ),
    db
      .select()
      .from(pagerTickets)
      .where(and(eq(pagerTickets.restaurantId, cafe.id), eq(pagerTickets.ticketDate, targetDate))),
  ]);

  const inWindow = (dt?: Date | string | null) => {
    if (!dt) return false;
    const ms = new Date(dt).getTime();
    return ms >= startUtc.getTime() && ms < endUtc.getTime();
  };

  const createdToday = dayOrders.filter(o => inWindow(o.createdAt));
  const paidOrders = dayOrders.filter(
    o => o.paymentStatus === 'paid' && (inWindow(o.paidAt) || (!o.paidAt && inWindow(o.createdAt))),
  );
  const unpaidOrders = createdToday.filter(o => o.paymentStatus === 'pay_at_venue');
  const refundedOrders = dayOrders.filter(
    o =>
      (o.paymentStatus === 'refunded' || Number(o.refundedAmount || 0) > 0) &&
      (inWindow(o.refundedAt) || (!o.refundedAt && inWindow(o.createdAt))),
  );

  const cfg = resolveVenueConfig(cafe.venueConfig);
  let netSubtotalCents = 0;
  let taxCollectedCents = 0;
  let serviceCollectedCents = 0;
  let grossPaidCents = 0;
  let discountTotalCents = 0;
  let tipsTotalCents = 0;
  const byTenderCents: Record<string, { count: number; cents: number }> = {};

  for (const o of paidOrders) {
    const orderTotalCents = Math.round(Number(o.total || 0) * 100);
    const partialRefundCents = Math.min(orderTotalCents, Math.round(Number(o.refundedAmount || 0) * 100));
    const netOrderCents = Math.max(0, orderTotalCents - partialRefundCents);
    const orderDiscountCents = Math.round(Number(o.discountAmount || 0) * 100);
    discountTotalCents += orderDiscountCents;

    const storedTaxCents = Math.round(Number(o.taxAmount || 0) * 100);
    const storedServiceCents = Math.round(Number(o.serviceChargeAmount || 0) * 100);
    let baseTaxCents = storedTaxCents;
    let baseServiceCents = storedServiceCents;
    if (baseTaxCents === 0 && baseServiceCents === 0 && (cfg.taxPercent > 0 || cfg.serviceChargePercent > 0)) {
      const derived = computeOrderTotalsWithVenueFees(
        Math.round(Number(o.subtotal || 0) * 100),
        cfg,
        orderDiscountCents,
      );
      if (Math.abs(Math.round(Number(derived.total) * 100) - orderTotalCents) <= 2) {
        baseTaxCents = Math.round(Number(derived.taxAmount) * 100);
        baseServiceCents = Math.round(Number(derived.serviceChargeAmount) * 100);
      }
    }

    const ratio = orderTotalCents > 0 ? netOrderCents / orderTotalCents : 0;
    const proratedTax = Math.round(baseTaxCents * ratio);
    const proratedService = Math.round(baseServiceCents * ratio);
    const proratedSub = Math.max(0, netOrderCents - proratedTax - proratedService);

    netSubtotalCents += proratedSub;
    taxCollectedCents += proratedTax;
    serviceCollectedCents += proratedService;
    grossPaidCents += netOrderCents;

    const breakdown = extractOrderTenderBreakdown(o);
    tipsTotalCents += breakdown.tipCents;
    for (const alloc of breakdown.allocations) {
      const prev = byTenderCents[alloc.tender] || { count: 0, cents: 0 };
      byTenderCents[alloc.tender] = { count: prev.count + 1, cents: prev.cents + alloc.cents };
    }
  }

  const byTender: Record<string, { count: number; total: string }> = {};
  for (const [k, v] of Object.entries(byTenderCents)) {
    byTender[k] = { count: v.count, total: (v.cents / 100).toFixed(2) };
  }

  const byChannel: Record<string, { count: number; total: string }> = {};
  for (const o of paidOrders) {
    const netOrderTotal = Math.max(0, Number(o.total) - Number(o.refundedAmount || 0));
    const prev = byChannel[o.channel] || { count: 0, total: '0.00' };
    byChannel[o.channel] = {
      count: prev.count + 1,
      total: (Number(prev.total) + netOrderTotal).toFixed(2),
    };
  }

  const prepTickets = dayTickets.filter(t => t.readyAt && t.queuedAt);
  const avgPrepMins = prepTickets.length
    ? Number(
        (
          prepTickets.reduce(
            (s, t) => s + Math.max(0, (new Date(t.readyAt!).getTime() - new Date(t.queuedAt).getTime()) / 60_000),
            0,
          ) / prepTickets.length
        ).toFixed(1),
      )
    : 0;

  return {
    date: targetDate,
    venueName: cafe.name,
    currency: cafe.currency,
    regNumber: cfg.receiptRegNumber || null,
    ordersCount: createdToday.length,
    paidCount: paidOrders.length,
    unpaidCount: unpaidOrders.length,
    refundedCount: refundedOrders.length,
    discountTotal: (discountTotalCents / 100).toFixed(2),
    netSubtotal: (netSubtotalCents / 100).toFixed(2),
    taxLabel: cfg.taxLabel,
    taxPercent: cfg.taxPercent,
    taxCollected: (taxCollectedCents / 100).toFixed(2),
    serviceChargePercent: cfg.serviceChargePercent,
    serviceCollected: (serviceCollectedCents / 100).toFixed(2),
    tipsTotal: (tipsTotalCents / 100).toFixed(2),
    grossPaidTotal: (grossPaidCents / 100).toFixed(2),
    unpaidOpenTotal: unpaidOrders.reduce((s, o) => s + Number(o.total), 0).toFixed(2),
    refundedTotal: refundedOrders
      .reduce(
        (s, o) => s + (Number(o.refundedAmount || 0) > 0 ? Number(o.refundedAmount) : Number(o.total)),
        0,
      )
      .toFixed(2),
    byChannel,
    byTender,
    ticketsTotal: dayTickets.length,
    collectedCount: dayTickets.filter(t => t.status === 'collected').length,
    noShowCount: dayTickets.filter(t => t.status === 'no_show').length,
    avgPrepMins,
  };
}

const REQUEST_LABELS: Record<(typeof tableServiceRequestTypes)[number], string> = {
  call_server: 'Server Requested',
  request_bill: 'Bill / Card Machine Requested',
  water_napkins: 'Water & Napkins Requested',
};

export function mountTableCompanionRoutes(app: Express) {
  // Public Dine-In Running Table Tab & Active Service Requests
  app.get('/api/public/table-session/:restaurantId', async (req, res, next) => {
    try {
      const restaurantId = z.string().uuid().parse(req.params.restaurantId);
      const rawTable = String(req.query.table || '').trim();
      if (!rawTable || rawTable.length > 40 || !/^(?:T-?\d+|[A-Z0-9_-]{1,16})$/i.test(rawTable)) {
        return res.status(400).json({ message: 'Missing or invalid table code' });
      }

      const restaurant = await storage.getRestaurantById(restaurantId);
      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'Venue unavailable' });
      }

      const normalizedTable = rawTable.toUpperCase();
      const since = new Date(Date.now() - 18 * 60 * 60 * 1000);

      const [openOrders, openRequests] = await Promise.all([
        db
          .select()
          .from(guestOrders)
          .where(
            and(
              eq(guestOrders.restaurantId, restaurantId),
              eq(guestOrders.channel, 'dine_in'),
              eq(guestOrders.paymentStatus, 'pay_at_venue'),
              gte(guestOrders.createdAt, since),
              sql`upper(${guestOrders.tableCode}) = ${normalizedTable}`,
            ),
          )
          .orderBy(asc(guestOrders.createdAt)),
        db
          .select()
          .from(tableServiceRequests)
          .where(
            and(
              eq(tableServiceRequests.restaurantId, restaurantId),
              eq(tableServiceRequests.status, 'open'),
              sql`upper(${tableServiceRequests.tableCode}) = ${normalizedTable}`,
            ),
          )
          .orderBy(desc(tableServiceRequests.createdAt)),
      ]);

      const orderIds = openOrders.map(o => o.id);
      const linkedTickets = orderIds.length
        ? await db
            .select()
            .from(pagerTickets)
            .where(and(eq(pagerTickets.restaurantId, restaurantId), inArray(pagerTickets.orderId, orderIds)))
        : [];

      const cfg = resolveVenueConfig(restaurant.venueConfig);
      const combinedLines: OrderLineItem[] = openOrders.flatMap(o =>
        Array.isArray(o.lineItems) ? o.lineItems : [],
      );
      const subtotalCents = openOrders.reduce((sum, o) => sum + Math.round(Number(o.subtotal) * 100), 0);
      const discountCents = openOrders.reduce((sum, o) => sum + Math.round(Number(o.discountAmount || 0) * 100), 0);
      const feeSummary = computeOrderTotalsWithVenueFees(subtotalCents, cfg, discountCents);

      res.json({
        tableCode: normalizedTable,
        restaurant: toPublicCafe(restaurant),
        orders: openOrders.map(toPublicOrderSummary),
        tickets: linkedTickets,
        openRequests,
        tabSummary: {
          roundsCount: openOrders.length,
          itemsCount: combinedLines.reduce((sum, l) => sum + (l.quantity || 0), 0),
          subtotal: feeSummary.subtotal,
          discountAmount: feeSummary.discountAmount,
          taxAmount: feeSummary.taxAmount,
          serviceChargeAmount: feeSummary.serviceChargeAmount,
          total: openOrders.reduce((sum, o) => sum + Number(o.total), 0).toFixed(2),
          currency: restaurant.currency,
          combinedLines,
        },
      });
    } catch (e) {
      next(e);
    }
  });

  // Public 1-Tap Dine-In Table Service Bell (Call Server / Water / Request Bill)
  app.post(
    '/api/public/table-service/:restaurantId',
    rateLimit(15, 5 * 60 * 1000, req => req.ip || 'unknown'),
    async (req, res, next) => {
      try {
        const restaurantId = z.string().uuid().parse(req.params.restaurantId);
        const body = z
          .object({
            tableCode: z.string().trim().min(1).max(40),
            requestType: z.enum(tableServiceRequestTypes),
            note: z.string().trim().max(180).optional().nullable(),
          })
          .strict()
          .parse(req.body);

        const restaurant = await storage.getRestaurantById(restaurantId);
        if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
          return res.status(404).json({ message: 'Venue unavailable' });
        }

        const normalizedTable = body.tableCode.toUpperCase();

        // Optional verification if branch has configured dining tables: normalize against matching tableCode if present
        const branchTables = await db
          .select({ tableCode: diningTables.tableCode })
          .from(diningTables)
          .where(and(eq(diningTables.restaurantId, restaurantId), eq(diningTables.isActive, true)));
        if (branchTables.length > 0) {
          const matched = branchTables.find(t => t.tableCode.toUpperCase() === normalizedTable);
          if (!matched && !/^(?:T-?\d+|[A-Z0-9_-]{1,16})$/i.test(normalizedTable)) {
            return res.status(400).json({ message: 'Invalid table code for this branch' });
          }
        } else if (!/^(?:T-?\d+|[A-Z0-9_-]{1,16})$/i.test(normalizedTable)) {
          return res.status(400).json({ message: 'Invalid table code format' });
        }

        const [existingOpen] = await db
          .select()
          .from(tableServiceRequests)
          .where(
            and(
              eq(tableServiceRequests.restaurantId, restaurantId),
              eq(tableServiceRequests.status, 'open'),
              eq(tableServiceRequests.requestType, body.requestType),
              sql`upper(${tableServiceRequests.tableCode}) = ${normalizedTable}`,
            ),
          )
          .limit(1);

        let savedRequest;
        if (existingOpen) {
          const [updated] = await db
            .update(tableServiceRequests)
            .set({
              createdAt: new Date(),
              note: body.note || existingOpen.note,
            })
            .where(eq(tableServiceRequests.id, existingOpen.id))
            .returning();
          savedRequest = updated;
        } else {
          const [created] = await db
            .insert(tableServiceRequests)
            .values({
              restaurantId,
              tableCode: normalizedTable,
              requestType: body.requestType,
              note: body.note || null,
              status: 'open',
            })
            .returning();
          savedRequest = created;
        }

        publishRealtimeEvent([`branch:${restaurantId}`], {
          type: 'table.service_requested',
          branchId: restaurantId,
          data: { request: savedRequest },
        });

        deferRequestTask(
          dispatchPushAlertToScopes([`staff:${restaurantId}`], {
            title: `${restaurant.name} · Table ${normalizedTable}`,
            body: `${REQUEST_LABELS[body.requestType]}${body.note ? ` — “${body.note}”` : ''}`,
            tag: `table-${normalizedTable}-${body.requestType}`,
            url: '/admin/front-desk',
            urgent: true,
          }),
        );

        res.status(201).json({ request: savedRequest });
      } catch (e) {
        next(e);
      }
    },
  );

  // Staff: Active Table Service Bell Requests
  app.get('/api/hospitality/table-service', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const requests = await db
        .select()
        .from(tableServiceRequests)
        .where(and(eq(tableServiceRequests.restaurantId, cafe.id), eq(tableServiceRequests.status, 'open')))
        .orderBy(asc(tableServiceRequests.createdAt))
        .limit(50);
      res.json({ requests });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/table-service/:id/resolve', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const id = z.string().uuid().parse(req.params.id);
      const [resolved] = await db
        .update(tableServiceRequests)
        .set({ status: 'resolved', resolvedAt: new Date() })
        .where(and(eq(tableServiceRequests.id, id), eq(tableServiceRequests.restaurantId, cafe.id)))
        .returning();
      if (!resolved) return res.status(404).json({ message: 'Service request not found' });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'table.service_resolved',
        branchId: cafe.id,
        data: { request: resolved },
      });

      res.json({ request: resolved });
    } catch (e) {
      next(e);
    }
  });

  // Staff: 1-Click Settle Running Dine-In Table Tab (all open rounds on a table with optimistic total check)
  app.post('/api/hospitality/table-tab/settle', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const body = z
        .object({
          tableCode: z.string().trim().min(1).max(40),
          orderIds: z.array(z.string().uuid()).min(1).max(50).optional(),
          expectedTotal: z.union([z.number(), z.string()]).optional(),
          tenderMethod: z.string().trim().min(1).max(32).optional().nullable(),
          splitTenders: z
            .array(z.object({ method: z.string().trim().min(1).max(32), amount: z.number().positive().max(1_000_000) }).strict())
            .max(6)
            .optional(),
          tipAmount: z.number().min(0).max(100_000).optional(),
        })
        .strict()
        .parse(req.body);
      const normalized = body.tableCode.toUpperCase();
      const now = new Date();
      const since = new Date(Date.now() - 18 * 60 * 60 * 1000);

      const settledOrders = await db.transaction(async tx => {
        const openRows = await tx
          .select()
          .from(guestOrders)
          .where(
            and(
              eq(guestOrders.restaurantId, cafe.id),
              eq(guestOrders.channel, 'dine_in'),
              eq(guestOrders.paymentStatus, 'pay_at_venue'),
              gte(guestOrders.createdAt, since),
              sql`upper(${guestOrders.tableCode}) = ${normalized}`,
              ...(body.orderIds ? [inArray(guestOrders.id, body.orderIds)] : []),
            ),
          )
          .for('update');

        if (body.expectedTotal !== undefined && String(body.expectedTotal).trim() !== '') {
          const expectedCents = Math.round(Number(body.expectedTotal) * 100);
          const actualCents = openRows.reduce((s, o) => s + Math.round(Number(o.total) * 100), 0);
          if (!Number.isFinite(expectedCents) || Math.abs(actualCents - expectedCents) > 1) {
            throw Object.assign(
              new Error(`Table ${normalized} tab changed to ${(actualCents / 100).toFixed(2)} ${cafe.currency}. Refresh before settling.`),
              { status: 409 },
            );
          }
        }

        if (!openRows.length) return [];

        const updated: typeof openRows = [];
        for (let idx = 0; idx < openRows.length; idx++) {
          const row = openRows[idx];
          const encodedRef =
            body.tenderMethod || body.splitTenders?.length || (idx === 0 && body.tipAmount)
              ? encodeTenderReference(row.paymentReference, {
                  tenderMethod: body.tenderMethod,
                  splitTenders: idx === 0 ? body.splitTenders : undefined,
                  tipAmount: idx === 0 ? body.tipAmount : undefined,
                })
              : row.paymentReference;
          const [saved] = await tx
            .update(guestOrders)
            .set({ paymentStatus: 'paid', paidAt: now, paymentReference: encodedRef })
            .where(and(eq(guestOrders.restaurantId, cafe.id), eq(guestOrders.id, row.id)))
            .returning();
          if (saved) updated.push(saved);
        }

        await tx
          .update(tableServiceRequests)
          .set({ status: 'resolved', resolvedAt: now })
          .where(
            and(
              eq(tableServiceRequests.restaurantId, cafe.id),
              eq(tableServiceRequests.status, 'open'),
              sql`upper(${tableServiceRequests.tableCode}) = ${normalized}`,
            ),
          );

        return updated;
      });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'table.tab_settled',
        branchId: cafe.id,
        data: { tableCode: normalized, settledCount: settledOrders.length },
      });

      res.json({ tableCode: normalized, settledOrders });
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ message: e.message });
      next(e);
    }
  });

  // Staff: End-of-Day Z-Report & Accounting Settlement Summary (SQL-filtered by branch-local day, exact cent reconciliation)
  app.get('/api/hospitality/z-report', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const targetDate =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : branchLocalDate(cafe.timezone);
      res.json(await computeBranchZReport(cafe, targetDate));
    } catch (e) {
      next(e);
    }
  });
}
