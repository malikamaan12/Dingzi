import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Layers,
  Monitor,
  Palette,
  Printer,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { OpenCafeAccount } from '@/components/open-cafe-account';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import {
  downloadWelcomeHandoffHtml,
  printWelcomeHandoffSheet,
  type WelcomeHandoffSheetInput,
} from '@/lib/printWelcomeHandoffSheet';
import { usePlatformConfig } from '@/lib/usePlatformConfig';
import { MANAGEMENT_ORIGIN, publicExperienceOrigin } from '@shared/menuIdentity';
import {
  SUPPORTED_CURRENCIES,
  type ReceiptStyleSetting,
  type StarterMenuTemplateId,
  type SupportedCurrency,
} from '@shared/venueConfig';
import type { OnboardingApplication, OrderingMode } from '@shared/schema';

interface TenantOption {
  id: string;
  name: string;
  maxBranches: number;
  ownerEmail: string | null;
  branches: { id: string; name: string }[];
}

interface CompletedHandoff {
  cafeId: string;
  cafeName: string;
  cafeNameAr?: string | null;
  slug: string;
  tenantName: string;
  orderingMode: OrderingMode;
  ownerEmail: string;
  ownerPasswordPlain?: string;
  ownerPin?: string;
  deskStaff?: { email: string; pin: string } | null;
  prepStaff?: { email: string; pin: string } | null;
  tablesCreated: number;
  baysCreated: number;
  smartTagsCreated: number;
  menuItemsCreated: number;
}

const THEME_OPTIONS = [
  { id: 'e3', label: 'Electric Violet', swatch: '#6236FF' },
  { id: 'ocean', label: 'Coastal Ocean', swatch: '#1B6298' },
  { id: 'plum', label: 'Artisan Berry', swatch: '#7B3251' },
  { id: 'terracotta', label: 'Warm Terracotta', swatch: '#A14A2B' },
  { id: 'forest', label: 'Roastery Forest', swatch: '#246047' },
] as const;

const STARTER_MENU_OPTIONS: { id: StarterMenuTemplateId; title: string; subtitle: string }[] = [
  {
    id: 'specialty_cafe',
    title: 'Specialty Café & Roastery',
    subtitle: '6 EN/AR coffee, pour-over, croissant & cheesecake dishes',
  },
  {
    id: 'casual_dining',
    title: 'Casual Dining & Grill',
    subtitle: '6 EN/AR starters, wagyu smash, charcoal grill & coolers',
  },
  {
    id: 'artisan_dessert',
    title: 'Artisanal Dessert Lounge',
    subtitle: '4 EN/AR chocolate berries, kunafa boxes, crepes & iced tea',
  },
  {
    id: 'traditional_majlis',
    title: 'Traditional Karak & Majlis',
    subtitle: '4 EN/AR karak pots, blonde gahwa, luqaimat & chapati',
  },
  {
    id: 'library_sample',
    title: 'Global Menu Library',
    subtitle: 'Import up to 8 items from shared platform catalog',
  },
  {
    id: 'empty',
    title: 'Blank Menu',
    subtitle: 'Start clean and add custom categories later',
  },
];

function slugifyName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function generateStrongPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let token = 'Dingzi#';
  const arr = new Uint32Array(10);
  crypto.getRandomValues(arr);
  for (let i = 0; i < arr.length; i++) {
    token += chars[arr[i] % chars.length];
  }
  return token;
}

