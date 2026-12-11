import { z } from 'zod';

// ── 1. Live Guest Menu Showcase Options ──────────────────────────────────────
export const MENU_LAYOUT_STYLES = ['card', 'list', 'thumbnail', 'bento', 'book', 'magazine'] as const;
export type MenuLayoutStyle = (typeof MENU_LAYOUT_STYLES)[number];

export const MENU_ANIMATION_STYLES = ['none', 'subtle', 'editorial', 'showcase'] as const;
export type MenuAnimationStyle = (typeof MENU_ANIMATION_STYLES)[number];

export const COVER_DISPLAY_MODES = ['hero_media', 'thumbnail_banner', 'minimal'] as const;
export type CoverDisplayMode = (typeof COVER_DISPLAY_MODES)[number];

export const MENU_LAYOUT_METADATA: Readonly<
  Record<MenuLayoutStyle, { label: string; labelAr: string; shortDesc: string }>
> = {
  card: { label: 'Card Grid', labelAr: 'بطاقات', shortDesc: 'Balanced photo cards & quick-add' },
  list: { label: 'Classic List', labelAr: 'قائمة نصية', shortDesc: 'Compact scannable café menu rows' },
  thumbnail: { label: 'Thumbnails', labelAr: 'مصغّرات', shortDesc: 'Square photo thumb beside price & notes' },
  bento: { label: 'Bento Grid', labelAr: 'بنتو مميز', shortDesc: 'Hero highlight tiles mixed with compact cards' },
  book: { label: 'Open Book', labelAr: 'كتاب مفتوح', shortDesc: 'Two-page editorial menu chapters with page flips' },
  magazine: { label: 'Showcase', labelAr: 'عرض مجلة', shortDesc: 'Full-bleed visual photo tiles with bottom scrim' },
};

// ── 2. Adaptive Digital TV Menu Board System ─────────────────────────────────
export const TV_ORIENTATION_MODES = [
  'auto',
  'landscape_16_9',
  'portrait_9_16',
  'ultrawide_21_9',
  'square_4_3',
] as const;
export type TvOrientationMode = (typeof TV_ORIENTATION_MODES)[number];

export const TV_THEMES = ['midnight_slate', 'editorial_light', 'warm_espresso', 'brand_signature'] as const;
export type TvTheme = (typeof TV_THEMES)[number];

export const TV_DENSITY_MODES = ['spacious', 'balanced', 'dense'] as const;
export type TvDensityMode = (typeof TV_DENSITY_MODES)[number];

export const TV_LANGUAGE_MODES = ['en', 'ar', 'bilingual'] as const;
export type TvLanguageMode = (typeof TV_LANGUAGE_MODES)[number];

export const TV_DISPLAY_MODES = [
  'by_category',
  'n_per_screen',
  'full_menu',
  'combo_spotlight',
  'promo_media',
  'custom_playlist',
] as const;
export type TvDisplayMode = (typeof TV_DISPLAY_MODES)[number];

export const TV_VISUAL_TEMPLATES = [
  'vertical_strips',
  'split_hero_grid',
  'numbered_qsr_cards',
  'photo_showcase_grid',
  'chalkboard_full',
  'category_boards',
] as const;
export type TvVisualTemplate = (typeof TV_VISUAL_TEMPLATES)[number];

export const TV_ANIMATION_STYLES = [
  'none',
  'fade',
  'slide',
  'zoom_ken_burns',
  'stagger_cards',
] as const;
export type TvAnimationStyle = (typeof TV_ANIMATION_STYLES)[number];

export const TV_PLAYLIST_SLIDE_KINDS = [
  'category',
  'featured_grid',
  'full_menu',
  'combos',
  'today_special',
  'promo_media',
  'custom_message',
] as const;
export type TvPlaylistSlideKind = (typeof TV_PLAYLIST_SLIDE_KINDS)[number];

export const tvComboOfferSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    title: z.string().trim().min(1).max(90),
    titleAr: z.string().trim().max(90).optional(),
    itemsSummary: z.string().trim().max(180).optional(),
    price: z.string().trim().min(1).max(24),
    compareAtPrice: z.string().trim().max(24).optional(),
    badge: z.string().trim().max(32).optional(),
    imageUrl: z.string().trim().max(260).optional(),
  })
  .strict();
export type TvComboOffer = z.infer<typeof tvComboOfferSchema>;

