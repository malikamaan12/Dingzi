/**
 * Shared display formatters for operations UI.
 * Keep raw enum values (snake_case) and huge minute counts out of the interface.
 */

const ORDERING_MODE_LABELS: Record<string, string> = {
  browse_and_pager: 'Browse & Pager',
  cart_pay_at_venue: 'Pay at Venue',
  full_online_checkout: 'Online Checkout',
};

const SOURCE_LABELS: Record<string, string> = {
  auto_number: 'Auto Pager',
  pos_invoice: 'POS Receipt',
  online_order: 'Online Order',
  curbside: 'Curbside',
  counter_pickup: 'Counter Pickup',
  dine_in: 'Dine-In',
  drive_thru: 'Drive-Thru',
  pay_at_venue: 'Pay at Venue',
  pending_online: 'Pending Online',
  no_show: 'No-Show',
  webhook: 'POS Sync',
};

export function orderingModeLabel(mode: string | null | undefined): string {
  if (!mode) return '';
  return ORDERING_MODE_LABELS[mode] || humanizeEnum(mode);
}

/** `online_order` -> `Online Order`; known values use curated labels. */
export function humanizeEnum(value: string | null | undefined): string {
  if (!value) return '';
  if (SOURCE_LABELS[value]) return SOURCE_LABELS[value];
  return value
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/** 7 -> `7m`, 95 -> `1h 35m`, 3000 -> `>24h`. */
export function formatWaitMinutes(mins: number): string {
  const m = Math.max(0, Math.floor(Number(mins) || 0));
  if (m >= 1440) return '>24h';
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  }
  return `${m}m`;
}

/** Prep SLA averages: 0.2 -> `<1m`, 7.4 -> `7m`, 92 -> `1h 32m`. */
export function formatPrepAverage(mins: number | null | undefined): string {
  const v = Number(mins) || 0;
  if (v <= 0) return '—';
  if (v < 1) return '<1m';
  return formatWaitMinutes(Math.round(v));
}

/** `10.00` -> `10`, `12.5` -> `12.5` (for discount percentages). */
export function formatPercent(value: string | number | null | undefined): string {
  const n = Number(value) || 0;
  return `${Number.isInteger(n) ? n : Number(n.toFixed(2))}%`;
}
