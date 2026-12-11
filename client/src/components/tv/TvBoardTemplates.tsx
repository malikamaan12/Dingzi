import { Coffee, Flame, Megaphone, Sparkles, Tag } from 'lucide-react';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import type {
  ResolvedTvDisplayConfig,
  TvComboOffer,
  TvSectionInput,
  TvVisualTemplate,
} from '@shared/menuShowcase';
import type { MenuItem, PriceVariant, PublicCafe } from '@shared/schema';

export interface TvThemeColors {
  bg: string;
  surface: string;
  surfaceAlt: string;
  surfaceBorder: string;
  text: string;
  muted: string;
  accent: string;
  accentInk: string;
  priceColor: string;
  badgeBg: string;
  badgeText: string;
  stripA: string;
  stripAText: string;
  stripB: string;
  stripBText: string;
  scrim: string;
  isDark: boolean;
}

export interface TvSlideRenderCtx {
  restaurant: PublicCafe;
  tvCfg: ResolvedTvDisplayConfig;
  tokens: TvThemeColors;
  variantsByItem: Map<string, PriceVariant[]>;
  curLabel: string;
  today: string;
  menuQrUrl: string;
  isPortrait: boolean;
  isCompactPhone: boolean;
}

function getItemVariants(item: MenuItem, variantsByItem: Map<string, PriceVariant[]>) {
  if (!item.hasMultiplePricing) return [];
  return variantsByItem.get(item.id) || [];
}

function formatPriceSingle(item: MenuItem, variantsByItem: Map<string, PriceVariant[]>, curLabel: string): string {
  const vars = getItemVariants(item, variantsByItem);
  if (vars.length > 0) {
    const min = Math.min(...vars.map(v => Number(v.price) * (1 - Number(v.discount || 0) / 100)));
    return `${min.toFixed(2)} ${curLabel}`;
  }
  const net = Number(item.price) * (1 - Number(item.discount || 0) / 100);
  return `${net.toFixed(2)} ${curLabel}`;
}

function getItemDiscountInfo(item: MenuItem, curLabel: string): { pct: number; originalLabel: string } | null {
  if (item.hasMultiplePricing) return null;
  const pct = Math.round(Number(item.discount || 0));
  if (!Number.isFinite(pct) || pct <= 0) return null;
  return { pct, originalLabel: `${Number(item.price).toFixed(2)} ${curLabel}` };
}

function isItemTodaySpecial(item: MenuItem, today: string): boolean {
  return Boolean(item.specialDate && item.specialDate === today);
}

function formatPriceCompact(item: MenuItem, variantsByItem: Map<string, PriceVariant[]>, curLabel: string): string {
  const vars = getItemVariants(item, variantsByItem);
  if (vars.length > 0) {
    return vars
      .slice(0, 3)
      .map(v => `${v.label} ${(Number(v.price) * (1 - Number(v.discount || 0) / 100)).toFixed(0)}`)
      .join(' · ');
  }
  const net = Number(item.price) * (1 - Number(item.discount || 0) / 100);
  return `${net.toFixed(2)} ${curLabel}`;
}

function displayTitle(item: MenuItem, langMode: ResolvedTvDisplayConfig['languageMode']): string {
  return langMode === 'ar' ? item.nameAr || item.name : item.name;
}

function displayDesc(item: MenuItem, langMode: ResolvedTvDisplayConfig['languageMode']): string {
  return langMode === 'ar' ? item.descriptionAr || item.description || '' : item.description || item.descriptionAr || '';
}

function DishImageFrame({
  src,
  fallbackLabel,
  accent,
  className = '',
  photoClass = '',
}: {
  src?: string | null;
  fallbackLabel: string;
  accent: string;
  className?: string;
  photoClass?: string;
}) {
  if (src) {
    return (
      <div className={`relative overflow-hidden ${className}`}>
        <img
          src={src}
          alt={fallbackLabel}
          className={`w-full h-full object-cover block ${photoClass}`}
        />
      </div>
    );
  }
  return (
    <div
      style={{ background: `linear-gradient(135deg, rgba(23,19,46,0.9), ${accent}88)` }}
      className={`grid place-items-center text-white/80 ${className}`}
    >
      <Coffee className="w-10 h-10 opacity-70" />
    </div>
  );
}

/**
 * TEMPLATE 1: Bold Alternating Vertical Showcase Strips (Ref 5 — 2, 3, 4, or 5 hero dishes per screen!)
 */
