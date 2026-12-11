import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { safeExternalHttpUrl } from '@shared/safeUrl';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Truck,
  Webhook,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { useManagerMenu, updateManagerMenu } from '@/lib/managerMenu';
import { useToast } from '@/hooks/use-toast';
import type { OrderingMode, PaymentGateway } from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';

export default function AdminDeliveryAndCommercePage() {
  const { toast } = useToast();
  const menuQuery = useManagerMenu();
  const cafe = menuQuery.data?.restaurant;

  const [slug, setSlug] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [orderingMode, setOrderingMode] = useState<OrderingMode>('browse_and_pager');
  const [paymentGateway, setPaymentGateway] = useState<PaymentGateway>('none');
  const [brandAccentHex, setBrandAccentHex] = useState('');
  const [googleMapsReviewUrl, setGoogleMapsReviewUrl] = useState('');
  const [reservationsEnabled, setReservationsEnabled] = useState(true);
  const [waitlistEnabled, setWaitlistEnabled] = useState(true);
  const [driveThruEnabled, setDriveThruEnabled] = useState(false);
  const [pagerMiniGameEnabled, setPagerMiniGameEnabled] = useState(true);
  const [slotIntervalMins, setSlotIntervalMins] = useState(30);
  const [defaultTurnDurationMins, setDefaultTurnDurationMins] = useState(90);
  const [reservationDepositAmount, setReservationDepositAmount] = useState('0');
  const [openTime, setOpenTime] = useState('08:00');
  const [closeTime, setCloseTime] = useState('23:00');

  // Isolated Payment Gateway Vault inputs (never pre-populated with raw secrets)
  const [gatewayEnvironment, setGatewayEnvironment] = useState<'sandbox' | 'live'>('sandbox');
  const [skipcashKeyId, setSkipcashKeyId] = useState('');
  const [skipcashSecret, setSkipcashSecret] = useState('');
  const [skipcashCheckoutUrl, setSkipcashCheckoutUrl] = useState('');
  const [sadadMerchantId, setSadadMerchantId] = useState('');
  const [sadadSecret, setSadadSecret] = useState('');
  const [sadadCheckoutUrl, setSadadCheckoutUrl] = useState('');
  const [posProvider, setPosProvider] = useState<'generic' | 'foodics' | 'square' | 'odoo'>('generic');
  const [posOutboundWebhookUrl, setPosOutboundWebhookUrl] = useState('');
  const [requireOrderPin, setRequireOrderPin] = useState(false);
  const [dailyOrderPin, setDailyOrderPin] = useState('');
  const [requirePhoneForPayAtVenue, setRequirePhoneForPayAtVenue] = useState(false);
  const [autoCloseTicketHours, setAutoCloseTicketHours] = useState(14);
  const [enforceOperatingHours, setEnforceOperatingHours] = useState(false);
  const [reservationCancelCutoffMins, setReservationCancelCutoffMins] = useState(0);
  const [reservationAutoRefundDeposit, setReservationAutoRefundDeposit] = useState(true);
  const [tippingEnabled, setTippingEnabled] = useState(false);
  const [scheduledOrdersEnabled, setScheduledOrdersEnabled] = useState(false);
  const [scheduledOrderLeadMins, setScheduledOrderLeadMins] = useState(30);
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(false);
  const [loyaltyTargetStamps, setLoyaltyTargetStamps] = useState(8);
  const [loyaltyRewardLabel, setLoyaltyRewardLabel] = useState('Free signature drink');
  const [revealedPosSecret, setRevealedPosSecret] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [platform, setPlatform] = useState<'talabat' | 'snoonu' | 'keeta' | 'custom'>('talabat');
  const [displayName, setDisplayName] = useState('Talabat Qatar');
  const [url, setUrl] = useState('');
  const [badgeEn, setBadgeEn] = useState('');
  const [badgeAr, setBadgeAr] = useState('');

  const hydratedCafeIdRef = useRef<string | null>(null);
  const hydratedPaymentRef = useRef<string | null>(null);

  useEffect(() => {
    if (!cafe) return;
    if (hydratedCafeIdRef.current === cafe.id) return;
    hydratedCafeIdRef.current = cafe.id;
    setSlug(cafe.slug || '');
    setCustomDomain(cafe.customDomain || '');
    setOrderingMode((cafe.orderingMode as OrderingMode) || 'browse_and_pager');
    setPaymentGateway((cafe.paymentGateway as PaymentGateway) || 'none');
    setBrandAccentHex(cafe.brandAccentHex || '');
    setGoogleMapsReviewUrl(cafe.googleMapsReviewUrl || '');
    setReservationsEnabled(cafe.reservationsEnabled ?? true);
    setWaitlistEnabled(cafe.waitlistEnabled ?? true);
    setDriveThruEnabled(cafe.driveThruEnabled ?? false);
    setPagerMiniGameEnabled(cafe.pagerMiniGameEnabled ?? true);
    setSlotIntervalMins(cafe.slotIntervalMins || 30);
    setDefaultTurnDurationMins(cafe.defaultTurnDurationMins || 90);
    setReservationDepositAmount(String(cafe.reservationDepositAmount || '0'));
    setOpenTime(cafe.openTime || '08:00');
    setCloseTime(cafe.closeTime || '23:00');
    const vcfg = resolveVenueConfig(cafe.venueConfig);
    setPosOutboundWebhookUrl(vcfg.posOutboundWebhookUrl || '');
    setRequireOrderPin(vcfg.requireOrderPin);
    setDailyOrderPin(vcfg.dailyOrderPin || '');
    setRequirePhoneForPayAtVenue(vcfg.requirePhoneForPayAtVenue);
    setAutoCloseTicketHours(vcfg.autoCloseTicketHours || 14);
    setEnforceOperatingHours(vcfg.enforceOperatingHours);
    setReservationCancelCutoffMins(vcfg.reservationCancelCutoffMins || 0);
    setReservationAutoRefundDeposit(vcfg.reservationAutoRefundDeposit);
    setTippingEnabled(vcfg.tippingEnabled);
    setScheduledOrdersEnabled(vcfg.scheduledOrdersEnabled);
    setScheduledOrderLeadMins(vcfg.scheduledOrderLeadMins || 30);
    setLoyaltyEnabled(vcfg.loyaltyEnabled);
    setLoyaltyTargetStamps(vcfg.loyaltyTargetStamps || 8);
    setLoyaltyRewardLabel(vcfg.loyaltyRewardLabel || 'Free signature drink');
  }, [cafe]);

  const paymentConfigQuery = useQuery<{
    gatewayEnvironment: 'sandbox' | 'live';
    skipcashKeyMasked: string | null;
    hasSkipcashSecret: boolean;
    skipcashCheckoutUrl: string;
    sadadMerchantMasked: string | null;
    hasSadadSecret: boolean;
    sadadCheckoutUrl: string;
    posProvider: 'generic' | 'foodics' | 'square' | 'odoo';
    hasPosWebhookSecret: boolean;
    posWebhookSecretMasked: string | null;
    updatedAt: string | null;
  }>({
    queryKey: ['/api/hospitality/payment-config'],
  });

  useEffect(() => {
    if (!paymentConfigQuery.data) return;
    const key = `${cafe?.id || ''}:${paymentConfigQuery.data.updatedAt || 'init'}`;
    if (hydratedPaymentRef.current === key) return;
    hydratedPaymentRef.current = key;
    setGatewayEnvironment(paymentConfigQuery.data.gatewayEnvironment || 'sandbox');
    setSkipcashCheckoutUrl(paymentConfigQuery.data.skipcashCheckoutUrl || '');
    setSadadCheckoutUrl(paymentConfigQuery.data.sadadCheckoutUrl || '');
    setPosProvider(paymentConfigQuery.data.posProvider || 'generic');
  }, [paymentConfigQuery.data, cafe?.id]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(k => (k === key ? null : k)), 2000);
  };

  const saveGatewayVault = useMutation({
    mutationFn: async (extra?: { generatePosSecret?: boolean }) => {
      const payload: Record<string, unknown> = {
        gatewayEnvironment,
        skipcashCheckoutUrl: skipcashCheckoutUrl.trim(),
        sadadCheckoutUrl: sadadCheckoutUrl.trim(),
        posProvider,
      };
      if (skipcashKeyId.trim()) payload.skipcashKeyId = skipcashKeyId.trim();
      if (skipcashSecret.trim()) payload.skipcashSecret = skipcashSecret.trim();
      if (sadadMerchantId.trim()) payload.sadadMerchantId = sadadMerchantId.trim();
      if (sadadSecret.trim()) payload.sadadSecret = sadadSecret.trim();
      if (extra?.generatePosSecret) payload.generatePosSecret = true;
      const res = await apiRequest('PUT', '/api/hospitality/payment-config', payload);
      return res.json();
    },
    onSuccess: data => {
      setSkipcashKeyId('');
      setSkipcashSecret('');
      setSadadMerchantId('');
      setSadadSecret('');
      if (data?.generatedPosSecretPlain) {
        setRevealedPosSecret(data.generatedPosSecretPlain);
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/payment-config'] });
      toast({
        title: data?.generatedPosSecretPlain
          ? 'POS webhook secret generated — copy it now'
          : 'Encrypted merchant payment & POS vault updated',
      });
    },
    onError: (e: Error) => toast({ title: 'Could not update payment vault', description: e.message, variant: 'destructive' }),
  });

  const testPosWebhookMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/pos/test-webhook', {});
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
      toast({
        title: `Synced POS Order ${data?.order?.orderNumber || ''}`,
        description: `Ticket #${data?.pager?.ticketCode || ''} pushed live to Prep Station & Silent Printer.`,
      });
    },
    onError: (e: Error) => toast({ title: 'POS test webhook failed', description: e.message, variant: 'destructive' }),
  });

  const domainCheckMutation = useMutation({
    mutationFn: async () => {
      const q = encodeURIComponent(customDomain.trim());
      const res = await fetch(`/api/hospitality/domain-check?domain=${q}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Could not verify domain');
      return res.json() as Promise<{
        domain: string | null;
        available: boolean;
        savedOnBranch: boolean;
        liveHttpsReachable: boolean;
        platformRootConfigured?: boolean;
        cloudflareSslStatus?: string | null;
        warning?: string | null;
        cnameTarget: string;
      }>;
    },
  });

  const aggQuery = useQuery<{ aggregators: any[] }>({
    queryKey: ['/api/hospitality/aggregators'],
  });

  const saveCommerce = useMutation({
    mutationFn: async () => {
      if (!cafe) throw new Error('Café not loaded');
      const res = await apiRequest('POST', '/api/restaurant', {
        name: cafe.name,
        slug: slug.trim().toLowerCase() || null,
        customDomain: customDomain.trim().toLowerCase() || null,
        orderingMode,
        paymentGateway,
        brandAccentHex: brandAccentHex.trim() || null,
        googleMapsReviewUrl: googleMapsReviewUrl.trim() || null,
        reservationsEnabled,
        waitlistEnabled,
        driveThruEnabled,
        pagerMiniGameEnabled,
        openTime,
        closeTime,
        slotIntervalMins: Number(slotIntervalMins) || 30,
        defaultTurnDurationMins: Number(defaultTurnDurationMins) || 90,
        reservationDepositAmount: String(Number(reservationDepositAmount || 0).toFixed(2)),
        venueConfig: {
          ...(cafe.venueConfig || {}),
          posOutboundWebhookUrl: posOutboundWebhookUrl.trim(),
          requireOrderPin,
          dailyOrderPin: dailyOrderPin.trim().toUpperCase(),
          requirePhoneForPayAtVenue,
          autoCloseTicketHours: Math.max(2, Math.min(72, Number(autoCloseTicketHours) || 14)),
          enforceOperatingHours,
          reservationCancelCutoffMins: Math.max(0, Math.min(2880, Number(reservationCancelCutoffMins) || 0)),
          reservationAutoRefundDeposit,
          tippingEnabled,
          scheduledOrdersEnabled,
          scheduledOrderLeadMins: Math.max(5, Math.min(480, Number(scheduledOrderLeadMins) || 30)),
          loyaltyEnabled,
          loyaltyTargetStamps: Math.max(2, Math.min(50, Number(loyaltyTargetStamps) || 8)),
          loyaltyRewardLabel: loyaltyRewardLabel.trim() || 'Free signature drink',
        },
      });
      return res.json();
    },
    onSuccess: updated => {
      updateManagerMenu(d => ({ ...d, restaurant: updated }));
      void queryClient.invalidateQueries({ queryKey: ['/api/manager-menu'] });
      toast({ title: 'Commerce, booking & hospitality settings saved' });
    },
    onError: (e: Error) => toast({ title: 'Could not save settings', description: e.message, variant: 'destructive' }),
  });

  const addAggregator = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/aggregators', {
        platform,
        displayName: displayName.trim(),
        url: url.trim(),
        badgeEn: badgeEn.trim() || null,
        badgeAr: badgeAr.trim() || null,
        order: aggQuery.data?.aggregators.length || 0,
      });
      return res.json();
    },
    onSuccess: () => {
      setUrl('');
      setBadgeEn('');
      setBadgeAr('');
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/aggregators'] });
      toast({ title: 'Aggregator storefront added' });
    },
    onError: (e: Error) => toast({ title: 'Could not add aggregator', description: e.message, variant: 'destructive' }),
  });

  const updateAggregator = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) => {
      const res = await apiRequest('PUT', `/api/hospitality/aggregators/${id}`, patch);
      return res.json();
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/aggregators'] }),
  });

  const deleteAggregator = useMutation({
    mutationFn: async (id: string) => apiRequest('DELETE', `/api/hospitality/aggregators/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/aggregators'] }),
  });

  const aggregators = aggQuery.data?.aggregators || [];

  async function moveAggregator(index: number, delta: -1 | 1) {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= aggregators.length) return;
    const a = aggregators[index];
    const b = aggregators[targetIdx];
    await Promise.all([
      apiRequest('PUT', `/api/hospitality/aggregators/${a.id}`, { order: targetIdx }),
      apiRequest('PUT', `/api/hospitality/aggregators/${b.id}`, { order: index }),
    ]);
    void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/aggregators'] });
  }

  return (
    <div className="space-y-6 max-w-[1200px]">
      <div className="pb-4 border-b border-border">
        <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">Ordering Modes, Payments &amp; Aggregators</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Switch between Browse &amp; Pager Only, Pay at Venue, or SkipCash/Sadad Online Checkout, configure reservation slot intervals &amp; deposits, and manage Talabat, Snoonu &amp; Keeta storefronts.
        </p>
      </div>

      <Tabs defaultValue="commerce" className="space-y-5">
        <TabsList className="flex flex-nowrap overflow-x-auto no-scrollbar h-auto gap-1 p-1 rounded-2xl max-w-full w-fit justify-start">
          <TabsTrigger value="commerce" className="min-h-10 rounded-xl cursor-pointer gap-1.5 whitespace-nowrap shrink-0">
            <CreditCard className="w-4 h-4 shrink-0" />
            <span>Ordering &amp; Booking</span>
          </TabsTrigger>
          <TabsTrigger value="payments" className="min-h-10 rounded-xl cursor-pointer gap-1.5 whitespace-nowrap shrink-0">
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>Payments Vault</span>
          </TabsTrigger>
          <TabsTrigger value="aggregators" className="min-h-10 rounded-xl cursor-pointer gap-1.5 whitespace-nowrap shrink-0">
            <Truck className="w-4 h-4 shrink-0" />
            <span>Delivery Apps ({aggregators.length})</span>
          </TabsTrigger>
          <TabsTrigger value="pos" className="min-h-10 rounded-xl cursor-pointer gap-1.5 whitespace-nowrap shrink-0">
            <Webhook className="w-4 h-4 shrink-0" />
            <span>POS Auto-Sync</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="commerce" className="mt-0">
          {/* Commerce & Hospitality Pillars Configuration */}
          <form
            onSubmit={e => {
              e.preventDefault();
              saveCommerce.mutate();
            }}
            className="manager-panel p-4 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-bold text-lg flex items-start gap-2">
                <CreditCard className="w-5 h-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
                <span>Branch Commerce, Booking Rules &amp; Feature Toggles</span>
              </h2>
              <Button type="submit" className="w-full sm:w-auto min-h-11 rounded-xl cursor-pointer gap-2" disabled={saveCommerce.isPending}>
                <Save className="w-4 h-4" />
                {saveCommerce.isPending ? 'Saving…' : 'Save Mode'}
              </Button>
            </div>

            <div className="grid md:grid-cols-3 gap-3">
              {[
                {
                  id: 'browse_and_pager',
                  title: 'Mode A · Browse & Pager Only',
                  desc: 'Reference customizer with zero cart/checkout, plus Virtual Pager, Reservations, Waitlist & Delivery.',
                },
                {
                  id: 'cart_pay_at_venue',
                  title: 'Mode B · Order Now & Pay at Venue',
                  desc: 'Guests submit dine-in, counter, or curbside orders straight to the live order queue and pay cash/POS on pickup.',
                },
                {
                  id: 'full_online_checkout',
                  title: 'Mode C · Full Online Checkout',
                  desc: 'Pre-paid checkout via SkipCash or Sadad (Apple Pay, Google Pay, NAPS, Visa/Mastercard) prior to prep queue release.',
                },
              ].map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setOrderingMode(m.id as OrderingMode)}
                  data-testid={`button-mode-${m.id}`}
                  className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                    orderingMode === m.id ? 'border-primary bg-primary/5' : 'border-border bg-card'
                  }`}
                >
                  <strong className="block text-sm">{m.title}</strong>
                  <p className="text-xs text-muted-foreground mt-1">{m.desc}</p>
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-4 items-end">
              <div className="lg:col-span-2 space-y-1.5">
                <Label className="text-xs">Branded URL Slug (/v/slug)</Label>
                <Input value={slug} onChange={e => setSlug(e.target.value)} placeholder="urban-lusail" className="min-h-11 font-mono" />
              </div>
              <div className="lg:col-span-2 space-y-1.5">
                <Label className="text-xs flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-primary shrink-0" />
                  <span>Custom Domain (optional)</span>
                </Label>
                <div className="flex gap-1.5">
                  <Input
                    value={customDomain}
                    onChange={e => setCustomDomain(e.target.value)}
                    placeholder="menu.yourbrand.qa"
                    data-testid="input-custom-domain"
                    className="min-h-11 font-mono text-xs flex-1 min-w-0"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => domainCheckMutation.mutate()}
                    disabled={!customDomain.trim() || domainCheckMutation.isPending}
                    className="min-h-11 px-3 cursor-pointer shrink-0 text-xs"
                  >
                    {domainCheckMutation.isPending ? '…' : 'Check DNS'}
                  </Button>
                </div>
                {domainCheckMutation.data?.domain && (
                  <div className="space-y-1 mt-1" role="status">
                    <p className="text-[11px] text-muted-foreground">
                      {!domainCheckMutation.data.available
                        ? 'Claimed by another venue.'
                        : domainCheckMutation.data.liveHttpsReachable
                          ? 'HTTPS active & reachable.'
                          : domainCheckMutation.data.platformRootConfigured
                            ? `Available — point CNAME to ${domainCheckMutation.data.cnameTarget}`
                            : 'Available in database — requires Cloudflare for SaaS custom root domain to issue SSL.'}
                    </p>
                    {domainCheckMutation.data.warning && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug">
                        {domainCheckMutation.data.warning}
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div className="lg:col-span-2 space-y-1.5">
                <Label className="text-xs">Qatar Payment Adapter</Label>
                <select
                  className="manager-select w-full min-h-11 text-sm"
                  value={paymentGateway}
                  onChange={e => setPaymentGateway(e.target.value as PaymentGateway)}
                >
                  <option value="none">Pay at Venue Only</option>
                  <option value="skipcash">SkipCash (Qatar Central Bank)</option>
                  <option value="sadad">Sadad Payment Gateway</option>
                </select>
              </div>
              <div className="lg:col-span-2 space-y-1.5">
                <Label className="text-xs">Custom Brand Hex (optional)</Label>
                <Input value={brandAccentHex} onChange={e => setBrandAccentHex(e.target.value)} placeholder="#6236FF" className="min-h-11 font-mono" />
              </div>
              <div className="lg:col-span-4 space-y-1.5">
                <Label className="text-xs">Google Maps Review Link</Label>
                <Input value={googleMapsReviewUrl} onChange={e => setGoogleMapsReviewUrl(e.target.value)} placeholder="https://g.page/r/..." className="min-h-11" />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4 pt-3 border-t items-end">
              <div className="space-y-1.5">
                <Label className="text-xs block">Opens At (24h)</Label>
                <Input
                  type="time"
                  value={openTime}
                  onChange={e => setOpenTime(e.target.value || '08:00')}
                  className="h-11 font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs block">Closes At (24h)</Label>
                <Input
                  type="time"
                  value={closeTime}
                  onChange={e => setCloseTime(e.target.value || '23:00')}
                  className="h-11 font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs block">Slot Interval (mins)</Label>
                <Input
                  type="number"
                  min={10}
                  max={180}
                  value={slotIntervalMins}
                  onChange={e => setSlotIntervalMins(Number(e.target.value) || 30)}
                  className="h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs block">Table Turn (mins)</Label>
                <Input
                  type="number"
                  min={15}
                  max={360}
                  value={defaultTurnDurationMins}
                  onChange={e => setDefaultTurnDurationMins(Number(e.target.value) || 90)}
                  className="h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs block">Deposit ({cafe?.currency || 'QAR'})</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={reservationDepositAmount}
                  onChange={e => setReservationDepositAmount(e.target.value)}
                  className="h-11 font-mono"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t text-sm">
              <label className="flex items-center justify-between gap-2 rounded-xl border p-3 cursor-pointer">
                <span>Table Reservations</span>
                <Switch checked={reservationsEnabled} onCheckedChange={setReservationsEnabled} />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl border p-3 cursor-pointer">
                <span>Walk-In Waitlist</span>
                <Switch checked={waitlistEnabled} onCheckedChange={setWaitlistEnabled} />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl border p-3 cursor-pointer">
                <span>Drive-Thru &amp; Curbside</span>
                <Switch checked={driveThruEnabled} onCheckedChange={setDriveThruEnabled} />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl border p-3 cursor-pointer">
                <span>Pager Wait Mini-Game</span>
                <Switch checked={pagerMiniGameEnabled} onCheckedChange={setPagerMiniGameEnabled} />
              </label>
            </div>

            <div className="rounded-2xl border bg-muted/25 p-4 space-y-3">
              <div>
                <strong className="text-sm block">Anti-Spam Guard &amp; Overnight Ticket Auto-Close</strong>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Protect Mode B (Pay at Venue) from remote fake orders and automatically archive stale tickets after closing.
                </p>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Require Daily Order PIN</span>
                  <Switch checked={requireOrderPin} onCheckedChange={setRequireOrderPin} />
                </label>
                <div className="space-y-1">
                  <Label className="text-xs">Daily Table / Counter PIN</Label>
                  <Input
                    value={dailyOrderPin}
                    onChange={e => setDailyOrderPin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))}
                    placeholder="e.g. 4820"
                    disabled={!requireOrderPin}
                    className="min-h-11 font-mono text-xs"
                  />
                </div>
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Require Phone (Pay at Venue)</span>
                  <Switch checked={requirePhoneForPayAtVenue} onCheckedChange={setRequirePhoneForPayAtVenue} />
                </label>
                <div className="space-y-1">
                  <Label className="text-xs">Auto-Close Stale Tickets (hrs)</Label>
                  <Input
                    type="number"
                    min={2}
                    max={72}
                    value={autoCloseTicketHours}
                    onChange={e => setAutoCloseTicketHours(Number(e.target.value) || 14)}
                    className="min-h-11 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="pt-3 border-t grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Enforce Operating Hours</span>
                  <Switch checked={enforceOperatingHours} onCheckedChange={setEnforceOperatingHours} />
                </label>
                <div className="space-y-1">
                  <Label className="text-xs">Booking Cancel Cutoff (mins)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={2880}
                    value={reservationCancelCutoffMins}
                    onChange={e => setReservationCancelCutoffMins(Number(e.target.value) || 0)}
                    placeholder="0 = anytime, 120 = 2h"
                    className="min-h-11 font-mono text-xs"
                  />
                </div>
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Auto-Refund Cancelled Deposits</span>
                  <Switch checked={reservationAutoRefundDeposit} onCheckedChange={setReservationAutoRefundDeposit} />
                </label>
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Enable Guest Tipping</span>
                  <Switch checked={tippingEnabled} onCheckedChange={setTippingEnabled} />
                </label>
              </div>

              <div className="pt-3 border-t grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Scheduled Pre-Orders</span>
                  <Switch checked={scheduledOrdersEnabled} onCheckedChange={setScheduledOrdersEnabled} />
                </label>
                <div className="space-y-1">
                  <Label className="text-xs">Min Lead Time (mins)</Label>
                  <Input
                    type="number"
                    min={5}
                    max={480}
                    disabled={!scheduledOrdersEnabled}
                    value={scheduledOrderLeadMins}
                    onChange={e => setScheduledOrderLeadMins(Number(e.target.value) || 30)}
                    className="min-h-11 font-mono text-xs"
                  />
                </div>
                <label className="flex items-center justify-between gap-2 p-3 rounded-xl border bg-card cursor-pointer min-h-11">
                  <span className="text-xs font-semibold">Loyalty Stamp Card</span>
                  <Switch checked={loyaltyEnabled} onCheckedChange={setLoyaltyEnabled} />
                </label>
                <div className="space-y-1">
                  <Label className="text-xs">Stamps for Reward</Label>
                  <Input
                    type="number"
                    min={2}
                    max={50}
                    disabled={!loyaltyEnabled}
                    value={loyaltyTargetStamps}
                    onChange={e => setLoyaltyTargetStamps(Number(e.target.value) || 8)}
                    className="min-h-11 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Reward Label</Label>
                  <Input
                    disabled={!loyaltyEnabled}
                    value={loyaltyRewardLabel}
                    onChange={e => setLoyaltyRewardLabel(e.target.value)}
                    placeholder="Free signature drink"
                    className="min-h-11 text-xs"
                  />
                </div>
              </div>
            </div>
          </form>
        </TabsContent>

        <TabsContent value="payments" className="mt-0">
          {/* Isolated Merchant Payment Gateway Vault */}
      <form
        onSubmit={e => {
          e.preventDefault();
          saveGatewayVault.mutate(undefined);
        }}
        className="manager-panel p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-lg flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-primary" />
              Merchant Payment Gateway Vault (SkipCash &amp; Sadad)
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Encrypted at rest with AES-256-GCM and excluded from JSON/SQL backups. Switch between interactive Sandbox testing and Live Production hosted checkout.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border p-1 bg-muted/40">
              {(['sandbox', 'live'] as const).map(env => (
                <button
                  key={env}
                  type="button"
                  onClick={() => setGatewayEnvironment(env)}
                  data-testid={`button-gateway-env-${env}`}
                  className={`min-h-9 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    gatewayEnvironment === env
                      ? env === 'live'
                        ? 'bg-[#6236FF] text-white'
                        : 'bg-[#17132E] text-white'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {env === 'live' ? 'Live Production' : 'Sandbox Mode'}
                </button>
              ))}
            </div>
            <Button type="submit" variant="outline" className="cursor-pointer gap-2 min-h-11" disabled={saveGatewayVault.isPending}>
              <ShieldCheck className="w-4 h-4 text-primary" />
              <span>{saveGatewayVault.isPending ? 'Encrypting…' : 'Save Gateway Vault'}</span>
            </Button>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-2xl border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <strong className="text-sm">SkipCash (Qatar Central Bank)</strong>
              <Badge variant={paymentConfigQuery.data?.hasSkipcashSecret ? 'default' : 'outline'}>
                {paymentConfigQuery.data?.hasSkipcashSecret
                  ? `Vault Active (${paymentConfigQuery.data.skipcashKeyMasked || 'Secret Stored'})`
                  : 'Sandbox HMAC Mode'}
              </Badge>
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs">Key ID</Label>
                <Input
                  value={skipcashKeyId}
                  onChange={e => setSkipcashKeyId(e.target.value)}
                  placeholder={paymentConfigQuery.data?.skipcashKeyMasked || 'sk_live_...'}
                  className="h-10 font-mono text-xs"
                />
              </div>
              <div>
                <Label className="text-xs">Webhook / Signing Secret</Label>
                <Input
                  type="password"
                  value={skipcashSecret}
                  onChange={e => setSkipcashSecret(e.target.value)}
                  placeholder={paymentConfigQuery.data?.hasSkipcashSecret ? '••••••••••••' : 'Enter secret…'}
                  className="h-10 text-xs"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Hosted Checkout Endpoint (optional)</Label>
              <Input
                value={skipcashCheckoutUrl}
                onChange={e => setSkipcashCheckoutUrl(e.target.value)}
                placeholder="https://api.skipcash.app/v1/payments"
                className="h-10 font-mono text-xs"
              />
            </div>
          </div>

          <div className="rounded-2xl border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <strong className="text-sm">Sadad Qatar</strong>
              <Badge variant={paymentConfigQuery.data?.hasSadadSecret ? 'default' : 'outline'}>
                {paymentConfigQuery.data?.hasSadadSecret
                  ? `Vault Active (${paymentConfigQuery.data.sadadMerchantMasked || 'Secret Stored'})`
                  : 'Sandbox HMAC Mode'}
              </Badge>
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs">Merchant ID</Label>
                <Input
                  value={sadadMerchantId}
                  onChange={e => setSadadMerchantId(e.target.value)}
                  placeholder={paymentConfigQuery.data?.sadadMerchantMasked || 'SADAD-QA-...'}
                  className="h-10 font-mono text-xs"
                />
              </div>
              <div>
                <Label className="text-xs">Secret Key</Label>
                <Input
                  type="password"
                  value={sadadSecret}
                  onChange={e => setSadadSecret(e.target.value)}
                  placeholder={paymentConfigQuery.data?.hasSadadSecret ? '••••••••••••' : 'Enter secret…'}
                  className="h-10 text-xs"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Hosted Checkout Endpoint (optional)</Label>
              <Input
                value={sadadCheckoutUrl}
                onChange={e => setSadadCheckoutUrl(e.target.value)}
                placeholder="https://api.sadadqa.com/checkout"
                className="h-10 font-mono text-xs"
              />
            </div>
          </div>
        </div>
      </form>
        </TabsContent>

        <TabsContent value="pos" className="mt-0">
          {/* POS Auto-Sync Webhook Bridge (Foodics · Square · Odoo · Generic) */}
      <section className="manager-panel p-6 space-y-4" data-testid="section-pos-webhook-bridge">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-lg flex items-center gap-2">
              <Webhook className="w-5 h-5 text-primary" />
              POS Auto-Sync Webhook Bridge (Foodics · Square · Odoo · Custom POS)
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Zero double-entry: when a cashier rings an order on your external POS, dingzi automatically creates the paid KDS ticket, arms any coaster tag, and prints the kitchen prep chit.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={testPosWebhookMutation.isPending}
              onClick={() => testPosWebhookMutation.mutate()}
              data-testid="button-test-pos-webhook"
              className="min-h-11 cursor-pointer gap-1.5"
            >
              <Send className="w-4 h-4 text-primary" />
              <span>{testPosWebhookMutation.isPending ? 'Dispatching…' : 'Send Test POS Order'}</span>
            </Button>
            <Button
              type="button"
              disabled={saveGatewayVault.isPending}
              onClick={() => saveGatewayVault.mutate({ generatePosSecret: true })}
              data-testid="button-generate-pos-secret"
              className="min-h-11 bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5"
            >
              <RefreshCw className="w-4 h-4" />
              <span>
                {paymentConfigQuery.data?.hasPosWebhookSecret ? 'Rotate Webhook Secret' : 'Generate Webhook Secret'}
              </span>
            </Button>
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <Label className="text-xs">External POS Adapter</Label>
            <select
              className="manager-select w-full min-h-11 text-sm"
              value={posProvider}
              onChange={e => setPosProvider(e.target.value as any)}
            >
              <option value="generic">Generic JSON / Custom POS</option>
              <option value="foodics">Foodics Cloud POS (GCC)</option>
              <option value="square">Square POS</option>
              <option value="odoo">Odoo POS</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <Label className="text-xs">Branch Inbound Webhook Endpoint (POST)</Label>
            <div className="flex gap-2">
              <Input
                readOnly
                value={cafe ? `${window.location.origin}/api/webhooks/pos/${cafe.id}` : ''}
                className="min-h-11 font-mono text-xs bg-muted/40"
              />
              <Button
                type="button"
                variant="outline"
                disabled={!cafe}
                onClick={() =>
                  cafe && copyText('pos-url', `${window.location.origin}/api/webhooks/pos/${cafe.id}`)
                }
                className="min-h-11 px-3 cursor-pointer shrink-0 gap-1.5"
              >
                {copiedKey === 'pos-url' ? <Check className="w-4 h-4 text-primary" /> : <Copy className="w-4 h-4" />}
                <span>{copiedKey === 'pos-url' ? 'Copied' : 'Copy URL'}</span>
              </Button>
            </div>
          </div>
        </div>

        {revealedPosSecret ? (
          <div className="rounded-2xl border-2 border-[#6236FF] bg-[#EFEAFF] text-[#17132E] dark:bg-[#241E42] dark:text-white p-4 space-y-2" role="status">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs text-[#4B1FE0] dark:text-[#C8FF42] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Copy your new POS Webhook Secret now (shown once):
              </strong>
              <Button
                type="button"
                size="sm"
                onClick={() => copyText('pos-sec', revealedPosSecret)}
                className="min-h-11 bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5"
              >
                {copiedKey === 'pos-sec' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedKey === 'pos-sec' ? 'Secret Copied' : 'Copy Secret'}</span>
              </Button>
            </div>
            <code className="block font-mono text-xs bg-white text-[#17132E] dark:bg-[#17132E] dark:text-[#C8FF42] rounded-xl px-3 py-2 border border-[#E5E2F2] dark:border-[#312959] break-all">
              {revealedPosSecret}
            </code>
            <p className="text-[11px] text-[#57507A] dark:text-white/75">
              Authenticate via <code className="font-mono">Authorization: Bearer &lt;secret&gt;</code> or HMAC-SHA256 in{' '}
              <code className="font-mono">X-Dingzi-Signature: sha256=&lt;hex&gt;</code>.
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground rounded-xl border bg-muted/30 px-3.5 py-2.5">
            <span>
              Signing Secret Status:{' '}
              <strong className="text-foreground font-mono">
                {paymentConfigQuery.data?.hasPosWebhookSecret
                  ? `Active (${paymentConfigQuery.data.posWebhookSecretMasked || 'Encrypted'})`
                  : 'Not generated yet — click Generate Webhook Secret above'}
              </strong>
            </span>
            <span>Idempotent by invoice number</span>
          </div>
        )}

        <div className="pt-3 border-t space-y-2">
          <Label className="text-xs font-semibold block">
            Outbound POS Push Webhook URL (Two-Way Sync: dingzi -&gt; Foodics / Odoo / Square / Middleware)
          </Label>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              value={posOutboundWebhookUrl}
              onChange={e => setPosOutboundWebhookUrl(e.target.value)}
              placeholder="https://pos-bridge.yourcafe.qa/webhooks/dingzi"
              className="min-h-11 font-mono text-xs flex-1"
            />
            <Button
              type="button"
              variant="outline"
              disabled={saveCommerce.isPending}
              onClick={() => saveCommerce.mutate()}
              className="min-h-11 px-4 cursor-pointer shrink-0"
            >
              {saveCommerce.isPending ? 'Saving…' : 'Save Outbound URL'}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Whenever guests place or pay for an order in dingzi (or staff issues a refund), dingzi sends an HMAC-SHA256 signed JSON POST (<code className="font-mono">X-Dingzi-Signature</code>, <code className="font-mono">X-Dingzi-Event</code>) to this HTTPS endpoint.
          </p>
        </div>
      </section>
        </TabsContent>

        <TabsContent value="aggregators" className="mt-0">
          {/* Aggregator Storefront Hub */}
      <section className="manager-panel p-6 space-y-4">
        <h2 className="font-bold text-lg flex items-center gap-2">
          <Truck className="w-5 h-5 text-primary" />
          Aggregator Delivery Storefront Hub (Talabat · Snoonu · Keeta)
        </h2>
        <form
          onSubmit={e => {
            e.preventDefault();
            addAggregator.mutate();
          }}
          className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <Label className="text-xs">Platform</Label>
            <select
              className="manager-select w-full h-10 text-sm"
              value={platform}
              onChange={e => {
                const p = e.target.value as any;
                setPlatform(p);
                const defaults: Record<string, string> = {
                  talabat: 'Talabat Qatar',
                  snoonu: 'Snoonu',
                  keeta: 'Keeta Qatar',
                  custom: 'Delivery Partner',
                };
                setDisplayName(defaults[p]);
              }}
            >
              <option value="talabat">Talabat Qatar</option>
              <option value="snoonu">Snoonu</option>
              <option value="keeta">Keeta Qatar</option>
              <option value="custom">Custom App</option>
            </select>
          </div>
          <div>
            <Label className="text-xs">Display Name *</Label>
            <Input value={displayName} onChange={e => setDisplayName(e.target.value)} required className="h-10" />
          </div>
          <div className="lg:col-span-2">
            <Label className="text-xs">Storefront URL *</Label>
            <Input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://www.talabat.com/qatar/..." required className="h-10" />
          </div>
          <Button type="submit" className="h-10 cursor-pointer gap-1" disabled={!url.trim() || addAggregator.isPending}>
            <Plus className="w-4 h-4" />
            Add Partner
          </Button>
          <div className="lg:col-span-2">
            <Label className="text-xs">Promo Badge (EN)</Label>
            <Input value={badgeEn} onChange={e => setBadgeEn(e.target.value)} placeholder="Fastest in Lusail" className="h-10" />
          </div>
          <div className="lg:col-span-2">
            <Label className="text-xs">Promo Badge (AR)</Label>
            <Input value={badgeAr} onChange={e => setBadgeAr(e.target.value)} placeholder="الأسرع في لوسيل" className="h-10" />
          </div>
        </form>

        <div className="space-y-2 pt-3">
          {aggregators.length === 0 ? (
            <p className="text-xs text-muted-foreground">No delivery partner links configured yet.</p>
          ) : (
            aggregators.map((agg, idx) => (
              <div
                key={agg.id}
                className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 text-sm ${
                  agg.isActive === false ? 'opacity-60 border-dashed' : ''
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Badge className="uppercase">{agg.platform}</Badge>
                  <strong>{agg.displayName}</strong>
                  {agg.badgeEn && <span className="text-xs text-primary">· {agg.badgeEn}</span>}
                  {safeExternalHttpUrl(agg.url) && (
                    <a
                      href={safeExternalHttpUrl(agg.url)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-muted-foreground hover:underline inline-flex items-center gap-1"
                    >
                      Open <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer mr-1">
                    <Switch
                      checked={agg.isActive !== false}
                      onCheckedChange={isActive => updateAggregator.mutate({ id: agg.id, patch: { isActive } })}
                    />
                    <span>{agg.isActive !== false ? 'Active' : 'Paused'}</span>
                  </label>
                  <button
                    type="button"
                    disabled={idx === 0}
                    aria-label={`Move ${agg.displayName} up`}
                    onClick={() => void moveAggregator(idx, -1)}
                    className="w-11 h-11 rounded-xl border hover:bg-muted grid place-items-center disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === aggregators.length - 1}
                    aria-label={`Move ${agg.displayName} down`}
                    onClick={() => void moveAggregator(idx, 1)}
                    className="w-11 h-11 rounded-xl border hover:bg-muted grid place-items-center disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteAggregator.mutate(agg.id)}
                    className="w-11 h-11 rounded-xl text-muted-foreground hover:text-destructive hover:bg-destructive/10 grid place-items-center cursor-pointer"
                    aria-label={`Delete ${agg.displayName}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
