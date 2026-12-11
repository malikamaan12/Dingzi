import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { decryptGatewaySecret, type BranchGatewaySecrets } from '../payments/gateways';
import { branchDailyCounters, branchPaymentConfigs, tenants, type DiningTable, type GuestOrder, type PublicCafe, type Restaurant, type TableReservation } from '@shared/schema';

export async function isVenuePubliclyActive(restaurant?: Restaurant | null): Promise<boolean> {
  if (!restaurant || restaurant.hidden || restaurant.status !== 'active') return false;
  if (!restaurant.tenantId) return true;
  const [tenant] = await db
    .select({ status: tenants.status, subscriptionStatus: tenants.subscriptionStatus })
    .from(tenants)
    .where(eq(tenants.id, restaurant.tenantId));
  if (!tenant) return true;
  return tenant.status !== 'suspended' && tenant.subscriptionStatus !== 'cancelled';
}

export function toPublicOrderSummary(order: GuestOrder) {
  return {
    id: order.id,
    restaurantId: order.restaurantId,
    orderNumber: order.orderNumber,
    channel: order.channel,
    orderingMode: order.orderingMode,
    paymentStatus: order.paymentStatus,
    paymentProvider: order.paymentProvider,
    customerName: order.customerName,
    tableCode: order.tableCode,
    vehicleColor: order.vehicleColor,
    vehicleType: order.vehicleType,
    notes: order.notes,
    currency: order.currency,
    subtotal: order.subtotal,
    promoCode: order.promoCode,
    discountAmount: order.discountAmount,
    taxAmount: order.taxAmount,
    serviceChargeAmount: order.serviceChargeAmount,
    total: order.total,
    refundedAmount: order.refundedAmount,
    refundReason: order.refundReason,
    refundedAt: order.refundedAt,
    lineItems: order.lineItems,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
  };
}


export const REBUZZ_COOLDOWN_MS = 20_000;
export const DEPOSIT_HOLD_TTL_MS = 15 * 60_000;

export async function loadBranchGatewaySecrets(restaurantId: string): Promise<BranchGatewaySecrets | undefined> {
  const [cfg] = await db
    .select()
    .from(branchPaymentConfigs)
    .where(eq(branchPaymentConfigs.restaurantId, restaurantId));
  if (!cfg) return undefined;
  return {
    gatewayEnvironment: cfg.gatewayEnvironment === 'live' ? 'live' : 'sandbox',
    skipcashKeyId: cfg.skipcashKeyId,
    skipcashSecret: decryptGatewaySecret(cfg.skipcashSecretEnc),
    skipcashCheckoutUrl: cfg.skipcashCheckoutUrl,
    sadadMerchantId: cfg.sadadMerchantId,
    sadadSecret: decryptGatewaySecret(cfg.sadadSecretEnc),
    sadadCheckoutUrl: cfg.sadadCheckoutUrl,
    posProvider: (cfg.posProvider as BranchGatewaySecrets['posProvider']) || 'generic',
    posWebhookSecret: decryptGatewaySecret(cfg.posWebhookSecretEnc),
  };
}

