import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRightLeft, CreditCard, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { useStaffLanguage } from '@/lib/staffI18n';
import type { GuestOrder, MenuItem } from '@shared/schema';
import { formatTenderLabel } from '@shared/venueConfig';

export function SettleOrderTenderDialog({
  order,
  acceptedTenders,
  onClose,
}: {
  order: GuestOrder | null;
  acceptedTenders: string[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { lang } = useStaffLanguage();
  const defaultTender = acceptedTenders[0] || 'cash';
  const [mode, setMode] = useState<'single' | 'split'>('single');
  const [tenderMethod, setTenderMethod] = useState(defaultTender);
  const [splitFirstTender, setSplitFirstTender] = useState(acceptedTenders[0] || 'cash');
  const [splitSecondTender, setSplitSecondTender] = useState(acceptedTenders[1] || 'card_pos');
  const [splitFirstAmount, setSplitFirstAmount] = useState('');
  const [tipInput, setTipInput] = useState('');

  const settleMutation = useMutation({
    mutationFn: async () => {
      if (!order) return null;
      const totalNum = Number(order.total || 0);
      const tipNum = tipInput.trim() ? Math.max(0, Number(tipInput)) : 0;
      const payload: Record<string, unknown> = { paymentStatus: 'paid' };
      if (tipNum > 0 && Number.isFinite(tipNum)) payload.tipAmount = tipNum;

      if (mode === 'split') {
        const firstAmt = Math.max(0, Number(splitFirstAmount || 0));
        const secondAmt = Math.max(0, Number((totalNum - firstAmt).toFixed(2)));
        if (firstAmt <= 0 || secondAmt <= 0) {
          throw new Error('Split amounts must both be greater than zero and add up to the order total.');
        }
        payload.splitTenders = [
          { method: splitFirstTender, amount: firstAmt },
          { method: splitSecondTender, amount: secondAmt },
        ];
      } else {
        payload.tenderMethod = tenderMethod;
      }
      const res = await apiRequest('POST', `/api/hospitality/orders/${order.id}/payment-status`, payload);
      return res.json();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/z-report'] });
      toast({
        title: `Settled ${order?.orderNumber || ''}`,
        description:
          mode === 'split'
            ? `Split recorded (${formatTenderLabel(splitFirstTender, lang)} + ${formatTenderLabel(splitSecondTender, lang)}).`
            : `Recorded under ${formatTenderLabel(tenderMethod, lang)} on Shift Z-Report.`,
      });
      setTipInput('');
      setSplitFirstAmount('');
      setMode('single');
      onClose();
    },
    onError: (e: Error) => toast({ title: 'Settlement failed', description: e.message, variant: 'destructive' }),
  });

  const totalNum = Number(order?.total || 0);
  const splitRemaining = Math.max(0, totalNum - Number(splitFirstAmount || 0));

  return (
    <Dialog open={Boolean(order)} onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-w-md rounded-3xl">
        {order && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-primary" />
                <span>Settle · {order.orderNumber}</span>
              </DialogTitle>
              <DialogDescription>
                Choose cash, card terminal, or split tender so your end-of-day Z-Report balances to the penny.
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={e => {
                e.preventDefault();
                settleMutation.mutate();
              }}
              className="space-y-4 text-sm"
            >
              <div className="rounded-2xl border bg-muted/40 p-3 flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Order Total</span>
                <strong className="font-mono text-base">
                  {order.total} {order.currency}
                </strong>
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted p-1">
                <button
                  type="button"
                  onClick={() => setMode('single')}
                  className={`min-h-10 rounded-lg text-xs font-semibold cursor-pointer ${
                    mode === 'single' ? 'bg-[#6236FF] text-white' : 'text-muted-foreground'
                  }`}
                >
                  Single Tender
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('split');
                    if (!splitFirstAmount) setSplitFirstAmount((totalNum / 2).toFixed(2));
                  }}
                  className={`min-h-10 rounded-lg text-xs font-semibold cursor-pointer ${
                    mode === 'split' ? 'bg-[#6236FF] text-white' : 'text-muted-foreground'
                  }`}
                >
                  Split Bill
                </button>
              </div>

              {mode === 'single' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {acceptedTenders.map(key => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTenderMethod(key)}
                      className={`min-h-11 px-3 py-2 rounded-xl border-2 text-xs font-semibold cursor-pointer transition-colors ${
                        tenderMethod === key
                          ? 'border-[#6236FF] bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C8FF42]'
                          : 'border-border bg-card hover:bg-muted/50'
                      }`}
                    >
                      {formatTenderLabel(key, lang)}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-2.5 rounded-2xl border p-3 bg-muted/20">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">First Tender</Label>
                      <select
                        className="manager-select w-full h-10 text-xs mt-1"
                        value={splitFirstTender}
                        onChange={e => setSplitFirstTender(e.target.value)}
                      >
                        {acceptedTenders.map(k => (
                          <option key={k} value={k}>
                            {formatTenderLabel(k, lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label className="text-xs">Amount ({order.currency})</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={Math.max(0.01, totalNum - 0.01).toFixed(2)}
                        value={splitFirstAmount}
                        onChange={e => setSplitFirstAmount(e.target.value)}
                        className="h-10 font-mono text-xs mt-1"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 items-end">
                    <div>
                      <Label className="text-xs">Second Tender</Label>
                      <select
                        className="manager-select w-full h-10 text-xs mt-1"
                        value={splitSecondTender}
                        onChange={e => setSplitSecondTender(e.target.value)}
                      >
                        {acceptedTenders.map(k => (
                          <option key={k} value={k}>
                            {formatTenderLabel(k, lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="h-10 rounded-xl border bg-background px-3 flex items-center justify-between text-xs font-mono">
                      <span className="text-muted-foreground">Rem:</span>
                      <strong>{splitRemaining.toFixed(2)}</strong>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <Label className="text-xs">Tip / Gratuity (optional, {order.currency})</Label>
                <Input
                  type="number"
                  step="0.50"
                  min="0"
                  value={tipInput}
                  onChange={e => setTipInput(e.target.value)}
                  placeholder="0.00"
                  className="min-h-11 font-mono mt-1"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" onClick={onClose} className="min-h-11 rounded-xl cursor-pointer">
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={settleMutation.isPending}
                  className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5"
                  data-testid="button-confirm-tender-settle"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>{settleMutation.isPending ? 'Settling…' : 'Confirm Paid'}</span>
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EditOpenOrderDialog({
  order,
  menuItems,
  onClose,
}: {
  order: GuestOrder | null;
  menuItems: MenuItem[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [addItemId, setAddItemId] = useState('');
  const [addQty, setAddQty] = useState(1);

  const editMutation = useMutation({
    mutationFn: async (operations: any[]) => {
      if (!order) return null;
      const res = await apiRequest('PATCH', `/api/hospitality/orders/${order.id}/items`, { operations });
      return res.json();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
      setAddItemId('');
      setAddQty(1);
      toast({ title: 'Order updated & recalculated' });
      onClose();
    },
    onError: (e: Error) => toast({ title: 'Could not update order', description: e.message, variant: 'destructive' }),
  });

  return (
    <Dialog open={Boolean(order)} onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-w-lg rounded-3xl max-h-[90vh] overflow-y-auto">
        {order && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-primary" />
                <span>Edit Open Order · {order.orderNumber}</span>
              </DialogTitle>
              <DialogDescription>
                Adjust item quantities, void a line, or add a dish before payment settlement.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              {(order.lineItems || []).map((line, idx) => (
                <div key={idx} className="rounded-2xl border p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <strong className="block truncate">{line.name}</strong>
                    <span className="text-xs font-mono text-muted-foreground">
                      {line.unitTotal} × {line.quantity} = {line.lineTotal} {order.currency}
                    </span>
                  </div>
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={editMutation.isPending}
                      onClick={() =>
                        editMutation.mutate([{ op: 'set_qty', lineIndex: idx, quantity: Math.max(0, line.quantity - 1) }])
                      }
                      className="h-10 w-10 rounded-xl cursor-pointer"
                      aria-label={`Decrease ${line.name}`}
                    >
                      {line.quantity <= 1 ? <Trash2 className="w-4 h-4 text-destructive" /> : <Minus className="w-4 h-4" />}
                    </Button>
                    <span className="w-7 text-center font-mono font-bold text-xs">{line.quantity}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={editMutation.isPending}
                      onClick={() => editMutation.mutate([{ op: 'set_qty', lineIndex: idx, quantity: line.quantity + 1 }])}
                      className="h-10 w-10 rounded-xl cursor-pointer"
                      aria-label={`Increase ${line.name}`}
                    >
                      <Plus className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}

              <div className="pt-3 border-t space-y-2">
                <Label className="text-xs font-semibold">Add Item to Order</Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    className="manager-select flex-1 h-11 text-xs"
                    value={addItemId}
                    onChange={e => setAddItemId(e.target.value)}
                  >
                    <option value="">Choose menu item…</option>
                    {menuItems.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.discount || item.price} {order.currency})
                      </option>
                    ))}
                  </select>
                  <Input
                    type="number"
                    min={1}
                    max={25}
                    value={addQty}
                    onChange={e => setAddQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-20 h-11 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    disabled={!addItemId || editMutation.isPending}
                    onClick={() => editMutation.mutate([{ op: 'add_item', menuItemId: addItemId, quantity: addQty }])}
                    className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer shrink-0"
                  >
                    Add
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TransferTableTabDialog({
  fromTableCode,
  onClose,
}: {
  fromTableCode: string | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [toTableCode, setToTableCode] = useState('');

  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!fromTableCode || !toTableCode.trim()) return null;
      const res = await apiRequest('POST', '/api/hospitality/table-tab/transfer', {
        fromTableCode,
        toTableCode: toTableCode.trim().toUpperCase(),
      });
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/floor'] });
      toast({
        title: `Moved Table ${fromTableCode} -> ${data?.toTableCode || toTableCode}`,
        description: `${data?.transferredOrders?.length || 0} open order(s) transferred.`,
      });
      setToTableCode('');
      onClose();
    },
    onError: (e: Error) => toast({ title: 'Transfer failed', description: e.message, variant: 'destructive' }),
  });

  return (
    <Dialog open={Boolean(fromTableCode)} onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-w-sm rounded-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-primary" />
            <span>Transfer Table {fromTableCode}</span>
          </DialogTitle>
          <DialogDescription>
            Move all open unpaid rounds and service calls to another table code.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={e => {
            e.preventDefault();
            transferMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <Label htmlFor="transfer-dest-table" className="text-xs">Destination Table Code</Label>
            <Input
              id="transfer-dest-table"
              value={toTableCode}
              onChange={e => setToTableCode(e.target.value.toUpperCase())}
              placeholder="e.g. T-09"
              required
              className="min-h-11 font-mono uppercase mt-1"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="min-h-11 rounded-xl cursor-pointer">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!toTableCode.trim() || transferMutation.isPending}
              className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer"
            >
              {transferMutation.isPending ? 'Moving…' : 'Transfer Tab'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
