import { useState } from 'react';
import { Link } from 'wouter';
import { useMutation } from '@tanstack/react-query';
import {
  BellRing,
  CheckCircle2,
  ExternalLink,
  Monitor,
  Palette,
  Printer,
  Sparkles,
  UtensilsCrossed,
  Volume2,
  X,
} from 'lucide-react';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { printWelcomeHandoffSheet } from '@/lib/printWelcomeHandoffSheet';
import { publicExperienceOrigin } from '@shared/menuIdentity';
import type { Restaurant } from '@shared/schema';

interface LaunchpadProps {
  cafe: Restaurant;
  totalItems: number;
  visibleItems: number;
  completionPct: number;
  testRingVerifiedAt: string | null;
  onDismiss: () => void;
}

const QUICK_STARTER_OPTIONS = [
  { id: 'specialty_cafe', label: 'Specialty Café (6 EN/AR)' },
  { id: 'casual_dining', label: 'Casual Dining (6 EN/AR)' },
  { id: 'artisan_dessert', label: 'Dessert Lounge (4 EN/AR)' },
  { id: 'traditional_majlis', label: 'Karak & Majlis (4 EN/AR)' },
] as const;

export function VenueOnboardingLaunchpad({
  cafe,
  totalItems,
  visibleItems,
  completionPct,
  testRingVerifiedAt,
  onDismiss,
}: LaunchpadProps) {
  const { toast } = useToast();
  const [selectedTemplate, setSelectedTemplate] =
    useState<(typeof QUICK_STARTER_OPTIONS)[number]['id']>('specialty_cafe');
  const [testTicket, setTestTicket] = useState<{ ticketCode: string; trackingToken: string; status: string } | null>(
    null,
  );
  const [printingPack, setPrintingPack] = useState(false);
  const [expanded, setExpanded] = useState(() => completionPct < 100);

  const publicBase = publicExperienceOrigin(typeof window !== 'undefined' ? window.location.origin : '');
  const slugOrId = cafe.slug || cafe.id;
  const clearScreenUrl = `${publicBase}/screen/${slugOrId}`;
  const testPagerUrl = testTicket ? `${publicBase}/pager/${testTicket.trackingToken}` : '';

  const seedMenuMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/onboarding/seed-starter-menu', {
        template: selectedTemplate,
      });
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/manager-menu'] });
      toast({
        title: `Loaded ${data.menuItemsCreated} bilingual starter dishes`,
        description: 'Open Menu Items anytime to customize prices or photos.',
      });
    },
    onError: (e: Error) =>
      toast({ title: 'Could not load starter menu', description: e.message, variant: 'destructive' }),
  });

  const createTestPagerMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/onboarding/test-pager', {});
      return res.json();
    },
    onSuccess: data => {
      setTestTicket(data.ticket);
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/dashboard'] });
      toast({
        title: 'Test Pager TEST-01 armed',
        description: 'Scan the QR on your phone, then click Ring My Phone Now.',
      });
    },
    onError: (e: Error) =>
      toast({ title: 'Could not create test pager', description: e.message, variant: 'destructive' }),
  });

  const ringTestPagerMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/onboarding/test-pager/ring', {});
      return res.json();
    },
    onSuccess: data => {
      setTestTicket(data.ticket);
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/manager-menu'] });
      toast({
        title: 'Ding! Test chime dispatched',
        description: 'Lock-screen pager ring verified for this venue.',
      });
    },
    onError: (e: Error) =>
      toast({ title: 'Could not ring test pager', description: e.message, variant: 'destructive' }),
  });

  async function handlePrintSetupSheet() {
    setPrintingPack(true);
    try {
      const res = await apiRequest('GET', '/api/hospitality/onboarding/handoff-summary');
      const summary = await res.json();
      await printWelcomeHandoffSheet({
        cafeName: summary.cafe.name,
        cafeNameAr: summary.cafe.nameAr,
        slug: summary.cafe.slug || cafe.id,
        tenantName: summary.tenantName,
        orderingMode: summary.cafe.orderingMode,
        openingHours: summary.cafe.openingHours,
        ownerEmail: summary.ownerEmail,
        staffRoster: summary.staffRoster,
        counts: summary.counts,
      });
    } catch (e: any) {
      toast({ title: 'Could not prepare setup sheet', description: e.message, variant: 'destructive' });
    } finally {
      setPrintingPack(false);
    }
  }

  const brandReady = Boolean(cafe.slug && (cafe.openingHours || cafe.openTime));
  const menuReady = totalItems > 0 && visibleItems > 0;
  const ringVerified = Boolean(testRingVerifiedAt);

  if (!expanded) {
    return (
      <section
        data-testid="venue-onboarding-launchpad"
        className="rounded-2xl bg-[#17132E] text-white border border-[#2C2452] px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-bold shrink-0">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Launchpad · {completionPct}%</span>
          </span>
          <p className="text-xs sm:text-sm text-white/90 font-medium">
            {ringVerified
              ? `${cafe.name} setup & lock-screen ring verified.`
              : `Setup complete — run a 10-second test ring on your phone to finish Day-1 check.`}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            onClick={() => setExpanded(true)}
            className="min-h-10 rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-bold cursor-pointer gap-1.5 text-xs"
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>{ringVerified ? 'Open Checklist' : 'Run Test Ring'}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            data-testid="button-dismiss-onboarding-guide"
            className="min-h-10 rounded-xl text-white/70 hover:text-white hover:bg-white/10 cursor-pointer text-xs"
          >
            Hide
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      data-testid="venue-onboarding-launchpad"
      className="rounded-2xl bg-[#17132E] text-white border border-[#2C2452] p-5 sm:p-6 space-y-5 shadow-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-extrabold">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Day-1 Go-Live Launchpad</span>
            </span>
            <span className="font-mono text-xs text-white/75">
              {completionPct}% Setup · {ringVerified ? 'Test Ring Verified' : 'Verify Lock-Screen Ring'}
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-display font-extrabold">
            Finish setting up {cafe.name} in 4 quick checks
          </h2>
          <p className="text-xs sm:text-sm text-white/75 max-w-2xl">
            Confirm your brand &amp; receipt style, verify your menu, print the counter QR &amp; tablet PIN sheet, and test-ring your own phone before welcoming guests.
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onDismiss}
          data-testid="button-dismiss-onboarding-guide"
          className="min-h-10 rounded-xl text-white/75 hover:text-white hover:bg-white/10 cursor-pointer gap-1.5"
        >
          <X className="w-4 h-4" />
          <span>Hide Guide</span>
        </Button>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* Step 1: Brand, Hours & Receipt */}
        <div className="rounded-2xl bg-[#241E42] border border-white/10 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-[#C8FF42] font-bold">STEP 1</span>
              {brandReady && <CheckCircle2 className="w-4 h-4 text-[#C8FF42]" aria-hidden="true" />}
            </div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Palette className="w-4 h-4 text-[#C8FF42]" />
              <span>Brand, Logo &amp; Receipt</span>
            </h3>
            <p className="text-xs text-white/75 leading-relaxed">
              {cafe.logoUrl
                ? 'Logo, hours, and branded thermal receipt are active.'
                : 'Upload your venue logo, set hours, and choose your 80mm receipt template.'}
            </p>
          </div>
          <Button
            asChild
            size="sm"
            variant="outline"
            className="min-h-11 w-full rounded-xl border-white/20 bg-[#17132E] text-white hover:bg-[#312959] cursor-pointer"
          >
            <Link href="/admin/restaurant">Open Brand &amp; Receipt Studio</Link>
          </Button>
        </div>

        {/* Step 2: Menu Check or 1-Click Starter Pack */}
        <div className="rounded-2xl bg-[#241E42] border border-white/10 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-[#C8FF42] font-bold">STEP 2</span>
              {menuReady && <CheckCircle2 className="w-4 h-4 text-[#C8FF42]" aria-hidden="true" />}
            </div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <UtensilsCrossed className="w-4 h-4 text-[#C8FF42]" />
              <span>Digital Menu ({visibleItems} Live)</span>
            </h3>
            {totalItems === 0 ? (
              <div className="space-y-2 pt-0.5">
                <p className="text-xs text-white/75">Load a bilingual starter menu in one click:</p>
                <select
                  aria-label="Choose starter menu concept"
                  value={selectedTemplate}
                  onChange={e => setSelectedTemplate(e.target.value as any)}
                  className="w-full min-h-10 rounded-xl bg-[#17132E] border border-white/20 px-2.5 text-xs text-white"
                >
                  {QUICK_STARTER_OPTIONS.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-xs text-white/75 leading-relaxed">
                {visibleItems} dishes published on <span className="font-mono">/v/{slugOrId}</span>. Add photos, modifiers, or sizes anytime.
              </p>
            )}
          </div>

          {totalItems === 0 ? (
            <Button
              type="button"
              size="sm"
              disabled={seedMenuMutation.isPending}
              onClick={() => seedMenuMutation.mutate()}
              data-testid="button-launchpad-seed-menu"
              className="min-h-11 w-full rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer"
            >
              {seedMenuMutation.isPending ? 'Loading Dishes…' : 'Load Starter Menu'}
            </Button>
          ) : (
            <Button
              asChild
              size="sm"
              variant="outline"
              className="min-h-11 w-full rounded-xl border-white/20 bg-[#17132E] text-white hover:bg-[#312959] cursor-pointer"
            >
              <Link href="/admin/menu">Review Menu Items</Link>
            </Button>
          )}
        </div>

        {/* Step 3: Counter QR Screen & Printable Tablet PIN Sheet */}
        <div className="rounded-2xl bg-[#241E42] border border-white/10 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-[#C8FF42] font-bold">STEP 3</span>
              <Badge className="bg-[#17132E] text-[#C8FF42] border border-white/15 font-mono text-[10px]">
                Code: {slugOrId}
              </Badge>
            </div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Monitor className="w-4 h-4 text-[#C8FF42]" />
              <span>Tablets &amp; Counter Screen</span>
            </h3>
            <p className="text-xs text-white/75 leading-relaxed">
              Print the 1-page QR &amp; Station PIN sheet for your cashier and kitchen tablets, or launch the Counter Clear Screen.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              disabled={printingPack}
              onClick={() => void handlePrintSetupSheet()}
              data-testid="button-launchpad-print-pack"
              className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-1 px-2.5 text-xs"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>{printingPack ? 'Wait…' : 'Setup Sheet'}</span>
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className="min-h-11 rounded-xl border-white/20 bg-[#17132E] text-white hover:bg-[#312959] cursor-pointer gap-1 px-2.5 text-xs"
            >
              <a href={clearScreenUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>Clear Screen</span>
              </a>
            </Button>
          </div>
        </div>

        {/* Step 4: Live Lock-Screen Pager Dry-Run */}
        <div className="rounded-2xl bg-[#241E42] border border-[#C8FF42]/35 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-[#C8FF42] font-bold">STEP 4</span>
              {ringVerified && (
                <span className="px-2 py-0.5 rounded-full bg-[#C8FF42] text-[#17132E] text-[10px] font-extrabold">
                  Verified
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <BellRing className="w-4 h-4 text-[#C8FF42]" />
              <span>Test Lock-Screen Ring</span>
            </h3>

            {testTicket ? (
              <div className="flex items-center gap-2.5 pt-1">
                <LocalQrBox url={testPagerUrl} size={76} />
                <div className="space-y-1 text-[11px] min-w-0">
                  <strong className="block font-mono text-[#C8FF42]">{testTicket.ticketCode}</strong>
                  <span className="text-white/75 block leading-snug">
                    Scan on your phone or{' '}
                    <a
                      href={testPagerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#C8FF42] underline font-semibold"
                    >
                      open pass
                    </a>
                    , then ring below.
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-white/75 leading-relaxed">
                Issue dry-run pager <strong className="font-mono text-white">TEST-01</strong>, scan on your phone, and fire a real lock-screen chime.
              </p>
            )}
          </div>

          {!testTicket ? (
            <Button
              type="button"
              size="sm"
              disabled={createTestPagerMutation.isPending}
              onClick={() => createTestPagerMutation.mutate()}
              data-testid="button-launchpad-start-test-pager"
              className="min-h-11 w-full rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-extrabold cursor-pointer gap-1.5"
            >
              <BellRing className="w-4 h-4" />
              <span>{createTestPagerMutation.isPending ? 'Arming…' : 'Start Test Pager'}</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={ringTestPagerMutation.isPending}
              onClick={() => ringTestPagerMutation.mutate()}
              data-testid="button-launchpad-ring-test-pager"
              className="min-h-11 w-full rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-extrabold cursor-pointer gap-1.5"
            >
              <Volume2 className="w-4 h-4" />
              <span>{ringTestPagerMutation.isPending ? 'Ringing…' : 'Ring My Phone Now'}</span>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
