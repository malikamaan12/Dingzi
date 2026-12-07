import { useState } from 'react';
import { Link } from 'wouter';
import {
  BellRing,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Info,
  Monitor,
  QrCode,
  ShieldCheck,
  Smartphone,
  Users,
  UtensilsCrossed,
  Wifi,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { publicExperienceOrigin } from '@shared/menuIdentity';

interface QrMechanismExplainerProps {
  cafeId: string;
  cafeName: string;
  cafeSlug?: string | null;
  onQuickCreatePreset?: (preset: {
    tagCode: string;
    label: string;
    targetType: 'venue_menu' | 'dining_table' | 'waitlist_join';
  }) => void;
  onBulkCoasters?: () => void;
  canManageTags?: boolean;
}

export function QrMechanismExplainer({
  cafeId,
  cafeName,
  cafeSlug,
  onQuickCreatePreset,
  onBulkCoasters,
  canManageTags = true,
}: QrMechanismExplainerProps) {
  const { toast } = useToast();
  const [copiedScreen, setCopiedScreen] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicBase = publicExperienceOrigin(origin);
  const publicScreenUrl = `${publicBase}/screen/${cafeSlug || cafeId}`;

  return (
    <div className="space-y-4">
      {/* Compact Counter Tablet Display Bar */}
      <section className="rounded-2xl bg-[#17132E] text-white border border-[#241E42] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#C8FF42] text-[#17132E] text-[11px] font-extrabold">
              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Silent Counter QR Screen</span>
            </span>
            <span className="text-xs text-white/65">
              Auto-displays each guest&apos;s private pager QR at {cafeName}
            </span>
          </div>
          <p className="text-sm font-semibold text-white/95">
            Turn any counter tablet or stand into a live guest handoff QR screen
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            asChild
            className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-1.5"
          >
            <Link href="/admin/counter-display" data-testid="link-open-counter-display">
              <Monitor className="w-4 h-4" />
              <span>Live Counter Screen</span>
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="min-h-11 rounded-xl border-white/20 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5 text-xs"
          >
            <a href={publicScreenUrl} target="_blank" rel="noreferrer" data-testid="link-open-public-screen">
              <ExternalLink className="w-4 h-4" />
              <span>Kiosk Stand</span>
            </a>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(publicScreenUrl);
                setCopiedScreen(true);
                toast({ title: 'Kiosk QR screen link copied' });
                setTimeout(() => setCopiedScreen(false), 1800);
              } catch {}
            }}
            className="min-h-11 rounded-xl border-white/20 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5 text-xs"
          >
            {copiedScreen ? <Check className="w-4 h-4 text-[#C8FF42]" /> : <Copy className="w-4 h-4" />}
            <span>{copiedScreen ? 'Copied' : 'Copy Link'}</span>
          </Button>
        </div>
      </section>

      {/* Quick Presets + Collapsible 1-to-1 Mechanism Explainer */}
      <section className="manager-panel p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {canManageTags && onQuickCreatePreset && (
              <>
                <span className="text-xs font-bold text-muted-foreground me-1">Quick Tag Presets:</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onQuickCreatePreset({
                      tagCode: 'MENU-COUNTER',
                      label: 'Counter Menu Stand',
                      targetType: 'venue_menu',
                    })
                  }
                  className="min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs"
                >
                  <UtensilsCrossed className="w-3.5 h-3.5 text-[#6236FF]" />
                  <span>+ Counter Menu QR</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onQuickCreatePreset({
                      tagCode: 'TABLE-01',
                      label: 'Dining Table QR/NFC',
                      targetType: 'dining_table',
                    })
                  }
                  className="min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs"
                >
                  <QrCode className="w-3.5 h-3.5 text-[#6236FF]" />
                  <span>+ Table QR/NFC</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onQuickCreatePreset({
                      tagCode: 'WAITLIST-DOOR',
                      label: 'Entrance Waitlist Stand',
                      targetType: 'waitlist_join',
                    })
                  }
                  className="min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs"
                >
                  <Users className="w-3.5 h-3.5 text-[#6236FF]" />
                  <span>+ Waitlist QR</span>
                </Button>
              </>
            )}
            {canManageTags && onBulkCoasters && (
              <Button
                type="button"
                size="sm"
                onClick={onBulkCoasters}
                data-testid="button-seed-nfc-coasters"
                className="min-h-10 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5 text-xs font-semibold"
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>+ 5 NFC Pager Coasters</span>
              </Button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setHowItWorksOpen(v => !v)}
            aria-expanded={howItWorksOpen}
            className="min-h-10 px-3 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs font-semibold text-foreground inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Info className="w-3.5 h-3.5 text-[#6236FF]" aria-hidden="true" />
            <span>How 1-to-1 ringing works</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${howItWorksOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>

        {howItWorksOpen && (
          <div className="grid md:grid-cols-3 gap-3 pt-3 border-t border-border">
            <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="w-7 h-7 rounded-lg bg-[#6236FF] text-white font-mono font-bold text-xs grid place-items-center">
                  1
                </span>
                <QrCode className="w-4 h-4 text-[#6236FF]" aria-hidden="true" />
              </div>
              <strong className="block text-sm font-bold">Guest Scans QR or Taps NFC</strong>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Guests order from a Table/Menu QR, scan their ticket QR on the Counter Screen, or tap a reusable NFC
                coaster (such as COASTER-01) — zero app download.
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="w-7 h-7 rounded-lg bg-[#6236FF] text-white font-mono font-bold text-xs grid place-items-center">
                  2
                </span>
                <Smartphone className="w-4 h-4 text-[#6236FF]" aria-hidden="true" />
              </div>
              <strong className="block text-sm font-bold">1-to-1 Ticket Locks to Their Phone</strong>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Each order gets an isolated secret pass link. The Counter Screen clears immediately after scan so the
                next guest never sees the same ticket.
              </p>
            </div>

            <div className="rounded-2xl border border-[#17132E] bg-[#C8FF42] text-[#17132E] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="w-7 h-7 rounded-lg bg-[#17132E] text-[#C8FF42] font-mono font-bold text-xs grid place-items-center">
                  3
                </span>
                <BellRing className="w-4 h-4 text-[#17132E]" aria-hidden="true" />
              </div>
              <strong className="block text-sm font-extrabold">Only That Guest&apos;s Phone Rings</strong>
              <p className="text-xs text-[#17132E]/85 leading-relaxed font-medium">
                When staff tap Ready, only that guest&apos;s phone chimes and vibrates. Staff tablets and counter
                screens stay 100% silent.
              </p>
            </div>
            <div className="md:col-span-3 flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="w-3.5 h-3.5 text-[#6236FF] shrink-0" aria-hidden="true" />
              <span>Each virtual pager uses an unguessable per-order secret token with zero cross-guest audio bleed.</span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