export const tvPromoSlideSchema = z
  .object({
    headline: z.string().trim().max(100).optional(),
    headlineAr: z.string().trim().max(100).optional(),
    subheadline: z.string().trim().max(180).optional(),
    badge: z.string().trim().max(40).optional(),
    priceLabel: z.string().trim().max(32).optional(),
    imageUrl: z.string().trim().max(260).optional(),
    videoUrl: z.string().trim().max(260).optional(),
    useVenueCover: z.boolean().optional(),
  })
  .strict();
export type TvPromoSlideConfig = z.infer<typeof tvPromoSlideSchema>;

export const tvPlaylistSlideSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    kind: z.enum(TV_PLAYLIST_SLIDE_KINDS),
    title: z.string().trim().max(80).optional(),
    categoryId: z.string().trim().max(64).optional(),
    itemCount: z.number().int().min(1).max(16).optional(),
    template: z.enum(TV_VISUAL_TEMPLATES).optional(),
    durationSecs: z.number().int().min(4).max(120).optional(),
    message: z.string().trim().max(220).optional(),
    messageAr: z.string().trim().max(220).optional(),
  })
  .strict();
export type TvPlaylistSlide = z.infer<typeof tvPlaylistSlideSchema>;

export const tvLiveAnnouncementSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    kind: z.enum(['custom_message', 'pager_call']),
    badge: z.string().trim().max(48).optional(),
    message: z.string().trim().min(1).max(240),
    messageAr: z.string().trim().max(240).optional(),
    ticketCode: z.string().trim().max(24).optional(),
    customerName: z.string().trim().max(80).optional(),
    counterLabel: z.string().trim().max(48).optional(),
    pushedAt: z.string().trim().max(48),
    expiresAt: z.string().trim().max(48).nullable().optional(),
  })
  .strict();
export type TvLiveAnnouncement = z.infer<typeof tvLiveAnnouncementSchema>;

export const tvDisplayConfigSchema = z
  .object({
    orientation: z.enum(TV_ORIENTATION_MODES).optional(),
    theme: z.enum(TV_THEMES).optional(),
    density: z.enum(TV_DENSITY_MODES).optional(),
    languageMode: z.enum(TV_LANGUAGE_MODES).optional(),
    displayMode: z.enum(TV_DISPLAY_MODES).optional(),
    visualTemplate: z.enum(TV_VISUAL_TEMPLATES).optional(),
    itemsPerScreen: z.number().int().min(0).max(20).optional(),
    animationStyle: z.enum(TV_ANIMATION_STYLES).optional(),
    columnsOverride: z.number().int().min(0).max(4).optional(), // 0 = auto
    autoRotateSecs: z.number().int().min(0).max(120).optional(), // 0 = off
    showPhotos: z.boolean().optional(),
    showDescriptions: z.boolean().optional(),
    showQrCorner: z.boolean().optional(),
    showClock: z.boolean().optional(),
    showSpecialSpotlight: z.boolean().optional(),
    animateTransitions: z.boolean().optional(),
    showCounterCalls: z.boolean().optional(),
    counterCallSound: z.boolean().optional(),
    counterCallLabel: z.string().trim().max(48).optional(),
    featuredSpecialItemId: z.string().trim().max(64).optional(),
    backgroundImageUrl: z.string().trim().max(260).optional(),
    backgroundOpacity: z.number().min(0).max(1).optional(),
    headlineOverride: z.string().trim().max(100).optional(),
    headlineOverrideAr: z.string().trim().max(100).optional(),
    footerTicker: z.string().trim().max(220).optional(),
    selectedCategoryIds: z.array(z.string().max(64)).max(50).optional(),
    combos: z.array(tvComboOfferSchema).max(12).optional(),
    promo: tvPromoSlideSchema.optional(),
    customSlides: z.array(tvPlaylistSlideSchema).max(16).optional(),
    liveAnnouncement: tvLiveAnnouncementSchema.nullable().optional(),
  })
  .strict();

export type TvDisplayConfig = z.infer<typeof tvDisplayConfigSchema>;

