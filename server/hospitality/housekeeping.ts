import type { Client } from 'pg';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../db';
import { guestOrders, pagerTickets, promoCodes, smartTags, tableReservations, waitlistEntries } from '@shared/schema';
import { publishRealtimeEvent } from '../realtimeHub';

export interface HousekeepingSummary {
  expiredOnlineOrders: number;
  expiredDeposits: number;
  closedStaleTickets: number;
  releasedCoasters: number;
  expiredWaitlist: number;
}

/**
 * Raw pg.Client housekeeping sweep used inside Cloudflare Workers scheduled() and opportunistic traffic cleanup.
 * Keeps overnight overdue tickets, stuck reusable coasters, abandoned Mode C checkouts, and stale waitlist holds clean
 * even when running on Cloudflare Free plans without Cron Triggers.
 */
export async function runRawSqlHousekeeping(client: Client, staleTicketHours = 14): Promise<HousekeepingSummary> {
  const safeHours = Math.max(2, Math.min(72, Math.round(staleTicketHours)));

  // 1. Expire abandoned Mode C pending_online orders older than 30 minutes and restore promo usage counts
  const expiredOrdersRes = await client.query<{ restaurant_id: string; promo_code: string | null }>(
    `UPDATE guest_orders
     SET payment_status = 'failed'
     WHERE id IN (
       SELECT id FROM guest_orders
       WHERE payment_status = 'pending_online'
         AND created_at < now() - interval '30 minutes'
       LIMIT 200
     )
     RETURNING restaurant_id, promo_code`,
  );
  for (const row of expiredOrdersRes.rows) {
    if (row.promo_code) {
      await client.query(
        `UPDATE promo_codes
         SET used_count = GREATEST(0, used_count - 1)
         WHERE restaurant_id = $1 AND upper(btrim(code)) = upper(btrim($2))`,
        [row.restaurant_id, row.promo_code],
      );
    }
  }

  // 2. Expire abandoned reservation deposit holds older than 20 minutes
  const expiredDepositsRes = await client.query(
    `UPDATE table_reservations
     SET status = 'cancelled', deposit_status = 'expired', cancelled_at = now()
     WHERE id IN (
       SELECT id FROM table_reservations
       WHERE status = 'pending_deposit'
         AND created_at < now() - interval '20 minutes'
       LIMIT 200
     )`,
  );

  // 3. Auto-close stale open pager tickets older than safeHours and release any bound reusable NFC coasters
  const staleTicketsRes = await client.query<{ id: string }>(
    `UPDATE pager_tickets
     SET status = 'no_show', collected_at = now()
     WHERE id IN (
       SELECT id FROM pager_tickets
       WHERE status IN ('waiting', 'preparing', 'ready')
         AND queued_at < now() - make_interval(hours => $1)
       LIMIT 300
     )
     RETURNING id`,
    [safeHours],
  );

  let releasedCoasters = 0;
  if (staleTicketsRes.rows.length > 0) {
    const ids = staleTicketsRes.rows.map(r => r.id);
    const coasterRes = await client.query(
      `UPDATE smart_tags SET active_ticket_id = NULL WHERE active_ticket_id = ANY($1::varchar[])`,
      [ids],
    );
    releasedCoasters = coasterRes.rowCount || 0;
  }

  // 4. Expire stale open waitlist entries older than 12 hours
  const expiredWaitlistRes = await client.query(
    `UPDATE waitlist_entries
     SET status = 'expired', closed_at = now()
     WHERE id IN (
       SELECT id FROM waitlist_entries
       WHERE status IN ('waiting', 'ready')
         AND joined_at < now() - interval '12 hours'
       LIMIT 200
     )`,
  );

  return {
    expiredOnlineOrders: expiredOrdersRes.rowCount || 0,
    expiredDeposits: expiredDepositsRes.rowCount || 0,
    closedStaleTickets: staleTicketsRes.rowCount || 0,
    releasedCoasters,
    expiredWaitlist: expiredWaitlistRes.rowCount || 0,
  };
}

