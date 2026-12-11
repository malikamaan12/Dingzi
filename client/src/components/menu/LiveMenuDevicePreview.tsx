import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Columns2,
  Grid2x2,
  Image as ImageIcon,
  Languages,
  Laptop,
  LayoutGrid,
  List,
  Pause,
  Play,
  Plus,
  Rows3,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { ScaledViewportStage } from '@/components/menu/ScaledViewportStage';
import { CategoryVectorIcon } from '@/components/menu/CategoryVectorIcon';
import { CURRENCY_ARABIC_SYMBOLS, resolveVenueConfig } from '@shared/venueConfig';
import {
  MENU_LAYOUT_METADATA,
  type CoverDisplayMode,
  type MenuAnimationStyle,
  type MenuLayoutStyle,
} from '@shared/menuShowcase';
import type { Category, MenuItem, PublicCafe } from '@shared/schema';

export type PreviewDeviceMode = 'mobile' | 'laptop' | 'both';

export interface LiveMenuDevicePreviewProps {
  cafe: Pick<
    PublicCafe,
    | 'id'
    | 'name'
    | 'nameAr'
    | 'slug'
    | 'theme'
    | 'brandAccentHex'
    | 'currency'
    | 'logoUrl'
    | 'coverMediaUrl'
    | 'coverMediaType'
    | 'cuisineType'
    | 'cuisineTypeAr'
    | 'openingHours'
    | 'openingHoursAr'
    | 'venueConfig'
  >;
  categories: Category[];
  items: MenuItem[];
  layoutStyle?: MenuLayoutStyle;
  allowGuestLayoutSwitch?: boolean;
  animationStyle?: MenuAnimationStyle;
  coverDisplayMode?: CoverDisplayMode;
  coverPosterUrl?: string;
  backgroundImageUrl?: string;
  backgroundOpacity?: number;
  defaultDevice?: PreviewDeviceMode;
  allowBothMode?: boolean;
  compact?: boolean;
}