export function TvVerticalStripsSlide({
  items,
  slideTitle,
  ctx,
}: {
  items: MenuItem[];
  slideTitle?: string;
  ctx: TvSlideRenderCtx;
}) {
  const { tvCfg, tokens, variantsByItem, curLabel, isPortrait, isCompactPhone } = ctx;
  const count = Math.max(1, Math.min(6, items.length));
  const useVerticalStack = isPortrait || isCompactPhone;

  return (
    <div className="tv-slide-root w-full h-full flex flex-col">
      {slideTitle && (
        <div
          style={{ borderColor: tokens.surfaceBorder }}
          className="px-6 py-2 border-b flex items-center justify-between text-xs uppercase tracking-widest font-bold opacity-80 shrink-0"
        >
          <span>{slideTitle}</span>
          <span>{items.length} Featured</span>
        </div>
      )}
      <div
        style={{
          gridTemplateColumns: useVerticalStack ? '1fr' : `repeat(${count}, minmax(0, 1fr))`,
          gridTemplateRows: useVerticalStack ? `repeat(${count}, minmax(0, 1fr))` : '1fr',
        }}
        className="flex-1 min-h-0 grid"
      >
        {items.map((item, idx) => {
          const isEven = idx % 2 === 0;
          const bg = isEven ? tokens.stripA : tokens.stripB;
          const fg = isEven ? tokens.stripAText : tokens.stripBText;
          const desc = displayDesc(item, tvCfg.languageMode);
          const discountInfo = getItemDiscountInfo(item, curLabel);
          const special = isItemTodaySpecial(item, ctx.today);
          return (
            <article
              key={item.id}
              style={{
                backgroundColor: bg,
                color: fg,
                animationDelay: `${idx * 55}ms`,
              }}
              className={`tv-anim-card flex ${
                useVerticalStack ? 'flex-row items-center px-5 py-3 gap-4' : 'flex-col justify-between p-5 text-center'
              } overflow-hidden border-e border-black/10 last:border-e-0`}
            >
              <div className={useVerticalStack ? 'min-w-0 flex-1 space-y-1' : 'space-y-1.5'}>
                {(discountInfo || special) && (
                  <div className={useVerticalStack ? 'flex gap-1.5 mb-0.5' : 'flex justify-center gap-1.5 mb-1'}>
                    {discountInfo && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#C8FF42] text-[#17132E] text-[11px] font-black uppercase">
                        -{discountInfo.pct}%
                      </span>
                    )}
                    {special && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#17132E] text-[#C8FF42] text-[11px] font-black uppercase inline-flex items-center gap-1">
                        <Flame className="w-3 h-3" />
                        <span>Special</span>
                      </span>
                    )}
                  </div>
                )}
                <h3
                  className={`font-display font-black uppercase tracking-tight leading-[1.05] ${
                    useVerticalStack ? 'text-xl truncate' : count <= 3 ? 'text-3xl' : 'text-2xl'
                  }`}
                >
                  {displayTitle(item, tvCfg.languageMode)}
                </h3>
                {tvCfg.languageMode === 'bilingual' && item.nameAr && (
                  <div dir="rtl" className="text-sm font-bold opacity-85 truncate">
                    {item.nameAr}
                  </div>
                )}
                <div className="flex items-baseline justify-center gap-2 flex-wrap pt-1">
                  <span
                    className={`font-mono font-black tracking-tight ${
                      useVerticalStack ? 'text-xl' : count <= 3 ? 'text-4xl' : 'text-3xl'
                    }`}
                  >
                    <bdi dir="ltr">{formatPriceSingle(item, variantsByItem, curLabel)}</bdi>
                  </span>
                  {discountInfo && (
                    <span className="font-mono text-sm line-through opacity-65">
                      <bdi dir="ltr">{discountInfo.originalLabel}</bdi>
                    </span>
                  )}
                </div>
              </div>

              <div
                className={
                  useVerticalStack
                    ? 'w-24 h-24 rounded-2xl overflow-hidden shadow-lg shrink-0 border-2 border-white/25'
                    : 'my-3 w-full flex-1 min-h-0 flex items-center justify-center'
                }
              >
                <DishImageFrame
                  src={item.imageUrl}
                  fallbackLabel={item.name}
                  accent={tokens.accent}
                  className={
                    useVerticalStack
                      ? 'w-full h-full'
                      : 'w-full max-w-[260px] aspect-square max-h-full rounded-3xl shadow-2xl border-4 border-white/20'
                  }
                  photoClass="tv-hero-photo"
                />
              </div>

              {!useVerticalStack && tvCfg.showDescriptions && desc && (
                <p className="text-xs leading-snug opacity-85 line-clamp-2 max-w-[240px] mx-auto">
                  {desc}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

/**
 * TEMPLATE 2: Split Brand Feature Sidebar + Dark Visual Photo Showcase Grid (Ref 1)
 */
export function TvSplitHeroGridSlide({
  items,
  heroItem,
  slideTitle,
  ctx,
}: {
  items: MenuItem[];
  heroItem?: MenuItem | null;
  slideTitle?: string;
  ctx: TvSlideRenderCtx;
}) {
  const { restaurant, tvCfg, tokens, variantsByItem, curLabel, menuQrUrl, isPortrait, isCompactPhone } = ctx;
  const featured = heroItem || items[0] || null;
  const gridItems = featured && items.length > 1 ? items.filter(i => i.id !== featured.id) : items;
  const cols = isPortrait || isCompactPhone ? 2 : gridItems.length <= 4 ? 2 : gridItems.length <= 6 ? 3 : 4;

  return (
    <div
      className={`tv-slide-root w-full h-full flex ${isPortrait || isCompactPhone ? 'flex-col' : 'flex-row'} overflow-hidden`}
    >
      {/* Left Signature Accent Brand Hero Rail */}
      {featured && (
        <aside
          style={{
            backgroundColor: tokens.accent,
            color: tokens.accentInk,
          }}
          className={`${
            isPortrait || isCompactPhone
              ? 'w-full px-5 py-4 flex items-center justify-between gap-4 shrink-0'
              : 'w-[28%] min-w-[290px] max-w-[440px] p-6 flex flex-col justify-between shrink-0'
          } overflow-hidden relative`}
        >
          <div className={isPortrait || isCompactPhone ? 'min-w-0 flex-1 space-y-1' : 'space-y-3 text-center'}>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/15 text-xs font-extrabold uppercase tracking-wider">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{slideTitle || 'Signature Feature'}</span>
            </div>
            <h2 className={`font-display font-black leading-tight ${isPortrait || isCompactPhone ? 'text-xl truncate' : 'text-3xl'}`}>
              {displayTitle(featured, tvCfg.languageMode)}
            </h2>
            {tvCfg.languageMode === 'bilingual' && featured.nameAr && (
              <div dir="rtl" className="text-base font-bold opacity-85 truncate">
                {featured.nameAr}
              </div>
            )}
            <div className={`font-mono font-black ${isPortrait || isCompactPhone ? 'text-2xl' : 'text-5xl pt-1'}`}>
              <bdi dir="ltr">{formatPriceSingle(featured, variantsByItem, curLabel)}</bdi>
            </div>
          </div>

          <DishImageFrame
            src={featured.imageUrl}
            fallbackLabel={featured.name}
            accent="#17132E"
            className={
              isPortrait || isCompactPhone
                ? 'w-24 h-24 rounded-2xl shadow-xl border-2 border-white/30 shrink-0'
                : 'w-full aspect-square max-h-[340px] rounded-3xl shadow-2xl border-4 border-white/30 my-3 mx-auto'
            }
            photoClass="tv-hero-photo"
          />

          {!isPortrait && !isCompactPhone && (
            <div className="flex items-center justify-between gap-3 pt-3 border-t border-black/15 text-xs font-semibold">
              <div className="min-w-0">
                <strong className="block truncate">{restaurant.name}</strong>
                {restaurant.phone && <span className="font-mono opacity-80">{restaurant.phone}</span>}
              </div>
              {tvCfg.showQrCorner && (
                <div className="rounded-xl bg-white p-1.5 shadow-sm shrink-0">
                  <LocalQrBox url={menuQrUrl} size={52} />
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {/* Right Rich Photo Showcase Grid with Variant Price Tables */}
      <div className="flex-1 min-w-0 min-h-0 p-5 sm:p-6 overflow-hidden flex flex-col">
        <div
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          className="grid gap-4 sm:gap-5 flex-1 min-h-0 auto-rows-fr"
        >
          {gridItems.map((item, idx) => {
            const vars = getItemVariants(item, variantsByItem);
            return (
              <article
                key={item.id}
                style={{
                  backgroundColor: tokens.surface,
                  borderColor: tokens.surfaceBorder,
                  animationDelay: `${idx * 45}ms`,
                }}
                className="tv-anim-card rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 overflow-hidden min-w-0"
              >
                <DishImageFrame
                  src={item.imageUrl}
                  fallbackLabel={item.name}
                  accent={tokens.accent}
                  className="w-full flex-1 min-h-[100px] rounded-xl bg-black/20"
                  photoClass="tv-hero-photo"
                />
                <div className="space-y-1 shrink-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className="font-display font-extrabold text-base leading-tight truncate">
                      {displayTitle(item, tvCfg.languageMode)}
                    </strong>
                    {vars.length === 0 && (
                      <span style={{ color: tokens.priceColor }} className="font-mono font-black text-base shrink-0">
                        <bdi dir="ltr">{formatPriceSingle(item, variantsByItem, curLabel)}</bdi>
                      </span>
                    )}
                  </div>
                  {tvCfg.languageMode === 'bilingual' && item.nameAr && (
                    <div dir="rtl" style={{ color: tokens.muted }} className="text-xs font-semibold truncate">
                      {item.nameAr}
                    </div>
                  )}
                  {vars.length > 0 && (
                    <div className="space-y-0.5 pt-1 border-t border-white/10">
                      {vars.slice(0, 3).map(v => (
                        <div key={v.id} className="flex items-center justify-between text-xs font-mono">
                          <span style={{ color: tokens.priceColor }} className="font-bold truncate">
                            {v.label}
                          </span>
                          <span className="font-extrabold">
                            {(Number(v.price) * (1 - Number(v.discount || 0) / 100)).toFixed(2)} {curLabel}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * TEMPLATE 3: Numbered QSR Meal Cards + Left Featured Meal (Ref 6)
 */
export function TvNumberedQsrSlide({
  items,
  heroItem,
  slideTitle,
  ctx,
}: {
  items: MenuItem[];
  heroItem?: MenuItem | null;
  slideTitle?: string;
  ctx: TvSlideRenderCtx;
}) {
  const { tvCfg, tokens, variantsByItem, curLabel, isPortrait, isCompactPhone } = ctx;
  const featured = heroItem || items[0] || null;
  const numbered = featured && items.length > 1 ? items.filter(i => i.id !== featured.id) : items;
  const cols = isPortrait || isCompactPhone ? 1 : numbered.length <= 3 ? 1 : 2;

  return (
    <div
      className={`tv-slide-root w-full h-full p-5 sm:p-6 flex ${
        isPortrait || isCompactPhone ? 'flex-col' : 'flex-row'
      } gap-5 overflow-hidden`}
    >
      {/* Left Tall Featured Card */}
      {featured && (
        <aside
          style={{
            backgroundColor: tokens.surface,
            borderColor: tokens.accent,
          }}
          className={`${
            isPortrait || isCompactPhone
              ? 'w-full p-4 flex items-center gap-4 shrink-0'
              : 'w-[33%] p-6 flex flex-col justify-between shrink-0'
          } rounded-3xl border-2 shadow-lg overflow-hidden`}
        >
          <div className={isPortrait || isCompactPhone ? 'min-w-0 flex-1 space-y-1.5' : 'text-center space-y-2'}>
            <span
              style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
              className="inline-block px-3 py-1 rounded-lg text-xs font-black uppercase tracking-wider"
            >
              {slideTitle || 'House Favorite'}
            </span>
            <h2 className={`font-display font-black uppercase leading-tight ${isPortrait || isCompactPhone ? 'text-xl truncate' : 'text-3xl'}`}>
              {displayTitle(featured, tvCfg.languageMode)}
            </h2>
            {tvCfg.languageMode === 'bilingual' && featured.nameAr && (
              <div dir="rtl" style={{ color: tokens.muted }} className="text-sm font-bold truncate">
                {featured.nameAr}
              </div>
            )}
            <div
              style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
              className="inline-block px-4 py-1.5 rounded-xl font-mono font-black text-2xl mt-1"
            >
              <bdi dir="ltr">{formatPriceSingle(featured, variantsByItem, curLabel)}</bdi>
            </div>
          </div>

          <DishImageFrame
            src={featured.imageUrl}
            fallbackLabel={featured.name}
            accent={tokens.accent}
            className={
              isPortrait || isCompactPhone
                ? 'w-24 h-24 rounded-2xl shrink-0'
                : 'w-full flex-1 min-h-[180px] rounded-2xl my-3'
            }
            photoClass="tv-hero-photo"
          />

          {!isPortrait && !isCompactPhone && displayDesc(featured, tvCfg.languageMode) && (
            <p style={{ color: tokens.muted }} className="text-xs text-center line-clamp-2">
              {displayDesc(featured, tvCfg.languageMode)}
            </p>
          )}
        </aside>
      )}

      {/* Right Numbered 1..N Horizontal Photo Cards */}
      <div
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        className="flex-1 min-w-0 min-h-0 grid gap-4 auto-rows-fr overflow-hidden"
      >
        {numbered.map((item, idx) => {
          const vars = getItemVariants(item, variantsByItem);
          return (
            <article
              key={item.id}
              style={{
                backgroundColor: tokens.surface,
                borderColor: tokens.surfaceBorder,
                animationDelay: `${idx * 45}ms`,
              }}
              className="tv-anim-card rounded-2xl border p-4 flex items-center justify-between gap-4 overflow-hidden min-w-0"
            >
              <div className="min-w-0 flex-1 flex flex-col justify-between h-full gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    style={{ color: tokens.priceColor }}
                    className="font-display font-black text-3xl leading-none shrink-0"
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display font-extrabold text-lg uppercase leading-tight line-clamp-2">
                      {displayTitle(item, tvCfg.languageMode)}
                    </h3>
                    {tvCfg.languageMode === 'bilingual' && item.nameAr && (
                      <div dir="rtl" style={{ color: tokens.muted }} className="text-xs font-semibold truncate">
                        {item.nameAr}
                      </div>
                    )}
                  </div>
                </div>

                {vars.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {vars.slice(0, 3).map(v => (
                      <span
                        key={v.id}
                        style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
                        className="px-2.5 py-1 rounded-lg font-mono text-xs font-extrabold"
                      >
                        {v.label}: {(Number(v.price) * (1 - Number(v.discount || 0) / 100)).toFixed(2)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span
                    style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
                    className="inline-block w-fit px-3 py-1 rounded-xl font-mono font-black text-lg"
                  >
                    <bdi dir="ltr">{formatPriceSingle(item, variantsByItem, curLabel)}</bdi>
                  </span>
                )}
              </div>

              <DishImageFrame
                src={item.imageUrl}
                fallbackLabel={item.name}
                accent={tokens.accent}
                className="w-32 h-28 sm:w-40 sm:h-32 rounded-2xl shrink-0 border border-white/10"
                photoClass="tv-hero-photo"
              />
            </article>
          );
        })}
      </div>
    </div>
  );
}

/**
 * TEMPLATE 4: High-Impact Dish Photo Showcase Grid (Ref 4 top-right — 2, 3, 4, 5, 6, 8 items)
 */
export function TvPhotoShowcaseGridSlide({
  items,
  slideTitle,
  ctx,
}: {
  items: MenuItem[];
  slideTitle?: string;
  ctx: TvSlideRenderCtx;
}) {
  const { tvCfg, tokens, variantsByItem, curLabel, isPortrait, isCompactPhone } = ctx;
  const cols = isCompactPhone
    ? 1
    : isPortrait
      ? items.length <= 3
        ? 1
        : 2
      : items.length <= 2
        ? 2
        : items.length <= 3
          ? 3
          : items.length === 4
            ? 2
            : items.length <= 6
              ? 3
              : 4;

  return (
    <div className="tv-slide-root w-full h-full p-5 sm:p-6 flex flex-col gap-4 overflow-hidden">
      {slideTitle && (
        <div className="flex items-center gap-3 shrink-0">
          <span
            style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
            className="px-4 py-1.5 rounded-xl font-display font-black uppercase tracking-wide text-lg"
          >
            {slideTitle}
          </span>
          <div style={{ backgroundColor: tokens.surfaceBorder }} className="h-px flex-1" />
        </div>
      )}
      <div
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        className="flex-1 min-h-0 grid gap-4 sm:gap-5 auto-rows-fr overflow-hidden"
      >
        {items.map((item, idx) => {
          const discountInfo = getItemDiscountInfo(item, curLabel);
          const special = isItemTodaySpecial(item, ctx.today);
          return (
          <article
            key={item.id}
            style={{
              backgroundColor: tokens.surface,
              borderColor: tokens.surfaceBorder,
              animationDelay: `${idx * 45}ms`,
            }}
            className="tv-anim-card relative rounded-3xl border overflow-hidden flex flex-col justify-end min-w-0"
          >
            <DishImageFrame
              src={item.imageUrl}
              fallbackLabel={item.name}
              accent={tokens.accent}
              className="absolute inset-0 w-full h-full"
              photoClass="tv-hero-photo"
            />
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background: 'linear-gradient(180deg, rgba(16,13,34,0.06) 25%, rgba(16,13,34,0.92) 100%)',
              }}
            />
            {(discountInfo || special) && (
              <div className="absolute top-3.5 start-3.5 z-10 flex items-center gap-1.5">
                {discountInfo && (
                  <span className="px-2.5 py-1 rounded-xl bg-[#FF4D6D] text-white font-mono font-black text-xs shadow-md">
                    -{discountInfo.pct}%
                  </span>
                )}
                {special && (
                  <span className="px-2.5 py-1 rounded-xl bg-[#17132E]/90 text-[#C8FF42] font-bold text-xs uppercase inline-flex items-center gap-1 shadow-md border border-[#C8FF42]/40">
                    <Flame className="w-3 h-3" />
                    <span>Special</span>
                  </span>
                )}
              </div>
            )}
            <div
              style={{ backgroundColor: tokens.priceColor, color: '#17132E' }}
              className="absolute top-3.5 end-3.5 z-10 px-3.5 py-1.5 rounded-2xl font-mono font-black text-lg shadow-lg flex items-baseline gap-2"
            >
              {discountInfo && (
                <span className="text-xs line-through opacity-65 font-bold">
                  <bdi dir="ltr">{discountInfo.originalLabel}</bdi>
                </span>
              )}
              <bdi dir="ltr">{formatPriceSingle(item, variantsByItem, curLabel)}</bdi>
            </div>
            <div className="relative z-10 p-4 sm:p-5 text-white space-y-1">
              <h3 className="font-display font-black text-xl sm:text-2xl leading-tight line-clamp-1">
                {displayTitle(item, tvCfg.languageMode)}
              </h3>
              {tvCfg.languageMode === 'bilingual' && item.nameAr && (
                <div dir="rtl" className="text-sm font-bold text-white/85 truncate">
                  {item.nameAr}
                </div>
              )}
              {tvCfg.showDescriptions && displayDesc(item, tvCfg.languageMode) && (
                <p className="text-xs text-white/80 line-clamp-2 leading-snug">
                  {displayDesc(item, tvCfg.languageMode)}
                </p>
              )}
            </div>
          </article>
          );
        })}
      </div>
    </div>
  );
}

/**
 * TEMPLATE 5: Full-Menu Single-Screen Chalkboard / Ribbon Menu (Ref 7 — All items on 1 screen!)
 */
export function TvFullMenuChalkboardSlide({
  sections,
  ctx,
}: {
  sections: TvSectionInput<MenuItem>[];
  ctx: TvSlideRenderCtx;
}) {
  const { tvCfg, tokens, variantsByItem, curLabel, isPortrait, isCompactPhone } = ctx;
  const totalItems = sections.reduce((sum, s) => sum + s.items.length, 0);
  const cols = isCompactPhone ? 1 : isPortrait ? 2 : totalItems > 22 ? 4 : 3;
  const heroPhotos = sections
    .flatMap(s => s.items)
    .filter(i => Boolean(i.imageUrl))
    .slice(0, 4);
  const compactMode = totalItems > 24;

  return (
    <div className="tv-slide-root w-full h-full px-6 py-4 flex flex-col gap-3 overflow-hidden">
      {/* Top Signature Hero Dish Strip (Ref 7) */}
      {tvCfg.showPhotos && heroPhotos.length > 0 && !isCompactPhone && (
        <div className="grid grid-cols-4 gap-3 shrink-0 h-[108px]">
          {heroPhotos.map((it, idx) => (
            <div
              key={it.id}
              style={{ borderColor: tokens.surfaceBorder, animationDelay: `${idx * 40}ms` }}
              className="tv-anim-card relative rounded-2xl overflow-hidden border bg-black/25 flex items-end p-2.5"
            >
              <img src={it.imageUrl!} alt="" className="absolute inset-0 w-full h-full object-cover tv-hero-photo" />
              <div
                className="absolute inset-0"
                style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.05) 30%, rgba(0,0,0,0.82) 100%)' }}
              />
              <div className="relative z-10 flex items-baseline justify-between gap-2 w-full text-white text-xs">
                <strong className="font-bold truncate">{displayTitle(it, tvCfg.languageMode)}</strong>
                <span style={{ color: tokens.priceColor }} className="font-mono font-black shrink-0">
                  {formatPriceSingle(it, variantsByItem, curLabel)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Multi-Column Full Menu Board */}
      <div
        style={{
          columnCount: cols,
          columnGap: '20px',
          columnFill: 'balance',
        }}
        className="flex-1 min-h-0 overflow-hidden"
      >
        {sections.map(sec => (
          <div key={sec.categoryId} className="break-inside-avoid mb-4">
            <div
              style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
              className="px-3.5 py-1.5 rounded-xl flex items-baseline justify-between gap-2 mb-2"
            >
              <strong className="font-display font-black uppercase tracking-wide text-sm truncate">
                {tvCfg.languageMode === 'ar' ? sec.titleAr || sec.title : sec.title}
              </strong>
              {tvCfg.languageMode === 'bilingual' && sec.titleAr && (
                <span dir="rtl" className="text-xs font-bold opacity-90 shrink-0">
                  {sec.titleAr}
                </span>
              )}
            </div>
            <ul className="space-y-1">
              {sec.items.map(item => (
                <li
                  key={item.id}
                  style={{ borderColor: tokens.surfaceBorder }}
                  className={`border-b border-dashed ${compactMode ? 'py-0.5' : 'py-1'}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`font-bold truncate ${compactMode ? 'text-xs' : 'text-sm'}`}>
                      {displayTitle(item, tvCfg.languageMode)}
                    </span>
                    <span
                      style={{ color: tokens.priceColor }}
                      className={`font-mono font-extrabold whitespace-nowrap shrink-0 ${compactMode ? 'text-xs' : 'text-sm'}`}
                    >
                      <bdi dir="ltr">{formatPriceCompact(item, variantsByItem, curLabel)}</bdi>
                    </span>
                  </div>
                  {!compactMode && tvCfg.showDescriptions && displayDesc(item, tvCfg.languageMode) && (
                    <p style={{ color: tokens.muted }} className="text-[11px] line-clamp-1">
                      {displayDesc(item, tvCfg.languageMode)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * SPECIAL SLIDE A: Combo Offers Showcase (Ref 4 bottom-left)
 */
export function TvCombosSlide({
  combos,
  fallbackItems,
  ctx,
}: {
  combos: TvComboOffer[];
  fallbackItems: MenuItem[];
  ctx: TvSlideRenderCtx;
}) {
  const { tvCfg, tokens, curLabel, isPortrait, isCompactPhone } = ctx;
  const effectiveCombos: TvComboOffer[] =
    combos.length > 0
      ? combos
      : fallbackItems.slice(0, 4).map((it, idx) => ({
          id: `auto-${it.id}`,
          title: it.name,
          titleAr: it.nameAr || undefined,
          itemsSummary: it.description || 'Signature Combo Special',
          price: Number(it.price).toFixed(2),
          compareAtPrice: Number(it.discount || 0) > 0 ? Number(it.price).toFixed(2) : undefined,
          badge: `COMBO #${idx + 1}`,
          imageUrl: it.imageUrl || undefined,
        }));

  const cols = isCompactPhone ? 1 : isPortrait ? 2 : Math.min(5, Math.max(2, effectiveCombos.length));

  return (
    <div className="tv-slide-root w-full h-full p-5 sm:p-7 flex flex-col gap-5 overflow-hidden">
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <span
            style={{ backgroundColor: tokens.priceColor, color: '#17132E' }}
            className="px-4 py-1.5 rounded-2xl font-display font-black uppercase tracking-wide text-xl inline-flex items-center gap-2"
          >
            <Tag className="w-5 h-5" />
            <span>{tvCfg.languageMode === 'ar' ? 'عروض الكومبو' : 'COMBO DEALS'}</span>
          </span>
          {tvCfg.languageMode === 'bilingual' && (
            <span dir="rtl" style={{ color: tokens.muted }} className="text-xl font-bold">
              عروض الكومبو المميزة
            </span>
          )}
        </div>
      </div>

      <div
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        className="flex-1 min-h-0 grid gap-5 overflow-hidden"
      >
        {effectiveCombos.map((combo, idx) => (
          <article
            key={combo.id}
            style={{
              backgroundColor: tokens.surface,
              borderColor: tokens.accent,
              animationDelay: `${idx * 60}ms`,
            }}
            className="tv-anim-card rounded-3xl border-2 p-5 flex flex-col justify-between gap-3 overflow-hidden shadow-xl"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span
                  style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
                  className="px-3 py-1 rounded-xl text-xs font-black uppercase tracking-wider"
                >
                  {combo.badge || `COMBO ${idx + 1}`}
                </span>
              </div>
              <h3 className="font-display font-black text-2xl leading-tight line-clamp-2">
                {tvCfg.languageMode === 'ar' ? combo.titleAr || combo.title : combo.title}
              </h3>
              {tvCfg.languageMode === 'bilingual' && combo.titleAr && (
                <div dir="rtl" style={{ color: tokens.muted }} className="text-sm font-bold truncate">
                  {combo.titleAr}
                </div>
              )}
            </div>

            <DishImageFrame
              src={combo.imageUrl}
              fallbackLabel={combo.title}
              accent={tokens.accent}
              className="w-full flex-1 min-h-[120px] rounded-2xl bg-black/20"
              photoClass="tv-hero-photo"
            />

            <div className="space-y-2 shrink-0">
              {combo.itemsSummary && (
                <p style={{ color: tokens.muted }} className="text-xs line-clamp-2 leading-snug">
                  {combo.itemsSummary}
                </p>
              )}
              <div className="flex items-baseline justify-between gap-2 pt-2 border-t border-white/10">
                <span style={{ color: tokens.priceColor }} className="font-mono font-black text-3xl">
                  <bdi dir="ltr">
                    {combo.price} {curLabel}
                  </bdi>
                </span>
                {combo.compareAtPrice && (
                  <del style={{ color: tokens.muted }} className="font-mono text-sm opacity-75">
                    {combo.compareAtPrice} {curLabel}
                  </del>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

/**
 * SPECIAL SLIDE B: Today's Special Hero Spotlight (Ref 2)
 */
export function TvTodaySpecialSlide({
  specials,
  ctx,
}: {
  specials: MenuItem[];
  ctx: TvSlideRenderCtx;
}) {
  const { tvCfg, tokens, variantsByItem, curLabel, isPortrait, isCompactPhone } = ctx;
  const hero = specials[0];
  if (!hero) return null;

  return (
    <div
      className={`tv-slide-root w-full h-full p-6 sm:p-10 flex ${
        isPortrait || isCompactPhone ? 'flex-col text-center' : 'flex-row items-center'
      } gap-8 overflow-hidden`}
    >
      <div className="flex-1 min-w-0 space-y-4">
        <div
          style={{ backgroundColor: tokens.priceColor, color: '#17132E' }}
          className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-black uppercase tracking-widest"
        >
          <Flame className="w-4 h-4" />
          <span>{tvCfg.languageMode === 'ar' ? 'عرض اليوم الخاص' : "TODAY'S SPECIAL"}</span>
        </div>
        <h2 className={`font-display font-black leading-[1.05] ${isCompactPhone ? 'text-3xl' : 'text-6xl'}`}>
          {displayTitle(hero, tvCfg.languageMode)}
        </h2>
        {tvCfg.languageMode === 'bilingual' && hero.nameAr && (
          <div dir="rtl" style={{ color: tokens.priceColor }} className="text-3xl font-extrabold">
            {hero.nameAr}
          </div>
        )}
        {displayDesc(hero, tvCfg.languageMode) && (
          <p style={{ color: tokens.muted }} className="text-lg max-w-xl leading-relaxed">
            {displayDesc(hero, tvCfg.languageMode)}
          </p>
        )}
        <div className="pt-2 flex items-baseline gap-4 flex-wrap justify-center sm:justify-start">
          <span
            style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
            className="px-6 py-3 rounded-2xl font-mono font-black text-4xl sm:text-5xl shadow-xl"
          >
            <bdi dir="ltr">{formatPriceSingle(hero, variantsByItem, curLabel)}</bdi>
          </span>
          {Number(hero.discount || 0) > 0 && (
            <span className="font-mono text-2xl line-through opacity-65">
              {Number(hero.price).toFixed(2)} {curLabel}
            </span>
          )}
        </div>
      </div>

      <DishImageFrame
        src={hero.imageUrl}
        fallbackLabel={hero.name}
        accent={tokens.accent}
        className={`${
          isPortrait || isCompactPhone ? 'w-full flex-1 min-h-[220px]' : 'w-[46%] h-full max-h-[680px]'
        } rounded-[36px] shadow-2xl border-4 border-white/20 shrink-0`}
        photoClass="tv-hero-photo"
      />
    </div>
  );
}

/**
 * SPECIAL SLIDE C: Full-Screen Cover Image or Looping Promotional Video Takeover (Ref 3)
 */
export function TvPromoMediaSlide({ ctx }: { ctx: TvSlideRenderCtx }) {
  const { restaurant, tvCfg, tokens, menuQrUrl, isCompactPhone } = ctx;
  const promo = tvCfg.promo;
  const videoSrc = promo.videoUrl || (promo.useVenueCover && restaurant.coverMediaType === 'video' ? restaurant.coverMediaUrl : '') || '';
  const imageSrc =
    promo.imageUrl ||
    (promo.useVenueCover && restaurant.coverMediaType !== 'video' ? restaurant.coverMediaUrl : '') ||
    '';

  return (
    <div className="tv-slide-root relative w-full h-full overflow-hidden flex items-end">
      {videoSrc ? (
        <video
          src={videoSrc}
          poster={imageSrc || undefined}
          autoPlay
          muted
          loop
          playsInline
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : imageSrc ? (
        <img src={imageSrc} alt="" className="absolute inset-0 w-full h-full object-cover tv-hero-photo" />
      ) : (
        <div
          style={{ background: `linear-gradient(135deg, #17132E 0%, ${tokens.accent} 100%)` }}
          className="absolute inset-0"
        />
      )}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(16,13,34,0.88) 0%, rgba(16,13,34,0.45) 55%, rgba(16,13,34,0.2) 100%)',
        }}
      />
      <div className="relative z-10 w-full p-8 sm:p-12 flex flex-col sm:flex-row sm:items-end justify-between gap-6 text-white">
        <div className="max-w-2xl space-y-3">
          {promo.badge && (
            <span
              style={{ backgroundColor: tokens.priceColor, color: '#17132E' }}
              className="inline-block px-4 py-1.5 rounded-full text-sm font-black uppercase tracking-widest"
            >
              {promo.badge}
            </span>
          )}
          <h2 className={`font-display font-black leading-[1.04] ${isCompactPhone ? 'text-3xl' : 'text-6xl'}`}>
            {tvCfg.languageMode === 'ar' ? promo.headlineAr || promo.headline || restaurant.name : promo.headline || restaurant.name}
          </h2>
          {tvCfg.languageMode === 'bilingual' && promo.headlineAr && (
            <div dir="rtl" style={{ color: tokens.priceColor }} className="text-3xl font-extrabold">
              {promo.headlineAr}
            </div>
          )}
          {promo.subheadline && (
            <p className="text-lg text-white/85 max-w-xl leading-snug">{promo.subheadline}</p>
          )}
          {promo.priceLabel && (
            <div
              style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
              className="inline-block px-6 py-2.5 rounded-2xl font-mono font-black text-3xl mt-2 shadow-xl"
            >
              {promo.priceLabel}
            </div>
          )}
        </div>
        {tvCfg.showQrCorner && !isCompactPhone && (
          <div className="rounded-3xl bg-white text-[#17132E] p-3.5 text-center shadow-2xl shrink-0">
            <LocalQrBox url={menuQrUrl} size={112} />
            <span className="block text-xs font-extrabold mt-1.5">Scan to Order</span>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * SPECIAL SLIDE D: Full-Screen Custom Message Slide (For Custom Playlist Builder)
 */
export function TvCustomMessageSlide({
  title,
  message,
  messageAr,
  ctx,
}: {
  title?: string;
  message?: string;
  messageAr?: string;
  ctx: TvSlideRenderCtx;
}) {
  const { tokens, isCompactPhone } = ctx;
  return (
    <div className="tv-slide-root w-full h-full p-8 sm:p-14 flex flex-col items-center justify-center text-center gap-5">
      <div
        style={{ backgroundColor: tokens.badgeBg, color: tokens.badgeText }}
        className="w-16 h-16 rounded-3xl grid place-items-center"
      >
        <Megaphone className="w-8 h-8" />
      </div>
      {title && (
        <span
          style={{ backgroundColor: tokens.accent, color: tokens.accentInk }}
          className="px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-widest"
        >
          {title}
        </span>
      )}
      <h2 className={`font-display font-black max-w-4xl leading-tight ${isCompactPhone ? 'text-3xl' : 'text-5xl sm:text-6xl'}`}>
        {message || 'Welcome to our café!'}
      </h2>
      {messageAr && (
        <p dir="rtl" style={{ color: tokens.priceColor }} className="text-2xl sm:text-4xl font-extrabold max-w-3xl">
          {messageAr}
        </p>
      )}
    </div>
  );
}

export function templateDisplayName(t: TvVisualTemplate): string {
  switch (t) {
    case 'vertical_strips':
      return 'Vertical Showcase Strips (2–5 items)';
    case 'split_hero_grid':
      return 'Split Brand Sidebar + Photo Grid';
    case 'numbered_qsr_cards':
      return 'Numbered QSR Meal Cards (1–6)';
    case 'photo_showcase_grid':
      return 'Full-Bleed Dish Photo Grid';
    case 'chalkboard_full':
      return 'Full Menu Single-Screen Board';
    case 'category_boards':
    default:
      return 'Category Menu Columns';
  }
}