/**
 * Branch-scoped Drizzle cleanup invoked by staff 1-tap "Clear Overdue" action.
 */
export async function clearStaleBranchOperations(
  restaurantId: string,
  staleHours = 12,
): Promise<HousekeepingSummary> {
  const safeHours = Math.max(1, Math.min(72, Math.round(staleHours)));
  const ticketCutoff = new Date(Date.now() - safeHours * 60 * 60 * 1000);
  const onlineCutoff = new Date(Date.now() - 30 * 60 * 1000);
  const depositCutoff = new Date(Date.now() - 20 * 60 * 1000);
  const now = new Date();

  const outcome = await db.transaction(async tx => {
    const expiredOrders = await tx
      .update(guestOrders)
      .set({ paymentStatus: 'failed' })
      .where(
        and(
          eq(guestOrders.restaurantId, restaurantId),
          eq(guestOrders.paymentStatus, 'pending_online'),
          lt(guestOrders.createdAt, onlineCutoff),
        ),
      )
      .returning({ promoCode: guestOrders.promoCode });

    for (const o of expiredOrders) {
      if (o.promoCode) {
        await tx
          .update(promoCodes)
          .set({ usedCount: sql`GREATEST(0, ${promoCodes.usedCount} - 1)` })
          .where(
            and(
              eq(promoCodes.restaurantId, restaurantId),
              sql`upper(btrim(${promoCodes.code})) = ${o.promoCode.toUpperCase()}`,
            ),
          );
      }
    }

    const expiredDeposits = await tx
      .update(tableReservations)
      .set({ status: 'cancelled', depositStatus: 'expired', cancelledAt: now })
      .where(
        and(
          eq(tableReservations.restaurantId, restaurantId),
          eq(tableReservations.status, 'pending_deposit'),
          lt(tableReservations.createdAt, depositCutoff),
        ),
      )
      .returning({ id: tableReservations.id });

    const closedTickets = await tx
      .update(pagerTickets)
      .set({ status: 'no_show', collectedAt: now })
      .where(
        and(
          eq(pagerTickets.restaurantId, restaurantId),
          inArray(pagerTickets.status, ['waiting', 'preparing', 'ready']),
          lt(pagerTickets.queuedAt, ticketCutoff),
        ),
      )
      .returning();

    let releasedCoasters: typeof smartTags.$inferSelect[] = [];
    if (closedTickets.length > 0) {
      releasedCoasters = await tx
        .update(smartTags)
        .set({ activeTicketId: null })
        .where(
          and(
            eq(smartTags.restaurantId, restaurantId),
            inArray(smartTags.activeTicketId, closedTickets.map(t => t.id)),
          ),
        )
        .returning();
    }

    const expiredWl = await tx
      .update(waitlistEntries)
      .set({ status: 'expired', closedAt: now })
      .where(
        and(
          eq(waitlistEntries.restaurantId, restaurantId),
          inArray(waitlistEntries.status, ['waiting', 'ready']),
          lt(waitlistEntries.joinedAt, ticketCutoff),
        ),
      )
      .returning({ id: waitlistEntries.id });

    return { expiredOrders, expiredDeposits, closedTickets, releasedCoasters, expiredWl };
  });

  if (outcome.closedTickets.length > 0 || outcome.releasedCoasters.length > 0) {
    publishRealtimeEvent([`branch:${restaurantId}`], {
      type: 'pager.updated',
      branchId: restaurantId,
      data: { clearedCount: outcome.closedTickets.length },
    });
    for (const c of outcome.releasedCoasters) {
      publishRealtimeEvent([`branch:${restaurantId}`, `coaster:${c.token}`], {
        type: 'coaster.updated',
        branchId: restaurantId,
        data: { tag: c, ticket: null },
      });
    }
  }

  return {
    expiredOnlineOrders: outcome.expiredOrders.length,
    expiredDeposits: outcome.expiredDeposits.length,
    closedStaleTickets: outcome.closedTickets.length,
    releasedCoasters: outcome.releasedCoasters.length,
    expiredWaitlist: outcome.expiredWl.length,
  };
}
