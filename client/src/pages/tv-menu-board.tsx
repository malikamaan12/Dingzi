import { useEffect, useMemo, useRef, useState } from 'react';
import { useRoute } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Flame,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  QrCode,
  Tv,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import { DingziMark } from '@/components/staff-brand';
import { cafeDate } from '@/lib/cafeTheme';
import { smartPollInterval, useRealtimeStream } from '@/lib/useRealtimeStream';
import { queryClient } from '@/lib/queryClient';
import { publicExperienceOrigin } from '@shared/menuIdentity';
import { CURRENCY_ARABIC_SYMBOLS, resolveVenueConfig } from '@shared/venueConfig';
import {
  computeAdaptiveTvGrid,
  partitionTvSlides,
  TV_DENSITY_MODES,
  TV_LANGUAGE_MODES,
  TV_ORIENTATION_MODES,
  TV_THEMES,
  type ResolvedTvDisplayConfig,
  type TvDensityMode,
  type TvLanguageMode,
  type TvOrientationMode,
  type TvTheme,
} from '@shared/menuShowcase';
import type { Category, MenuItem, PriceVariant, PublicCafe, PublicMenuData } from '@shared/schema';

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

interface TvThemeTokens {
  bg: string;
  surface: string;
  surfaceBorder: string;
  text: string;
  muted: string;
  accent: string;
  priceColor: string;
  badgeBg: string;
  badgeText: string;
  scrim: string;
}

function getTvThemeTokens(theme: TvTheme, brandAccentHex?: string | null): TvThemeTokens {
  const accent = brandAccentHex && /^#[0-9a-fA-F]{6}$/.test(brandAccentHex) ? brandAccentHex : '#6236FF';
  switch (theme) {
    case 'editorial_light':
      return {
        bg: '#F6F5FC',
        surface: '#FFFFFF',
        surfaceBorder: '#E5E2F2',
        text: '#17132E',
        muted: '#57507A',
        accent,
        priceColor: '#4B1FE0',
        badgeBg: '#EFEAFF',
        badgeText: '#4B1FE0',
        scrim: 'rgba(246, 245, 252, 0.86)',
      };
    case 'warm_espresso':
      return {
        bg: '#1A130F',
        surface: 'rgba(42, 31, 24, 0.88)',
        surfaceBorder: 'rgba(232, 184, 109, 0.22)',
        text: '#FAF4EB',
        muted: '#C8B9A6',
        accent: '#E8B86D',
        priceColor: '#F3CA83',
        badgeBg: 'rgba(232, 184, 109, 0.16)',
        badgeText: '#F3CA83',
        scrim: 'rgba(26, 19, 15, 0.82)',
      };
    case 'brand_signature':
      return {
        bg: '#120F24',
        surface: 'rgba(25, 20, 48, 0.88)',
        surfaceBorder: `${accent}55`,
        text: '#FFFFFF',
        muted: '#CFC9EA',
        accent,
        priceColor: '#C8FF42',
        badgeBg: `${accent}30`,
        badgeText: '#FFFFFF',
        scrim: 'rgba(18, 15, 36, 0.82)',
      };
    case 'midnight_slate':
    default:
      return {
        bg: '#17132E',
        surface: 'rgba(36, 30, 66, 0.88)',
        surfaceBorder: 'rgba(255, 255, 255, 0.12)',
        text: '#FFFFFF',
        muted: '#BFB8DC',
        accent: '#6236FF',
        priceColor: '#C8FF42',
        badgeBg: 'rgba(200, 255, 66, 0.15)',
        badgeText: '#C8FF42',
        scrim: 'rgba(23, 19, 46, 0.84)',
      };
  }
}

export interface TvMenuBoardPreviewProps {
  embeddedData?: {
    restaurant: PublicCafe;
    categories: Category[];
    items: MenuItem[];
    variants: PriceVariant[];
  };
  configOverride?: Partial<ResolvedTvDisplayConfig>;
  boardIndex?: number;
  boardCount?: number;
  viewportOverride?: { width: number; height: number };
  isEmbeddedPreview?: boolean;
}

