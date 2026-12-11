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
  type TvSectionInput,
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
        surface: 'rgba(42, 31, 24, 0.90)',
        surfaceBorder: 'rgba(232, 184, 109, 0.24)',
        text: '#FAF4EB',
        muted: '#D1C2AE',
        accent: '#E8B86D',
        priceColor: '#F3CA83',
        badgeBg: 'rgba(232, 184, 109, 0.16)',
        badgeText: '#F3CA83',
        scrim: 'rgba(26, 19, 15, 0.82)',
      };
    case 'brand_signature':
      return {
        bg: '#120F24',
        surface: 'rgba(28, 22, 54, 0.90)',
        surfaceBorder: `${accent}55`,
        text: '#FFFFFF',
        muted: '#D5D0EE',
        accent,
        priceColor: '#C8FF42',
        badgeBg: `${accent}35`,
        badgeText: '#FFFFFF',
        scrim: 'rgba(18, 15, 36, 0.82)',
      };
    case 'midnight_slate':
    default:
      return {
        bg: '#17132E',
        surface: 'rgba(36, 30, 66, 0.92)',
        surfaceBorder: 'rgba(255, 255, 255, 0.12)',
        text: '#FFFFFF',
        muted: '#C6BFE2',
        accent: '#6236FF',
        priceColor: '#C8FF42',
        badgeBg: 'rgba(200, 255, 66, 0.16)',
        badgeText: '#C8FF42',
        scrim: 'rgba(23, 19, 46, 0.84)',
      };
  }
}

/**
 * Packs a slide's category sections evenly across `columnCount` vertical columns
 * so no single category overflows vertically while adjacent columns sit empty.
 */
