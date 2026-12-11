import type { Express } from 'express';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { publishRealtimeEvent } from '../realtimeHub';
import { guestOrders, promoCodes, tableServiceRequests, type OrderLineItem } from '@shared/schema';
import { computeOrderTotalsWithVenueFees, evaluatePromoDiscountCents, resolveVenueConfig } from '@shared/venueConfig';
import { branchLocalDate } from './helpers';
import { buildZReportCsv } from './tenderAccounting';
import { computeBranchZReport } from './tableCompanionRoutes';

/**
 * Modular order operations:
 * 1) Edit/add/void line items on open pay-at-venue orders before settlement
 * 2) Transfer a running dine-in table tab from one table to another
 * 3) Downloadable UTF-8 CSV Shift Z-Report with Cash/Card/Online tender breakdown
 */
export function mountOrderOperationsRoutes(app: Express) {
  // 1. Edit / Add / Void items on an open unpaid order before settlement
  app.patch('/api/hospitality/orders/:id/items', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const orderId = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          operations: z
            .array(
              z.discriminatedUnion('op', [
                z.object({
                  op: z.literal('set_qty'),
                  lineIndex: z.number().int().min(0).max(100),
                  quantity: z.number().int().min(0).max(99),
                }),
                z.object({
                  op: z.literal('add_item'),
                  menuItemId: z.string().uuid(),
                  quantity: z.number().int().min(1).max(50).default(1),
                  notes: z.string().trim().max(240).optional(),
                }),
              ]),
            )
            .min(1)
            .max(30),
        })
        .strict()
        .parse(req.body);

      const allItems = await storage.getMenuItemsByRestaurantId(cafe.id);
      const itemMap = new Map(allItems.map(i => [i.id, i]));
      const cfg = resolveVenueConfig(cafe.venueConfig);

      const updatedOrder = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(guestOrders)
          .where(and(eq(guestOrders.id, orderId), eq(guestOrders.restaurantId, cafe.id)))
          .for('update');
        if (!existing) throw Object.assign(new Error('Order not found in this branch'), { status: 404 });
        if (existing.paymentStatus !== 'pay_at_venue') {
          throw Object.assign(
            new Error('Only open pay-at-venue orders can be edited. Use partial refund for already-paid orders.'),
            { status: 409 },
          );
        }

        const lines: OrderLineItem[] = Array.isArray(existing.lineItems)
          ? existing.lineItems.map(l => ({ ...l }))
          : [];

        const indexesToRemove = new Set<number>();
        for (const op of body.operations) {
          if (op.op === 'set_qty') {
            if (op.lineIndex >= lines.length) {
              throw Object.assign(new Error('Line item index out of range.'), { status: 400 });
            }
            if (op.quantity === 0) {
              indexesToRemove.add(op.lineIndex);
            } else {
              const target = lines[op.lineIndex];
              const unitCents = Math.round(Number(target.unitTotal || 0) * 100);
              lines[op.lineIndex] = {
                ...target,
                quantity: op.quantity,
                lineTotal: ((unitCents * op.quantity) / 100).toFixed(2),
              };
            }
          } else {
            const menuItem = itemMap.get(op.menuItemId);
            if (!menuItem) {
              throw Object.assign(new Error('Selected menu item not found in this branch.'), { status: 404 });
            }
            const unitCents = Math.round(Number(menuItem.discount || menuItem.price || 0) * 100);
            lines.push({
              menuItemId: menuItem.id,
              name: menuItem.name,
              quantity: op.quantity,
              variantId: null,
              variantLabel: null,
              modifiers: [],
              unitTotal: (unitCents / 100).toFixed(2),
              lineTotal: ((unitCents * op.quantity) / 100).toFixed(2),
              ...(op.notes ? { notes: op.notes } : {}),
            });
          }
        }

        const nextLines = lines.filter((_l, idx) => !indexesToRemove.has(idx));
        if (nextLines.length === 0) {
          throw Object.assign(
            new Error('An open order must keep at least one item. Mark the order Failed to void it completely.'),
            { status: 400 },
          );
        }

        const subtotalCents = nextLines.reduce((sum, l) => sum + Math.round(Number(l.lineTotal || 0) * 100), 0);
        let discountCents = 0;
        let nextPromoCode = existing.promoCode;
        if (existing.promoCode) {
          const [promo] = await tx
            .select()
            .from(promoCodes)
            .where(
              and(
                eq(promoCodes.restaurantId, cafe.id),
                sql`upper(btrim(${promoCodes.code})) = ${existing.promoCode.toUpperCase()}`,
              ),
            );
          if (promo) {
            const evalRes = evaluatePromoDiscountCents(subtotalCents, {
              ...promo,
              discountType: promo.discountType === 'fixed' ? 'fixed' : 'percentage',
            });
            if (evalRes.eligible) discountCents = evalRes.discountCents;
            else nextPromoCode = null;
          }
        }

        const totals = computeOrderTotalsWithVenueFees(subtotalCents, cfg, discountCents);
        const [saved] = await tx
          .update(guestOrders)
          .set({
            lineItems: nextLines,
            subtotal: totals.subtotal,
            promoCode: nextPromoCode,
            discountAmount: totals.discountAmount,
            taxAmount: totals.taxAmount,
            serviceChargeAmount: totals.serviceChargeAmount,
            total: totals.total,
          })
          .where(eq(guestOrders.id, existing.id))
          .returning();

        return saved;
      });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'order.created',
        branchId: cafe.id,
        data: { order: updatedOrder, edited: true },
      });

      res.json({ order: updatedOrder });
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ message: e.message });
      next(e);
    }
  });

  // 2. Transfer a running dine-in table tab + open service bells from one table to another
  app.post('/api/hospitality/table-tab/transfer', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const body = z
        .object({
          fromTableCode: z.string().trim().min(1).max(40),
          toTableCode: z.string().trim().min(1).max(40),
        })
        .strict()
        .parse(req.body);

      const fromCode = body.fromTableCode.toUpperCase();
      const toCode = body.toTableCode.toUpperCase();
      if (fromCode === toCode) {
        return res.status(400).json({ message: 'Select a different destination table.' });
      }

      const since = new Date(Date.now() - 18 * 60 * 60 * 1000);
      const moved = await db.transaction(async tx => {
        const openOrders = await tx
          .select({ id: guestOrders.id })
          .from(guestOrders)
          .where(
            and(
              eq(guestOrders.restaurantId, cafe.id),
              eq(guestOrders.channel, 'dine_in'),
              eq(guestOrders.paymentStatus, 'pay_at_venue'),
              gte(guestOrders.createdAt, since),
              sql`upper(${guestOrders.tableCode}) = ${fromCode}`,
            ),
          )
          .for('update');

        if (!openOrders.length) {
          throw Object.assign(new Error(`No open unpaid tab found on table ${fromCode}.`), { status: 404 });
        }

        const updatedOrders = await tx
          .update(guestOrders)
          .set({ tableCode: toCode })
          .where(and(eq(guestOrders.restaurantId, cafe.id), inArray(guestOrders.id, openOrders.map(o => o.id))))
          .returning();

        await tx
          .update(tableServiceRequests)
          .set({ tableCode: toCode })
          .where(
            and(
              eq(tableServiceRequests.restaurantId, cafe.id),
              eq(tableServiceRequests.status, 'open'),
              sql`upper(${tableServiceRequests.tableCode}) = ${fromCode}`,
            ),
          );

        return updatedOrders;
      });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'table.tab_settled',
        branchId: cafe.id,
        data: { fromTableCode: fromCode, toTableCode: toCode, transferredCount: moved.length },
      });

      res.json({ fromTableCode: fromCode, toTableCode: toCode, transferredOrders: moved });
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ message: e.message });
      next(e);
    }
  });

  // 3. Exportable Accounting Shift Z-Report CSV (UTF-8 BOM, Excel / QuickBooks / Xero ready)
  app.get('/api/hospitality/z-report.csv', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const targetDate =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : branchLocalDate(cafe.timezone);
      const report = await computeBranchZReport(cafe, targetDate);
      const csv = buildZReportCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="dingzi-z-report-${targetDate}.csv"`);
      res.send(csv);
    } catch (e) {
      next(e);
    }
  });
}