export function TvMenuBoardSurface({
  data,
  configOverride,
  boardIndex = 1,
  boardCount = 1,
  viewportOverride,
  isEmbeddedPreview = false,
  streamConnected = true,
}: {
  data: {
    restaurant: PublicCafe;
    categories: Category[];
    items: MenuItem[];
    variants: PriceVariant[];
  };
  configOverride?: Partial<ResolvedTvDisplayConfig>;
  boardIndex?: number;
  boardCount?: number;
  viewportOverride?: { width: number; height: number };
  isEmbeddedPreview?: boolean;
  streamConnected?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(() => ({
    width: viewportOverride?.width || (typeof window !== 'undefined' ? window.innerWidth : 1920),
    height: viewportOverride?.height || (typeof window !== 'undefined' ? window.innerHeight : 1080),
  }));
  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [clockNow, setClockNow] = useState(() => new Date());

  const venueCfg = useMemo(() => resolveVenueConfig(data.restaurant.venueConfig), [data.restaurant.venueConfig]);
  const tvCfg: ResolvedTvDisplayConfig = useMemo(
    () => ({ ...venueCfg.tvDisplay, ...configOverride }),
    [venueCfg.tvDisplay, configOverride],
  );

  // Track real viewport / container dimensions cleanly for ANY screen proportion
  useEffect(() => {
    if (viewportOverride) {
      setViewport(viewportOverride);
      return;
    }
    const update = () => {
      if (containerRef.current && isEmbeddedPreview) {
        setViewport({
          width: containerRef.current.clientWidth || 1280,
          height: containerRef.current.clientHeight || 720,
        });
      } else {
        setViewport({ width: window.innerWidth, height: window.innerHeight });
      }
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [viewportOverride, isEmbeddedPreview]);

  useEffect(() => {
    const t = window.setInterval(() => setClockNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (isEmbeddedPreview) return;
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, [isEmbeddedPreview]);

  // Auto-hide cursor & floating HUD controls on idle kiosk TVs
  useEffect(() => {
    if (isEmbeddedPreview) return;
    let timer = window.setTimeout(() => setHudVisible(false), 4500);
    const wake = () => {
      setHudVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHudVisible(false), 4500);
    };
    window.addEventListener('mousemove', wake);
    window.addEventListener('touchstart', wake);
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('touchstart', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [isEmbeddedPreview]);

  const metrics = useMemo(
    () =>
      computeAdaptiveTvGrid({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        orientation: tvCfg.orientation,
        density: tvCfg.density,
        columnsOverride: tvCfg.columnsOverride,
        showPhotos: tvCfg.showPhotos,
      }),
    [viewport.width, viewport.height, tvCfg.orientation, tvCfg.density, tvCfg.columnsOverride, tvCfg.showPhotos],
  );

  const variantsByItem = useMemo(() => {
    const map = new Map<string, PriceVariant[]>();
    for (const v of data.variants || []) {
      const arr = map.get(v.menuItemId) || [];
      arr.push(v);
      map.set(v.menuItemId, arr);
    }
    return map;
  }, [data.variants]);

  const today = useMemo(() => cafeDate(data.restaurant.timezone), [data.restaurant.timezone, clockNow]);
  const availableItems = useMemo(() => (data.items || []).filter(i => i.isAvailable), [data.items]);

  const activeSections = useMemo(() => {
    const selectedSet =
      tvCfg.selectedCategoryIds.length > 0 ? new Set(tvCfg.selectedCategoryIds) : null;
    const cats = [...(data.categories || [])]
      .filter(c => c.isVisible !== false && (!selectedSet || selectedSet.has(c.id)))
      .sort((a, b) => a.order - b.order);

    return cats
      .map(c => ({
        categoryId: c.id,
        title: c.title,
        titleAr: c.titleAr,
        items: availableItems.filter(i => i.categoryId === c.id),
      }))
      .filter(s => s.items.length > 0);
  }, [data.categories, availableItems, tvCfg.selectedCategoryIds]);

  const slides = useMemo(
    () =>
      partitionTvSlides(activeSections, {
        boardIndex,
        boardCount,
        itemsPerSlide: metrics.itemsPerSlide,
      }),
    [activeSections, boardIndex, boardCount, metrics.itemsPerSlide],
  );

  const totalSlides = Math.max(1, slides.length);
  const safeSlideIdx = slideIndex % totalSlides;
  const currentSections = slides[safeSlideIdx] || [];

  // Timed auto-rotation across slides
  useEffect(() => {
    if (paused || totalSlides <= 1 || tvCfg.autoRotateSecs <= 0) return;
    const id = window.setInterval(() => {
      setSlideIndex(prev => (prev + 1) % totalSlides);
    }, Math.max(4, tvCfg.autoRotateSecs) * 1000);
    return () => window.clearInterval(id);
  }, [paused, totalSlides, tvCfg.autoRotateSecs]);

  // Keyboard navigation for remote controls / counter keyboards
  useEffect(() => {
    if (isEmbeddedPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setSlideIndex(prev => (prev + 1) % totalSlides);
      else if (e.key === 'ArrowLeft') setSlideIndex(prev => (prev - 1 + totalSlides) % totalSlides);
      else if (e.key === ' ') {
        e.preventDefault();
        setPaused(p => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isEmbeddedPreview, totalSlides]);

  const tokens = getTvThemeTokens(tvCfg.theme, data.restaurant.brandAccentHex);
  const langMode = tvCfg.languageMode;
  const isRtlOnly = langMode === 'ar';
  const arCur = venueCfg.currencySymbolAr || CURRENCY_ARABIC_SYMBOLS[data.restaurant.currency] || data.restaurant.currency;
  const curLabel = isRtlOnly ? arCur : data.restaurant.currency;

  const specialItem = useMemo(() => {
    if (!tvCfg.showSpecialSpotlight) return null;
    return (
      availableItems.find(i => i.specialDate === today) ||
      availableItems.find(i => Number(i.discount || 0) > 0) ||
      null
    );
  }, [availableItems, today, tvCfg.showSpecialSpotlight]);

  const formattedClock = useMemo(() => {
    try {
      return clockNow.toLocaleTimeString('en-GB', {
        timeZone: data.restaurant.timezone || 'Asia/Qatar',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return clockNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }, [clockNow, data.restaurant.timezone]);

  const publicOrigin = publicExperienceOrigin(typeof window !== 'undefined' ? window.location.origin : '');
  const menuQrUrl = data.restaurant.slug
    ? `${publicOrigin}/v/${data.restaurant.slug}`
    : `${publicOrigin}/menu/${data.restaurant.id}`;

  const formatItemPrice = (item: MenuItem) => {
    if (item.hasMultiplePricing) {
      const vars = variantsByItem.get(item.id) || [];
      if (vars.length > 0) {
        return vars
          .map(v => {
            const net = Number(v.price) * (1 - Number(v.discount || 0) / 100);
            return `${v.label} ${net.toFixed(0)}`;
          })
          .join(' · ');
      }
    }
    const net = Number(item.price) * (1 - Number(item.discount || 0) / 100);
    return `${net.toFixed(2)} ${curLabel}`;
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // ignore fullscreen denial
    }
  };

  const compactScale = isEmbeddedPreview ? 0.72 : metrics.fontScale;

  return (
    <div
      ref={containerRef}
      dir={isRtlOnly ? 'rtl' : 'ltr'}
      data-testid="tv-menu-board"
      data-aspect={metrics.effectiveAspect}
      data-columns={metrics.columns}
      style={{
        backgroundColor: tokens.bg,
        color: tokens.text,
        fontSize: `${Math.round(16 * compactScale)}px`,
      }}
      className={`relative w-full ${
        isEmbeddedPreview ? 'h-full rounded-2xl overflow-hidden' : 'min-h-dvh h-dvh overflow-hidden'
      } flex flex-col select-none`}
    >
      {/* Optional Custom Background Image + High-Contrast Scrim */}
      {tvCfg.backgroundImageUrl && (
        <>
          <div
            className="absolute inset-0 bg-cover bg-center pointer-events-none"
            style={{
              backgroundImage: `url(${tvCfg.backgroundImageUrl})`,
              opacity: Math.max(0.08, Math.min(1, tvCfg.backgroundOpacity)),
            }}
            aria-hidden="true"
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{ background: tokens.scrim }}
            aria-hidden="true"
          />
        </>
      )}

      {/* Top Signage Header */}
      <header
        style={{ borderColor: tokens.surfaceBorder }}
        className="relative z-10 flex items-center justify-between gap-4 px-5 sm:px-8 py-3.5 sm:py-4 border-b shrink-0"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          {data.restaurant.logoUrl ? (
            <img
              src={data.restaurant.logoUrl}
              alt={data.restaurant.name}
              className="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl object-cover border border-white/15 shrink-0"
            />
          ) : (
            <div
              style={{ backgroundColor: tokens.accent }}
              className="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl grid place-items-center text-white shrink-0"
            >
              <Coffee className="w-6 h-6" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-baseline gap-3 flex-wrap">
              <h1 className="font-display font-extrabold tracking-tight text-xl sm:text-3xl leading-tight truncate">
                {isRtlOnly
                  ? tvCfg.headlineOverrideAr || data.restaurant.nameAr || data.restaurant.name
                  : tvCfg.headlineOverride || data.restaurant.name}
              </h1>
              {langMode === 'bilingual' && (tvCfg.headlineOverrideAr || data.restaurant.nameAr) && (
                <span dir="rtl" style={{ color: tokens.muted }} className="font-bold text-base sm:text-xl truncate">
                  {tvCfg.headlineOverrideAr || data.restaurant.nameAr}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs sm:text-sm" style={{ color: tokens.muted }}>
              {data.restaurant.openingHours && <span>{data.restaurant.openingHours}</span>}
              {boardCount > 1 && (
                <span
                  style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
                  className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold"
                >
                  Screen {boardIndex} / {boardCount}
                </span>
              )}
              {totalSlides > 1 && (
                <span className="font-mono text-xs">
                  Board {safeSlideIdx + 1} / {totalSlides}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-4 shrink-0">
          {specialItem && metrics.effectiveAspect !== 'portrait' && (
            <div
              style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText, borderColor: tokens.surfaceBorder }}
              className="hidden lg:flex items-center gap-2 px-3.5 py-2 rounded-2xl border text-xs sm:text-sm font-bold"
            >
              <Flame className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-[220px]">
                Special: {specialItem.name} · {formatItemPrice(specialItem)}
              </span>
            </div>
          )}

          {tvCfg.showClock && (
            <div className="hidden sm:flex items-center gap-1.5 font-mono font-bold text-base sm:text-xl">
              <Clock className="w-4 h-4 opacity-70" />
              <span>{formattedClock}</span>
            </div>
          )}

          {tvCfg.showQrCorner && (
            <div className="hidden md:flex items-center gap-2.5 rounded-2xl bg-white text-[#17132E] px-2.5 py-1.5 shadow-sm">
              <LocalQrBox url={menuQrUrl} size={isEmbeddedPreview ? 46 : 62} />
              <div className="text-[11px] leading-tight pe-1">
                <strong className="block font-extrabold">Scan Menu</strong>
                <span className="text-[#57507A] block" dir="rtl">
                  امسح القائمة
                </span>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Adaptive Multi-Column Menu Board Body */}
      <main
        key={`${safeSlideIdx}-${metrics.columns}`}
        className={`relative z-10 flex-1 min-h-0 overflow-hidden px-5 sm:px-8 py-4 sm:py-5 ${
          tvCfg.animateTransitions ? 'animate-in fade-in duration-500' : ''
        }`}
      >
        {currentSections.length === 0 ? (
          <div className="h-full grid place-items-center text-center opacity-75">
            <div className="space-y-2">
              <Tv className="w-10 h-10 mx-auto opacity-60" />
              <p className="font-display font-bold text-lg">No active menu items assigned to this TV screen.</p>
            </div>
          </div>
        ) : (
          <div
            style={{
              gridTemplateColumns: `repeat(${metrics.columns}, minmax(0, 1fr))`,
            }}
            className="grid gap-4 sm:gap-6 h-full content-start auto-rows-min"
          >
            {currentSections.map(section => (
              <section
                key={`${section.categoryId}-${section.title}`}
                style={{
                  backgroundColor: tokens.surface,
                  borderColor: tokens.surfaceBorder,
                }}
                className="rounded-2xl sm:rounded-3xl border p-4 sm:p-5 flex flex-col gap-3 min-w-0 overflow-hidden"
              >
                <div
                  style={{ borderColor: tokens.surfaceBorder }}
                  className="flex items-baseline justify-between gap-2 pb-2.5 border-b"
                >
                  <h2
                    style={{ color: tokens.accent }}
                    className="font-display font-extrabold tracking-tight text-lg sm:text-xl truncate"
                  >
                    {isRtlOnly ? section.titleAr || section.title : section.title}
                  </h2>
                  {langMode === 'bilingual' && section.titleAr && (
                    <span dir="rtl" style={{ color: tokens.muted }} className="text-sm sm:text-base font-bold shrink-0">
                      {section.titleAr}
                    </span>
                  )}
                </div>

                <ul className="space-y-2.5">
                  {section.items.map(item => (
                    <li key={item.id} className="flex items-center gap-3 min-w-0">
                      {tvCfg.showPhotos && item.imageUrl && (
                        <img
                          src={item.imageUrl}
                          alt=""
                          className="w-11 h-11 sm:w-13 sm:h-13 rounded-xl object-cover border border-white/10 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                            <strong className="font-bold text-sm sm:text-base leading-snug truncate">
                              {isRtlOnly ? item.nameAr || item.name : item.name}
                            </strong>
                            {langMode === 'bilingual' && item.nameAr && (
                              <span dir="rtl" style={{ color: tokens.muted }} className="text-xs sm:text-sm font-medium truncate">
                                {item.nameAr}
                              </span>
                            )}
                            {item.specialDate === today && (
                              <span
                                style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase"
                              >
                                <Flame className="w-2.5 h-2.5" />
                                Special
                              </span>
                            )}
                          </div>
                          <span
                            style={{ color: tokens.priceColor }}
                            className="font-mono font-extrabold text-sm sm:text-base whitespace-nowrap shrink-0"
                          >
                            <bdi dir="ltr">{formatItemPrice(item)}</bdi>
                          </span>
                        </div>
                        {tvCfg.showDescriptions && (item.description || item.descriptionAr) && (
                          <p
                            style={{ color: tokens.muted }}
                            className="text-[11px] sm:text-xs line-clamp-1 mt-0.5 leading-snug"
                          >
                            {isRtlOnly
                              ? item.descriptionAr || item.description
                              : item.description || item.descriptionAr}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </main>

      {/* Bottom Ticker + Auto-Rotate Slide Progress + Subtle Brand Stamp */}
      <footer
        style={{ borderColor: tokens.surfaceBorder }}
        className="relative z-10 px-5 sm:px-8 py-2.5 border-t flex items-center justify-between gap-4 text-xs shrink-0"
      >
        <div className="flex items-center gap-2.5 min-w-0" style={{ color: tokens.muted }}>
          <DingziMark size={18} />
          <span className="truncate font-medium">
            {tvCfg.footerTicker ||
              (isRtlOnly
                ? venueCfg.footerTaglineAr || data.restaurant.addressAr || data.restaurant.address
                : venueCfg.footerTagline || data.restaurant.address || 'Live synced digital menu board')}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {totalSlides > 1 && (
            <div className="flex items-center gap-1.5" aria-label="Slide indicators">
              {slides.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  aria-label={`Show board ${idx + 1}`}
                  style={{
                    backgroundColor: idx === safeSlideIdx ? tokens.priceColor : tokens.surfaceBorder,
                  }}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    idx === safeSlideIdx ? 'w-7' : 'w-2'
                  }`}
                />
              ))}
            </div>
          )}

          {!isEmbeddedPreview && (
            <span
              className="inline-flex items-center gap-1 font-mono text-[11px]"
              style={{ color: streamConnected ? '#4ADE80' : '#FBBF24' }}
            >
              {streamConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{streamConnected ? 'LIVE' : 'SYNC'}</span>
            </span>
          )}
        </div>
      </footer>

      {/* Auto-Hiding TV Operator HUD Controls */}
      {!isEmbeddedPreview && (
        <div
          className={`fixed bottom-14 end-5 z-30 flex items-center gap-1.5 rounded-2xl bg-[#17132E]/90 text-white border border-white/15 p-1.5 backdrop-blur-md shadow-xl transition-opacity duration-300 ${
            hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {totalSlides > 1 && (
            <>
              <button
                type="button"
                onClick={() => setSlideIndex(s => (s - 1 + totalSlides) % totalSlides)}
                aria-label="Previous board"
                className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPaused(p => !p)}
                aria-label={paused ? 'Resume auto-rotation' : 'Pause auto-rotation'}
                className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
              >
                {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setSlideIndex(s => (s + 1) % totalSlides)}
                aria-label="Next board"
                className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            data-testid="button-tv-fullscreen"
            className="h-10 px-3 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function TvMenuBoardPage() {
  const [, params] = useRoute('/tv/:slugOrId');
  const slugOrId = params?.slugOrId || '';
  const isUuid = UUID_RE.test(slugOrId);

  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const boardIndex = Math.max(1, Number(searchParams?.get('board') || 1) || 1);
  const boardCount = Math.max(1, Number(searchParams?.get('of') || 1) || 1);

  const configOverride = useMemo<Partial<ResolvedTvDisplayConfig>>(() => {
    const out: Partial<ResolvedTvDisplayConfig> = {};
    const ori = searchParams?.get('orientation') as TvOrientationMode | null;
    if (ori && (TV_ORIENTATION_MODES as readonly string[]).includes(ori)) out.orientation = ori;
    const th = searchParams?.get('theme') as TvTheme | null;
    if (th && (TV_THEMES as readonly string[]).includes(th)) out.theme = th;
    const dens = searchParams?.get('density') as TvDensityMode | null;
    if (dens && (TV_DENSITY_MODES as readonly string[]).includes(dens)) out.density = dens;
    const lang = searchParams?.get('lang') as TvLanguageMode | null;
    if (lang && (TV_LANGUAGE_MODES as readonly string[]).includes(lang)) out.languageMode = lang;
    const cols = Number(searchParams?.get('cols') || 0);
    if (cols >= 1 && cols <= 4) out.columnsOverride = cols;
    const rotate = searchParams?.get('rotate');
    if (rotate !== null && rotate !== undefined && Number.isFinite(Number(rotate))) {
      out.autoRotateSecs = Math.max(0, Math.min(120, Number(rotate)));
    }
    return out;
  }, [searchParams]);

  const menuQuery = useQuery<PublicMenuData>({
    enabled: Boolean(slugOrId),
    queryKey: ['/api/tv-board', slugOrId],
    queryFn: async () => {
      if (isUuid) {
        const res = await fetch(`/api/menu/public/${encodeURIComponent(slugOrId)}`);
        if (!res.ok) throw new Error('TV menu unavailable');
        return res.json();
      }
      const res = await fetch(`/api/public/venue-by-slug/${encodeURIComponent(slugOrId)}?bundle=1`);
      if (!res.ok) throw new Error('TV menu unavailable');
      const bundle = await res.json();
      return {
        restaurant: bundle.restaurant,
        categories: bundle.menu?.categories || [],
        items: bundle.menu?.items || [],
        variants: bundle.menu?.variants || [],
      } as PublicMenuData;
    },
    staleTime: 20_000,
    refetchInterval: 60_000,
  });

  const restaurantId = menuQuery.data?.restaurant?.id;
  const { connected: streamConnected } = useRealtimeStream(
    restaurantId ? `/api/ws/public/${restaurantId}` : null,
    ev => {
      const t = ev.type || '';
      if (t === 'stream.reconnected' || t.startsWith('menu.') || t.startsWith('item.') || t.startsWith('stock.')) {
        void queryClient.invalidateQueries({ queryKey: ['/api/tv-board', slugOrId] });
      }
    },
  );

  // Sync poll frequency cleanly with realtime socket health
  useEffect(() => {
    const ms = smartPollInterval(streamConnected, 15_000, { connectedMs: 90_000 });
    if (!ms) return;
    const id = window.setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ['/api/tv-board', slugOrId] });
    }, ms);
    return () => window.clearInterval(id);
  }, [streamConnected, slugOrId]);

  if (menuQuery.isLoading) {
    return (
      <div className="min-h-dvh grid place-items-center bg-[#17132E] text-white p-8" role="status">
        <div className="flex flex-col items-center gap-3">
          <DingziMark size={48} />
          <p className="text-sm text-white/75 font-medium">Loading live digital TV menu board…</p>
        </div>
      </div>
    );
  }

  if (menuQuery.isError || !menuQuery.data?.restaurant) {
    return (
      <div className="min-h-dvh grid place-items-center bg-[#17132E] text-white p-8 text-center">
        <div className="max-w-md space-y-3">
          <QrCode className="w-10 h-10 mx-auto text-[#C8FF42]" />
          <h1 className="font-display font-bold text-2xl">Digital TV Menu Unavailable</h1>
          <p className="text-sm text-white/70">
            Verify this café’s slug or open your TV board link from the dingzi TV &amp; Print Studio.
          </p>
        </div>
      </div>
    );
  }

  return (
    <TvMenuBoardSurface
      data={menuQuery.data}
      configOverride={configOverride}
      boardIndex={boardIndex}
      boardCount={boardCount}
      streamConnected={streamConnected}
    />
  );
}