export interface ResolvedTvDisplayConfig {
  orientation: TvOrientationMode;
  theme: TvTheme;
  density: TvDensityMode;
  languageMode: TvLanguageMode;
  displayMode: TvDisplayMode;
  visualTemplate: TvVisualTemplate;
  itemsPerScreen: number;
  animationStyle: TvAnimationStyle;
  columnsOverride: number;
  autoRotateSecs: number;
  showPhotos: boolean;
  showDescriptions: boolean;
  showQrCorner: boolean;
  showClock: boolean;
  showSpecialSpotlight: boolean;
  animateTransitions: boolean;
  showCounterCalls: boolean;
  counterCallSound: boolean;
  counterCallLabel: string;
  featuredSpecialItemId: string;
  backgroundImageUrl: string;
  backgroundOpacity: number;
  headlineOverride: string;
  headlineOverrideAr: string;
  footerTicker: string;
  selectedCategoryIds: string[];
  combos: TvComboOffer[];
  promo: {
    headline: string;
    headlineAr: string;
    subheadline: string;
    badge: string;
    priceLabel: string;
    imageUrl: string;
    videoUrl: string;
    useVenueCover: boolean;
  };
  customSlides: TvPlaylistSlide[];
  liveAnnouncement: TvLiveAnnouncement | null;
}

export const DEFAULT_TV_DISPLAY_CONFIG: ResolvedTvDisplayConfig = {
  orientation: 'auto',
  theme: 'midnight_slate',
  density: 'balanced',
  languageMode: 'bilingual',
  displayMode: 'n_per_screen',
  visualTemplate: 'split_hero_grid',
  itemsPerScreen: 6,
  animationStyle: 'stagger_cards',
  columnsOverride: 0,
  autoRotateSecs: 12,
  showPhotos: true,
  showDescriptions: true,
  showQrCorner: true,
  showClock: true,
  showSpecialSpotlight: true,
  animateTransitions: true,
  showCounterCalls: true,
  counterCallSound: false,
  counterCallLabel: 'Pickup Counter',
  featuredSpecialItemId: '',
  backgroundImageUrl: '',
  backgroundOpacity: 0.28,
  headlineOverride: '',
  headlineOverrideAr: '',
  footerTicker: '',
  selectedCategoryIds: [],
  combos: [],
  promo: {
    headline: 'Freshly Crafted Specials',
    headlineAr: 'عروض اليوم الطازجة',
    subheadline: 'Order at the counter or scan the QR code to skip the line',
    badge: 'LIMITED OFFER',
    priceLabel: '',
    imageUrl: '',
    videoUrl: '',
    useVenueCover: true,
  },
  customSlides: [],
  liveAnnouncement: null,
};

