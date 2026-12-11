import { isSafeHttpUrl } from '@shared/safeUrl';
import type { GuestOrder, PagerTicket, Restaurant } from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';
import { signPosWebhookPayload } from '../payments/gateways';
import { loadBranchGatewaySecrets } from './helpers';
import { deferBackgroundTask } from '../workerContext';

export type OutboundPosEventType = 'order.created' | 'order.paid' | 'order.refunded';

/**
 * Closes the one-way POS gap: whenever a guest places/pays for an order or staff refunds an order
 * inside dingzi, dispatches an HMAC-SHA256 signed JSON webhook to the branch's external POS bridge
 * (Foodics middleware, Odoo, Square, Make/Zapier, or custom POS adapter).
 */
export function enqueueOutboundPosSync(
  restaurant: Pick<Restaurant, 'id' | 'name' | 'venueConfig'>,
  eventType: OutboundPosEventType,
  order: GuestOrder,
  pager?: PagerTicket | null,
) {
  // Never echo orders that originated from the external POS back to itself
  if (order.paymentProvider === 'external_pos') return;

  const cfg = resolveVenueConfig(restaurant.venueConfig);
  const targetUrl = cfg.posOutboundWebhookUrl?.trim();
  if (!targetUrl || !isSafeHttpUrl(targetUrl, { requireHttps: true })) return;

  deferBackgroundTask(
    (async () => {
      const secrets = await loadBranchGatewaySecrets(restaurant.id);
      const body = JSON.stringify({
        event: eventType,
        sentAt: new Date().toISOString(),
        branch: { id: restaurant.id, name: restaurant.name },
        posProvider: secrets?.posProvider || 'generic',
        order: {
          id: order.id,
          orderNumber: order.orderNumber,
          channel: order.channel,
          paymentStatus: order.paymentStatus,
          paymentProvider: order.paymentProvider,
          paymentReference: order.paymentReference,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          tableCode: order.tableCode,
          currency: order.currency,
          subtotal: order.subtotal,
          discountAmount: order.discountAmount,
          taxAmount: order.taxAmount,
          serviceChargeAmount: order.serviceChargeAmount,
          total: order.total,
          refundedAmount: order.refundedAmount,
          notes: order.notes,
          lineItems: order.lineItems,
          createdAt: order.createdAt,
          paidAt: order.paidAt,
        },
        pager: pager
          ? {
              id: pager.id,
              ticketCode: pager.ticketCode,
              status: pager.status,
              trackingToken: pager.trackingToken,
            }
          : null,
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Dingzi-Event': eventType,
        'X-Dingzi-Branch-Id': restaurant.id,
      };
      if (secrets?.posWebhookSecret) {
        const sig = signPosWebhookPayload(body, secrets.posWebhookSecret);
        headers['X-Dingzi-Signature'] = `sha256=${sig}`;
      }

      const res = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(8_000),
      });
      await res.body?.cancel().catch(() => {});
    })(),
  );
}
