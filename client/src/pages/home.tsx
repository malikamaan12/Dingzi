import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Bell, ChevronRight, Coffee, QrCode, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { cafeThemeStyle } from '@/lib/cafeTheme';
import { localizedEntityText, MenuLanguageProvider, MenuLanguageSwitch, useMenuLanguage } from '@/lib/menuLanguage';
import { usePlatformConfig } from '@/lib/usePlatformConfig';
import { isCustomVenueOrigin, isPublicMenuOrigin } from '@shared/menuIdentity';
import { DingziWordmark } from '@/components/staff-brand';
import { ActiveGuestPassesBar } from '@/components/hospitality/ActiveGuestPassesBar';
import { QrNfcScannerModal } from '@/components/qr-nfc/QrNfcScannerModal';
import { preArmAudioOnUserGesture } from '@/lib/lockScreenRinger';

type Cafe = {
  id: string;
  name: string;
  nameAr?: string | null;
  slug?: string | null;
  theme: string;
  brandAccentHex?: string | null;
  cuisineType: string | null;
  cuisineTypeAr?: string | null;
  logoUrl: string | null;
  orderingMode?: string;
  reservationsEnabled?: boolean;
  waitlistEnabled?: boolean;
  driveThruEnabled?: boolean;
};

type CapabilityFilter = 'all' | 'order_ahead' | 'tables' | 'curbside' | 'waitlist';

export default function Home() {
  return (
    <MenuLanguageProvider>
      <HomeDirectoryContent />
    </MenuLanguageProvider>
  );
}