export function resolveTvDisplayConfig(raw?: TvDisplayConfig | null): ResolvedTvDisplayConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_TV_DISPLAY_CONFIG,
      selectedCategoryIds: [],
      combos: [],
      promo: { ...DEFAULT_TV_DISPLAY_CONFIG.promo },
      customSlides: [],
      liveAnnouncement: null,
    };
  }
  const rawPromo = raw.promo || {};
  return {
    orientation: raw.orientation ?? DEFAULT_TV_DISPLAY_CONFIG.orientation,
    theme: raw.theme ?? DEFAULT_TV_DISPLAY_CONFIG.theme,
    density: raw.density ?? DEFAULT_TV_DISPLAY_CONFIG.density,
    languageMode: raw.languageMode ?? DEFAULT_TV_DISPLAY_CONFIG.languageMode,
    displayMode: raw.displayMode ?? DEFAULT_TV_DISPLAY_CONFIG.displayMode,
    visualTemplate: raw.visualTemplate ?? DEFAULT_TV_DISPLAY_CONFIG.visualTemplate,
    itemsPerScreen: raw.itemsPerScreen ?? DEFAULT_TV_DISPLAY_CONFIG.itemsPerScreen,
    animationStyle: raw.animationStyle ?? DEFAULT_TV_DISPLAY_CONFIG.animationStyle,
    columnsOverride: raw.columnsOverride ?? DEFAULT_TV_DISPLAY_CONFIG.columnsOverride,
    autoRotateSecs: raw.autoRotateSecs ?? DEFAULT_TV_DISPLAY_CONFIG.autoRotateSecs,
    showPhotos: raw.showPhotos ?? DEFAULT_TV_DISPLAY_CONFIG.showPhotos,
    showDescriptions: raw.showDescriptions ?? DEFAULT_TV_DISPLAY_CONFIG.showDescriptions,
    showQrCorner: raw.showQrCorner ?? DEFAULT_TV_DISPLAY_CONFIG.showQrCorner,
    showClock: raw.showClock ?? DEFAULT_TV_DISPLAY_CONFIG.showClock,
    showSpecialSpotlight: raw.showSpecialSpotlight ?? DEFAULT_TV_DISPLAY_CONFIG.showSpecialSpotlight,
    animateTransitions: raw.animateTransitions ?? DEFAULT_TV_DISPLAY_CONFIG.animateTransitions,
    showCounterCalls: raw.showCounterCalls ?? DEFAULT_TV_DISPLAY_CONFIG.showCounterCalls,
    counterCallSound: raw.counterCallSound ?? DEFAULT_TV_DISPLAY_CONFIG.counterCallSound,
    counterCallLabel: (raw.counterCallLabel || DEFAULT_TV_DISPLAY_CONFIG.counterCallLabel).trim(),
    featuredSpecialItemId: (raw.featuredSpecialItemId || '').trim(),
    backgroundImageUrl: (raw.backgroundImageUrl || '').trim(),
    backgroundOpacity: raw.backgroundOpacity ?? DEFAULT_TV_DISPLAY_CONFIG.backgroundOpacity,
    headlineOverride: (raw.headlineOverride || '').trim(),
    headlineOverrideAr: (raw.headlineOverrideAr || '').trim(),
    footerTicker: (raw.footerTicker || '').trim(),
    selectedCategoryIds: Array.isArray(raw.selectedCategoryIds) ? [...raw.selectedCategoryIds] : [],
    combos: Array.isArray(raw.combos) ? raw.combos.map(c => ({ ...c })) : [],
    promo: {
      headline: (rawPromo.headline ?? DEFAULT_TV_DISPLAY_CONFIG.promo.headline).trim(),
      headlineAr: (rawPromo.headlineAr ?? DEFAULT_TV_DISPLAY_CONFIG.promo.headlineAr).trim(),
      subheadline: (rawPromo.subheadline ?? DEFAULT_TV_DISPLAY_CONFIG.promo.subheadline).trim(),
      badge: (rawPromo.badge ?? DEFAULT_TV_DISPLAY_CONFIG.promo.badge).trim(),
      priceLabel: (rawPromo.priceLabel ?? '').trim(),
      imageUrl: (rawPromo.imageUrl ?? '').trim(),
      videoUrl: (rawPromo.videoUrl ?? '').trim(),
      useVenueCover: rawPromo.useVenueCover ?? DEFAULT_TV_DISPLAY_CONFIG.promo.useVenueCover,
    },
    customSlides: Array.isArray(raw.customSlides) ? raw.customSlides.map(s => ({ ...s })) : [],
    liveAnnouncement: raw.liveAnnouncement ? { ...raw.liveAnnouncement } : null,
  };
}

export interface AdaptiveTvGridMetrics {
  effectiveAspect: 'portrait' | 'square' | 'landscape' | 'ultrawide';
  columns: 1 | 2 | 3 | 4;
  itemsPerColumn: number;
  itemsPerSlide: number;
  fontScale: number;
}

/**
 * Pure aspect-aware TV grid calculator: adapts columns, row budget, and scale cleanly
 * across any display proportion (vertical 9:16 totem, 4:3 tablet, 16:9 4K TV, 21:9/32:9 bar).
 */
export function computeAdaptiveTvGrid(params: {
  viewportWidth: number;
  viewportHeight: number;
  orientation: TvOrientationMode;
  density: TvDensityMode;
  columnsOverride?: number;
  showPhotos?: boolean;
}): AdaptiveTvGridMetrics {
  const w = Math.max(320, params.viewportWidth || 1920);
  const h = Math.max(320, params.viewportHeight || 1080);
  const ratio = w / h;

  let effectiveAspect: AdaptiveTvGridMetrics['effectiveAspect'];
  if (params.orientation === 'portrait_9_16') effectiveAspect = 'portrait';
  else if (params.orientation === 'ultrawide_21_9') effectiveAspect = 'ultrawide';
  else if (params.orientation === 'square_4_3') effectiveAspect = 'square';
  else if (params.orientation === 'landscape_16_9') effectiveAspect = 'landscape';
  else if (ratio < 0.85) effectiveAspect = 'portrait';
  else if (ratio < 1.38) effectiveAspect = 'square';
  else if (ratio >= 2.05) effectiveAspect = 'ultrawide';
  else effectiveAspect = 'landscape';

  let columns: 1 | 2 | 3 | 4;
  if (params.columnsOverride && params.columnsOverride >= 1 && params.columnsOverride <= 4) {
    columns = params.columnsOverride as 1 | 2 | 3 | 4;
  } else if (effectiveAspect === 'portrait') {
    columns = w >= 900 && params.density === 'dense' ? 2 : 1;
  } else if (effectiveAspect === 'square') {
    columns = 2;
  } else if (effectiveAspect === 'ultrawide') {
    columns = params.density === 'spacious' ? 3 : 4;
  } else {
    columns = params.density === 'spacious' ? 2 : 3;
  }

  const basePerCol =
    effectiveAspect === 'portrait'
      ? 10
      : effectiveAspect === 'square'
        ? 7
        : effectiveAspect === 'ultrawide'
          ? 6
          : 6;
  const densityMultiplier = params.density === 'dense' ? 1.35 : params.density === 'spacious' ? 0.78 : 1;
  const photoAdjustment = params.showPhotos === false ? 1.25 : 1;
  const itemsPerColumn = Math.max(4, Math.round(basePerCol * densityMultiplier * photoAdjustment));
  const itemsPerSlide = Math.max(4, columns * itemsPerColumn);

  const fontScale =
    params.density === 'dense' ? 0.9 : params.density === 'spacious' ? 1.12 : 1;

  return { effectiveAspect, columns, itemsPerColumn, itemsPerSlide, fontScale };
}