export function parseHhMmToMins(hhmm?: string | null, fallbackMins = 8 * 60): number {
  if (!hhmm || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return fallbackMins;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function resolveBranchOperatingMinutes(restaurant: Pick<Restaurant, 'openTime' | 'closeTime' | 'openingHours'>): {
  openMins: number;
  closeMins: number;
} {
  let openStr = restaurant.openTime || '08:00';
  let closeStr = restaurant.closeTime || '23:00';
  if (
    openStr === '08:00' &&
    closeStr === '23:00' &&
    restaurant.openingHours &&
    /([01]?\d|2[0-3]):[0-5]\d/.test(restaurant.openingHours)
  ) {
    const matches = Array.from(restaurant.openingHours.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g));
    if (matches.length >= 2) {
      openStr = `${matches[0][1].padStart(2, '0')}:${matches[0][2]}`;
      closeStr = `${matches[1][1].padStart(2, '0')}:${matches[1][2]}`;
    }
  }
  const openMins = parseHhMmToMins(openStr, 8 * 60);
  let closeMins = parseHhMmToMins(closeStr, 23 * 60);
  if (closeMins <= openMins) {
    // Late-night operating window wrapping past midnight (e.g. 14:00 -> 01:00)
    closeMins += 24 * 60;
  }
  return { openMins, closeMins };
}

export function reservationBlocksWindow(
  res: Pick<TableReservation, 'status' | 'startAt' | 'endAt' | 'createdAt'>,
  slotStartMs: number,
  slotEndMs: number,
  nowMs: number,
  depositHoldTtlMs = DEPOSIT_HOLD_TTL_MS,
): boolean {
  if (res.status === 'pending_deposit') {
    const ageMs = nowMs - new Date(res.createdAt).getTime();
    if (ageMs > depositHoldTtlMs) return false;
  } else if (res.status !== 'confirmed' && res.status !== 'seated') {
    return false;
  }
  return new Date(res.startAt).getTime() < slotEndMs && new Date(res.endAt).getTime() > slotStartMs;
}

export function busyTableIdsForWindow(
  reservations: Pick<TableReservation, 'tableId' | 'combinedTableIds' | 'status' | 'startAt' | 'endAt' | 'createdAt'>[],
  slotStart: Date,
  slotEnd: Date,
  depositHoldTtlMs = DEPOSIT_HOLD_TTL_MS,
): Set<string> {
  const busy = new Set<string>();
  const startMs = slotStart.getTime();
  const endMs = slotEnd.getTime();
  const nowMs = Date.now();
  for (const r of reservations) {
    if (!reservationBlocksWindow(r, startMs, endMs, nowMs, depositHoldTtlMs)) continue;
    busy.add(r.tableId);
    for (const id of r.combinedTableIds || []) {
      busy.add(id);
    }
  }
  return busy;
}

/**
 * Finds either the best-fit single table or the tightest combination of 2..4
 * `isCombinable = true` tables in the same dining zone whose combined `maxCovers >= partySize`.
 */
export function findTableAllocation(
  allActiveTables: DiningTable[],
  busyIds: Set<string>,
  partySize: number,
  zoneId?: string | null,
): DiningTable[] | null {
  const zoneFiltered = allActiveTables.filter(t => !busyIds.has(t.id) && (!zoneId || t.zoneId === zoneId));

  // 1. Prefer a single table fitting minCovers..maxCovers with minimum wasted capacity
  const singleFits = zoneFiltered
    .filter(t => t.minCovers <= partySize && t.maxCovers >= partySize)
    .sort((a, b) => a.maxCovers - b.maxCovers || a.tableCode.localeCompare(b.tableCode));
  if (singleFits.length > 0) {
    return [singleFits[0]];
  }

  // 2. Pair 2..4 combinable tables within the same zone
  const byZone = new Map<string, DiningTable[]>();
  for (const t of zoneFiltered) {
    if (!t.isCombinable) continue;
    const arr = byZone.get(t.zoneId) || [];
    arr.push(t);
    byZone.set(t.zoneId, arr);
  }

  let bestCombo: DiningTable[] | null = null;
  let bestCovers = Infinity;

  for (const zoneTables of Array.from(byZone.values())) {
    if (zoneTables.length < 2) continue;
    const sorted = [...zoneTables].sort((a, b) => b.maxCovers - a.maxCovers || a.tableCode.localeCompare(b.tableCode));
    const maxTotal = sorted.reduce((s, t) => s + t.maxCovers, 0);
    if (maxTotal < partySize) continue;

    // Search combinations of size 2..Math.min(4, sorted.length)
    const limit = Math.min(sorted.length, 10);
    const candidates = sorted.slice(0, limit);

    const search = (startIdx: number, chosen: DiningTable[], sumCovers: number) => {
      if (sumCovers >= partySize && chosen.length >= 2) {
        if (
          sumCovers < bestCovers ||
          (sumCovers === bestCovers && bestCombo && chosen.length < bestCombo.length)
        ) {
          bestCombo = [...chosen];
          bestCovers = sumCovers;
        }
        return;
      }
      if (chosen.length >= 4) return;
      for (let i = startIdx; i < candidates.length; i++) {
        chosen.push(candidates[i]);
        search(i + 1, chosen, sumCovers + candidates[i].maxCovers);
        chosen.pop();
      }
    };
    search(0, [], 0);
  }

  return bestCombo;
}

export function countAvailableSlotAllocations(
  allActiveTables: DiningTable[],
  busyIds: Set<string>,
  partySize: number,
  zoneId?: string | null,
): { count: number; requiresCombination: boolean } {
  const simulatedBusy = new Set(busyIds);
  let count = 0;
  let usedCombo = false;
  while (count < 20) {
    const alloc = findTableAllocation(allActiveTables, simulatedBusy, partySize, zoneId);
    if (!alloc) break;
    if (alloc.length > 1) usedCombo = true;
    for (const t of alloc) simulatedBusy.add(t.id);
    count++;
  }
  return { count, requiresCombination: count > 0 && usedCombo };
}

export function toPublicCafe(restaurant: Restaurant): PublicCafe {
  const {
    id,
    name,
    nameAr,
    slug,
    customDomain,
    theme,
    brandAccentHex,
    currency,
    timezone,
    logoUrl,
    coverMediaUrl,
    coverMediaType,
    cuisineType,
    cuisineTypeAr,
    address,
    addressAr,
    phone,
    openingHours,
    openingHoursAr,
    openTime,
    closeTime,
    venueConfig,
    orderingMode,
    paymentGateway,
    googleMapsReviewUrl,
    reservationsEnabled,
    waitlistEnabled,
    driveThruEnabled,
    pagerMiniGameEnabled,
    slotIntervalMins,
    defaultTurnDurationMins,
    reservationDepositAmount,
  } = restaurant;
  const sanitizedVenueConfig = venueConfig ? { ...venueConfig } : {};
  delete (sanitizedVenueConfig as Record<string, unknown>).dailyOrderPin;
  delete (sanitizedVenueConfig as Record<string, unknown>).posOutboundWebhookUrl;
  delete (sanitizedVenueConfig as Record<string, unknown>).kitchenPrinterUrl;
  return {
    id,
    name,
    nameAr: nameAr ?? null,
    slug,
    customDomain: customDomain ?? null,
    theme,
    brandAccentHex,
    currency,
    timezone,
    logoUrl,
    coverMediaUrl,
    coverMediaType,
    cuisineType,
    cuisineTypeAr: cuisineTypeAr ?? null,
    address,
    addressAr: addressAr ?? null,
    phone,
    openingHours,
    openingHoursAr: openingHoursAr ?? null,
    openTime,
    closeTime,
    venueConfig: sanitizedVenueConfig,
    orderingMode,
    paymentGateway,
    googleMapsReviewUrl,
    reservationsEnabled,
    waitlistEnabled,
    driveThruEnabled,
    pagerMiniGameEnabled,
    slotIntervalMins,
    defaultTurnDurationMins,
    reservationDepositAmount,
  };
}

export function branchLocalDate(timezone = 'Asia/Qatar', now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function branchLocalHour(date: Date | string, timezone = 'Asia/Qatar'): number {
  const d = typeof date === 'string' ? new Date(date) : date;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(d);
    const h = Number(parts.find(p => p.type === 'hour')?.value ?? '0');
    return Number.isFinite(h) ? h % 24 : 0;
  } catch {
    return d.getUTCHours();
  }
}

export function branchLocalMinutesNow(timezone = 'Asia/Qatar', now = new Date()): number {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(now)
        .map(p => [p.type, p.value]),
    );
    return (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  } catch {
    return now.getUTCHours() * 60 + now.getUTCMinutes();
  }
}