function distributeSectionsAcrossColumns<TItem>(
  sections: TvSectionInput<TItem>[],
  columnCount: number,
  maxRowsPerCol: number,
): TvSectionInput<TItem>[][] {
  const cols = Math.max(1, Math.min(4, columnCount));
  const buckets: TvSectionInput<TItem>[][] = Array.from({ length: cols }, () => []);
  const weights: number[] = Array.from({ length: cols }, () => 0);

  // Calculate balanced target weight per column so columns end evenly
  const totalWeight = sections.reduce((sum, s) => sum + s.items.length + 1.4, 0);
  const colBudget = Math.max(maxRowsPerCol, Math.ceil(totalWeight / cols));

  let colIdx = 0;

  for (const sec of sections) {
    let offset = 0;
    while (offset < sec.items.length) {
      // Advance column if current column is nearly full and another column exists
      if (colIdx < cols - 1 && weights[colIdx] > 0 && colBudget - weights[colIdx] < 2.4) {
        colIdx++;
      }
      const remaining = colIdx < cols - 1 ? Math.max(2, Math.floor(colBudget - weights[colIdx] - 1.2)) : sec.items.length - offset;
      const take = Math.min(sec.items.length - offset, remaining);
      const slice = sec.items.slice(offset, offset + take);

      buckets[colIdx].push({
        categoryId: sec.categoryId,
        title: offset > 0 && !sec.title.includes('(cont.)') ? `${sec.title} (cont.)` : sec.title,
        titleAr: sec.titleAr,
        items: slice,
      });
      weights[colIdx] += slice.length + 1.4;
      offset += slice.length;

      if (colIdx < cols - 1 && weights[colIdx] >= colBudget) {
        colIdx++;
      }
    }
  }

  return buckets;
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

  useEffect(() => {
    if (viewportOverride) {
      setViewport(viewportOverride);
      return;
    }
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [viewportOverride]);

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

  const isMobileHandheld = !isEmbeddedPreview && viewport.width < 640;

  useEffect(() => {
    if (isEmbeddedPreview || isMobileHandheld) {
      setHudVisible(true);
      return;
    }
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
  }, [isEmbeddedPreview, isMobileHandheld]);

  const baseMetrics = useMemo(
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

  // Pixel-accurate vertical row budget so items NEVER clip below the bottom edge
  const effectiveColumns: 1 | 2 | 3 | 4 =
    viewport.width < 520 ? 1 : baseMetrics.columns;

  const usableBodyPx = Math.max(360, viewport.height - 178);
  const estimatedRowPx =
    (tvCfg.showPhotos ? 74 : 56) +
    (tvCfg.showDescriptions ? 20 : 0) +
    (tvCfg.density === 'spacious' ? 14 : tvCfg.density === 'dense' ? -10 : 0);
  const safeRowsPerCol = Math.max(4, Math.floor(usableBodyPx / Math.max(44, estimatedRowPx)));
  const safeItemsPerSlide = Math.max(4, effectiveColumns * safeRowsPerCol - effectiveColumns);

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
        itemsPerSlide: safeItemsPerSlide,
      }),
    [activeSections, boardIndex, boardCount, safeItemsPerSlide],
  );

  const totalSlides = Math.max(1, slides.length);
  const safeSlideIdx = slideIndex % totalSlides;
  const currentSections = slides[safeSlideIdx] || [];

  const columnBuckets = useMemo(
    () => distributeSectionsAcrossColumns(currentSections, effectiveColumns, safeRowsPerCol),
    [currentSections, effectiveColumns, safeRowsPerCol],
  );
  const activeColumnBuckets = useMemo(() => {
    const nonEmpty = columnBuckets.filter(col => col.length > 0);
    return nonEmpty.length > 0 ? nonEmpty : columnBuckets.slice(0, 1);
  }, [columnBuckets]);
  const renderedColCount = Math.max(1, activeColumnBuckets.length);
  const isDarkTheme = tvCfg.theme !== 'editorial_light';

  useEffect(() => {
    if (paused || totalSlides <= 1 || tvCfg.autoRotateSecs <= 0) return;
    const id = window.setInterval(() => {
      setSlideIndex(prev => (prev + 1) % totalSlides);
    }, Math.max(4, tvCfg.autoRotateSecs) * 1000);
    return () => window.clearInterval(id);
  }, [paused, totalSlides, tvCfg.autoRotateSecs]);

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

  const isPortraitLike = viewport.height > viewport.width;
  const isCompactPhone = viewport.width <= 460;
  const thumbPx = isCompactPhone ? 46 : tvCfg.density === 'dense' ? 48 : tvCfg.density === 'spacious' ? 68 : 56;

  return (
    <div
      ref={containerRef}
      dir={isRtlOnly ? 'rtl' : 'ltr'}
      data-testid="tv-menu-board"
      data-aspect={baseMetrics.effectiveAspect}
      data-columns={effectiveColumns}
      style={{
        backgroundColor: tokens.bg,
        color: tokens.text,
      }}
      className={`relative w-full ${
        isMobileHandheld
          ? 'min-h-dvh pb-20'
          : 'h-full min-h-full overflow-hidden'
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
        className={`relative z-10 flex items-center justify-between gap-4 border-b shrink-0 ${
          isCompactPhone ? 'px-4 py-3' : 'px-7 py-4'
        }`}
      >
        <div className="flex items-center gap-3.5 min-w-0">
          {data.restaurant.logoUrl ? (
            <img
              src={data.restaurant.logoUrl}
              alt={data.restaurant.name}
              className={`${isCompactPhone ? 'w-10 h-10 rounded-xl' : 'w-14 h-14 rounded-2xl'} object-cover border border-white/15 shrink-0`}
            />
          ) : (
            <div
              style={{ backgroundColor: tokens.accent }}
              className={`${isCompactPhone ? 'w-10 h-10 rounded-xl' : 'w-14 h-14 rounded-2xl'} grid place-items-center text-white shrink-0`}
            >
              <Coffee className={isCompactPhone ? 'w-5 h-5' : 'w-7 h-7'} />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-baseline gap-3 flex-wrap">
              <h1
                className={`font-display font-extrabold tracking-tight leading-tight truncate ${
                  isCompactPhone ? 'text-lg' : 'text-3xl'
                }`}
              >
                {isRtlOnly
                  ? tvCfg.headlineOverrideAr || data.restaurant.nameAr || data.restaurant.name
                  : tvCfg.headlineOverride || data.restaurant.name}
              </h1>
              {langMode === 'bilingual' && (tvCfg.headlineOverrideAr || data.restaurant.nameAr) && !isCompactPhone && (
                <span dir="rtl" style={{ color: tokens.muted }} className="font-bold text-xl truncate">
                  {tvCfg.headlineOverrideAr || data.restaurant.nameAr}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 text-xs mt-0.5 flex-wrap" style={{ color: tokens.muted }}>
              {data.restaurant.openingHours && <span>{data.restaurant.openingHours}</span>}
              {boardCount > 1 && (
                <span
                  style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
                  className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold"
                >
                  Screen {boardIndex}/{boardCount}
                </span>
              )}
              {totalSlides > 1 && (
                <span className="font-mono text-xs font-semibold">
                  Board {safeSlideIdx + 1}/{totalSlides}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {specialItem && !isPortraitLike && !isCompactPhone && (
            <div
              style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText, borderColor: tokens.surfaceBorder }}
              className="flex items-center gap-2 px-3.5 py-2 rounded-2xl border text-sm font-bold"
            >
              <Flame className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-[260px]">
                {specialItem.name} · {formatItemPrice(specialItem)}
              </span>
            </div>
          )}

          {tvCfg.showClock && !isCompactPhone && (
            <div className="flex items-center gap-1.5 font-mono font-bold text-xl">
              <Clock className="w-4 h-4 opacity-70" />
              <span>{formattedClock}</span>
            </div>
          )}

          {tvCfg.showQrCorner && !isCompactPhone && (
            <div className="flex items-center gap-2.5 rounded-2xl bg-white text-[#17132E] px-2.5 py-1.5 shadow-sm">
              <LocalQrBox url={menuQrUrl} size={isPortraitLike ? 52 : 60} />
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

      {/* Balanced Multi-Column Menu Board Body (Zero Bottom Clipping, Zero Empty Columns) */}
      <main
        key={`${safeSlideIdx}-${effectiveColumns}`}
        className={`relative z-10 flex-1 min-h-0 ${isMobileHandheld ? '' : 'overflow-hidden'} ${
          isCompactPhone ? 'px-3.5 py-3.5' : 'px-7 py-5'
        } ${tvCfg.animateTransitions ? 'animate-in fade-in duration-500' : ''}`}
      >
        {currentSections.length === 0 ? (
          <div className="h-full min-h-[260px] grid place-items-center text-center opacity-75">
            <div className="space-y-2">
              <Tv className="w-10 h-10 mx-auto opacity-60" />
              <p className="font-display font-bold text-lg">No active menu items assigned to this TV screen.</p>
            </div>
          </div>
        ) : (
          <div
            style={{
              gridTemplateColumns: `repeat(${renderedColCount}, minmax(0, 1fr))`,
            }}
            className={`grid ${isCompactPhone ? 'gap-3' : 'gap-5'} ${isMobileHandheld ? '' : 'h-full'} items-start`}
          >
            {activeColumnBuckets.map((colSections, colIndex) => (
              <div key={colIndex} className="flex flex-col gap-4 min-w-0">
                {colSections.map((section, sIdx) => (
                  <section
                    key={`${section.categoryId}-${sIdx}`}
                    style={{
                      backgroundColor: tokens.surface,
                      borderColor: tokens.surfaceBorder,
                    }}
                    className={`${isCompactPhone ? 'rounded-2xl p-3.5' : 'rounded-3xl p-5'} border flex flex-col gap-2.5 min-w-0 overflow-hidden`}
                  >
                    <div
                      style={{ borderColor: tokens.surfaceBorder }}
                      className="flex items-center justify-between gap-3 pb-2.5 border-b min-w-0"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          style={{ backgroundColor: isDarkTheme ? tokens.priceColor : tokens.accent }}
                          className="w-1.5 h-6 rounded-full shrink-0"
                          aria-hidden="true"
                        />
                        <h2
                          style={{ color: isDarkTheme ? '#FFFFFF' : tokens.accent }}
                          className={`font-display font-extrabold tracking-tight truncate ${
                            isCompactPhone ? 'text-base' : tvCfg.density === 'spacious' ? 'text-2xl' : 'text-xl'
                          }`}
                        >
                          {isRtlOnly ? section.titleAr || section.title : section.title}
                        </h2>
                      </div>
                      {langMode === 'bilingual' && section.titleAr && (
                        <span
                          dir="rtl"
                          style={{ color: isDarkTheme ? tokens.priceColor : tokens.muted }}
                          className="text-sm font-bold shrink-0"
                        >
                          {section.titleAr}
                        </span>
                      )}
                    </div>

                    <ul className="divide-y divide-white/8">
                      {section.items.map(item => (
                        <li
                          key={item.id}
                          style={{ borderColor: tokens.surfaceBorder }}
                          className={`flex items-center gap-3.5 min-w-0 overflow-hidden ${
                            tvCfg.density === 'dense' ? 'py-2' : 'py-2.5'
                          }`}
                        >
                          {tvCfg.showPhotos && item.imageUrl && (
                            <div
                              style={{
                                width: `${thumbPx}px`,
                                height: `${thumbPx}px`,
                                minWidth: `${thumbPx}px`,
                                minHeight: `${thumbPx}px`,
                                maxWidth: `${thumbPx}px`,
                                maxHeight: `${thumbPx}px`,
                              }}
                              className="rounded-xl overflow-hidden border border-white/15 bg-black/20 shrink-0"
                            >
                              <img
                                src={item.imageUrl}
                                alt=""
                                style={{
                                  width: '100%',
                                  height: '100%',
                                  objectFit: 'cover',
                                  display: 'block',
                                }}
                              />
                            </div>
                          )}
                          <div className="min-w-0 flex-1 overflow-hidden">
                            <div className="flex items-baseline justify-between gap-3 min-w-0">
                              <div className="min-w-0 flex-1 flex items-baseline gap-2 flex-wrap">
                                <strong
                                  className={`font-bold leading-snug truncate max-w-full ${
                                    isCompactPhone
                                      ? 'text-sm'
                                      : tvCfg.density === 'spacious'
                                        ? 'text-lg'
                                        : 'text-base'
                                  }`}
                                >
                                  {isRtlOnly ? item.nameAr || item.name : item.name}
                                </strong>
                                {langMode === 'bilingual' && item.nameAr && (
                                  <span dir="rtl" style={{ color: tokens.muted }} className="text-xs font-medium truncate">
                                    {item.nameAr}
                                  </span>
                                )}
                                {item.specialDate === today && (
                                  <span
                                    style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase shrink-0"
                                  >
                                    <Flame className="w-2.5 h-2.5" />
                                    Special
                                  </span>
                                )}
                              </div>
                              <span
                                style={{ color: tokens.priceColor }}
                                className={`font-mono font-extrabold whitespace-nowrap shrink-0 ${
                                  isCompactPhone ? 'text-sm' : tvCfg.density === 'spacious' ? 'text-lg' : 'text-base'
                                }`}
                              >
                                <bdi dir="ltr">{formatItemPrice(item)}</bdi>
                              </span>
                            </div>
                            {tvCfg.showDescriptions && (item.description || item.descriptionAr) && (
                              <p
                                style={{ color: tokens.muted }}
                                className="text-xs line-clamp-1 mt-0.5 leading-snug"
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
            ))}
          </div>
        )}
      </main>

      {/* Bottom Ticker + Auto-Rotate Slide Progress + Brand Stamp */}
      <footer
        style={{ borderColor: tokens.surfaceBorder }}
        className={`relative z-10 border-t flex items-center justify-between gap-4 text-xs shrink-0 ${
          isCompactPhone ? 'px-4 py-2.5' : 'px-7 py-3'
        }`}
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

      {/* Operator HUD Controls (Auto-hides on TV, always accessible on Mobile) */}
      {!isEmbeddedPreview && (
        <div
          className={`fixed ${isMobileHandheld ? 'bottom-3 inset-x-3 justify-between' : 'bottom-14 end-5'} z-30 flex items-center gap-1.5 rounded-2xl bg-[#17132E]/92 text-white border border-white/15 p-1.5 backdrop-blur-md shadow-xl transition-opacity duration-300 ${
            hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-1">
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
          </div>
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
    <div className="w-full h-dvh">
      <TvMenuBoardSurface
        data={menuQuery.data}
        configOverride={configOverride}
        boardIndex={boardIndex}
        boardCount={boardCount}
        streamConnected={streamConnected}
      />
    </div>
  );
}