export interface TvSectionInput<TItem = any> {
  categoryId: string;
  title: string;
  titleAr?: string | null;
  items: TItem[];
}

/**
 * Splits menu categories across multi-TV boards (`boardIndex` of `boardCount`)
 * and paginates each board into crisp auto-rotating slides.
 */
export function partitionTvSlides<TItem>(
  sections: TvSectionInput<TItem>[],
  opts: { boardIndex?: number; boardCount?: number; itemsPerSlide: number },
): TvSectionInput<TItem>[][] {
  const nonEmpty = sections.filter(s => s.items.length > 0);
  if (nonEmpty.length === 0) return [];

  const boardCount = Math.max(1, Math.min(8, Math.round(opts.boardCount || 1)));
  const boardIndex = Math.max(1, Math.min(boardCount, Math.round(opts.boardIndex || 1)));

  let boardSections = nonEmpty;
  if (boardCount > 1 && nonEmpty.length >= boardCount) {
    // Distribute sections greedily by weight (item count) or contiguous slice for clean wall-board reading
    const totalWeight = nonEmpty.reduce((s, sec) => s + sec.items.length + 2, 0);
    const targetPerBoard = totalWeight / boardCount;
    const buckets: TvSectionInput<TItem>[][] = Array.from({ length: boardCount }, () => []);
    let currentBoard = 0;
    let currentWeight = 0;
    for (let i = 0; i < nonEmpty.length; i++) {
      const sec = nonEmpty[i];
      const remainingBoards = boardCount - 1 - currentBoard;
      const remainingSections = nonEmpty.length - i;
      if (
        currentBoard < boardCount - 1 &&
        buckets[currentBoard].length > 0 &&
        (currentWeight >= targetPerBoard || remainingSections <= remainingBoards)
      ) {
        currentBoard++;
        currentWeight = 0;
      }
      buckets[currentBoard].push(sec);
      currentWeight += sec.items.length + 2;
    }
    boardSections = buckets[boardIndex - 1] || [];
  } else if (boardCount > 1) {
    // Fewer categories than TVs: assign round-robin by board index
    boardSections = nonEmpty.filter((_, idx) => (idx % boardCount) + 1 === boardIndex);
  }

  const budget = Math.max(4, Math.round(opts.itemsPerSlide));
  const slides: TvSectionInput<TItem>[][] = [];
  let currentSlide: TvSectionInput<TItem>[] = [];
  let usedWeight = 0;

  for (const sec of boardSections) {
    // Split oversized category cleanly into chunks so no single slide overflows vertically
    let offset = 0;
    const maxChunk = Math.max(4, budget - 1);
    while (offset < sec.items.length) {
      const remainingBudget = budget - usedWeight;
      if (currentSlide.length > 0 && remainingBudget < 3) {
        slides.push(currentSlide);
        currentSlide = [];
        usedWeight = 0;
      }
      const availForItems = Math.max(3, Math.min(maxChunk, budget - usedWeight - 1));
      const slice = sec.items.slice(offset, offset + availForItems);
      const isContinuation = offset > 0;
      currentSlide.push({
        categoryId: sec.categoryId,
        title: isContinuation ? `${sec.title} (cont.)` : sec.title,
        titleAr: sec.titleAr,
        items: slice,
      });
      usedWeight += slice.length + 1;
      offset += slice.length;
      if (usedWeight >= budget) {
        slides.push(currentSlide);
        currentSlide = [];
        usedWeight = 0;
      }
    }
  }
  if (currentSlide.length > 0) slides.push(currentSlide);
  return slides;
}