export function isCategoryAvailableNow(
  cat: { isVisible?: boolean | null; availableFrom?: string | null; availableUntil?: string | null },
  timezone = 'Asia/Qatar',
  now = new Date(),
): boolean {
  if (cat.isVisible === false) return false;
  if (!cat.availableFrom && !cat.availableUntil) return true;
  const currentMins = branchLocalMinutesNow(timezone, now);
  const fromMins = cat.availableFrom ? parseHhMmToMins(cat.availableFrom, 0) : 0;
  const untilMins = cat.availableUntil ? parseHhMmToMins(cat.availableUntil, 24 * 60) : 24 * 60;
  if (fromMins <= untilMins) {
    return currentMins >= fromMins && currentMins <= untilMins;
  }
  return currentMins >= fromMins || currentMins <= untilMins;
}

export function branchMidnightEpochMs(dateStr: string, timezone = 'Asia/Qatar'): number {
  const utcMidnight = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(utcMidnight)) return Date.now();
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const toOffsetMs = (epochMs: number) => {
      const parts = Object.fromEntries(fmt.formatToParts(new Date(epochMs)).map(p => [p.type, p.value]));
      const asUtc = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour) % 24,
        Number(parts.minute),
        Number(parts.second),
      );
      return asUtc - epochMs;
    };
    const approx = utcMidnight - toOffsetMs(utcMidnight);
    return utcMidnight - toOffsetMs(approx);
  } catch {
    return Date.parse(`${dateStr}T00:00:00+03:00`);
  }
}

