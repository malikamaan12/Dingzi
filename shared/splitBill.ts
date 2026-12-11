import type { OrderLineItem } from './schema';

export interface SplitUnitLine {
  unitId: string;
  sourceIndex: number;
  unitNumber: number;
  totalUnitsInLine: number;
  line: OrderLineItem;
  unitCents: number;
}

export interface SeatSubCheck {
  seatIndex: number; // 1-based Guest seat number
  label: string;
  units: SplitUnitLine[];
  collapsedLines: OrderLineItem[];
  subtotalCents: number;
  discountCents: number;
  serviceCents: number;
  taxCents: number;
  totalCents: number;
  subtotal: string;
  discountAmount: string;
  serviceChargeAmount: string;
  taxAmount: string;
  total: string;
}

/**
 * Expands multi-quantity order lines into individually assignable single-unit rows
 * while guaranteeing sum(unitCents) === Math.round(Number(line.lineTotal) * 100).
 */
export function expandOrderUnits(lineItems: OrderLineItem[]): SplitUnitLine[] {
  const units: SplitUnitLine[] = [];
  (lineItems || []).forEach((line, sourceIndex) => {
    const qty = Math.max(1, Math.round(Number(line.quantity || 1)));
    const totalLineCents = Math.max(0, Math.round(Number(line.lineTotal || 0) * 100));
    const baseUnitCents = Math.floor(totalLineCents / qty);
    const remainder = totalLineCents - baseUnitCents * qty;

    for (let u = 0; u < qty; u++) {
      units.push({
        unitId: `${sourceIndex}-${u}`,
        sourceIndex,
        unitNumber: u + 1,
        totalUnitsInLine: qty,
        line,
        unitCents: baseUnitCents + (u < remainder ? 1 : 0),
      });
    }
  });
  return units;
}

/**
 * Largest-remainder proportional cent allocation so distributed seats ALWAYS sum
 * strictly to `targetTotalCents` with zero rounding drift.
 */
export function prorateCentsByWeights(targetTotalCents: number, weights: number[]): number[] {
  const count = weights.length;
  if (count === 0) return [];
  const totalWeight = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (targetTotalCents <= 0 || totalWeight <= 0) {
    return weights.map(() => 0);
  }
  const exact = weights.map(w => (Math.max(0, w) / totalWeight) * targetTotalCents);
  const floors = exact.map(v => Math.floor(v));
  let remainder = targetTotalCents - floors.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && remainder > 0; k++) {
    floors[order[k].i] += 1;
    remainder -= 1;
  }
  return floors;
}

export function computeSeatSubChecks(params: {
  units: SplitUnitLine[];
  assignments: Record<string, number>;
  seatCount: number;
  orderDiscountCents: number;
  orderServiceCents: number;
  orderTaxCents: number;
  orderTotalCents: number;
}): SeatSubCheck[] {
  const { units, assignments, seatCount, orderDiscountCents, orderServiceCents, orderTaxCents, orderTotalCents } = params;
  const safeSeatCount = Math.max(1, Math.min(12, Math.round(seatCount)));
  const buckets: SplitUnitLine[][] = Array.from({ length: safeSeatCount }, () => []);

  for (const unit of units) {
    const rawSeat = assignments[unit.unitId] ?? 1;
    const clampedSeat = Math.max(1, Math.min(safeSeatCount, rawSeat));
    buckets[clampedSeat - 1].push(unit);
  }

  const subtotals = buckets.map(bucket => bucket.reduce((s, u) => s + u.unitCents, 0));
  const discounts = prorateCentsByWeights(Math.max(0, orderDiscountCents), subtotals);
  const services = prorateCentsByWeights(Math.max(0, orderServiceCents), subtotals);
  const taxes = prorateCentsByWeights(Math.max(0, orderTaxCents), subtotals);
  const netTotals = prorateCentsByWeights(Math.max(0, orderTotalCents), subtotals);

  return buckets.map((bucket, idx) => {
    // Collapse identical sourceIndex units back into grouped OrderLineItems for crisp seat receipts
    const grouped = new Map<number, { line: OrderLineItem; qty: number; cents: number }>();
    for (const u of bucket) {
      const prev = grouped.get(u.sourceIndex);
      if (prev) {
        prev.qty += 1;
        prev.cents += u.unitCents;
      } else {
        grouped.set(u.sourceIndex, { line: u.line, qty: 1, cents: u.unitCents });
      }
    }
    const collapsedLines: OrderLineItem[] = Array.from(grouped.values()).map(({ line, qty, cents }) => ({
      ...line,
      quantity: qty,
      lineTotal: (cents / 100).toFixed(2),
    }));

    return {
      seatIndex: idx + 1,
      label: `Guest ${idx + 1}`,
      units: bucket,
      collapsedLines,
      subtotalCents: subtotals[idx],
      discountCents: discounts[idx],
      serviceCents: services[idx],
      taxCents: taxes[idx],
      totalCents: netTotals[idx],
      subtotal: (subtotals[idx] / 100).toFixed(2),
      discountAmount: (discounts[idx] / 100).toFixed(2),
      serviceChargeAmount: (services[idx] / 100).toFixed(2),
      taxAmount: (taxes[idx] / 100).toFixed(2),
      total: (netTotals[idx] / 100).toFixed(2),
    };
  });
}