// ── 3. Multi-Size Print Menu Builder System ──────────────────────────────────
export const PRINT_PAPER_SIZES = [
  'a4',
  'a5',
  'a3',
  'letter',
  'half_letter',
  'square_210',
  'dl_tent',
  'custom',
] as const;
export type PrintPaperSize = (typeof PRINT_PAPER_SIZES)[number];

export const PRINT_PAPER_DIMENSIONS_MM: Readonly<
  Record<Exclude<PrintPaperSize, 'custom'>, { widthMm: number; heightMm: number; label: string }>
> = {
  a4: { widthMm: 210, heightMm: 297, label: 'A4 Standard (210 × 297 mm)' },
  a5: { widthMm: 148, heightMm: 210, label: 'A5 Compact Booklet (148 × 210 mm)' },
  a3: { widthMm: 297, heightMm: 420, label: 'A3 Counter Poster (297 × 420 mm)' },
  letter: { widthMm: 215.9, heightMm: 279.4, label: 'US Letter (8.5 × 11 in)' },
  half_letter: { widthMm: 139.7, heightMm: 215.9, label: 'Half-Letter Café Card (5.5 × 8.5 in)' },
  square_210: { widthMm: 210, heightMm: 210, label: 'Square Tabletop (210 × 210 mm)' },
  dl_tent: { widthMm: 99, heightMm: 210, label: 'DL Tall Table Tent (99 × 210 mm)' },
};

export const PRINT_LAYOUT_MODES = ['multi_page', 'single_page'] as const;
export type PrintLayoutMode = (typeof PRINT_LAYOUT_MODES)[number];

export const PRINT_THEMES = ['editorial_serif', 'dingzi_modern', 'classic_bistro', 'midnight_velvet'] as const;
export type PrintTheme = (typeof PRINT_THEMES)[number];

export const PRINT_COVER_BG_MODES = ['brand_solid', 'brand_gradient', 'minimal_frame', 'custom_image'] as const;
export type PrintCoverBgMode = (typeof PRINT_COVER_BG_MODES)[number];

export const PRINT_LOGO_SIZES = ['sm', 'md', 'lg'] as const;
export type PrintLogoSize = (typeof PRINT_LOGO_SIZES)[number];

export const PRINT_LOGO_FRAMES = ['rounded', 'circle', 'clean'] as const;
export type PrintLogoFrame = (typeof PRINT_LOGO_FRAMES)[number];

export const PRINT_ITEM_STYLES = ['editorial_classic', 'modern_cards', 'cafe_minimal'] as const;
export type PrintItemStyle = (typeof PRINT_ITEM_STYLES)[number];

export const printMenuConfigSchema = z
  .object({
    paperSize: z.enum(PRINT_PAPER_SIZES).optional(),
    orientation: z.enum(['portrait', 'landscape']).optional(),
    customWidthMm: z.number().min(60).max(600).optional(),
    customHeightMm: z.number().min(80).max(850).optional(),
    pageMode: z.enum(PRINT_LAYOUT_MODES).optional(),
    itemStyle: z.enum(PRINT_ITEM_STYLES).optional(),
    columns: z.number().int().min(1).max(3).optional(),
    theme: z.enum(PRINT_THEMES).optional(),
    languageMode: z.enum(TV_LANGUAGE_MODES).optional(),
    activeItemsOnly: z.boolean().optional(),
    showPhotos: z.boolean().optional(),
    showDescriptions: z.boolean().optional(),
    showAllergens: z.boolean().optional(),
    showSpecialBadges: z.boolean().optional(),
    showCropMarks: z.boolean().optional(),
    showQrOnBack: z.boolean().optional(),
    includeCoverPage: z.boolean().optional(),
    includeBackCover: z.boolean().optional(),
    coverBgMode: z.enum(PRINT_COVER_BG_MODES).optional(),
    coverBackgroundUrl: z.string().trim().max(260).optional(),
    coverOverlayOpacity: z.number().min(0).max(0.95).optional(),
    coverShowLogo: z.boolean().optional(),
    coverLogoSize: z.enum(PRINT_LOGO_SIZES).optional(),
    coverLogoFrame: z.enum(PRINT_LOGO_FRAMES).optional(),
    coverTitle: z.string().trim().max(100).optional(),
    coverTitleAr: z.string().trim().max(100).optional(),
    coverSubtitle: z.string().trim().max(160).optional(),
    coverSubtitleAr: z.string().trim().max(160).optional(),
    coverEditionLabel: z.string().trim().max(60).optional(),
    backFooterNote: z.string().trim().max(220).optional(),
    selectedCategoryIds: z.array(z.string().max(64)).max(50).optional(),
  })
  .strict();