function HomeDirectoryContent() {
  const { language, dir, t, label } = useMenuLanguage();
  const platformCfg = usePlatformConfig();
  const [, navigate] = useLocation();
  const publicOnly = isPublicMenuOrigin(window.location.origin);
  const customDomainHost = isCustomVenueOrigin(window.location.origin);
  const [customDomainStatus, setCustomDomainStatus] = useState<'loading' | 'not_found' | 'error'>('loading');
  const [customDomainRetryTick, setCustomDomainRetryTick] = useState(0);
  const showStaffLink = !publicOnly && !customDomainHost && platformCfg.showStaffSignInLinkOnDirectory;
  const { data: cafes, isLoading, isError } = useQuery<Cafe[]>({
    queryKey: ['/api/cafes'],
    enabled: !customDomainHost,
  });

  useEffect(() => {
    if (!customDomainHost) return;
    const host = window.location.hostname.toLowerCase();
    let cancelled = false;
    setCustomDomainStatus('loading');
    void import('@/pages/customer-menu');
    void fetch(`/api/public/venue-by-domain?domain=${encodeURIComponent(host)}&bundle=1`)
      .then(async res => {
        if (res.status === 404) {
          if (!cancelled) setCustomDomainStatus('not_found');
          return null;
        }
        if (!res.ok) throw new Error('Network error');
        return res.json();
      })
      .then(data => {
        if (cancelled || !data?.restaurant?.id) return;
        const id = data.restaurant.id as string;
        if (data.menu) queryClient.setQueryData(['/api/menu/public', id], data.menu);
        if (data.hospitality) queryClient.setQueryData(['/api/public/hospitality', id], data.hospitality);
        navigate(`/menu/${id}${window.location.search || ''}`, { replace: true });
      })
      .catch(() => {
        if (!cancelled) setCustomDomainStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [customDomainHost, customDomainRetryTick, navigate]);

  const [search, setSearch] = useState('');
  const [capability, setCapability] = useState<CapabilityFilter>('all');
  const [failedLogos, setFailedLogos] = useState<Record<string, boolean>>({});
  const [pagerModalOpen, setPagerModalOpen] = useState(false);
  const [selectedVenueId, setSelectedVenueId] = useState('');
  const [pagerCode, setPagerCode] = useState('');
  const [pagerError, setPagerError] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const lookupPager = useMutation({
    mutationFn: async () => {
      void preArmAudioOnUserGesture({ cafeName: 'dingzi', ticketCode: pagerCode.trim() || 'PAGER' });
      setPagerError('');
      const venueId = selectedVenueId || cafes?.[0]?.id;
      if (!venueId) throw new Error('Select a venue first');
      const res = await apiRequest('POST', '/api/public/pager/lookup', {
        restaurantId: venueId,
        ticketCode: pagerCode.trim(),
      });
      return res.json();
    },
    onSuccess: data => {
      setPagerModalOpen(false);
      if (data.trackingToken) {
        navigate(`/pager/${data.trackingToken}`);
      } else if (data.coasterToken) {
        navigate(`/tag/${data.coasterToken}`);
      }
    },
    onError: (e: Error) => setPagerError(e.message),
  });

  const filteredCafes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (cafes || []).filter(c => {
      if (capability === 'order_ahead' && (!c.orderingMode || c.orderingMode === 'browse_and_pager')) return false;
      if (capability === 'tables' && !c.reservationsEnabled) return false;
      if (capability === 'curbside' && !c.driveThruEnabled) return false;
      if (capability === 'waitlist' && !c.waitlistEnabled) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.nameAr || '').toLowerCase().includes(q) ||
        label(c.name).toLowerCase().includes(q) ||
        (c.cuisineType || '').toLowerCase().includes(q) ||
        (c.cuisineTypeAr || '').toLowerCase().includes(q) ||
        (c.slug || '').toLowerCase().includes(q)
      );
    });
  }, [cafes, capability, search, label]);

  const filterOptions: { id: CapabilityFilter; labelKey: string }[] = [
    { id: 'all', labelKey: 'All Venues' },
    { id: 'order_ahead', labelKey: 'Order Ahead' },
    { id: 'tables', labelKey: 'Book Table' },
    { id: 'curbside', labelKey: 'Curbside' },
    { id: 'waitlist', labelKey: 'Walk-In Waitlist' },
  ];

  if (customDomainHost) {
    return (
      <div dir={dir} lang={language} style={cafeThemeStyle()} className="min-h-dvh grid place-items-center bg-[#F6F5FC] text-[#17132E] p-6">
        <div className="max-w-sm w-full rounded-3xl border border-[#E5E2F2] bg-white p-8 text-center shadow-sm space-y-4">
          <div className="flex justify-center">
            <DingziWordmark tone="light" />
          </div>
          {customDomainStatus === 'loading' ? (
            <p className="text-sm font-medium text-[#57507A]" role="status">
              {language === 'ar' ? 'جاري فتح قائمة المطعم…' : 'Opening venue menu…'}
            </p>
          ) : customDomainStatus === 'not_found' ? (
            <>
              <h1 className="text-lg font-bold text-[#17132E]">
                {language === 'ar' ? 'النطاق غير مرتبط بفرع نشط' : 'Venue Domain Not Active'}
              </h1>
              <p className="text-sm text-[#57507A]">
                {language === 'ar'
                  ? 'هذا النطاق غير مرتبط حالياً بقائمة نشطة.'
                  : 'This custom domain is not mapped to an active digital menu right now.'}
              </p>
            </>
          ) : (
            <>
              <h1 className="text-lg font-bold text-[#17132E]">
                {language === 'ar' ? 'تعذر تحميل القائمة' : 'Connection Interrupted'}
              </h1>
              <p className="text-sm text-[#57507A]">
                {language === 'ar'
                  ? 'تحقق من اتصال الإنترنت ثم أعد المحاولة.'
                  : 'Check your mobile connection and try again.'}
              </p>
              <Button
                type="button"
                onClick={() => setCustomDomainRetryTick(v => v + 1)}
                className="w-full min-h-11 rounded-2xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer"
              >
                {language === 'ar' ? 'إعادة المحاولة' : 'Try Again'}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir={dir} lang={language} style={cafeThemeStyle()} className="min-h-dvh bg-[#FFFFFF] text-[#17132E]">
      {/* Minimal Top Bar */}
      <header
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
        className="sticky top-0 z-30 border-b border-[#E5E2F2] bg-white/95 backdrop-blur-md"
      >
        <div className="mx-auto max-w-5xl flex items-center justify-between gap-2 px-3.5 sm:px-6 h-16">
          <Link href="/" className="flex items-center min-h-11 min-w-0 shrink-0 cursor-pointer" aria-label="dingzi home">
            <DingziWordmark tone="light" size={30} className="!p-0 !gap-2 [&_span.text-2xl]:text-xl sm:[&_span.text-2xl]:text-2xl" />
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPagerModalOpen(true)}
              aria-label={t('Track Pager')}
              data-testid="button-open-home-pager-modal"
              className="min-w-11 min-h-11 h-11 px-2.5 sm:px-3.5 rounded-full border border-[#E5E2F2] bg-[#F6F5FC] hover:bg-[#EFEAFF] hover:border-[#D5CEFA] text-xs font-semibold text-[#17132E] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#6236FF] shrink-0" aria-hidden="true" />
              <span className="hidden min-[430px]:inline">{t('Track Pager')}</span>
            </button>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              aria-label={t('Scan QR / NFC')}
              data-testid="button-home-scan-qr-nfc"
              className="w-11 h-11 rounded-full border border-[#E5E2F2] bg-[#F6F5FC] hover:bg-[#EFEAFF] hover:border-[#D5CEFA] grid place-items-center text-[#17132E] transition-colors cursor-pointer shrink-0"
            >
              <QrCode className="w-4 h-4" aria-hidden="true" />
            </button>
            <MenuLanguageSwitch />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 sm:px-6 py-7 sm:py-12 space-y-7">
        <ActiveGuestPassesBar />

        {/* Restrained Editorial Header + Search */}
        <section className="space-y-5">
          <div className="space-y-1.5">
            <h1
              style={{ letterSpacing: dir === 'rtl' ? '0' : '-0.03em' }}
              className="text-2xl sm:text-[2rem] leading-tight font-display font-bold text-[#17132E]"
            >
              {language === 'ar' ? 'اختر وجهتك' : 'Explore Cafés & Restaurants'}
            </h1>
            <p className="text-sm sm:text-[15px] text-[#57507A]">
              {language === 'ar'
                ? 'تصفح المنيو، اطلب من طاولتك، أو احجز مقعدك بلمسة واحدة.'
                : 'Browse digital menus, order ahead, or reserve a table.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search
                className="w-4 h-4 text-[#57507A] absolute top-3.5 start-3.5 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('Search venues or cuisines…')}
                aria-label={t('Search venues or cuisines…')}
                data-testid="input-home-venue-search"
                className="w-full min-h-11 ps-10 pe-10 rounded-xl border border-[#E5E2F2] bg-[#F6F5FC] focus:bg-white text-base sm:text-sm text-[#17132E] placeholder:text-[#57507A] focus:outline-none focus:ring-2 focus:ring-[#4B1FE0] transition-colors"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear venue search"
                  onClick={() => setSearch('')}
                  className="absolute top-0 end-0 w-11 h-11 rounded-xl grid place-items-center text-[#57507A] hover:text-[#17132E] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div
              className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5 snap-x scroll-px-1"
              role="group"
              aria-label="Filter venues by capability"
            >
              {filterOptions.map(opt => {
                const active = capability === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCapability(opt.id)}
                    className={`min-h-10 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 snap-start cursor-pointer ${
                      active
                        ? 'bg-[#17132E] text-white border-[#17132E]'
                        : 'bg-white text-[#57507A] border-[#E5E2F2] hover:text-[#17132E] hover:border-[#CBC5E8]'
                    }`}
                  >
                    {t(opt.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Clean, Minimal Venue List / Grid */}
        <section>
          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1, 2, 3].map(idx => (
                <div
                  key={idx}
                  role={idx === 0 ? 'status' : undefined}
                  aria-label={idx === 0 ? 'Loading venues' : undefined}
                  className="rounded-2xl border border-[#E5E2F2] bg-white p-4 sm:p-5 flex items-center gap-4 animate-pulse min-w-0"
                >
                  <div className="w-16 h-16 rounded-2xl bg-[#F6F5FC] shrink-0" />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="h-4 w-40 max-w-full rounded bg-[#F6F5FC]" />
                    <div className="h-3 w-56 max-w-full rounded bg-[#F6F5FC]" />
                  </div>
                </div>
              ))}
            </div>
          ) : isError ? (
            <p role="alert" className="text-sm text-destructive py-6">
              Could not load venues. Please refresh.
            </p>
          ) : filteredCafes.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredCafes.map((cafe, idx) => {
                const baseHref = cafe.slug ? `/v/${cafe.slug}` : `/menu/${cafe.id}`;
                const capabilities = [
                  cafe.orderingMode && cafe.orderingMode !== 'browse_and_pager'
                    ? t('Order Ahead')
                    : t('Virtual Pager'),
                  cafe.reservationsEnabled ? t('Tables') : '',
                  cafe.driveThruEnabled ? t('Curbside') : '',
                ].filter(Boolean);
                const showLogo = Boolean(cafe.logoUrl && !failedLogos[cafe.id]);

                return (
                  <Link
                    key={cafe.id}
                    href={baseHref}
                    className="group min-w-0 rounded-2xl border border-[#E5E2F2] bg-white hover:border-[#CBC5E8] hover:shadow-[0_8px_24px_-8px_rgba(23,19,46,0.10)] hover:-translate-y-0.5 p-4 sm:p-5 flex items-center gap-4 transition-all duration-150 cursor-pointer"
                  >
                    <span className="w-16 h-16 rounded-2xl bg-[#F6F5FC] border border-[#E5E2F2] grid place-items-center overflow-hidden shrink-0">
                      {showLogo ? (
                        <img
                          src={cafe.logoUrl!}
                          alt={`${label(cafe.name)} logo`}
                          loading={idx < 4 ? 'eager' : 'lazy'}
                          onError={() => setFailedLogos(prev => ({ ...prev, [cafe.id]: true }))}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      ) : (
                        <Coffee className="h-6 w-6 text-[#6236FF]" aria-hidden="true" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <h2 className="text-base sm:text-[17px] font-bold text-[#17132E] truncate group-hover:text-[#6236FF] transition-colors">
                        {localizedEntityText(language, cafe.name, cafe.nameAr, label)}
                      </h2>
                      <p className="text-xs sm:text-[13px] text-[#57507A] truncate">
                        {localizedEntityText(
                          language,
                          cafe.cuisineType ||
                            (language === 'ar' ? 'قهوة مختصة وضيافة' : 'Specialty coffee & hospitality'),
                          cafe.cuisineTypeAr,
                        )}
                      </p>
                      <div className="flex items-center gap-1.5 pt-1 overflow-x-auto no-scrollbar">
                        {capabilities.map(cap => (
                          <span
                            key={cap}
                            className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F6F5FC] border border-[#E5E2F2]/80 text-[11px] font-medium text-[#57507A] whitespace-nowrap shrink-0"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    </div>

                    <ChevronRight
                      className="w-5 h-5 text-[#57507A]/50 group-hover:text-[#6236FF] group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 rtl:rotate-180 transition-all shrink-0"
                      aria-hidden="true"
                    />
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-[#E5E2F2] bg-[#F6F5FC] p-6 text-sm text-[#57507A] flex items-center justify-between gap-4">
              <span>No venues match your search.</span>
              {(search || capability !== 'all') && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSearch('');
                    setCapability('all');
                  }}
                  className="cursor-pointer rounded-xl bg-white"
                >
                  {t('Reset')}
                </Button>
              )}
            </div>
          )}
        </section>
      </main>

      <footer
        style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom, 0px))' }}
        className="mx-auto max-w-5xl border-t border-[#E5E2F2] mt-10 px-4 sm:px-6 pt-6 text-xs text-[#57507A] flex flex-wrap items-center justify-between gap-4"
      >
        <span>{language === 'ar' ? platformCfg.footerTextAr : platformCfg.footerTextEn}</span>
        <div className="flex items-center gap-4">
          <Link
            href="/apply"
            data-testid="link-home-partner-apply"
            className="min-h-11 inline-flex items-center text-[#57507A] hover:text-[#17132E] font-medium hover:underline cursor-pointer"
          >
            {language === 'ar' ? 'انضم بمقهاك أو مطعمك' : 'Partner Your Venue'}
          </Link>
          {showStaffLink && (
            <Link href="/login" className="min-h-11 inline-flex items-center text-[#4B1FE0] font-medium hover:underline cursor-pointer">
              Staff Sign In
            </Link>
          )}
        </div>
      </footer>

      {/* Clean On-Demand Pager Lookup Dialog */}
      <Dialog open={pagerModalOpen} onOpenChange={setPagerModalOpen}>
        <DialogContent dir={dir} lang={language} className="max-w-sm rounded-3xl">
          <DialogTitle className="text-lg font-semibold">
            {language === 'ar' ? platformCfg.pagerCardTitleAr : platformCfg.pagerCardTitleEn}
          </DialogTitle>
          <DialogDescription className="text-xs text-[#57507A]">
            {language === 'ar' ? platformCfg.pagerCardSubtitleAr : platformCfg.pagerCardSubtitleEn}
          </DialogDescription>
          <form
            onSubmit={e => {
              e.preventDefault();
              if (pagerCode.trim() && cafes?.length) lookupPager.mutate();
            }}
            data-testid="form-home-pager-lookup"
            className="space-y-3 mt-1"
          >
            <select
              aria-label={t('Select venue')}
              value={selectedVenueId || cafes?.[0]?.id || ''}
              onChange={e => setSelectedVenueId(e.target.value)}
              className="w-full min-h-11 rounded-xl border border-[#E5E2F2] bg-[#F6F5FC] px-3 text-sm font-medium text-[#17132E]"
            >
              {(cafes || []).map(c => (
                <option key={c.id} value={c.id}>
                  {localizedEntityText(language, c.name, c.nameAr, label)}
                </option>
              ))}
            </select>
            <Input
              value={pagerCode}
              onChange={e => setPagerCode(e.target.value)}
              placeholder={t('Enter receipt or pager # (e.g. A-001)')}
              data-testid="input-home-pager-code"
              className="min-h-11 rounded-xl border-[#E5E2F2] bg-[#F6F5FC] font-mono uppercase placeholder:font-sans placeholder:normal-case"
              required
            />
            {pagerError && <p className="text-xs text-destructive font-medium">{pagerError}</p>}
            <Button
              type="submit"
              data-testid="button-home-pager-submit"
              disabled={!pagerCode.trim() || !cafes?.length || lookupPager.isPending}
              className="w-full min-h-11 rounded-xl bg-[#17132E] hover:bg-[#241E42] text-white font-semibold cursor-pointer"
            >
              {lookupPager.isPending ? 'Locating…' : t('Track Pager')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <QrNfcScannerModal
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        venues={(cafes || []).map(c => ({ id: c.id, name: localizedEntityText(language, c.name, c.nameAr, label) }))}
        dir={dir}
        lang={language}
        t={t}
      />
    </div>
  );
}