export default function Register() {
  const { toast } = useToast();
  const platformCfg = usePlatformConfig();

  const applicationIdParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('applicationId') : null;

  const tenantsQuery = useQuery<{ tenants: TenantOption[] }>({
    queryKey: ['/api/super-admin/tenants'],
  });
  const applicationsQuery = useQuery<{ applications: (OnboardingApplication & { referenceCode: string })[] }>({
    queryKey: ['/api/super-admin/onboarding/applications'],
    enabled: Boolean(applicationIdParam),
  });

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [linkedAppHydrated, setLinkedAppHydrated] = useState(false);

  // Step 1: Venue, Brand Palette & Locale
  const [tenantMode, setTenantMode] = useState<'new_tenant' | 'existing_tenant'>('new_tenant');
  const [tenantId, setTenantId] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [restaurantNameAr, setRestaurantNameAr] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugStatus, setSlugStatus] = useState<{ available: boolean; suggested?: string } | null>(null);
  const [tenantName, setTenantName] = useState('');
  const [maxBranches, setMaxBranches] = useState(platformCfg.defaultNewTenantMaxBranches);
  const [touchedQuota, setTouchedQuota] = useState(false);
  const [cuisineType, setCuisineType] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [openingHours, setOpeningHours] = useState('Daily · 08:00 AM – 11:00 PM');
  const [theme, setTheme] = useState<(typeof THEME_OPTIONS)[number]['id']>('e3');
  const [currency, setCurrency] = useState<SupportedCurrency>('QAR');
  const [receiptStyle, setReceiptStyle] = useState<ReceiptStyleSetting>('editorial_brand');

  // Step 2: Ordering Mode, Floor & Concept Starter Menu
  const [orderingMode, setOrderingMode] = useState<OrderingMode>('cart_pay_at_venue');
  const [reservationsEnabled, setReservationsEnabled] = useState(true);
  const [waitlistEnabled, setWaitlistEnabled] = useState(true);
  const [driveThruEnabled, setDriveThruEnabled] = useState(false);
  const [tableCount, setTableCount] = useState<number>(4);
  const [coasterCount, setCoasterCount] = useState<number>(3);
  const [starterMenuTemplate, setStarterMenuTemplate] = useState<StarterMenuTemplateId>('specialty_cafe');

  // Step 3: Owner & Conflict-Free Station PINs
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPlainPassword, setShowPlainPassword] = useState(false);
  const [ownerPin, setOwnerPin] = useState('100100');
  const [createStationPins, setCreateStationPins] = useState(true);
  const [deskPin, setDeskPin] = useState('111222');
  const [prepPin, setPrepPin] = useState('444555');

  // Execution state
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<CompletedHandoff | null>(null);
  const [copiedKit, setCopiedKit] = useState(false);

  useEffect(() => {
    if (!touchedQuota) {
      setMaxBranches(platformCfg.defaultNewTenantMaxBranches);
    }
    if (platformCfg.defaultCurrency) {
      setCurrency(platformCfg.defaultCurrency);
    }
  }, [platformCfg.defaultNewTenantMaxBranches, platformCfg.defaultCurrency, touchedQuota]);

  useEffect(() => {
    if (!slugTouched) {
      setSlug(slugifyName(restaurantName));
    }
  }, [restaurantName, slugTouched]);

  // Pre-fill from Partner Onboarding Application when ?applicationId=... is provided
  useEffect(() => {
    if (!applicationIdParam || linkedAppHydrated || !applicationsQuery.data) return;
    const found = applicationsQuery.data.applications.find(a => a.id === applicationIdParam);
    if (!found) return;
    setLinkedAppHydrated(true);
    setTenantMode('new_tenant');
    setRestaurantName(found.venueName);
    setRestaurantNameAr(found.venueNameAr || '');
    if (found.desiredSlug) {
      setSlugTouched(true);
      setSlug(slugifyName(found.desiredSlug));
    }
    setCuisineType(found.cuisineType || '');
    setAddress(found.cityDistrict || '');
    setPhone(found.contactPhone || '');
    if (found.branchCountEstimate > 1) {
      setTouchedQuota(true);
      setMaxBranches(found.branchCountEstimate);
    }
    setOrderingMode((found.orderingMode as OrderingMode) || 'cart_pay_at_venue');
    setReservationsEnabled(found.wantsTables);
    setTableCount(found.wantsTables ? 4 : 0);
    setWaitlistEnabled(found.wantsWaitlist);
    setDriveThruEnabled(found.wantsCurbside);
    setFirstName(found.contactFirstName);
    setLastName(found.contactLastName);
    setEmail(found.contactEmail);
    const generated = generateStrongPassword();
    setPassword(generated);
    setConfirmPassword(generated);
    setShowPlainPassword(true);
  }, [applicationIdParam, applicationsQuery.data, linkedAppHydrated]);

  // Real-time slug check
  useEffect(() => {
    const clean = slug.trim();
    if (clean.length < 2) {
      setSlugStatus(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/public/onboarding/slug-check?slug=${encodeURIComponent(clean)}`);
        if (res.ok) {
          const data = await res.json();
          setSlugStatus({ available: Boolean(data.available), suggested: data.suggested });
        }
      } catch {
        /* non-blocking */
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [slug]);

  const tenants = tenantsQuery.data?.tenants || [];
  const linkedApp = applicationIdParam
    ? applicationsQuery.data?.applications.find(a => a.id === applicationIdParam)
    : null;

  async function runTurnkeyOnboarding(e: React.FormEvent) {
    e.preventDefault();
    if (tenantMode === 'new_tenant') {
      if (password.length < 10) {
        toast({ title: 'Password must be at least 10 characters', variant: 'destructive' });
        return;
      }
      if (password !== confirmPassword) {
        toast({ title: 'Passwords do not match', variant: 'destructive' });
        return;
      }
    }

    setSubmitting(true);
    try {
      const cleanOwnerPin = /^\d{6}$/.test(ownerPin.trim()) ? ownerPin.trim() : null;
      const cleanDeskPin = /^\d{6}$/.test(deskPin.trim()) ? deskPin.trim() : null;
      const cleanPrepPin = /^\d{6}$/.test(prepPin.trim()) ? prepPin.trim() : null;

      const selectedTheme = THEME_OPTIONS.find(t => t.id === theme) || THEME_OPTIONS[0];

      const provisionRes = await apiRequest('POST', '/api/super-admin/onboarding/provision', {
        tenantMode,
        tenantId: tenantMode === 'existing_tenant' ? tenantId || tenants[0]?.id : null,
        tenantName: tenantMode === 'new_tenant' ? tenantName.trim() || null : null,
        maxBranches: Math.max(1, Math.min(200, Number(maxBranches) || 1)),
        restaurantName: restaurantName.trim(),
        restaurantNameAr: restaurantNameAr.trim() || null,
        slug: slug.trim() || null,
        cuisineType: cuisineType.trim() || null,
        address: address.trim() || null,
        phone: phone.trim() || null,
        openingHours: openingHours.trim() || null,
        theme,
        brandAccentHex: selectedTheme.swatch,
        currency,
        receiptStyle,
        orderingMode,
        reservationsEnabled: tableCount > 0 && reservationsEnabled,
        waitlistEnabled,
        driveThruEnabled,
        seedStarterFloor: tableCount > 0,
        seedStarterSmartTags: true,
        tableCount,
        bayCount: driveThruEnabled ? 2 : 0,
        coasterCount,
        starterMenuTemplate,
        createStationPins,
        deskPin: createStationPins ? cleanDeskPin : null,
        prepPin: createStationPins ? cleanPrepPin : null,
        applicationId: linkedApp?.id || null,
        ...(tenantMode === 'new_tenant'
          ? {
              ownerFirstName: firstName.trim(),
              ownerLastName: lastName.trim(),
              ownerEmail: email.trim(),
              ownerPassword: password,
              ownerPin: cleanOwnerPin,
            }
          : {}),
      });
      const provisioned = await provisionRes.json();
      const newCafe = provisioned.cafe;

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['/api/super-admin/restaurants'] }),
        queryClient.invalidateQueries({ queryKey: ['/api/super-admin/users'] }),
        queryClient.invalidateQueries({ queryKey: ['/api/super-admin/tenants'] }),
        queryClient.invalidateQueries({ queryKey: ['/api/super-admin/portfolio-analytics'] }),
        queryClient.invalidateQueries({ queryKey: ['/api/super-admin/onboarding/applications'] }),
      ]);

      setCompleted({
        cafeId: newCafe.id,
        cafeName: newCafe.name,
        cafeNameAr: newCafe.nameAr,
        slug: newCafe.slug,
        tenantName: provisioned.tenant.name,
        orderingMode: newCafe.orderingMode,
        ownerEmail: provisioned.ownerEmail,
        ownerPasswordPlain: tenantMode === 'new_tenant' ? password : undefined,
        ownerPin: tenantMode === 'new_tenant' && cleanOwnerPin ? cleanOwnerPin : undefined,
        deskStaff: provisioned.deskStaff || null,
        prepStaff: provisioned.prepStaff || null,
        tablesCreated: provisioned.seededSummary.tablesCreated,
        baysCreated: provisioned.seededSummary.baysCreated,
        smartTagsCreated: provisioned.seededSummary.smartTagsCreated,
        menuItemsCreated: provisioned.seededSummary.menuItemsCreated ?? 0,
      });
      toast({ title: `${newCafe.name} onboarded and live!` });
    } catch (err: any) {
      toast({
        title: 'Could not complete onboarding',
        description: err?.message || 'Check inputs and try again.',
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicBase = publicExperienceOrigin(origin);
  const staffOrigin =
    MANAGEMENT_ORIGIN && !MANAGEMENT_ORIGIN.includes('.example.workers.dev') ? MANAGEMENT_ORIGIN : origin;

  if (completed) {
    const guestMenuUrl = `${publicBase}/v/${completed.slug}`;
    const clearScreenUrl = `${publicBase}/screen/${completed.slug}`;
    const staffLoginUrl = `${staffOrigin}/login`;

    const sheetPayload: WelcomeHandoffSheetInput = {
      cafeName: completed.cafeName,
      cafeNameAr: completed.cafeNameAr,
      slug: completed.slug,
      tenantName: completed.tenantName,
      orderingMode: completed.orderingMode,
      openingHours,
      ownerEmail: completed.ownerEmail,
      ownerPasswordPlain: completed.ownerPasswordPlain,
      ownerPin: completed.ownerPin,
      deskStaff: completed.deskStaff || undefined,
      prepStaff: completed.prepStaff || undefined,
      counts: {
        menuItems: completed.menuItemsCreated,
        tables: completed.tablesCreated,
        bays: completed.baysCreated,
        smartTags: completed.smartTagsCreated,
      },
    };

    const handoffText = [
      `Welcome to dingzi — ${completed.cafeName} (${completed.tenantName})`,
      `Guest Digital Menu: ${guestMenuUrl}`,
      `Counter Clear QR Screen: ${clearScreenUrl}`,
      `Staff & Admin Sign-In: ${staffLoginUrl}`,
      `Venue Code (for Station PIN tab): ${completed.slug}`,
      completed.ownerPasswordPlain
        ? `Tenant Admin Login: ${completed.ownerEmail} / ${completed.ownerPasswordPlain}${
            completed.ownerPin ? ` (PIN: ${completed.ownerPin})` : ''
          }`
        : `Tenant Owner Account: ${completed.ownerEmail}`,
      completed.deskStaff ? `Front Desk Tablet PIN: ${completed.deskStaff.pin} (${completed.deskStaff.email})` : '',
      completed.prepStaff ? `Kitchen Prep Tablet PIN: ${completed.prepStaff.pin} (${completed.prepStaff.email})` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return (
      <div className="max-w-3xl mx-auto space-y-6 py-2" data-testid="onboarding-handoff-kit">
        <div className="rounded-3xl bg-[#17132E] text-white border-2 border-[#C8FF42] p-6 sm:p-8 space-y-5 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-extrabold">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Venue Onboarded &amp; Live</span>
            </span>
            <span className="font-mono text-xs text-white/75">/v/{completed.slug}</span>
          </div>

          <div>
            <h1 className="text-2xl sm:text-3xl font-display font-extrabold">{completed.cafeName} Ready for Service</h1>
            <p className="text-sm text-white/80 mt-1">
              Provisioned atomically under <strong>{completed.tenantName}</strong> with {completed.menuItemsCreated}{' '}
              starter dishes, {completed.tablesCreated} tables, and {completed.smartTagsCreated} QR/NFC smart tags.
            </p>
          </div>

          <div className="grid sm:grid-cols-12 gap-5 items-center bg-[#241E42] rounded-2xl p-5 border border-white/10">
            <div className="sm:col-span-5 flex flex-col items-center gap-2">
              <LocalQrBox url={guestMenuUrl} size={172} />
              <span className="text-[11px] font-mono text-white/75">Permanent Menu QR</span>
            </div>
            <div className="sm:col-span-7 space-y-2.5 text-xs font-mono">
              <div className="rounded-xl bg-[#17132E] p-3 border border-white/10 space-y-1">
                <span className="text-white/60 block font-sans">Venue Code &amp; Station Logins</span>
                <strong className="text-[#C8FF42] block text-sm">Venue Code: {completed.slug}</strong>
                <span className="block text-white/90 break-all">Owner: {completed.ownerEmail}</span>
                {completed.ownerPasswordPlain && (
                  <span className="block text-white/90 break-all">Password: {completed.ownerPasswordPlain}</span>
                )}
                {completed.ownerPin && <span className="block text-white/85">Owner PIN: {completed.ownerPin}</span>}
                {completed.deskStaff && (
                  <span className="block text-white/85">Front Desk PIN: {completed.deskStaff.pin}</span>
                )}
                {completed.prepStaff && (
                  <span className="block text-white/85">Kitchen Prep PIN: {completed.prepStaff.pin}</span>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-2">
                <Button
                  type="button"
                  onClick={() => void printWelcomeHandoffSheet(sheetPayload)}
                  data-testid="button-print-welcome-kit"
                  className="min-h-11 rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-sans font-extrabold cursor-pointer gap-2"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print QR &amp; Setup Sheet</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(handoffText);
                      setCopiedKit(true);
                      toast({ title: 'Client Welcome Kit copied to clipboard' });
                      window.setTimeout(() => setCopiedKit(false), 2500);
                    } catch {}
                  }}
                  data-testid="button-copy-welcome-kit"
                  className="min-h-11 rounded-xl border-white/25 bg-[#17132E] text-white hover:bg-[#312959] font-sans font-bold cursor-pointer gap-2"
                >
                  {copiedKit ? <Check className="w-4 h-4 text-[#C8FF42]" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedKit ? 'Copied!' : 'Copy Credentials'}</span>
                </Button>
              </div>
              <button
                type="button"
                onClick={() => void downloadWelcomeHandoffHtml(sheetPayload)}
                className="w-full text-center text-[11px] font-sans font-semibold text-white/75 hover:text-white underline pt-0.5 cursor-pointer inline-flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Portable Setup Pack (.html)</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <OpenCafeAccount id={completed.cafeId} name={completed.cafeName} />
            <Button
              asChild
              variant="outline"
              className="min-h-11 rounded-xl border-white/20 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5"
            >
              <a href={guestMenuUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="w-4 h-4" />
                <span>Open Live Menu</span>
              </a>
            </Button>
            <Button
              asChild
              variant="outline"
              className="min-h-11 rounded-xl border-white/20 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5"
            >
              <a href={clearScreenUrl} target="_blank" rel="noreferrer">
                <Monitor className="w-4 h-4" />
                <span>Open Counter QR Screen</span>
              </a>
            </Button>
            <Button
              asChild
              variant="ghost"
              className="min-h-11 rounded-xl text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <Link href="/super-admin">Back to All Venues</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button asChild variant="outline" size="icon" className="min-h-11 min-w-11 rounded-xl" data-testid="button-back">
            <Link href="/super-admin" aria-label="Back to venues">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Onboard Café or Restaurant</h1>
              {linkedApp && (
                <Badge className="bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C8FF42] border border-[#E5E2F2] dark:border-[#6236FF]/35 font-mono">
                  Application {linkedApp.referenceCode}
                </Badge>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              Atomically provision brand theme, starter menu, floor tables, QR/NFC tags, and conflict-free tablet PINs.
            </p>
          </div>
        </div>
      </div>

      {/* Clean 3-Step Progress Switcher */}
      <div className="grid grid-cols-3 gap-2 p-1.5 rounded-2xl bg-muted/60 border" role="tablist">
        {(
          [
            [1, '1. Brand & Locale'],
            [2, '2. Menu & Floor Kit'],
            [3, '3. Logins & PINs'],
          ] as const
        ).map(([num, title]) => (
          <button
            key={num}
            type="button"
            role="tab"
            aria-selected={step === num}
            onClick={() => {
              if (num === 1 || restaurantName.trim()) setStep(num);
            }}
            className={`min-h-11 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              step === num ? 'bg-[#6236FF] text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {title}
          </button>
        ))}
      </div>

      <form onSubmit={runTurnkeyOnboarding} className="rounded-3xl border bg-card p-5 sm:p-7 space-y-6">
        {/* STEP 1: VENUE, BRAND PALETTE & LOCALE */}
        {step === 1 && (
          <div className="space-y-5">
            {tenants.length > 0 && (
              <div className="grid sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setTenantMode('new_tenant')}
                  className={`p-4 rounded-2xl border-2 text-start transition-colors cursor-pointer ${
                    tenantMode === 'new_tenant'
                      ? 'border-[#6236FF] bg-[#EFEAFF]/50 dark:bg-[#312959]/60'
                      : 'border-border hover:bg-muted/40'
                  }`}
                >
                  <strong className="block text-sm font-bold">New Client / Brand Group</strong>
                  <span className="text-xs text-muted-foreground">
                    Creates a new isolated Tenant Organization &amp; Owner account.
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTenantMode('existing_tenant');
                    if (!tenantId && tenants[0]) setTenantId(tenants[0].id);
                  }}
                  className={`p-4 rounded-2xl border-2 text-start transition-colors cursor-pointer ${
                    tenantMode === 'existing_tenant'
                      ? 'border-[#6236FF] bg-[#EFEAFF]/50 dark:bg-[#312959]/60'
                      : 'border-border hover:bg-muted/40'
                  }`}
                >
                  <strong className="block text-sm font-bold">Add Branch to Existing Brand</strong>
                  <span className="text-xs text-muted-foreground">
                    Attaches this branch to an existing multi-branch Tenant Owner.
                  </span>
                </button>
              </div>
            )}

            {tenantMode === 'existing_tenant' ? (
              <div className="space-y-2">
                <Label>Select Existing Brand / Tenant Group *</Label>
                <select
                  className="manager-select w-full min-h-11 text-sm"
                  value={tenantId || tenants[0]?.id || ''}
                  onChange={e => setTenantId(e.target.value)}
                >
                  {tenants.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.branches.length}/{t.maxBranches} branches · {t.ownerEmail || 'No owner'})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <Label htmlFor="tenantName">Brand / Organization Name (optional)</Label>
                  <Input
                    id="tenantName"
                    placeholder="Defaults to Venue Name"
                    value={tenantName}
                    onChange={e => setTenantName(e.target.value)}
                    data-testid="input-tenant-name"
                    className="min-h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="maxBranches">Max Branches Quota</Label>
                  <Input
                    id="maxBranches"
                    type="number"
                    min={1}
                    max={200}
                    value={maxBranches}
                    onChange={e => {
                      setTouchedQuota(true);
                      setMaxBranches(Number(e.target.value) || 1);
                    }}
                    data-testid="input-max-branches"
                    className="min-h-11 font-mono"
                  />
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="restaurantName">Venue / Branch Name (English) *</Label>
                <Input
                  id="restaurantName"
                  placeholder="e.g. Pearl Roastery · Lusail"
                  value={restaurantName}
                  onChange={e => setRestaurantName(e.target.value)}
                  required
                  data-testid="input-restaurant-name"
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="restaurantNameAr">Arabic Venue Name (optional)</Label>
                <Input
                  id="restaurantNameAr"
                  dir="rtl"
                  placeholder="مثال: محمصة اللؤلؤة"
                  value={restaurantNameAr}
                  onChange={e => setRestaurantNameAr(e.target.value)}
                  className="min-h-11"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="slug">Short Guest Link (/v/…)</Label>
                  {slugStatus && (
                    <span
                      className={`text-[11px] font-semibold ${
                        slugStatus.available ? 'text-[#4B1FE0] dark:text-[#C8FF42]' : 'text-destructive'
                      }`}
                    >
                      {slugStatus.available ? 'Available' : `Will use ${slugStatus.suggested}`}
                    </span>
                  )}
                </div>
                <Input
                  id="slug"
                  value={slug}
                  onChange={e => {
                    setSlugTouched(true);
                    setSlug(slugifyName(e.target.value));
                  }}
                  placeholder="pearl-roastery"
                  data-testid="input-venue-slug"
                  className="min-h-11 font-mono text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cuisineType">Cuisine / Concept</Label>
                <Input
                  id="cuisineType"
                  value={cuisineType}
                  onChange={e => setCuisineType(e.target.value)}
                  placeholder="Specialty Coffee & Bakery"
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="+974 4400 0000"
                  className="min-h-11"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="address">District / Address</Label>
                <Input
                  id="address"
                  value={address}
                  onChange={e => setAddress(e.target.value)}
                  placeholder="Lusail Marina Promenade, Doha"
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="openingHours">Opening Hours</Label>
                <Input
                  id="openingHours"
                  value={openingHours}
                  onChange={e => setOpeningHours(e.target.value)}
                  placeholder="Daily · 08:00 AM – 11:00 PM"
                  className="min-h-11"
                />
              </div>
            </div>

            {/* Brand Theme, Currency & Receipt Style */}
            <div className="rounded-2xl border bg-muted/25 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#17132E] dark:text-foreground">
                <Palette className="w-4 h-4 text-[#6236FF]" />
                <span>Guest Menu Brand Palette, Currency &amp; Thermal Receipt Style</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {THEME_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTheme(opt.id)}
                    className={`min-h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                      theme === opt.id ? 'border-[#6236FF] bg-[#EFEAFF] text-[#17132E] dark:bg-[#312959] dark:text-white' : 'bg-background'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: opt.swatch }}
                      aria-hidden="true"
                    />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <Label className="text-xs text-muted-foreground">Menu &amp; POS Currency</Label>
                  <select
                    value={currency}
                    onChange={e => setCurrency(e.target.value as SupportedCurrency)}
                    className="manager-select w-full min-h-11 text-xs font-mono mt-1"
                  >
                    {SUPPORTED_CURRENCIES.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Branded Receipt Template</Label>
                  <select
                    value={receiptStyle}
                    onChange={e => setReceiptStyle(e.target.value as ReceiptStyleSetting)}
                    className="manager-select w-full min-h-11 text-xs mt-1"
                  >
                    <option value="editorial_brand">Editorial Brand Receipt</option>
                    <option value="minimal_bilingual">Minimal Bilingual (EN / AR)</option>
                    <option value="classic_thermal">Classic 80mm Thermal</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button
                type="button"
                disabled={!restaurantName.trim()}
                onClick={() => setStep(2)}
                data-testid="button-onboarding-next-step-2"
                className="min-h-11 px-6 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-2"
              >
                <span>Next: Menu &amp; Floor Kit</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2: ORDERING MODE, FLOOR & CONCEPT STARTER MENU */}
        {step === 2 && (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label>Choose Guest Ordering Mode</Label>
              <div className="grid sm:grid-cols-3 gap-3">
                {(
                  [
                    [
                      'browse_and_pager',
                      'Counter Pager',
                      'Guests browse menu & order at counter; phone rings when ready.',
                    ],
                    [
                      'cart_pay_at_venue',
                      'Order & Pay at Venue',
                      'Guests order from table or counter QR and settle cash/card at desk.',
                    ],
                    [
                      'full_online_checkout',
                      'Online Payment',
                      'Guests pay online via SkipCash / Sadad before order hits kitchen.',
                    ],
                  ] as const
                ).map(([modeId, title, desc]) => (
                  <button
                    key={modeId}
                    type="button"
                    onClick={() => setOrderingMode(modeId)}
                    className={`p-4 rounded-2xl border-2 text-start space-y-1 transition-colors cursor-pointer ${
                      orderingMode === modeId
                        ? 'border-[#6236FF] bg-[#EFEAFF]/50 dark:bg-[#312959]/60'
                        : 'border-border hover:bg-muted/40'
                    }`}
                  >
                    <strong className="block text-sm font-bold">{title}</strong>
                    <span className="text-xs text-muted-foreground block leading-relaxed">{desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Concept Starter Menu Selector */}
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5">
                <UtensilsCrossed className="w-4 h-4 text-[#6236FF]" />
                <span>Day-1 Bilingual Starter Menu (Provisioned Instantly)</span>
              </Label>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {STARTER_MENU_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStarterMenuTemplate(opt.id)}
                    data-testid={`button-starter-menu-${opt.id}`}
                    className={`p-3.5 rounded-2xl border-2 text-start transition-colors cursor-pointer ${
                      starterMenuTemplate === opt.id
                        ? 'border-[#6236FF] bg-[#EFEAFF]/50 dark:bg-[#312959]/60'
                        : 'border-border hover:bg-muted/40'
                    }`}
                  >
                    <strong className="block text-xs sm:text-sm font-bold">{opt.title}</strong>
                    <span className="text-xs text-muted-foreground block mt-0.5">{opt.subtitle}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Floor Tables, Curbside & Smart Coasters */}
            <div className="rounded-2xl border bg-muted/30 p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
                <strong className="text-sm">Floor Tables, Curbside Bays &amp; Reusable NFC Coasters</strong>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border bg-background p-3 space-y-2">
                  <span className="font-semibold block text-foreground">Dine-In Tables (with QR Discs)</span>
                  <div className="flex gap-1.5">
                    {[0, 4, 8, 12].map(n => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setTableCount(n)}
                        className={`min-h-10 flex-1 rounded-xl font-mono font-bold border cursor-pointer ${
                          tableCount === n ? 'bg-[#6236FF] text-white border-[#6236FF]' : 'bg-card'
                        }`}
                      >
                        {n === 0 ? 'None' : `${n}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border bg-background p-3 space-y-2">
                  <span className="font-semibold block text-foreground">Reusable NFC Pager Coasters</span>
                  <div className="flex gap-1.5">
                    {[0, 3, 6, 10].map(n => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCoasterCount(n)}
                        className={`min-h-10 flex-1 rounded-xl font-mono font-bold border cursor-pointer ${
                          coasterCount === n ? 'bg-[#6236FF] text-white border-[#6236FF]' : 'bg-card'
                        }`}
                      >
                        {n === 0 ? 'None' : `${n}`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5 text-sm">
                <label className="flex items-center gap-2.5 p-3 rounded-xl border bg-background cursor-pointer">
                  <input
                    type="checkbox"
                    checked={waitlistEnabled}
                    onChange={e => setWaitlistEnabled(e.target.checked)}
                    className="accent-[#6236FF] w-4 h-4"
                  />
                  <span>Enable Walk-In Table Waitlist</span>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-xl border bg-background cursor-pointer">
                  <input
                    type="checkbox"
                    checked={driveThruEnabled}
                    onChange={e => setDriveThruEnabled(e.target.checked)}
                    className="accent-[#6236FF] w-4 h-4"
                  />
                  <span>Enable Curbside Cars (BAY-01 &amp; BAY-02)</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <Button type="button" variant="outline" onClick={() => setStep(1)} className="min-h-11 rounded-xl cursor-pointer">
                Back
              </Button>
              <Button
                type="button"
                onClick={() => setStep(3)}
                data-testid="button-onboarding-next-step-3"
                className="min-h-11 px-6 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-2"
              >
                <span>Next: Logins &amp; PINs</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: OWNER ACCOUNT & CONFLICT-FREE STATION PINS */}
        {step === 3 && (
          <div className="space-y-5">
            {tenantMode === 'new_tenant' ? (
              <div className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="firstName">Owner First Name *</Label>
                    <Input
                      id="firstName"
                      value={firstName}
                      onChange={e => setFirstName(e.target.value)}
                      required
                      data-testid="input-firstname"
                      className="min-h-11"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="lastName">Owner Last Name *</Label>
                    <Input
                      id="lastName"
                      value={lastName}
                      onChange={e => setLastName(e.target.value)}
                      required
                      data-testid="input-lastname"
                      className="min-h-11"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2 space-y-1.5">
                    <Label htmlFor="email">Owner Sign-In Email *</Label>
                    <Input
                      id="email"
                      type="email"
                      placeholder="owner@venue.com"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      required
                      data-testid="input-email"
                      className="min-h-11"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ownerPin">Owner 6-Digit PIN</Label>
                    <Input
                      id="ownerPin"
                      inputMode="numeric"
                      maxLength={6}
                      value={ownerPin}
                      onChange={e => setOwnerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="100100"
                      className="min-h-11 font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="password">Initial Owner Password (10+ chars) *</Label>
                    <button
                      type="button"
                      onClick={() => {
                        const pw = generateStrongPassword();
                        setPassword(pw);
                        setConfirmPassword(pw);
                        setShowPlainPassword(true);
                      }}
                      data-testid="button-generate-password"
                      className="text-xs font-semibold text-[#4B1FE0] dark:text-[#C4B5FD] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Generate Strong Password</span>
                    </button>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <Input
                      id="password"
                      type={showPlainPassword ? 'text' : 'password'}
                      minLength={10}
                      maxLength={72}
                      placeholder="Enter or generate password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                      data-testid="input-password"
                      className="min-h-11 font-mono text-sm"
                    />
                    <Input
                      id="confirmPassword"
                      type={showPlainPassword ? 'text' : 'password'}
                      minLength={10}
                      maxLength={72}
                      placeholder="Confirm password"
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      required
                      data-testid="input-confirm-password"
                      className="min-h-11 font-mono text-sm"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border bg-muted/40 p-4 text-sm">
                This branch automatically inherits full access for the existing Tenant Owner of{' '}
                <strong>{tenants.find(t => t.id === tenantId)?.name || 'the selected brand group'}</strong>. Station PINs below are automatically verified against sibling branches so they never collide.
              </div>
            )}

            {/* Instant Front Desk & Kitchen Tablet PINs */}
            <div className="rounded-2xl border bg-muted/30 p-4 space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <strong className="text-sm block">Pre-Create Front Desk &amp; Kitchen Tablet PINs</strong>
                  <span className="text-xs text-muted-foreground">
                    Lets counter and kitchen iPads sign in immediately with Venue Code + 6-digit PIN.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={createStationPins}
                  onChange={e => setCreateStationPins(e.target.checked)}
                  className="accent-[#6236FF] w-4 h-4"
                />
              </label>

              {createStationPins && (
                <div className="grid sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <Label className="text-xs text-muted-foreground">Preferred Front Desk PIN</Label>
                    <Input
                      inputMode="numeric"
                      maxLength={6}
                      value={deskPin}
                      onChange={e => setDeskPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="min-h-11 font-mono mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Preferred Kitchen Prep PIN</Label>
                    <Input
                      inputMode="numeric"
                      maxLength={6}
                      value={prepPin}
                      onChange={e => setPrepPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="min-h-11 font-mono mt-1"
                    />
                  </div>
                </div>
              )}
            </div>

            {submitting && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-2xl bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C8FF42] px-4 py-3 text-xs font-bold flex items-center gap-2"
              >
                <Store className="w-4 h-4 animate-pulse shrink-0" />
                <span>Provisioning isolated tenant, starter menu, floor tables &amp; tablet PINs…</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => setStep(2)}
                className="min-h-11 rounded-xl cursor-pointer"
              >
                Back
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                data-testid="button-register"
                className="min-h-11 px-6 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-2"
              >
                <Building2 className="w-4 h-4" />
                <span>{submitting ? 'Launching Venue…' : 'Launch Venue & Generate Setup Pack'}</span>
              </Button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