export type PrintMenuConfig = z.infer<typeof printMenuConfigSchema>;

export interface ResolvedPrintMenuConfig {
  paperSize: PrintPaperSize;
  orientation: 'portrait' | 'landscape';
  customWidthMm: number;
  customHeightMm: number;
  pageMode: PrintLayoutMode;
  itemStyle: PrintItemStyle;
  columns: 1 | 2 | 3;
  theme: PrintTheme;
  languageMode: TvLanguageMode;
  activeItemsOnly: boolean;
  showPhotos: boolean;
  showDescriptions: boolean;
  showAllergens: boolean;
  showSpecialBadges: boolean;
  showCropMarks: boolean;
  showQrOnBack: boolean;
  includeCoverPage: boolean;
  includeBackCover: boolean;
  coverBgMode: PrintCoverBgMode;
  coverBackgroundUrl: string;
  coverOverlayOpacity: number;
  coverShowLogo: boolean;
  coverLogoSize: PrintLogoSize;
  coverLogoFrame: PrintLogoFrame;
  coverTitle: string;
  coverTitleAr: string;
  coverSubtitle: string;
  coverSubtitleAr: string;
  coverEditionLabel: string;
  backFooterNote: string;
  selectedCategoryIds: string[];
}

export const DEFAULT_PRINT_MENU_CONFIG: ResolvedPrintMenuConfig = {
  paperSize: 'a4',
  orientation: 'portrait',
  customWidthMm: 210,
  customHeightMm: 297,
  pageMode: 'multi_page',
  itemStyle: 'editorial_classic',
  columns: 2,
  theme: 'editorial_serif',
  languageMode: 'bilingual',
  activeItemsOnly: true,
  showPhotos: false,
  showDescriptions: true,
  showAllergens: true,
  showSpecialBadges: true,
  showCropMarks: false,
  showQrOnBack: true,
  includeCoverPage: true,
  includeBackCover: true,
  coverBgMode: 'brand_gradient',
  coverBackgroundUrl: '',
  coverOverlayOpacity: 0.48,
  coverShowLogo: true,
  coverLogoSize: 'lg',
  coverLogoFrame: 'rounded',
  coverTitle: '',
  coverTitleAr: '',
  coverSubtitle: 'Crafted fresh daily',
  coverSubtitleAr: 'يُحضّر طازجاً يومياً',
  coverEditionLabel: 'Seasonal Menu',
  backFooterNote: 'Scan to explore live specials, allergens & order from your phone.',
  selectedCategoryIds: [],
};

