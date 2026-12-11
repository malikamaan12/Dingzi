import { useEffect, useMemo, useRef, useState } from 'react';
import { useRoute } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import {
  BellRing,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Flame,
  Maximize2,
  Megaphone,
  Minimize2,
  Pause,
  Play,
  QrCode,
  Tv,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import { DingziMark } from '@/components/staff-brand';
import {
  TvCombosSlide,
  TvCustomMessageSlide,
  TvFullMenuChalkboardSlide,
  TvNumberedQsrSlide,
  TvPhotoShowcaseGridSlide,
  TvPromoMediaSlide,
  TvSplitHeroGridSlide,
  TvTodaySpecialSlide,
  TvVerticalStripsSlide,
  type TvSlideRenderCtx,
  type TvThemeColors,
} from '@/components/tv/TvBoardTemplates';
import { cafeDate } from '@/lib/cafeTheme';
import { playStaffArrivalChime } from '@/lib/pagerAudio';
import { smartPollInterval, useRealtimeStream } from '@/lib/useRealtimeStream';
import { queryClient } from '@/lib/queryClient';
import { publicExperienceOrigin } from '@shared/menuIdentity';
import { CURRENCY_ARABIC_SYMBOLS, resolveVenueConfig } from '@shared/venueConfig';
import {
  computeAdaptiveTvGrid,
  partitionTvSlides,
  TV_ANIMATION_STYLES,
  TV_DENSITY_MODES,
  TV_DISPLAY_MODES,
  TV_LANGUAGE_MODES,
  TV_ORIENTATION_MODES,
  TV_THEMES,
  TV_VISUAL_TEMPLATES,
  type ResolvedTvDisplayConfig,
  type TvAnimationStyle,
  type TvDensityMode,
  type TvDisplayMode,
  type TvLanguageMode,
  type TvLiveAnnouncement,
  type TvOrientationMode,
  type TvSectionInput,
  type TvTheme,
  type TvVisualTemplate,
} from '@shared/menuShowcase';
import type { Category, MenuItem, PriceVariant, PublicCafe, PublicMenuData } from '@shared/schema';
import './tv-menu-board.css';

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function getRelativeLuminanceHex(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0;
  const rgb = [0, 2, 4].map(i => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function getTvThemeColors(theme: TvTheme, brandAccentHex?: string | null): TvThemeColors {
  const accent = brandAccentHex && /^#[0-9a-fA-F]{6}$/.test(brandAccentHex) ? brandAccentHex : '#6236FF';
  const accentInkAuto = getRelativeLuminanceHex(accent) > 0.42 ? '#17132E' : '#FFFFFF';
  switch (theme) {
    case 'editorial_light':
      return {
        bg: '#F6F5FC',
        surface: '#FFFFFF',
        surfaceAlt: '#EFEAFF',
        surfaceBorder: '#E5E2F2',
        text: '#17132E',
        muted: '#57507A',
        accent,
        accentInk: accentInkAuto,
        priceColor: '#4B1FE0',
        badgeBg: '#EFEAFF',
        badgeText: '#4B1FE0',
        stripA: accent,
        stripAText: accentInkAuto,
        stripB: '#FFFCF6',
        stripBText: '#17132E',
        scrim: 'rgba(246, 245, 252, 0.86)',
        isDark: false,
      };
    case 'warm_espresso':
      return {
        bg: '#16100C',
        surface: 'rgba(38, 28, 21, 0.92)',
        surfaceAlt: 'rgba(54, 40, 30, 0.92)',
        surfaceBorder: 'rgba(232, 184, 109, 0.24)',
        text: '#FAF4EB',
        muted: '#D4C3AE',
        accent: '#E8B86D',
        accentInk: '#1A130F',
        priceColor: '#F6CF86',
        badgeBg: 'rgba(232, 184, 109, 0.18)',
        badgeText: '#F6CF86',
        stripA: '#B92B19',
        stripAText: '#FFFFFF',
        stripB: '#FAF2E4',
        stripBText: '#1A130F',
        scrim: 'rgba(22, 16, 12, 0.84)',
        isDark: true,
      };
    case 'brand_signature':
      return {
        bg: '#120F24',
        surface: 'rgba(28, 22, 54, 0.92)',
        surfaceAlt: 'rgba(42, 33, 80, 0.92)',
        surfaceBorder: `${accent}55`,
        text: '#FFFFFF',
        muted: '#D5D0EE',
        accent,
        accentInk: accentInkAuto,
        priceColor: '#C8FF42',
        badgeBg: `${accent}38`,
        badgeText: '#FFFFFF',
        stripA: accent,
        stripAText: accentInkAuto,
        stripB: '#FAF8F5',
        stripBText: '#17132E',
        scrim: 'rgba(18, 15, 36, 0.84)',
        isDark: true,
      };
    case 'midnight_slate':
    default:
      return {
        bg: '#141028',
        surface: 'rgba(33, 27, 62, 0.92)',
        surfaceAlt: 'rgba(44, 37, 82, 0.92)',
        surfaceBorder: 'rgba(255, 255, 255, 0.12)',
        text: '#FFFFFF',
        muted: '#C6BFE2',
        accent: '#C8FF42',
        accentInk: '#17132E',
        priceColor: '#C8FF42',
        badgeBg: 'rgba(200, 255, 66, 0.18)',
        badgeText: '#C8FF42',
        stripA: '#6236FF',
        stripAText: '#FFFFFF',
        stripB: '#FAF8FC',
        stripBText: '#17132E',
        scrim: 'rgba(20, 16, 40, 0.85)',
        isDark: true,
      };
  }
}

function distributeSectionsAcrossColumns<TItem>(
  sections: TvSectionInput<TItem>[],
  columnCount: number,
  maxRowsPerCol: number,
): TvSectionInput<TItem>[][] {
  const cols = Math.max(1, Math.min(4, columnCount));
  const buckets: TvSectionInput<TItem>[][] = Array.from({ length: cols }, () => []);
  const weights: number[] = Array.from({ length: cols }, () => 0);
  const totalWeight = sections.reduce((sum, s) => sum + s.items.length + 1.4, 0);
  const colBudget = Math.max(maxRowsPerCol, Math.ceil(totalWeight / cols));
  let colIdx = 0;

  for (const sec of sections) {
    let offset = 0;
    while (offset < sec.items.length) {
      if (colIdx < cols - 1 && weights[colIdx] > 0 && colBudget - weights[colIdx] < 2.4) {
        colIdx++;
      }
      const remaining =
        colIdx < cols - 1 ? Math.max(2, Math.floor(colBudget - weights[colIdx] - 1.2)) : sec.items.length - offset;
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
      if (colIdx < cols - 1 && weights[colIdx] >= colBudget) colIdx++;
    }
  }
  return buckets;
}

type ResolvedDeckSlide =
  | { kind: 'category_board'; id: string; title?: string; sections: TvSectionInput<MenuItem>[]; durationSecs?: number }
  | { kind: 'visual_items'; id: string; title?: string; template: TvVisualTemplate; items: MenuItem[]; heroItem?: MenuItem | null; durationSecs?: number }
  | { kind: 'full_menu'; id: string; sections: TvSectionInput<MenuItem>[]; durationSecs?: number }
  | { kind: 'combos'; id: string; durationSecs?: number }
  | { kind: 'today_special'; id: string; specials: MenuItem[]; durationSecs?: number }
  | { kind: 'promo_media'; id: string; durationSecs?: number }
  | { kind: 'custom_message'; id: string; title?: string; message?: string; messageAr?: string; durationSecs?: number };

export interface TvReadyTicketBadge {
  id: string;
  ticketCode: string;
  customerName?: string | null;
}

export function TvMenuBoardSurface({
  data,
  configOverride,
  boardIndex = 1,
  boardCount = 1,
  viewportOverride,
  isEmbeddedPreview = false,
  streamConnected = true,
  readyTickets = [],
  liveAnnouncementOverride,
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
  readyTickets?: TvReadyTicketBadge[];
  liveAnnouncementOverride?: TvLiveAnnouncement | null;
}) {
  const [viewport, setViewport] = useState(() => ({
    width: viewportOverride?.width || (typeof window !== 'undefined' ? window.innerWidth : 1920),
    height: viewportOverride?.height || (typeof window !== 'undefined' ? window.innerHeight : 1080),
  }));
  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [soundArmed, setSoundArmed] = useState(false);
  const [clockNow, setClockNow] = useState(() => new Date());
  const lastAnnouncementIdRef = useRef<string | null>(null);

  const venueCfg = useMemo(() => resolveVenueConfig(data.restaurant.venueConfig), [data.restaurant.venueConfig]);
  const tvCfg: ResolvedTvDisplayConfig = useMemo(
    () => ({ ...venueCfg.tvDisplay, ...configOverride }),
    [venueCfg.tvDisplay, configOverride],
  );

  useEffect(() => {
    setSoundArmed(tvCfg.counterCallSound);
  }, [tvCfg.counterCallSound]);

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
    const t = window.setInterval(() => setClockNow(new Date()), 10_000);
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

  const effectiveColumns: 1 | 2 | 3 | 4 = viewport.width < 520 ? 1 : baseMetrics.columns;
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
    const selectedSet = tvCfg.selectedCategoryIds.length > 0 ? new Set(tvCfg.selectedCategoryIds) : null;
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

  const specialItems = useMemo(() => {
    const manual = tvCfg.featuredSpecialItemId
      ? availableItems.find(i => i.id === tvCfg.featuredSpecialItemId)
      : null;
    const todayMatches = availableItems.filter(i => i.specialDate === today);
    const discounted = availableItems.filter(i => Number(i.discount || 0) > 0);
    const list = [manual, ...todayMatches, ...discounted, availableItems[0]].filter(Boolean) as MenuItem[];
    return Array.from(new Map(list.map(i => [i.id, i])).values());
  }, [availableItems, today, tvCfg.featuredSpecialItemId]);

  const featuredSpecial = specialItems[0] || null;

  // Build unified slide deck according to the café's chosen Display Mode!
  const deck = useMemo<ResolvedDeckSlide[]>(() => {
    const slides: ResolvedDeckSlide[] = [];
    const mode = tvCfg.displayMode;
    const boardSections =
      boardCount > 1
        ? partitionTvSlides(activeSections, { boardIndex, boardCount, itemsPerSlide: 999 }).flat()
        : activeSections;
    const boardItems = boardSections.flatMap(s => s.items);

    if (mode === 'custom_playlist' && tvCfg.customSlides.length > 0) {
      for (const s of tvCfg.customSlides) {
        if (s.kind === 'promo_media') {
          slides.push({ kind: 'promo_media', id: s.id, durationSecs: s.durationSecs });
        } else if (s.kind === 'combos') {
          slides.push({ kind: 'combos', id: s.id, durationSecs: s.durationSecs });
        } else if (s.kind === 'today_special' && specialItems.length > 0) {
          slides.push({ kind: 'today_special', id: s.id, specials: specialItems, durationSecs: s.durationSecs });
        } else if (s.kind === 'full_menu') {
          slides.push({ kind: 'full_menu', id: s.id, sections: boardSections, durationSecs: s.durationSecs });
        } else if (s.kind === 'custom_message') {
          slides.push({
            kind: 'custom_message',
            id: s.id,
            title: s.title,
            message: s.message,
            messageAr: s.messageAr,
            durationSecs: s.durationSecs,
          });
        } else if (s.kind === 'category') {
          const targetSec = s.categoryId
            ? activeSections.find(sec => sec.categoryId === s.categoryId)
            : boardSections[0];
          if (targetSec) {
            const tpl = s.template || tvCfg.visualTemplate;
            if (tpl === 'category_boards') {
              slides.push({ kind: 'category_board', id: s.id, title: targetSec.title, sections: [targetSec], durationSecs: s.durationSecs });
            } else {
              slides.push({
                kind: 'visual_items',
                id: s.id,
                title: s.title || targetSec.title,
                template: tpl,
                items: targetSec.items.slice(0, s.itemCount || 6),
                heroItem: targetSec.items[0],
                durationSecs: s.durationSecs,
              });
            }
          }
        } else if (s.kind === 'featured_grid') {
          const count = s.itemCount || tvCfg.itemsPerScreen || 5;
          slides.push({
            kind: 'visual_items',
            id: s.id,
            title: s.title || data.restaurant.name,
            template: s.template || tvCfg.visualTemplate,
            items: boardItems.slice(0, count),
            heroItem: featuredSpecial,
            durationSecs: s.durationSecs,
          });
        }
      }
      if (slides.length > 0) return slides;
    }

    if (mode === 'promo_media') {
      return [{ kind: 'promo_media', id: 'promo-main' }];
    }

    if (mode === 'combo_spotlight') {
      slides.push({ kind: 'combos', id: 'combos-main' });
      if (specialItems.length > 0) {
        slides.push({ kind: 'today_special', id: 'special-main', specials: specialItems });
      }
      return slides;
    }

    if (mode === 'full_menu' || tvCfg.visualTemplate === 'chalkboard_full') {
      return [{ kind: 'full_menu', id: 'full-menu-board', sections: boardSections }];
    }

    if (mode === 'by_category') {
      const tpl = tvCfg.visualTemplate;
      for (const sec of boardSections) {
        if (tpl === 'category_boards') {
          slides.push({ kind: 'category_board', id: `cat-${sec.categoryId}`, title: sec.title, sections: [sec] });
        } else {
          const chunkN = Math.max(2, tvCfg.itemsPerScreen || (tpl === 'vertical_strips' ? 5 : 6));
          for (let i = 0; i < sec.items.length; i += chunkN) {
            slides.push({
              kind: 'visual_items',
              id: `cat-${sec.categoryId}-${i}`,
              title: sec.title,
              template: tpl,
              items: sec.items.slice(i, i + chunkN),
              heroItem: sec.items[i] || featuredSpecial,
            });
          }
        }
      }
      return slides;
    }

    // Default / `n_per_screen` mode: chunk active menu into exact 2, 3, 4, 5, 6, or 8 items per screen!
    const tpl = tvCfg.visualTemplate;
    if (tpl === 'category_boards') {
      const catSlides = partitionTvSlides(activeSections, {
        boardIndex,
        boardCount,
        itemsPerSlide: safeItemsPerSlide,
      });
      return catSlides.map((secs, idx) => ({
        kind: 'category_board',
        id: `cb-${idx}`,
        sections: secs,
      }));
    }

    const perScreen = Math.max(2, tvCfg.itemsPerScreen || (tpl === 'vertical_strips' ? 5 : 6));
    const slotCount = tpl === 'split_hero_grid' || tpl === 'numbered_qsr_cards' ? perScreen + 1 : perScreen;
    for (let i = 0; i < boardItems.length; i += slotCount) {
      const chunk = boardItems.slice(i, i + slotCount);
      slides.push({
        kind: 'visual_items',
        id: `n-${i}`,
        title: data.restaurant.name,
        template: tpl,
        items: chunk,
        heroItem: i === 0 ? featuredSpecial || chunk[0] : chunk[0],
      });
    }
    return slides;
  }, [
    tvCfg,
    activeSections,
    boardIndex,
    boardCount,
    safeItemsPerSlide,
    specialItems,
    featuredSpecial,
    data.restaurant.name,
  ]);

  const totalSlides = Math.max(1, deck.length);
  const safeSlideIdx = slideIndex % totalSlides;
  const activeSlide = deck[safeSlideIdx] || null;
  const currentDurationSecs = activeSlide?.durationSecs ?? tvCfg.autoRotateSecs;

  useEffect(() => {
    if (paused || totalSlides <= 1 || currentDurationSecs <= 0) return;
    const id = window.setTimeout(() => {
      setSlideIndex(prev => (prev + 1) % totalSlides);
    }, Math.max(4, currentDurationSecs) * 1000);
    return () => window.clearTimeout(id);
  }, [paused, totalSlides, currentDurationSecs, safeSlideIdx]);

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

  // Active Counter Call / Broadcast Message (auto-hides once expiresAt passes)
  const rawAnnouncement = liveAnnouncementOverride !== undefined ? liveAnnouncementOverride : tvCfg.liveAnnouncement;
  const activeAnnouncement = useMemo(() => {
    if (!rawAnnouncement) return null;
    if (rawAnnouncement.expiresAt && Date.parse(rawAnnouncement.expiresAt) <= clockNow.getTime()) {
      return null;
    }
    return rawAnnouncement;
  }, [rawAnnouncement, clockNow]);

  useEffect(() => {
    if (!activeAnnouncement || isEmbeddedPreview) return;
    if (lastAnnouncementIdRef.current === activeAnnouncement.id) return;
    lastAnnouncementIdRef.current = activeAnnouncement.id;
    if (soundArmed) {
      playStaffArrivalChime();
    }
  }, [activeAnnouncement, soundArmed, isEmbeddedPreview]);

  const tokens = getTvThemeColors(tvCfg.theme, data.restaurant.brandAccentHex);
  const langMode = tvCfg.languageMode;
  const isRtlOnly = langMode === 'ar';
  const arCur = venueCfg.currencySymbolAr || CURRENCY_ARABIC_SYMBOLS[data.restaurant.currency] || data.restaurant.currency;
  const curLabel = isRtlOnly ? arCur : data.restaurant.currency;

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

  const isPortrait = viewport.height > viewport.width;
  const isCompactPhone = viewport.width <= 460;
  const thumbPx = isCompactPhone ? 46 : tvCfg.density === 'dense' ? 48 : tvCfg.density === 'spacious' ? 68 : 56;

  const renderCtx: TvSlideRenderCtx = {
    restaurant: data.restaurant,
    tvCfg,
    tokens,
    variantsByItem,
    curLabel,
    today,
    menuQrUrl,
    isPortrait,
    isCompactPhone,
  };

  const formatItemPrice = (item: MenuItem) => {
    if (item.hasMultiplePricing) {
      const vars = variantsByItem.get(item.id) || [];
      if (vars.length > 0) {
        return vars
          .map(v => `${v.label} ${(Number(v.price) * (1 - Number(v.discount || 0) / 100)).toFixed(0)}`)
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
    } catch {}
  };

  // Smart TV Remote / Keyboard shortcuts (Arrows: navigate slides, Space: pause/resume, F: fullscreen, M: chime)
  useEffect(() => {
    if (isEmbeddedPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight' && totalSlides > 1) {
        e.preventDefault();
        setSlideIndex(s => (s + 1) % totalSlides);
      } else if (e.key === 'ArrowLeft' && totalSlides > 1) {
        e.preventDefault();
        setSlideIndex(s => (s - 1 + totalSlides) % totalSlides);
      } else if (e.key === ' ' && totalSlides > 1) {
        e.preventDefault();
        setPaused(p => !p);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setSoundArmed(prev => {
          const next = !prev;
          if (next) playStaffArrivalChime();
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEmbeddedPreview, totalSlides]);

  const effectiveAnim: TvAnimationStyle = tvCfg.animateTransitions ? tvCfg.animationStyle || 'stagger_cards' : 'none';
  const hideCompactTopHeader =
    activeSlide?.kind === 'promo_media' ||
    (activeSlide?.kind === 'visual_items' && activeSlide.template === 'vertical_strips');

  return (
    <div
      dir={isRtlOnly ? 'rtl' : 'ltr'}
      data-testid="tv-menu-board"
      data-aspect={baseMetrics.effectiveAspect}
      data-columns={effectiveColumns}
      data-tv-anim={effectiveAnim}
      style={{
        backgroundColor: tokens.bg,
        color: tokens.text,
      }}
      className={`tv-stage relative w-full ${
        isMobileHandheld ? 'min-h-dvh pb-20' : 'h-full min-h-full overflow-hidden'
      } flex flex-col select-none`}
    >
      {/* Optional Custom Background Image + Scrim */}
      {tvCfg.backgroundImageUrl && activeSlide?.kind !== 'promo_media' && (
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

      {/* LIVE COUNTER CALL / CUSTOM BROADCAST ANNOUNCEMENT BANNER */}
      {tvCfg.showCounterCalls && activeAnnouncement && (
        <div
          role="status"
          aria-live="assertive"
          data-testid="tv-live-callout-banner"
          className="tv-callout-banner absolute top-4 inset-x-4 sm:inset-x-8 z-40 rounded-3xl bg-[#17132E] text-white border-2 border-[#C8FF42] shadow-2xl px-5 py-4 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-4 min-w-0">
            <span className="w-14 h-14 rounded-2xl bg-[#C8FF42] text-[#17132E] grid place-items-center shrink-0">
              {activeAnnouncement.kind === 'pager_call' ? (
                <BellRing className="w-7 h-7 animate-pulse" />
              ) : (
                <Megaphone className="w-7 h-7" />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-black uppercase tracking-wider">
                  {activeAnnouncement.badge || (activeAnnouncement.kind === 'pager_call' ? 'NOW SERVING' : 'ANNOUNCEMENT')}
                </span>
                {activeAnnouncement.counterLabel && (
                  <span className="text-xs font-semibold text-white/80">
                    {activeAnnouncement.counterLabel}
                  </span>
                )}
              </div>
              <strong className="block font-display font-black text-xl sm:text-3xl leading-tight mt-0.5 truncate">
                {activeAnnouncement.kind === 'pager_call' && activeAnnouncement.ticketCode
                  ? `Order ${activeAnnouncement.ticketCode}${activeAnnouncement.customerName ? ` · ${activeAnnouncement.customerName}` : ''} — Ready for Pickup!`
                  : activeAnnouncement.message}
              </strong>
              {activeAnnouncement.messageAr && (
                <span dir="rtl" className="block text-sm sm:text-lg font-bold text-[#C8FF42] truncate">
                  {activeAnnouncement.messageAr}
                </span>
              )}
            </div>
          </div>
          {activeAnnouncement.ticketCode && (
            <div className="px-5 py-2.5 rounded-2xl bg-[#C8FF42] text-[#17132E] font-mono font-black text-3xl sm:text-5xl tracking-tight shrink-0">
              {activeAnnouncement.ticketCode}
            </div>
          )}
        </div>
      )}

      {/* Top Signage Header (Compact or hidden on Full-Bleed Promo / Vertical Strip slides) */}
      {!hideCompactTopHeader && (
        <header
          style={{ borderColor: tokens.surfaceBorder }}
          className={`relative z-10 flex items-center justify-between gap-4 border-b shrink-0 ${
            isCompactPhone ? 'px-4 py-3' : 'px-7 py-3.5'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            {data.restaurant.logoUrl ? (
              <img
                src={data.restaurant.logoUrl}
                alt={data.restaurant.name}
                style={{ width: isCompactPhone ? 40 : 52, height: isCompactPhone ? 40 : 52 }}
                className="rounded-2xl object-cover border border-white/15 shrink-0"
              />
            ) : (
              <div
                style={{ backgroundColor: tokens.accent, color: tokens.accentInk, width: isCompactPhone ? 40 : 52, height: isCompactPhone ? 40 : 52 }}
                className="rounded-2xl grid place-items-center shrink-0"
              >
                <Coffee className="w-6 h-6" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-baseline gap-3 flex-wrap">
                <h1 className={`font-display font-extrabold tracking-tight leading-tight truncate ${isCompactPhone ? 'text-lg' : 'text-2xl sm:text-3xl'}`}>
                  {isRtlOnly
                    ? tvCfg.headlineOverrideAr || data.restaurant.nameAr || data.restaurant.name
                    : tvCfg.headlineOverride || data.restaurant.name}
                </h1>
                {langMode === 'bilingual' && (tvCfg.headlineOverrideAr || data.restaurant.nameAr) && !isCompactPhone && (
                  <span dir="rtl" style={{ color: tokens.muted }} className="font-bold text-lg truncate">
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
                    Slide {safeSlideIdx + 1}/{totalSlides}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {tvCfg.showSpecialSpotlight && featuredSpecial && !isPortrait && !isCompactPhone && (
              <div
                style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText, borderColor: tokens.surfaceBorder }}
                className="flex items-center gap-2 px-3.5 py-1.5 rounded-2xl border text-xs sm:text-sm font-bold"
              >
                <Flame className="w-4 h-4 shrink-0" />
                <span className="truncate max-w-[260px]">
                  {featuredSpecial.name} · {formatItemPrice(featuredSpecial)}
                </span>
              </div>
            )}

            {tvCfg.showClock && !isCompactPhone && (
              <div className="flex items-center gap-1.5 font-mono font-bold text-xl">
                <Clock className="w-4 h-4 opacity-70" />
                <span>{formattedClock}</span>
              </div>
            )}

            {tvCfg.showQrCorner && !isCompactPhone && activeSlide?.kind !== 'visual_items' && (
              <div className="flex items-center gap-2.5 rounded-2xl bg-white text-[#17132E] px-2.5 py-1.5 shadow-sm">
                <LocalQrBox url={menuQrUrl} size={52} />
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
      )}

      {/* Main Active Commercial Slide Body */}
      <main
        key={`${activeSlide?.id || 'empty'}-${safeSlideIdx}`}
        className={`relative z-10 flex-1 min-h-0 ${isMobileHandheld ? '' : 'overflow-hidden'}`}
      >
        {!activeSlide ? (
          <div className="h-full min-h-[260px] grid place-items-center text-center opacity-75">
            <div className="space-y-2">
              <Tv className="w-10 h-10 mx-auto opacity-60" />
              <p className="font-display font-bold text-lg">No active menu items assigned to this TV screen.</p>
            </div>
          </div>
        ) : activeSlide.kind === 'promo_media' ? (
          <TvPromoMediaSlide ctx={renderCtx} />
        ) : activeSlide.kind === 'combos' ? (
          <TvCombosSlide combos={tvCfg.combos} fallbackItems={availableItems} ctx={renderCtx} />
        ) : activeSlide.kind === 'today_special' ? (
          <TvTodaySpecialSlide specials={activeSlide.specials} ctx={renderCtx} />
        ) : activeSlide.kind === 'custom_message' ? (
          <TvCustomMessageSlide
            title={activeSlide.title}
            message={activeSlide.message}
            messageAr={activeSlide.messageAr}
            ctx={renderCtx}
          />
        ) : activeSlide.kind === 'full_menu' ? (
          <TvFullMenuChalkboardSlide sections={activeSlide.sections} ctx={renderCtx} />
        ) : activeSlide.kind === 'visual_items' ? (
          activeSlide.template === 'vertical_strips' ? (
            <TvVerticalStripsSlide items={activeSlide.items} slideTitle={activeSlide.title} ctx={renderCtx} />
          ) : activeSlide.template === 'split_hero_grid' ? (
            <TvSplitHeroGridSlide
              items={activeSlide.items}
              heroItem={activeSlide.heroItem}
              slideTitle={activeSlide.title}
              ctx={renderCtx}
            />
          ) : activeSlide.template === 'numbered_qsr_cards' ? (
            <TvNumberedQsrSlide
              items={activeSlide.items}
              heroItem={activeSlide.heroItem}
              slideTitle={activeSlide.title}
              ctx={renderCtx}
            />
          ) : (
            <TvPhotoShowcaseGridSlide items={activeSlide.items} slideTitle={activeSlide.title} ctx={renderCtx} />
          )
        ) : (
          // Classic Structured Category Columns
          (() => {
            const cols = distributeSectionsAcrossColumns(activeSlide.sections, effectiveColumns, safeRowsPerCol);
            const activeCols = cols.filter(c => c.length > 0);
            const renderedCols = Math.max(1, activeCols.length);
            return (
              <div
                style={{ gridTemplateColumns: `repeat(${renderedCols}, minmax(0, 1fr))` }}
                className={`tv-slide-root grid h-full items-start ${isCompactPhone ? 'gap-3 p-3.5' : 'gap-5 p-6'}`}
              >
                {activeCols.map((colSections, colIdx) => (
                  <div key={colIdx} className="flex flex-col gap-4 min-w-0">
                    {colSections.map((section, sIdx) => (
                      <section
                        key={`${section.categoryId}-${sIdx}`}
                        style={{ backgroundColor: tokens.surface, borderColor: tokens.surfaceBorder }}
                        className="tv-anim-card rounded-3xl p-5 border flex flex-col gap-2.5 min-w-0 overflow-hidden"
                      >
                        <div
                          style={{ borderColor: tokens.surfaceBorder }}
                          className="flex items-center justify-between gap-3 pb-2.5 border-b min-w-0"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              style={{ backgroundColor: tokens.isDark ? tokens.priceColor : tokens.accent }}
                              className="w-1.5 h-6 rounded-full shrink-0"
                            />
                            <h2
                              style={{ color: tokens.isDark ? '#FFFFFF' : tokens.accent }}
                              className="font-display font-extrabold tracking-tight text-xl truncate"
                            >
                              {isRtlOnly ? section.titleAr || section.title : section.title}
                            </h2>
                          </div>
                          {langMode === 'bilingual' && section.titleAr && (
                            <span dir="rtl" style={{ color: tokens.isDark ? tokens.priceColor : tokens.muted }} className="text-sm font-bold shrink-0">
                              {section.titleAr}
                            </span>
                          )}
                        </div>
                        <ul className="divide-y divide-white/8">
                          {section.items.map(item => (
                            <li
                              key={item.id}
                              style={{ borderColor: tokens.surfaceBorder }}
                              className="flex items-center gap-3.5 py-2 min-w-0 overflow-hidden"
                            >
                              {tvCfg.showPhotos && item.imageUrl && (
                                <div
                                  style={{ width: thumbPx, height: thumbPx, minWidth: thumbPx, maxWidth: thumbPx }}
                                  className="rounded-xl overflow-hidden border border-white/15 bg-black/20 shrink-0"
                                >
                                  <img src={item.imageUrl} alt="" className="w-full h-full object-cover block" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1 overflow-hidden">
                                <div className="flex items-baseline justify-between gap-2 min-w-0">
                                  <strong className="font-bold text-base truncate">
                                    {isRtlOnly ? item.nameAr || item.name : item.name}
                                  </strong>
                                  <span style={{ color: tokens.priceColor }} className="font-mono font-extrabold text-base shrink-0">
                                    <bdi dir="ltr">{formatItemPrice(item)}</bdi>
                                  </span>
                                </div>
                                {tvCfg.showDescriptions && (item.description || item.descriptionAr) && (
                                  <p style={{ color: tokens.muted }} className="text-xs line-clamp-1 mt-0.5">
                                    {isRtlOnly ? item.descriptionAr || item.description : item.description || item.descriptionAr}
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
            );
          })()
        )}
      </main>

      {/* Bottom Bar: Live Counter Pickup Queue Strip + Ticker + Slide Dots + Animated Progress Hairline */}
      <footer
        style={{ borderColor: tokens.surfaceBorder, backgroundColor: tokens.bg }}
        className={`relative z-20 border-t flex items-center justify-between gap-4 text-xs shrink-0 ${
          isCompactPhone ? 'px-4 py-2' : 'px-7 py-2.5'
        }`}
      >
        {totalSlides > 1 && (activeSlide?.durationSecs ?? tvCfg.autoRotateSecs) > 0 && (
          <div className="absolute top-0 inset-x-0 h-[3px] bg-white/10 overflow-hidden" aria-hidden="true">
            <div
              key={`prog-${activeSlide?.id || 'slide'}-${safeSlideIdx}`}
              style={{
                backgroundColor: tokens.priceColor,
                animationDuration: `${Math.max(4, activeSlide?.durationSecs ?? tvCfg.autoRotateSecs)}s`,
              }}
              className={`tv-progress-fill h-full w-full ${paused ? 'is-paused' : ''}`}
            />
          </div>
        )}
        {tvCfg.showCounterCalls && readyTickets.length > 0 ? (
          <div className="flex items-center gap-2.5 min-w-0 overflow-hidden" data-testid="tv-ready-queue-strip">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#C8FF42] text-[#17132E] font-extrabold text-[11px] uppercase shrink-0">
              <BellRing className="w-3.5 h-3.5" />
              <span>Ready Now</span>
            </span>
            <div className="flex items-center gap-2 overflow-hidden">
              {readyTickets.slice(0, 6).map(rt => (
                <span
                  key={rt.id}
                  className="px-2.5 py-0.5 rounded-lg bg-[#6236FF] text-white font-mono font-extrabold text-sm shrink-0"
                >
                  {rt.ticketCode}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 min-w-0" style={{ color: tokens.muted }}>
            <DingziMark size={18} />
            <span className="truncate font-medium">
              {tvCfg.footerTicker ||
                (isRtlOnly
                  ? venueCfg.footerTaglineAr || data.restaurant.addressAr || data.restaurant.address
                  : venueCfg.footerTagline || data.restaurant.address || 'Live synced digital menu board')}
            </span>
          </div>
        )}

        <div className="flex items-center gap-3 shrink-0">
          {totalSlides > 1 && (
            <div className="flex items-center gap-1.5" aria-label="Slide indicators">
              {deck.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  aria-label={`Show slide ${idx + 1}`}
                  style={{
                    backgroundColor: idx === safeSlideIdx ? tokens.priceColor : tokens.surfaceBorder,
                  }}
                  className={`h-2 rounded-full transition-all cursor-pointer ${idx === safeSlideIdx ? 'w-7' : 'w-2'}`}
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
                  aria-label="Previous slide"
                  className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPaused(p => !p)}
                  aria-label={paused ? 'Resume slides' : 'Pause slides'}
                  className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
                >
                  {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIndex(s => (s + 1) % totalSlides)}
                  aria-label="Next slide"
                  className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !soundArmed;
                setSoundArmed(next);
                if (next) playStaffArrivalChime();
              }}
              aria-label={soundArmed ? 'Mute counter call chime' : 'Enable counter call chime'}
              className="h-10 w-10 rounded-xl hover:bg-white/10 grid place-items-center cursor-pointer"
            >
              {soundArmed ? <Volume2 className="w-4 h-4 text-[#C8FF42]" /> : <VolumeX className="w-4 h-4 opacity-70" />}
            </button>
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
  const [liveCallout, setLiveCallout] = useState<TvLiveAnnouncement | null | undefined>(undefined);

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
    const mode = searchParams?.get('mode') as TvDisplayMode | null;
    if (mode && (TV_DISPLAY_MODES as readonly string[]).includes(mode)) out.displayMode = mode;
    const tpl = searchParams?.get('template') as TvVisualTemplate | null;
    if (tpl && (TV_VISUAL_TEMPLATES as readonly string[]).includes(tpl)) out.visualTemplate = tpl;
    const anim = searchParams?.get('anim') as TvAnimationStyle | null;
    if (anim && (TV_ANIMATION_STYLES as readonly string[]).includes(anim)) out.animationStyle = anim;
    const count = Number(searchParams?.get('count') || 0);
    if (count >= 2 && count <= 16) out.itemsPerScreen = count;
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

  const tvLiveQuery = useQuery<{
    restaurantId: string;
    readyTickets: TvReadyTicketBadge[];
    liveAnnouncement: TvLiveAnnouncement | null;
  }>({
    enabled: Boolean(slugOrId),
    queryKey: ['/api/public/tv-live', slugOrId],
    queryFn: async () => {
      const res = await fetch(`/api/public/tv-live/${encodeURIComponent(slugOrId)}`);
      if (!res.ok) throw new Error('TV live state unavailable');
      return res.json();
    },
    staleTime: 10_000,
    refetchInterval: 30_000,
  });

  const restaurantId = menuQuery.data?.restaurant?.id;
  const { connected: streamConnected } = useRealtimeStream(
    restaurantId ? `/api/public/stream/tv/${restaurantId}` : null,
    ev => {
      const t = ev.type || '';
      if (t === 'tv.callout' && ev.data?.announcement) {
        setLiveCallout(ev.data.announcement as TvLiveAnnouncement);
        void queryClient.invalidateQueries({ queryKey: ['/api/public/tv-live', slugOrId] });
      } else if (t === 'tv.announcement_cleared') {
        setLiveCallout(null);
        void queryClient.invalidateQueries({ queryKey: ['/api/public/tv-live', slugOrId] });
      } else if (t === 'tv.queue_updated' || t === 'stream.reconnected') {
        void queryClient.invalidateQueries({ queryKey: ['/api/public/tv-live', slugOrId] });
        void queryClient.invalidateQueries({ queryKey: ['/api/tv-board', slugOrId] });
      } else if (t.startsWith('menu.') || t.startsWith('item.') || t.startsWith('stock.')) {
        void queryClient.invalidateQueries({ queryKey: ['/api/tv-board', slugOrId] });
      }
    },
  );

  useEffect(() => {
    const ms = smartPollInterval(streamConnected, 12_000, { connectedMs: 60_000 });
    if (!ms) return;
    const id = window.setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ['/api/public/tv-live', slugOrId] });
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

  const effectiveLiveAnnouncement =
    liveCallout !== undefined ? liveCallout : (tvLiveQuery.data?.liveAnnouncement ?? null);

  return (
    <div className="w-full h-dvh">
      <TvMenuBoardSurface
        data={menuQuery.data}
        configOverride={configOverride}
        boardIndex={boardIndex}
        boardCount={boardCount}
        streamConnected={streamConnected}
        readyTickets={tvLiveQuery.data?.readyTickets || []}
        liveAnnouncementOverride={effectiveLiveAnnouncement}
      />
    </div>
  );
}
