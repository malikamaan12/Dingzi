import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Copy, Percent, Plus, Tag, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import type { PromoCode, PromoDiscountType } from '@shared/schema';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currency: string;
}

export function PromoCodesStudioDialog({ open, onOpenChange, currency }: Props) {
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [labelAr, setLabelAr] = useState('');
  const [discountType, setDiscountType] = useState<PromoDiscountType>('percentage');
  const [discountValue, setDiscountValue] = useState('10');
  const [minOrderSubtotal, setMinOrderSubtotal] = useState('0');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [expiresDate, setExpiresDate] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const promosQuery = useQuery<{ promos: PromoCode[]; currency: string }>({
    queryKey: ['/api/hospitality/promos'],
    enabled: open,
  });

  const createPromoMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/promos', {
        code: code.trim().toUpperCase(),
        label: label.trim() || null,
        labelAr: labelAr.trim() || null,
        discountType,
        discountValue: Number(discountValue),
        minOrderSubtotal: Number(minOrderSubtotal || 0),
        maxDiscountAmount: maxDiscountAmount.trim() ? Number(maxDiscountAmount) : null,
        maxUses: maxUses.trim() ? parseInt(maxUses, 10) : null,
        expiresAt: expiresDate ? new Date(`${expiresDate}T23:59:59Z`).toISOString() : null,
        isActive: true,
      });
      return res.json();
    },
    onSuccess: data => {
      setCode('');
      setLabel('');
      setLabelAr('');
      setMaxDiscountAmount('');
      setMaxUses('');
      setExpiresDate('');
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/promos'] });
      toast({ title: `Promo code ${data.promo.code} is active` });
    },
    onError: (e: Error) => {
      toast({ title: 'Could not create promo code', description: e.message, variant: 'destructive' });
    },
  });

  const togglePromoMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest('PATCH', `/api/hospitality/promos/${id}`, { isActive });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/promos'] });
    },
    onError: (e: Error) => {
      toast({ title: 'Could not update promo code', description: e.message, variant: 'destructive' });
    },
  });

  const deletePromoMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest('DELETE', `/api/hospitality/promos/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/promos'] });
      toast({ title: 'Promo code removed' });
    },
    onError: (e: Error) => {
      toast({ title: 'Could not delete promo code', description: e.message, variant: 'destructive' });
    },
  });

  const promos = promosQuery.data?.promos || [];

  function applyQuickPreset(preset: {
    code: string;
    type: PromoDiscountType;
    val: string;
    min: string;
    title: string;
    titleAr: string;
  }) {
    setCode(preset.code);
    setDiscountType(preset.type);
    setDiscountValue(preset.val);
    setMinOrderSubtotal(preset.min);
    setLabel(preset.title);
    setLabelAr(preset.titleAr);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto rounded-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Tag className="w-5 h-5 text-[#6236FF]" />
            <span>Promo &amp; Loyalty Discount Codes</span>
          </DialogTitle>
          <DialogDescription>
            Create percentage or fixed {currency} promo codes redeemable on QR Guest Checkout and Counter POS.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground font-medium me-1">Quick presets:</span>
            {[
              {
                code: 'WELCOME10',
                type: 'percentage' as const,
                val: '10',
                min: '0',
                title: 'Welcome 10% Off',
                titleAr: 'خصم ترحيبي ١٠٪',
              },
              {
                code: 'LUNCH15',
                type: 'percentage' as const,
                val: '15',
                min: '40',
                title: 'Lunch 15% Off (40+)',
                titleAr: 'خصم الغداء ١٥٪',
              },
              {
                code: 'VIP25',
                type: 'fixed' as const,
                val: '25',
                min: '80',
                title: `25 ${currency} Off`,
                titleAr: `خصم ٢٥ ${currency}`,
              },
            ].map(p => (
              <button
                key={p.code}
                type="button"
                onClick={() => applyQuickPreset(p)}
                className="min-h-10 px-3 rounded-full border border-[#E5E2F2] dark:border-border bg-[#F6F5FC] dark:bg-muted hover:bg-[#EFEAFF] dark:hover:bg-[#312959] text-[#4B1FE0] dark:text-[#C4B5FD] font-mono font-bold cursor-pointer"
              >
                {p.code}
              </button>
            ))}
          </div>

          {/* Create Form */}
          <form
            onSubmit={e => {
              e.preventDefault();
              if (code.trim().length >= 2) createPromoMutation.mutate();
            }}
            data-testid="form-create-promo-code"
            className="rounded-2xl border bg-muted/25 p-4 space-y-3.5"
          >
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="promo-code" className="text-xs">
                  Promo Code *
                </Label>
                <Input
                  id="promo-code"
                  required
                  maxLength={32}
                  value={code}
                  onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                  placeholder="OPENING15"
                  data-testid="input-promo-code-name"
                  className="min-h-11 font-mono uppercase mt-1"
                />
              </div>

              <div>
                <Label className="text-xs">Discount Type</Label>
                <select
                  value={discountType}
                  onChange={e => setDiscountType(e.target.value as PromoDiscountType)}
                  data-testid="select-promo-discount-type"
                  className="manager-select w-full min-h-11 text-xs mt-1"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed Amount ({currency})</option>
                </select>
              </div>

              <div>
                <Label htmlFor="promo-val" className="text-xs">
                  {discountType === 'percentage' ? 'Discount % *' : `Amount (${currency}) *`}
                </Label>
                <Input
                  id="promo-val"
                  type="number"
                  step="0.01"
                  min="0.5"
                  max={discountType === 'percentage' ? '100' : '99999'}
                  required
                  value={discountValue}
                  onChange={e => setDiscountValue(e.target.value)}
                  data-testid="input-promo-discount-value"
                  className="min-h-11 font-mono mt-1"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="promo-label" className="text-xs">
                  Guest Label (English)
                </Label>
                <Input
                  id="promo-label"
                  value={label}
                  onChange={e => setLabel(e.target.value)}
                  placeholder="Grand Opening Offer"
                  className="min-h-11 mt-1"
                />
              </div>
              <div>
                <Label htmlFor="promo-label-ar" className="text-xs">
                  Arabic Label (optional)
                </Label>
                <Input
                  id="promo-label-ar"
                  dir="rtl"
                  value={labelAr}
                  onChange={e => setLabelAr(e.target.value)}
                  placeholder="عرض الافتتاح"
                  className="min-h-11 mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <Label htmlFor="promo-min" className="text-xs">
                  Min Order ({currency})
                </Label>
                <Input
                  id="promo-min"
                  type="number"
                  min="0"
                  step="1"
                  value={minOrderSubtotal}
                  onChange={e => setMinOrderSubtotal(e.target.value)}
                  className="min-h-11 font-mono mt-1"
                />
              </div>

              <div>
                <Label htmlFor="promo-cap" className="text-xs">
                  Max Cap ({currency})
                </Label>
                <Input
                  id="promo-cap"
                  type="number"
                  min="0"
                  step="1"
                  disabled={discountType === 'fixed'}
                  value={maxDiscountAmount}
                  onChange={e => setMaxDiscountAmount(e.target.value)}
                  placeholder="Optional"
                  className="min-h-11 font-mono mt-1"
                />
              </div>

              <div>
                <Label htmlFor="promo-uses" className="text-xs">
                  Usage Limit
                </Label>
                <Input
                  id="promo-uses"
                  type="number"
                  min="1"
                  step="1"
                  value={maxUses}
                  onChange={e => setMaxUses(e.target.value)}
                  placeholder="Unlimited"
                  className="min-h-11 font-mono mt-1"
                />
              </div>

              <div>
                <Label htmlFor="promo-exp" className="text-xs">
                  Expires On
                </Label>
                <Input
                  id="promo-exp"
                  type="date"
                  value={expiresDate}
                  onChange={e => setExpiresDate(e.target.value)}
                  className="min-h-11 font-mono text-xs mt-1"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={createPromoMutation.isPending || code.trim().length < 2}
                data-testid="button-save-promo-code"
                className="min-h-11 px-5 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{createPromoMutation.isPending ? 'Saving…' : 'Create Promo Code'}</span>
              </Button>
            </div>
          </form>

          {/* Existing Promo Codes */}
          <div className="space-y-2.5" data-testid="list-branch-promo-codes">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
              Branch Promo Codes ({promos.length})
            </h3>

            {promos.length === 0 ? (
              <div className="rounded-2xl border border-dashed p-6 text-center text-xs text-muted-foreground">
                No promo codes yet. Click a quick preset above or create a custom code.
              </div>
            ) : (
              promos.map(p => (
                <div
                  key={p.id}
                  className="rounded-2xl border bg-card p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-[#17132E] text-[#C8FF42] font-mono text-xs font-black">
                        {p.code}
                      </span>
                      <Badge className="bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C8FF42] border-0 font-mono font-bold gap-1">
                        <Percent className="w-3 h-3" />
                        {p.discountType === 'percentage'
                          ? `${Number(p.discountValue)}% OFF`
                          : `${Number(p.discountValue).toFixed(2)} ${currency} OFF`}
                      </Badge>
                      {p.label && <span className="text-xs font-semibold truncate">{p.label}</span>}
                    </div>
                    <p className="text-[11px] text-muted-foreground font-mono">
                      Used {p.usedCount}
                      {p.maxUses ? ` / ${p.maxUses}` : ' (unlimited)'}
                      {Number(p.minOrderSubtotal) > 0
                        ? ` · Min ${Number(p.minOrderSubtotal).toFixed(2)} ${currency}`
                        : ''}
                      {p.maxDiscountAmount ? ` · Cap ${Number(p.maxDiscountAmount).toFixed(2)} ${currency}` : ''}
                      {p.expiresAt ? ` · Exp ${new Date(p.expiresAt).toISOString().slice(0, 10)}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Copy ${p.code}`}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(p.code);
                          setCopiedId(p.id);
                          window.setTimeout(() => setCopiedId(null), 1800);
                        } catch {}
                      }}
                      className="h-10 w-10 rounded-xl cursor-pointer"
                    >
                      {copiedId === p.id ? (
                        <Check className="w-4 h-4 text-[#6236FF]" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </Button>
                    <Switch
                      aria-label={`Toggle ${p.code}`}
                      checked={p.isActive}
                      onCheckedChange={checked => togglePromoMutation.mutate({ id: p.id, isActive: checked })}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${p.code}`}
                      onClick={() => deletePromoMutation.mutate(p.id)}
                      className="h-10 w-10 rounded-xl text-destructive hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
