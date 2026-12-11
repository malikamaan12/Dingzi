import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, Minus, Plus, Printer, Split, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import {
  buildStandaloneReceiptHtml,
  computeReceiptFeeBreakdown,
  printHtmlSlip,
  type BrandReceiptVenue,
} from '@/lib/printBrandedReceipt';
import { computeSeatSubChecks, expandOrderUnits } from '@shared/splitBill';
import { resolveVenueConfig } from '@shared/venueConfig';
import type { GuestOrder } from '@shared/schema';

export function SplitByItemDialog({
  open,
  onOpenChange,
  order,
  venue,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: GuestOrder | null;
  venue: BrandReceiptVenue | null;
}) {
  const { toast } = useToast();
  const [seatCount, setSeatCount] = useState(2);
  const [assignments, setAssignments] = useState<Record<string, number>>({});
  const [paidSeats, setPaidSeats] = useState<Record<number, boolean>>({});

  const units = useMemo(() => expandOrderUnits(order?.lineItems || []), [order]);

  useEffect(() => {
    if (!order || !open) return;
    setSeatCount(2);
    const initial: Record<string, number> = {};
    expandOrderUnits(order.lineItems || []).forEach((u, idx) => {
      initial[u.unitId] = (idx % 2) + 1;
    });
    setAssignments(initial);
    setPaidSeats({});
  }, [order, open]);

  const cfg = useMemo(() => resolveVenueConfig(venue?.venueConfig), [venue?.venueConfig]);
  const fees = useMemo(
    () => (order ? computeReceiptFeeBreakdown(order, cfg) : null),
    [order, cfg],
  );

  const seatChecks = useMemo(() => {
    if (!order || !fees) return [];
    return computeSeatSubChecks({
      units,
      assignments,
      seatCount,
      orderDiscountCents: Math.round(Number(fees.discountAmount) * 100),
      orderServiceCents: Math.round(Number(fees.serviceChargeAmount) * 100),
      orderTaxCents: Math.round(Number(fees.taxAmount) * 100),
      orderTotalCents: Math.round(Number(fees.total) * 100),
    });
  }, [order, fees, units, assignments, seatCount]);

  const settleSplitMutation = useMutation({
    mutationFn: async () => {
      if (!order) throw new Error('No order selected');
      const occupied = seatChecks.filter(s => s.units.length > 0);
      const summary = occupied.map(s => `G${s.seatIndex}:${s.total}`).join(' | ');
      const res = await apiRequest('POST', `/api/hospitality/orders/${order.id}/payment-status`, {
        paymentStatus: 'paid',
        paymentTender: 'split',
        paymentReference: `SPLIT(${occupied.length}) ${summary}`.slice(0, 120),
      });
      return res.json();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
      toast({
        title: `Settled ${order?.orderNumber} as Split Check`,
        description: 'Recorded per-seat split totals on the order ledger and Z-Report.',
      });
      onOpenChange(false);
    },
    onError: (e: Error) => toast({ title: 'Could not settle split bill', description: e.message, variant: 'destructive' }),
  });

  if (!order || !venue) return null;

  const isPayAtVenue = order.paymentStatus === 'pay_at_venue';

  const distributeRoundRobin = (count: number) => {
    const next: Record<string, number> = {};
    units.forEach((u, idx) => {
      next[u.unitId] = (idx % count) + 1;
    });
    setAssignments(next);
  };

  const printSeatReceipt = (seatIndex: number) => {
    const seat = seatChecks.find(s => s.seatIndex === seatIndex);
    if (!seat || seat.collapsedLines.length === 0) return;
    const html = buildStandaloneReceiptHtml({
      venue,
      order: {
        ...order,
        orderNumber: `${order.orderNumber}-G${seat.seatIndex}`,
        customerName: `${order.customerName || 'Guest'} (${seat.label})`,
        subtotal: seat.subtotal,
        discountAmount: seat.discountAmount,
        total: seat.total,
        lineItems: seat.collapsedLines,
        paymentStatus: paidSeats[seat.seatIndex] ? 'paid' : order.paymentStatus,
      },
      mode: 'customer_receipt',
    });
    printHtmlSlip(html);
  };

  const occupiedSeats = seatChecks.filter(s => s.units.length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto rounded-3xl" data-testid="dialog-split-by-item">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Split className="w-5 h-5 text-[#6236FF]" />
            <span>Split Bill by Item · {order.orderNumber}</span>
          </DialogTitle>
          <DialogDescription>
            Assign each item to a guest seat. Discount, service charge, and VAT prorate automatically with exact cent rounding.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Seat Count Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-[#F6F5FC] dark:bg-muted/40 p-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Users className="w-4 h-4 text-[#6236FF]" />
              <span>Guests / Seats</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="icon"
                variant="outline"
                disabled={seatCount <= 2}
                onClick={() => {
                  const next = Math.max(2, seatCount - 1);
                  setSeatCount(next);
                  setAssignments(prev => {
                    const updated: Record<string, number> = {};
                    for (const [k, v] of Object.entries(prev)) {
                      updated[k] = Math.min(next, v);
                    }
                    return updated;
                  });
                }}
                aria-label="Decrease guest seats"
                className="h-10 w-10 rounded-xl cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </Button>
              <span className="font-mono font-bold text-base w-8 text-center" data-testid="text-split-seat-count">
                {seatCount}
              </span>
              <Button
                type="button"
                size="icon"
                variant="outline"
                disabled={seatCount >= 8}
                onClick={() => setSeatCount(c => Math.min(8, c + 1))}
                aria-label="Increase guest seats"
                className="h-10 w-10 rounded-xl cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => distributeRoundRobin(seatCount)}
                className="min-h-10 rounded-xl cursor-pointer text-xs ms-1"
              >
                Auto-Distribute
              </Button>
            </div>
          </div>

          {/* Per-Unit Assignment Matrix */}
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Tap a seat number for each item ({units.length} unit{units.length === 1 ? '' : 's'})
            </div>
            <div className="divide-y rounded-2xl border overflow-hidden bg-card">
              {units.map(unit => {
                const assignedSeat = assignments[unit.unitId] ?? 1;
                return (
                  <div
                    key={unit.unitId}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                        <span>{unit.line.name}</span>
                        {unit.line.variantLabel && (
                          <span className="text-xs text-muted-foreground">({unit.line.variantLabel})</span>
                        )}
                        {unit.totalUnitsInLine > 1 && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            #{unit.unitNumber} of {unit.totalUnitsInLine}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-xs text-muted-foreground">
                        {(unit.unitCents / 100).toFixed(2)} {order.currency}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Array.from({ length: seatCount }, (_, idx) => {
                        const sNum = idx + 1;
                        const active = assignedSeat === sNum;
                        return (
                          <button
                            key={sNum}
                            type="button"
                            onClick={() => setAssignments(prev => ({ ...prev, [unit.unitId]: sNum }))}
                            className={`min-h-10 min-w-11 px-2.5 rounded-xl text-xs font-bold font-mono transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#6236FF] text-white shadow-xs'
                                : 'bg-[#F6F5FC] dark:bg-muted text-foreground border border-[#E5E2F2] dark:border-border hover:bg-[#EFEAFF]'
                            }`}
                          >
                            G{sNum}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Seat Sub-Checks & Individual 80mm Sub-Receipt Print */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {seatChecks.map(seat => {
              const isSeatPaid = Boolean(paidSeats[seat.seatIndex]) || !isPayAtVenue;
              return (
                <div
                  key={seat.seatIndex}
                  data-testid={`card-split-seat-${seat.seatIndex}`}
                  className="rounded-2xl border p-3.5 space-y-2.5 bg-card"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <strong className="text-sm font-bold">{seat.label}</strong>
                      <Badge variant="outline" className="text-[11px] font-mono">
                        {seat.units.length} item{seat.units.length === 1 ? '' : 's'}
                      </Badge>
                    </div>
                    <strong className="font-mono text-base font-extrabold text-[#4B1FE0] dark:text-[#C8FF42]">
                      {seat.total} {order.currency}
                    </strong>
                  </div>

                  {seat.collapsedLines.length > 0 ? (
                    <ul className="text-xs text-muted-foreground space-y-0.5 border-t pt-2">
                      {seat.collapsedLines.map((li, idx) => (
                        <li key={idx} className="flex justify-between gap-2">
                          <span className="truncate">
                            {li.quantity}× {li.name}
                          </span>
                          <span className="font-mono shrink-0">{li.lineTotal}</span>
                        </li>
                      ))}
                      {(seat.discountCents > 0 || seat.taxCents > 0 || seat.serviceCents > 0) && (
                        <li className="pt-1 border-t text-[11px] flex justify-between">
                          <span>Prorated fees/disc</span>
                          <span className="font-mono">
                            {seat.discountCents > 0 ? `-${seat.discountAmount} ` : ''}
                            {seat.taxCents > 0 ? `+${seat.taxAmount} tax ` : ''}
                            {seat.serviceCents > 0 ? `+${seat.serviceChargeAmount} svc` : ''}
                          </span>
                        </li>
                      )}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">No items assigned</p>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={seat.collapsedLines.length === 0}
                      onClick={() => printSeatReceipt(seat.seatIndex)}
                      className="flex-1 min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print Slip</span>
                    </Button>
                    {isPayAtVenue && seat.collapsedLines.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant={isSeatPaid ? 'default' : 'outline'}
                        onClick={() =>
                          setPaidSeats(prev => ({ ...prev, [seat.seatIndex]: !prev[seat.seatIndex] }))
                        }
                        className={`min-h-10 rounded-xl cursor-pointer gap-1 text-xs ${
                          isSeatPaid ? 'bg-[#C8FF42] text-[#17132E] hover:bg-[#b8ee34]' : ''
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isSeatPaid ? 'Collected' : 'Mark Paid'}</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer Total Check + Settle Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t">
            <div className="text-xs text-muted-foreground">
              Order Total:{' '}
              <strong className="font-mono text-sm text-foreground">
                {order.total} {order.currency}
              </strong>{' '}
              across <strong className="text-foreground">{occupiedSeats.length}</strong> active seat(s)
            </div>
            {isPayAtVenue && (
              <Button
                type="button"
                disabled={settleSplitMutation.isPending || occupiedSeats.length === 0}
                onClick={() => settleSplitMutation.mutate()}
                data-testid="button-confirm-split-settle"
                className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-2"
              >
                <CreditCard className="w-4 h-4" />
                <span>
                  {settleSplitMutation.isPending ? 'Settling Split Check…' : 'Settle Order as Split Bill'}
                </span>
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