export function resolvePrintMenuConfig(raw?: PrintMenuConfig | null): ResolvedPrintMenuConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PRINT_MENU_CONFIG, selectedCategoryIds: [] };
  }
  const cols = raw.columns === 1 || raw.columns === 2 || raw.columns === 3 ? raw.columns : DEFAULT_PRINT_MENU_CONFIG.columns;
  return {
    paperSize: raw.paperSize ?? DEFAULT_PRINT_MENU_CONFIG.paperSize,
    orientation: raw.orientation ?? DEFAULT_PRINT_MENU_CONFIG.orientation,
    customWidthMm: raw.customWidthMm ?? DEFAULT_PRINT_MENU_CONFIG.customWidthMm,
    customHeightMm: raw.customHeightMm ?? DEFAULT_PRINT_MENU_CONFIG.customHeightMm,
    pageMode: raw.pageMode ?? DEFAULT_PRINT_MENU_CONFIG.pageMode,
    itemStyle: raw.itemStyle ?? DEFAULT_PRINT_MENU_CONFIG.itemStyle,
    columns: cols,
    theme: raw.theme ?? DEFAULT_PRINT_MENU_CONFIG.theme,
    languageMode: raw.languageMode ?? DEFAULT_PRINT_MENU_CONFIG.languageMode,
    activeItemsOnly: raw.activeItemsOnly ?? DEFAULT_PRINT_MENU_CONFIG.activeItemsOnly,
    showPhotos: raw.showPhotos ?? DEFAULT_PRINT_MENU_CONFIG.showPhotos,
    showDescriptions: raw.showDescriptions ?? DEFAULT_PRINT_MENU_CONFIG.showDescriptions,
    showAllergens: raw.showAllergens ?? DEFAULT_PRINT_MENU_CONFIG.showAllergens,
    showSpecialBadges: raw.showSpecialBadges ?? DEFAULT_PRINT_MENU_CONFIG.showSpecialBadges,
    showCropMarks: raw.showCropMarks ?? DEFAULT_PRINT_MENU_CONFIG.showCropMarks,
    showQrOnBack: raw.showQrOnBack ?? DEFAULT_PRINT_MENU_CONFIG.showQrOnBack,
    includeCoverPage: raw.includeCoverPage ?? DEFAULT_PRINT_MENU_CONFIG.includeCoverPage,
    includeBackCover: raw.includeBackCover ?? DEFAULT_PRINT_MENU_CONFIG.includeBackCover,
    coverBgMode: raw.coverBgMode ?? DEFAULT_PRINT_MENU_CONFIG.coverBgMode,
    coverBackgroundUrl: (raw.coverBackgroundUrl || '').trim(),
    coverOverlayOpacity: raw.coverOverlayOpacity ?? DEFAULT_PRINT_MENU_CONFIG.coverOverlayOpacity,
    coverShowLogo: raw.coverShowLogo ?? DEFAULT_PRINT_MENU_CONFIG.coverShowLogo,
    coverLogoSize: raw.coverLogoSize ?? DEFAULT_PRINT_MENU_CONFIG.coverLogoSize,
    coverLogoFrame: raw.coverLogoFrame ?? DEFAULT_PRINT_MENU_CONFIG.coverLogoFrame,
    coverTitle: (raw.coverTitle || '').trim(),
    coverTitleAr: (raw.coverTitleAr || '').trim(),
    coverSubtitle: raw.coverSubtitle ?? DEFAULT_PRINT_MENU_CONFIG.coverSubtitle,
    coverSubtitleAr: raw.coverSubtitleAr ?? DEFAULT_PRINT_MENU_CONFIG.coverSubtitleAr,
    coverEditionLabel: raw.coverEditionLabel ?? DEFAULT_PRINT_MENU_CONFIG.coverEditionLabel,
    backFooterNote: raw.backFooterNote ?? DEFAULT_PRINT_MENU_CONFIG.backFooterNote,
    selectedCategoryIds: Array.isArray(raw.selectedCategoryIds) ? [...raw.selectedCategoryIds] : [],
  };
}

export function resolvePrintDimensionsMm(cfg: Pick<ResolvedPrintMenuConfig, 'paperSize' | 'orientation' | 'customWidthMm' | 'customHeightMm'>): {
  widthMm: number;
  heightMm: number;
} {
  const base =
    cfg.paperSize === 'custom'
      ? {
          widthMm: Math.max(60, Math.min(600, Number(cfg.customWidthMm) || 210)),
          heightMm: Math.max(80, Math.min(850, Number(cfg.customHeightMm) || 297)),
        }
      : PRINT_PAPER_DIMENSIONS_MM[cfg.paperSize];

  if (cfg.orientation === 'landscape' && base.heightMm > base.widthMm) {
    return { widthMm: base.heightMm, heightMm: base.widthMm };
  }
  if (cfg.orientation === 'portrait' && base.widthMm > base.heightMm && cfg.paperSize !== 'custom') {
    return { widthMm: base.heightMm, heightMm: base.widthMm };
  }
  return { widthMm: base.widthMm, heightMm: base.heightMm };
}

/**
 * Extracts all uploaded `/objects/<uuid>` asset paths stored inside `venueConfig`
 * so ownership ACL checks and orphan storage cleanup cover every showcase/TV/print image.
 */
export function extractVenueConfigMediaUrls(raw?: Record<string, any> | null): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const comboUrls = Array.isArray(raw.tvDisplay?.combos)
    ? raw.tvDisplay.combos.map((c: any) => c?.imageUrl)
    : [];
  const candidates = [
    raw.coverPosterUrl,
    raw.menuBackgroundImageUrl,
    raw.tvDisplay?.backgroundImageUrl,
    raw.tvDisplay?.promo?.imageUrl,
    raw.tvDisplay?.promo?.videoUrl,
    raw.printMenu?.coverBackgroundUrl,
    ...comboUrls,
  ];
  return Array.from(
    new Set(
      candidates
        .filter((v): v is string => typeof v === 'string' && /^\/objects\/[a-f0-9-]{36}$/i.test(v.trim()))
        .map(v => v.trim()),
    ),
  );
}