export function branchLocalDayBounds(dateStr: string, timezone = 'Asia/Qatar'): { startUtc: Date; endUtc: Date } {
  const startMs = branchMidnightEpochMs(dateStr, timezone);
  const nextUtcDate = new Date(Date.parse(`${dateStr}T00:00:00Z`) + 24 * 3_600_000).toISOString().slice(0, 10);
  const endMs = branchMidnightEpochMs(nextUtcDate, timezone);
  return { startUtc: new Date(startMs), endUtc: new Date(endMs) };
}

export async function nextDailyOrderNumber(
  tx: typeof db,
  restaurantId: string,
  counterDate: string,
): Promise<{ seq: number; orderNumber: string }> {
  const [row] = await tx
    .insert(branchDailyCounters)
    .values({ restaurantId, counterDate, lastOrderSeq: 1, lastPagerSeq: 0, lastWaitlistSeq: 0 })
    .onConflictDoUpdate({
      target: [branchDailyCounters.restaurantId, branchDailyCounters.counterDate],
      set: { lastOrderSeq: sql`${branchDailyCounters.lastOrderSeq} + 1` },
    })
    .returning({ seq: branchDailyCounters.lastOrderSeq });
  const seq = Number(row.seq);
  const orderNumber = `ORD-${counterDate.slice(5).replace('-', '')}-${String(seq).padStart(3, '0')}`;
  return { seq, orderNumber };
}

export async function nextDailyPagerCode(
  tx: typeof db,
  restaurantId: string,
  ticketDate: string,
  prefix = 'A',
) {
  const [row] = await tx
    .insert(branchDailyCounters)
    .values({ restaurantId, counterDate: ticketDate, lastOrderSeq: 0, lastPagerSeq: 1, lastWaitlistSeq: 0 })
    .onConflictDoUpdate({
      target: [branchDailyCounters.restaurantId, branchDailyCounters.counterDate],
      set: { lastPagerSeq: sql`${branchDailyCounters.lastPagerSeq} + 1` },
    })
    .returning({ seq: branchDailyCounters.lastPagerSeq });
  const seq = Number(row.seq);
  const cleanPrefix = (prefix || 'A').trim().toUpperCase();
  const code = `${cleanPrefix}-${String(seq).padStart(3, '0')}`;
  return { seq, code };
}

export async function nextWaitlistCode(
  tx: typeof db,
  restaurantId: string,
  prefix = 'W',
  timezone = 'Asia/Qatar',
) {
  const counterDate = branchLocalDate(timezone);
  const [row] = await tx
    .insert(branchDailyCounters)
    .values({ restaurantId, counterDate, lastOrderSeq: 0, lastPagerSeq: 0, lastWaitlistSeq: 1 })
    .onConflictDoUpdate({
      target: [branchDailyCounters.restaurantId, branchDailyCounters.counterDate],
      set: { lastWaitlistSeq: sql`${branchDailyCounters.lastWaitlistSeq} + 1` },
    })
    .returning({ seq: branchDailyCounters.lastWaitlistSeq });
  const seq = ((Number(row.seq) - 1) % 999) + 1;
  const cleanPrefix = (prefix || 'W').trim().toUpperCase();
  return `${cleanPrefix}-${String(seq).padStart(3, '0')}`;
}

