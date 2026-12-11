import type { GuestOrder } from '@shared/schema';
import { formatTenderLabel } from '@shared/venueConfig';

export interface SplitTenderEntry {
  method: string;
  amount: number;
}

export interface TenderEncodingInput {
  tenderMethod?: string | null;
  splitTenders?: SplitTenderEntry[] | null;
  tipAmount?: number | null;
}

function cleanTenderKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32) || 'cash';
}

/**
 * Encodes tender type (cash / card_pos / bank_transfer / split) and optional tip
 * cleanly onto `paymentReference` without requiring destructive schema migrations
 * and without overwriting real online gateway IDs.
 */
export function encodeTenderReference(
  existingRef: string | null | undefined,
  input: TenderEncodingInput,
): string | null {
  const parts: string[] = [];
  const baseRef = (existingRef || '').replace(/\|?tender:[^|]+/g, '').replace(/\|?tip:[0-9.]+/g, '').trim();
  if (baseRef) parts.push(baseRef);

  if (input.splitTenders && input.splitTenders.length > 0) {
    const encodedSplits = input.splitTenders
      .filter(s => Number.isFinite(s.amount) && s.amount > 0)
      .map(s => `${cleanTenderKey(s.method)}=${Number(s.amount).toFixed(2)}`);
    if (encodedSplits.length > 0) {
      parts.push(`tender:split:${encodedSplits.join('+')}`);
    }
  } else if (input.tenderMethod) {
    parts.push(`tender:${cleanTenderKey(input.tenderMethod)}`);
  }

  if (input.tipAmount !== undefined && input.tipAmount !== null && Number.isFinite(input.tipAmount) && input.tipAmount > 0) {
    parts.push(`tip:${Number(input.tipAmount).toFixed(2)}`);
  }

  const joined = parts.join('|').slice(0, 120);
  return joined || null;
}

export function extractOrderTenderBreakdown(order: Pick<GuestOrder, 'paymentProvider' | 'paymentReference' | 'total' | 'refundedAmount'>): {
  allocations: Array<{ tender: string; cents: number }>;
  tipCents: number;
} {
  const netCents = Math.max(
    0,
    Math.round(Number(order.total || 0) * 100) - Math.round(Number(order.refundedAmount || 0) * 100),
  );
  const ref = String(order.paymentReference || '');
  const tipMatch = ref.match(/(?:^|\|)tip:([0-9]+(?:\.[0-9]{1,2})?)/i);
  const tipCents = tipMatch ? Math.max(0, Math.round(Number(tipMatch[1]) * 100)) : 0;

  const splitMatch = ref.match(/(?:^|\|)tender:split:([^|]+)/i);
  if (splitMatch) {
    const rawItems = splitMatch[1].split('+');
    const parsed: Array<{ tender: string; cents: number }> = [];
    let sumSplitCents = 0;
    for (const entry of rawItems) {
      const [m, amtStr] = entry.split('=');
      const cents = Math.round(Number(amtStr || 0) * 100);
      if (m && Number.isFinite(cents) && cents > 0) {
        parsed.push({ tender: cleanTenderKey(m), cents });
        sumSplitCents += cents;
      }
    }
    if (parsed.length > 0 && sumSplitCents > 0) {
      const ratio = netCents / sumSplitCents;
      return {
        allocations: parsed.map(p => ({ tender: p.tender, cents: Math.round(p.cents * ratio) })),
        tipCents,
      };
    }
  }

  const singleMatch = ref.match(/(?:^|\|)tender:([a-z0-9_]+)/i);
  if (singleMatch) {
    return {
      allocations: [{ tender: cleanTenderKey(singleMatch[1]), cents: netCents }],
      tipCents,
    };
  }

  const provider = (order.paymentProvider || '').toLowerCase();
  if (provider === 'skipcash' || provider === 'sadad' || provider === 'external_pos') {
    return { allocations: [{ tender: provider, cents: netCents }], tipCents };
  }
  return { allocations: [{ tender: 'venue_unspecified', cents: netCents }], tipCents };
}

function csvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface ZReportPayload {
  date: string;
  venueName: string;
  currency: string;
  regNumber: string | null;
  ordersCount: number;
  paidCount: number;
  unpaidCount: number;
  refundedCount: number;
  discountTotal: string;
  netSubtotal: string;
  taxLabel: string;
  taxPercent: number;
  taxCollected: string;
  serviceChargePercent: number;
  serviceCollected: string;
  tipsTotal: string;
  grossPaidTotal: string;
  unpaidOpenTotal: string;
  refundedTotal: string;
  byChannel: Record<string, { count: number; total: string }>;
  byTender: Record<string, { count: number; total: string }>;
  ticketsTotal: number;
  collectedCount: number;
  noShowCount: number;
  avgPrepMins: number;
}

export function buildZReportCsv(report: ZReportPayload): string {
  const rows: string[][] = [
    ['Section', 'Metric / Breakdown', 'Count', 'Amount', 'Currency'],
    ['Header', 'Venue', '', report.venueName, report.currency],
    ['Header', 'Business Date', '', report.date, report.currency],
    ['Header', 'Registration / CR / VAT No.', '', report.regNumber || '-', ''],
    ['Summary', 'Total Orders Created', String(report.ordersCount), '', ''],
    ['Summary', 'Paid Orders', String(report.paidCount), report.grossPaidTotal, report.currency],
    ['Summary', 'Net Sales Subtotal', '', report.netSubtotal, report.currency],
    ['Summary', `Discounts Applied`, '', report.discountTotal, report.currency],
    ['Summary', `${report.taxLabel} (${report.taxPercent}%)`, '', report.taxCollected, report.currency],
    ['Summary', `Service Charge (${report.serviceChargePercent}%)`, '', report.serviceCollected, report.currency],
    ['Summary', 'Tips / Gratuity', '', report.tipsTotal, report.currency],
    ['Summary', 'Refunded Total', String(report.refundedCount), report.refundedTotal, report.currency],
    ['Summary', 'Unpaid Open Balance', String(report.unpaidCount), report.unpaidOpenTotal, report.currency],
    ['Operations', 'Pager Tickets Issued', String(report.ticketsTotal), '', ''],
    ['Operations', 'Collected Tickets', String(report.collectedCount), '', ''],
    ['Operations', 'No-Show Tickets', String(report.noShowCount), '', ''],
    ['Operations', 'Avg Prep Time (mins)', '', String(report.avgPrepMins), ''],
  ];

  for (const [tender, stats] of Object.entries(report.byTender || {})) {
    rows.push(['By Tender', formatTenderLabel(tender, 'en'), String(stats.count), stats.total, report.currency]);
  }
  for (const [channel, stats] of Object.entries(report.byChannel || {})) {
    rows.push(['By Channel', channel.replace(/_/g, ' '), String(stats.count), stats.total, report.currency]);
  }

  // UTF-8 BOM ensures Excel opens Arabic venue names cleanly without mojibake
  return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