function LiveMenuCanvas({
  cafe,
  categories,
  items,
  layoutStyle,
  allowGuestLayoutSwitch,
  animationStyle,
  coverDisplayMode,
  coverPosterUrl,
  backgroundImageUrl,
  backgroundOpacity,
  lang,
  isMobileViewport,
  animReplayKey,
  onSelectLayout,
}: {
  cafe: LiveMenuDevicePreviewProps['cafe'];
  categories: Category[];
  items: MenuItem[];
  layoutStyle: MenuLayoutStyle;
  allowGuestLayoutSwitch: boolean;
  animationStyle: MenuAnimationStyle;
  coverDisplayMode: CoverDisplayMode;
  coverPosterUrl: string;
  backgroundImageUrl: string;
  backgroundOpacity: number;
  lang: 'en' | 'ar';
  isMobileViewport: boolean;
  animReplayKey: number;
  onSelectLayout?: (next: MenuLayoutStyle) => void;
}) {
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [bookSpread, setBookSpread] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(true);

  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const venueCfg = useMemo(() => resolveVenueConfig(cafe.venueConfig), [cafe.venueConfig]);
  const accentHex =
    cafe.brandAccentHex && /^#[0-9a-fA-F]{6}$/.test(cafe.brandAccentHex)
      ? cafe.brandAccentHex
      : '#6236FF';
  const curLabel =
    lang === 'ar'
      ? venueCfg.currencySymbolAr || CURRENCY_ARABIC_SYMBOLS[cafe.currency] || cafe.currency
      : cafe.currency;

  const visibleCats = useMemo(
    () => [...categories].filter(c => c.isVisible !== false).sort((a, b) => a.order - b.order),
    [categories],
  );
  const visibleItems = useMemo(() => {
    const avail = items.filter(i => i.isAvailable);
    return selectedCatId ? avail.filter(i => i.categoryId === selectedCatId) : avail;
  }, [items, selectedCatId]);

  const displayName = lang === 'ar' ? cafe.nameAr || cafe.name : cafe.name;
  const displayCuisine = lang === 'ar' ? cafe.cuisineTypeAr || cafe.cuisineType : cafe.cuisineType;
  const displayHours = lang === 'ar' ? cafe.openingHoursAr || cafe.openingHours : cafe.openingHours;

  const isVideo = Boolean(cafe.coverMediaUrl && cafe.coverMediaType === 'video');
  const effectiveCoverMedia = cafe.coverMediaUrl || coverPosterUrl || '';

  const animatedClass =
    animationStyle === 'editorial' || animationStyle === 'showcase'
      ? 'animate-in fade-in slide-in-from-bottom-2 duration-500'
      : '';

  // Sections for preview
  const previewSections = useMemo(() => {
    return visibleCats
      .map(c => ({
        cat: c,
        items: visibleItems.filter(i => i.categoryId === c.id).slice(0, isMobileViewport ? 6 : 8),
      }))
      .filter(s => s.items.length > 0)
      .slice(0, 4);
  }, [visibleCats, visibleItems, isMobileViewport]);

  const bookPages = useMemo(() => {
    return previewSections.map((s, idx) => ({
      num: idx + 1,
      title: lang === 'ar' ? s.cat.titleAr || s.cat.title : s.cat.title,
      items: s.items.slice(0, 6),
    }));
  }, [previewSections, lang]);

  const totalSpreads = Math.max(1, isMobileViewport ? bookPages.length : Math.ceil(bookPages.length / 2));
  const safeSpread = bookSpread % totalSpreads;

  return (
    <div
      dir={dir}
      lang={lang}
      className="relative w-full h-full overflow-y-auto overflow-x-hidden bg-[#F6F5FC] text-[#17132E] font-sans"
    >
      {/* Custom Live Page Background + Contrast Scrim */}
      {backgroundImageUrl && (
        <>
          <div
            className="sticky top-0 left-0 w-full h-0 pointer-events-none z-0"
            aria-hidden="true"
          >
            <div
              style={{
                backgroundImage: `url(${backgroundImageUrl})`,
                opacity: Math.max(0.06, Math.min(0.85, backgroundOpacity)),
              }}
              className="w-full h-[900px] bg-cover bg-center"
            />
          </div>
          <div
            className="pointer-events-none fixed inset-0 z-0"
            style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.82), rgba(246,245,252,0.88))' }}
            aria-hidden="true"
          />
        </>
      )}

      <div className={`relative z-10 ${isMobileViewport ? 'px-4 pb-8' : 'max-w-[1040px] mx-auto px-8 pb-10'}`}>
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-20 -mx-4 px-4 py-3 bg-white/92 backdrop-blur-md border-b border-[#E5E2F2] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {cafe.logoUrl ? (
              <img src={cafe.logoUrl} alt="" className="w-9 h-9 rounded-xl object-cover border border-[#E5E2F2] shrink-0" />
            ) : (
              <span
                style={{ backgroundColor: `${accentHex}1A`, color: accentHex }}
                className="w-9 h-9 rounded-xl grid place-items-center shrink-0"
              >
                <Coffee className="w-4 h-4" />
              </span>
            )}
            <div className="min-w-0">
              <strong className="block text-sm font-display font-extrabold truncate">{displayName || 'Your Café'}</strong>
              <span className="block text-[10px] text-[#57507A] truncate">
                {displayHours || (lang === 'ar' ? venueCfg.menuEyebrowAr : venueCfg.menuEyebrow)}
              </span>
            </div>
          </div>
          <span
            style={{ backgroundColor: '#EFEAFF', color: '#4B1FE0' }}
            className="px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0"
          >
            {lang === 'ar' ? 'EN' : 'عربي'}
          </span>
        </header>

        {/* Category Pill Bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-3">
          <button
            type="button"
            onClick={() => setSelectedCatId(null)}
            style={selectedCatId === null ? { backgroundColor: accentHex, color: '#FFF' } : undefined}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border cursor-pointer ${
              selectedCatId === null ? 'border-transparent' : 'bg-white border-[#E5E2F2] text-[#57507A]'
            }`}
          >
            {lang === 'ar' ? 'الكل' : 'All'}
          </button>
          {visibleCats.slice(0, 8).map(c => {
            const active = selectedCatId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCatId(active ? null : c.id)}
                style={active ? { backgroundColor: accentHex, color: '#FFF' } : undefined}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border cursor-pointer ${
                  active ? 'border-transparent' : 'bg-white border-[#E5E2F2] text-[#57507A]'
                }`}
              >
                {lang === 'ar' ? c.titleAr || c.title : c.title}
              </button>
            );
          })}
        </div>

        {/* Cover Display Area (Full Hero / Thumbnail Banner / Minimal) */}
        {coverDisplayMode === 'hero_media' && (
          <div
            style={
              !effectiveCoverMedia
                ? { background: `linear-gradient(135deg, #17132E 0%, ${accentHex} 100%)` }
                : undefined
            }
            className={`relative rounded-2xl overflow-hidden border border-[#E5E2F2] bg-[#17132E] mb-4 shadow-sm ${
              isMobileViewport ? 'aspect-[16/9]' : 'aspect-[16/6]'
            }`}
          >
            {isVideo ? (
              <video
                src={cafe.coverMediaUrl!}
                poster={coverPosterUrl || undefined}
                muted
                playsInline
                loop
                autoPlay={videoPlaying}
                className="w-full h-full object-cover"
              />
            ) : effectiveCoverMedia ? (
              <img
                src={effectiveCoverMedia}
                alt=""
                className={`w-full h-full object-cover transition-transform duration-1000 ${
                  animationStyle === 'showcase' ? 'scale-105' : ''
                }`}
              />
            ) : null}
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'linear-gradient(180deg, rgba(23,19,46,0.08) 0%, rgba(23,19,46,0.28) 48%, rgba(23,19,46,0.84) 100%)',
              }}
            />
            <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between gap-3 text-white">
              <div className="min-w-0">
                <span className="block text-[10px] font-bold uppercase tracking-widest text-[#C8FF42]">
                  {isVideo ? (lang === 'ar' ? 'عرض فيديو مباشر' : 'LIVE ATMOSPHERE') : lang === 'ar' ? 'مرحباً بكم' : 'WELCOME'}
                </span>
                <strong className={`block font-display font-extrabold truncate ${isMobileViewport ? 'text-lg' : 'text-2xl'}`}>
                  {displayName || 'Your Café'}
                </strong>
                {(displayCuisine || displayHours) && (
                  <span className="block text-xs text-white/85 truncate">
                    {[displayCuisine, displayHours].filter(Boolean).join(' · ')}
                  </span>
                )}
              </div>
              {isVideo && (
                <button
                  type="button"
                  onClick={() => setVideoPlaying(p => !p)}
                  className="px-3 py-1.5 rounded-full bg-[#17132E]/80 border border-white/25 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {videoPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{videoPlaying ? 'Pause' : 'Play'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {coverDisplayMode === 'thumbnail_banner' && (
          <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-white border border-[#E5E2F2] mb-4 shadow-xs">
            <div className="w-20 h-20 rounded-xl overflow-hidden border border-[#E5E2F2] bg-[#F6F5FC] shrink-0">
              {coverPosterUrl || effectiveCoverMedia ? (
                <img src={coverPosterUrl || effectiveCoverMedia} alt="" className="w-full h-full object-cover" />
              ) : cafe.logoUrl ? (
                <img src={cafe.logoUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <div
                  style={{ background: `linear-gradient(135deg, #17132E, ${accentHex})` }}
                  className="w-full h-full grid place-items-center text-white font-display font-extrabold text-lg"
                >
                  {(displayName || 'D').slice(0, 2).toUpperCase()}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <strong className="block text-sm font-display font-extrabold truncate">{displayName || 'Your Café'}</strong>
              {displayCuisine && <span className="block text-xs text-[#57507A] truncate">{displayCuisine}</span>}
              {displayHours && <span className="block text-[11px] font-mono text-[#57507A] truncate mt-0.5">{displayHours}</span>}
            </div>
          </div>
        )}

        {/* Interactive Layout Switcher Bar */}
        {allowGuestLayoutSwitch && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-[#E5E2F2] bg-white/92 px-2 py-1.5 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1">
              {(
                [
                  ['card', LayoutGrid],
                  ['list', List],
                  ['thumbnail', Rows3],
                  ['bento', Grid2x2],
                  ['book', BookOpen],
                  ['magazine', ImageIcon],
                ] as const
              ).map(([key, Icon]) => {
                const active = layoutStyle === key;
                const meta = MENU_LAYOUT_METADATA[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSelectLayout?.(key)}
                    style={active ? { backgroundColor: accentHex, color: '#FFF' } : undefined}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? '' : 'text-[#57507A] hover:bg-[#EFEAFF]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? meta.labelAr : meta.label}</span>
                  </button>
                );
              })}
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold bg-[#EFEAFF] text-[#4B1FE0] shrink-0">
              <Sparkles className="w-3 h-3" />
              <span>{animationStyle === 'none' ? 'Static' : 'Animated'}</span>
            </span>
          </div>
        )}

        {/* Menu Body Reflecting Exact Selected Layout */}
        <div key={`${layoutStyle}-${animationStyle}-${animReplayKey}`} className={`space-y-6 ${animatedClass}`}>
          {previewSections.length === 0 ? (
            <div className="rounded-2xl border bg-white p-8 text-center text-xs text-[#57507A]">
              Add menu items in Menu Items to preview them live here.
            </div>
          ) : layoutStyle === 'book' ? (
            <div className="space-y-3">
              {totalSpreads > 1 && (
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    disabled={safeSpread <= 0}
                    onClick={() => setBookSpread(s => Math.max(0, s - 1))}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E5E2F2] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </button>
                  <span className="font-mono font-bold text-[#57507A]">
                    Spread {safeSpread + 1} / {totalSpreads}
                  </span>
                  <button
                    type="button"
                    disabled={safeSpread >= totalSpreads - 1}
                    onClick={() => setBookSpread(s => Math.min(totalSpreads - 1, s + 1))}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E5E2F2] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="rounded-3xl border-2 border-[#17132E]/15 bg-[#17132E]/5 p-1.5 shadow-md">
                <div className={`grid ${isMobileViewport ? 'grid-cols-1' : 'grid-cols-2'} rounded-2xl overflow-hidden border border-[#E5E2F2] bg-[#FFFDFA]`}>
                  {(isMobileViewport ? [bookPages[safeSpread]] : [bookPages[safeSpread * 2], bookPages[safeSpread * 2 + 1]])
                    .filter(Boolean)
                    .map((pg, idx) => (
                      <div
                        key={pg.num}
                        className={`p-5 space-y-3 ${idx === 0 && !isMobileViewport ? 'border-e border-[#E5E2F2]' : ''}`}
                      >
                        <div className="flex items-baseline justify-between border-b-2 border-[#17132E]/12 pb-2">
                          <h3 className="font-display font-extrabold text-base">{pg.title}</h3>
                          <span className="font-mono text-[10px] text-[#57507A]">p. {pg.num}</span>
                        </div>
                        <ul className="divide-y divide-dashed divide-[#E5E2F2]">
                          {pg.items.map(it => (
                            <li key={it.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <strong className="block truncate">{lang === 'ar' ? it.nameAr || it.name : it.name}</strong>
                                {(it.description || it.descriptionAr) && (
                                  <span className="block text-[10px] text-[#57507A] truncate">
                                    {lang === 'ar' ? it.descriptionAr || it.description : it.description}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono font-bold text-[#4B1FE0] shrink-0">
                                {Number(it.price).toFixed(2)} {curLabel}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          ) : (
            previewSections.map(({ cat, items: catItems }) => (
              <section key={cat.id} className="space-y-2.5">
                <div className="flex items-baseline justify-between">
                  <h3 className="font-display font-extrabold text-base text-[#17132E]">
                    {lang === 'ar' ? cat.titleAr || cat.title : cat.title}
                  </h3>
                  <span className="text-[11px] text-[#57507A]">{catItems.length}</span>
                </div>

                {layoutStyle === 'list' && (
                  <div className="space-y-2">
                    {catItems.map(it => (
                      <div
                        key={it.id}
                        className="rounded-2xl bg-white border border-[#E5E2F2] px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <strong className="block text-sm font-bold truncate">
                            {lang === 'ar' ? it.nameAr || it.name : it.name}
                          </strong>
                          {(it.description || it.descriptionAr) && (
                            <span className="block text-xs text-[#57507A] truncate">
                              {lang === 'ar' ? it.descriptionAr || it.description : it.description}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs font-extrabold text-[#4B1FE0]">
                            {Number(it.price).toFixed(2)} {curLabel}
                          </span>
                          <span
                            style={{ backgroundColor: accentHex }}
                            className="w-7 h-7 rounded-lg text-white grid place-items-center"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {layoutStyle === 'thumbnail' && (
                  <div className={`grid gap-2.5 ${isMobileViewport ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    {catItems.map(it => (
                      <div
                        key={it.id}
                        className="rounded-2xl bg-white border border-[#E5E2F2] p-2.5 flex items-center gap-3"
                      >
                        <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#F6F5FC] border border-[#E5E2F2] shrink-0 grid place-items-center">
                          {it.imageUrl ? (
                            <img src={it.imageUrl} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <CategoryVectorIcon title={cat.title} size={24} className="text-[#6236FF]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <strong className="block text-xs font-bold truncate">
                            {lang === 'ar' ? it.nameAr || it.name : it.name}
                          </strong>
                          {(it.description || it.descriptionAr) && (
                            <span className="block text-[11px] text-[#57507A] line-clamp-1">
                              {lang === 'ar' ? it.descriptionAr || it.description : it.description}
                            </span>
                          )}
                          <span className="block font-mono text-xs font-extrabold text-[#4B1FE0] mt-1">
                            {Number(it.price).toFixed(2)} {curLabel}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {(layoutStyle === 'card' || layoutStyle === 'bento') && (
                  <div
                    className={`grid gap-2.5 ${
                      layoutStyle === 'bento'
                        ? isMobileViewport
                          ? 'grid-cols-2'
                          : 'grid-cols-4'
                        : isMobileViewport
                          ? 'grid-cols-2'
                          : 'grid-cols-3'
                    }`}
                  >
                    {catItems.map((it, idx) => {
                      const isBentoHero = layoutStyle === 'bento' && (idx === 0 || idx % 5 === 0);
                      return (
                        <div
                          key={it.id}
                          className={`rounded-2xl bg-white border border-[#E5E2F2] overflow-hidden flex flex-col ${
                            isBentoHero ? 'col-span-2' : ''
                          }`}
                        >
                          <div
                            className={`bg-[#F6F5FC] overflow-hidden grid place-items-center ${
                              isBentoHero ? 'aspect-[16/8]' : 'aspect-[4/3]'
                            }`}
                          >
                            {it.imageUrl ? (
                              <img src={it.imageUrl} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <CategoryVectorIcon title={cat.title} size={28} className="text-[#6236FF]" />
                            )}
                          </div>
                          <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                            <strong className="text-xs font-bold leading-snug line-clamp-2">
                              {lang === 'ar' ? it.nameAr || it.name : it.name}
                            </strong>
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono text-xs font-extrabold text-[#4B1FE0]">
                                {Number(it.price).toFixed(2)} {curLabel}
                              </span>
                              <span
                                style={{ backgroundColor: accentHex }}
                                className="w-6 h-6 rounded-lg text-white grid place-items-center"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {layoutStyle === 'magazine' && (
                  <div className={`grid gap-2.5 ${isMobileViewport ? 'grid-cols-2' : 'grid-cols-3'}`}>
                    {catItems.map(it => (
                      <div
                        key={it.id}
                        className="relative rounded-2xl overflow-hidden bg-[#17132E] min-h-[195px] flex flex-col justify-end p-3 text-white"
                      >
                        {it.imageUrl && (
                          <img src={it.imageUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
                        )}
                        <div
                          className="absolute inset-0"
                          style={{ background: 'linear-gradient(180deg, rgba(23,19,46,0.08) 20%, rgba(23,19,46,0.88) 100%)' }}
                        />
                        <div className="relative z-10 space-y-0.5">
                          <strong className="block text-xs font-bold leading-tight line-clamp-2">
                            {lang === 'ar' ? it.nameAr || it.name : it.name}
                          </strong>
                          <span className="block font-mono text-xs font-extrabold text-[#C8FF42]">
                            {Number(it.price).toFixed(2)} {curLabel}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function LiveMenuDevicePreview({
  cafe,
  categories,
  items,
  layoutStyle,
  allowGuestLayoutSwitch,
  animationStyle,
  coverDisplayMode,
  coverPosterUrl,
  backgroundImageUrl,
  backgroundOpacity,
  defaultDevice = 'both',
  allowBothMode = true,
  compact = false,
}: LiveMenuDevicePreviewProps) {
  const resolved = useMemo(() => resolveVenueConfig(cafe.venueConfig), [cafe.venueConfig]);
  const [device, setDevice] = useState<PreviewDeviceMode>(defaultDevice);
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const [localLayout, setLocalLayout] = useState<MenuLayoutStyle | null>(null);
  const [replayKey, setReplayKey] = useState(0);

  useEffect(() => {
    setLocalLayout(null);
  }, [layoutStyle]);

  const effectiveLayout = localLayout || layoutStyle || resolved.menuLayoutStyle;
  const effectiveSwitch = allowGuestLayoutSwitch ?? resolved.allowGuestLayoutSwitch;
  const effectiveAnim = animationStyle || resolved.menuAnimationStyle;
  const effectiveCoverMode = coverDisplayMode || resolved.coverDisplayMode;
  const effectivePoster = coverPosterUrl ?? resolved.coverPosterUrl;
  const effectiveBg = backgroundImageUrl ?? resolved.menuBackgroundImageUrl;
  const effectiveBgOpacity = backgroundOpacity ?? resolved.menuBackgroundOpacity;

  // Reset local preview click override if prop changes from controls
  const propLayout = layoutStyle || resolved.menuLayoutStyle;
  const displayLayout = localLayout ?? propLayout;

  const canvasProps = {
    cafe,
    categories,
    items,
    layoutStyle: displayLayout,
    allowGuestLayoutSwitch: effectiveSwitch,
    animationStyle: effectiveAnim,
    coverDisplayMode: effectiveCoverMode,
    coverPosterUrl: effectivePoster,
    backgroundImageUrl: effectiveBg,
    backgroundOpacity: effectiveBgOpacity,
    lang,
    animReplayKey: replayKey,
    onSelectLayout: (next: MenuLayoutStyle) => setLocalLayout(next),
  };

  const renderMobileFrame = (maxH: number) => (
    <div className="flex flex-col items-center gap-2 w-full">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
        <Smartphone className="w-3.5 h-3.5 text-[#6236FF]" />
        <span>Mobile Phone (390 × 844)</span>
      </div>
      <div className="w-full flex justify-center">
        <div className="rounded-[34px] bg-[#17132E] p-2.5 shadow-xl border border-[#2C2452] max-w-full">
          <div className="w-24 h-4 rounded-full bg-black/80 mx-auto mb-2" aria-hidden="true" />
          <div className="rounded-[24px] overflow-hidden bg-white">
            <ScaledViewportStage logicalWidth={390} logicalHeight={760} maxHeightPx={maxH}>
              <LiveMenuCanvas {...canvasProps} isMobileViewport />
            </ScaledViewportStage>
          </div>
        </div>
      </div>
    </div>
  );

  const renderLaptopFrame = (maxH: number) => (
    <div className="flex flex-col items-center gap-2 w-full">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
        <Laptop className="w-3.5 h-3.5 text-[#6236FF]" />
        <span>Laptop / Desktop (1280 × 800)</span>
      </div>
      <div className="w-full rounded-2xl bg-[#17132E] p-2 shadow-xl border border-[#2C2452]">
        <div className="flex items-center gap-2 px-2 pb-2 text-[10px] text-white/60 font-mono">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-400/80" />
          <span className="w-2.5 h-2.5 rounded-full bg-amber-300/80" />
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/80" />
          <span className="ms-2 px-2.5 py-0.5 rounded-md bg-white/10 truncate flex-1">
            dingzi-menu / v / {cafe.slug || 'live-menu'}?layout={effectiveLayout}
          </span>
        </div>
        <div className="rounded-xl overflow-hidden bg-white">
          <ScaledViewportStage logicalWidth={1280} logicalHeight={800} maxHeightPx={maxH}>
            <LiveMenuCanvas {...canvasProps} isMobileViewport={false} />
          </ScaledViewportStage>
        </div>
      </div>
    </div>
  );

  return (
    <section className="manager-panel p-4 sm:p-5 space-y-4" data-testid="live-menu-device-preview">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            data-testid="button-preview-device-mobile"
            onClick={() => setDevice('mobile')}
            className={`min-h-10 px-3 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              device === 'mobile'
                ? 'bg-[#6236FF] text-white border-[#6236FF]'
                : 'bg-card border-border hover:bg-muted/60'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Mobile</span>
          </button>
          <button
            type="button"
            data-testid="button-preview-device-laptop"
            onClick={() => setDevice('laptop')}
            className={`min-h-10 px-3 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              device === 'laptop'
                ? 'bg-[#6236FF] text-white border-[#6236FF]'
                : 'bg-card border-border hover:bg-muted/60'
            }`}
          >
            <Laptop className="w-3.5 h-3.5" />
            <span>Laptop</span>
          </button>
          {allowBothMode && (
            <button
              type="button"
              data-testid="button-preview-device-both"
              onClick={() => setDevice('both')}
              className={`hidden md:inline-flex min-h-10 px-3 rounded-xl text-xs font-semibold border items-center gap-1.5 cursor-pointer transition-colors ${
                device === 'both'
                  ? 'bg-[#6236FF] text-white border-[#6236FF]'
                  : 'bg-card border-border hover:bg-muted/60'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Mobile + Laptop</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setLang(l => (l === 'en' ? 'ar' : 'en'))}
            className="min-h-10 px-3 rounded-xl text-xs font-semibold border border-border bg-card hover:bg-muted/60 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5 text-[#6236FF]" />
            <span>{lang === 'en' ? 'عربي RTL' : 'English'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLocalLayout(null);
              setReplayKey(k => k + 1);
            }}
            className="min-h-10 px-3 rounded-xl text-xs font-semibold border border-[#6236FF]/30 bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#241E42] dark:text-[#C4B5FD] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Replay Animation</span>
          </button>
        </div>
      </div>

      {device === 'both' && allowBothMode ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-4">{renderMobileFrame(compact ? 480 : 540)}</div>
          <div className="xl:col-span-8">{renderLaptopFrame(compact ? 480 : 540)}</div>
        </div>
      ) : device === 'mobile' ? (
        renderMobileFrame(compact ? 520 : 620)
      ) : (
        renderLaptopFrame(compact ? 480 : 620)
      )}
    </section>
  );
}
