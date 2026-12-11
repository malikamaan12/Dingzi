import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Check, Pause, Play } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CategoryVectorIcon } from '@/components/menu/CategoryVectorIcon';
import { MENU_GROUPS, type MenuGroup } from '@/lib/menuDiscovery';
import { localizedEntityText, useMenuLanguage } from '@/lib/menuLanguage';
import { formatCurrencyForLocale } from '@shared/venueConfig';
import type { Category, MenuItem, PublicCafe } from '@shared/schema';

export function MenuImage({ item, category, priority = false }: { item: MenuItem; category: string; priority?: boolean }) {
  const [failed, setFailed] = useState(false);
  return item.imageUrl && !failed ? (
    <img
      src={item.imageUrl}
      alt=""
      loading={priority ? 'eager' : 'lazy'}
      onError={() => setFailed(true)}
    />
  ) : (
    <div className="guest-food-art" aria-hidden="true">
      <span className="guest-art-orbit" />
      <span className="guest-art-plate">
        <CategoryVectorIcon title={category} size={36} className="text-[#6236FF]" />
      </span>
      <span className="guest-art-dot" />
    </div>
  );
}

export function Price({
  price,
  discount,
  currency,
  unit,
  currencySymbolAr,
}: {
  price: string;
  discount: string | null;
  currency: string;
  unit: string;
  currencySymbolAr?: string | null;
}) {
  const { language, label } = useMenuLanguage();
  const off = Number(discount || 0);
  const currencyLabel = formatCurrencyForLocale(currency, language, currencySymbolAr);
  return (
    <div className="guest-price">
      <strong>
        <bdi dir="ltr">{(Number(price) * (1 - off / 100)).toFixed(2)}</bdi> <small>{currencyLabel}</small>
      </strong>
      {off > 0 && (
        <del>
          <bdi dir="ltr">{Number(price).toFixed(2)}</bdi>
        </del>
      )}
      <span>/ {label(unit)}</span>
    </div>
  );
}

export function MenuCover({
  cafe,
  motion,
  coverDisplayMode = 'hero_media',
  coverPosterUrl,
}: {
  cafe: PublicCafe;
  motion: boolean;
  coverDisplayMode?: 'hero_media' | 'thumbnail_banner' | 'minimal';
  coverPosterUrl?: string | null;
}) {
  const { language, t, label } = useMenuLanguage();
  const cafeDisplayName = localizedEntityText(language, cafe.name, cafe.nameAr, label);
  const cuisineDisplay = localizedEntityText(language, cafe.cuisineType || '', cafe.cuisineTypeAr, label);
  const hoursDisplay = localizedEntityText(language, cafe.openingHours || '', cafe.openingHoursAr);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(motion);
  const [mediaFailed, setMediaFailed] = useState(false);

  useEffect(() => {
    setPlaying(motion);
  }, [motion]);

  useEffect(() => {
    setMediaFailed(false);
  }, [cafe.coverMediaUrl, coverPosterUrl]);

  useEffect(() => {
    if (!video.current) return;
    if (playing) void video.current.play().catch(() => {});
    else video.current.pause();
  }, [playing, cafe.coverMediaUrl]);

  if (coverDisplayMode === 'minimal') return null;

  const effectiveMediaUrl = cafe.coverMediaUrl || coverPosterUrl || '';
  const isVideo = Boolean(cafe.coverMediaUrl && cafe.coverMediaType === 'video' && !mediaFailed);
  const hasImage = Boolean(!isVideo && effectiveMediaUrl && !mediaFailed);
  const accentHex =
    cafe.brandAccentHex && /^#[0-9a-fA-F]{6}$/.test(cafe.brandAccentHex)
      ? cafe.brandAccentHex
      : '#6236FF';

  if (coverDisplayMode === 'thumbnail_banner') {
    return (
      <div className="guest-cover-thumb-banner" data-testid="guest-cover-thumbnail-banner">
        <div className="guest-cover-thumb-media">
          {isVideo ? (
            <video
              ref={video}
              src={cafe.coverMediaUrl!}
              poster={coverPosterUrl || undefined}
              muted
              playsInline
              loop
              preload="metadata"
              onError={() => setMediaFailed(true)}
              aria-label={t('{name} welcome video', { name: cafeDisplayName })}
            />
          ) : hasImage ? (
            <img
              src={coverPosterUrl || effectiveMediaUrl}
              onError={() => setMediaFailed(true)}
              alt={t('{name} atmosphere', { name: cafeDisplayName })}
            />
          ) : cafe.logoUrl ? (
            <img src={cafe.logoUrl} alt={cafeDisplayName} />
          ) : (
            <div
              style={{ background: `linear-gradient(135deg, #17132E, ${accentHex})` }}
              className="w-full h-full grid place-items-center text-white font-display font-extrabold text-xl"
            >
              {(cafeDisplayName || 'D').slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <strong className="block text-base font-display font-extrabold text-[#17132E] truncate">
            {cafeDisplayName}
          </strong>
          {cuisineDisplay && <span className="block text-xs text-[#57507A] truncate">{cuisineDisplay}</span>}
          {hoursDisplay && <span className="block text-[11px] font-mono text-[#57507A] truncate">{hoursDisplay}</span>}
        </div>
        {isVideo && (
          <button
            type="button"
            onClick={() => setPlaying(p => !p)}
            aria-label={playing ? 'Pause cover video' : 'Play cover video'}
            className="min-h-11 min-w-11 rounded-xl border border-[#E5E2F2] bg-[#F6F5FC] text-[#17132E] grid place-items-center cursor-pointer shrink-0 hover:bg-[#EFEAFF]"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
        )}
      </div>
    );
  }

  // Full Editorial Hero Cover (Video + Poster, Image/GIF, or Branded Gradient Fallback if no file uploaded yet)
  if (!isVideo && !hasImage) {
    return (
      <div
        className="guest-menu-cover guest-cover-hero-card"
        data-testid="guest-cover-hero"
        style={{ background: `linear-gradient(135deg, #17132E 0%, ${accentHex} 100%)` }}
      >
        <div className="guest-cover-hero-overlay">
          <div className="guest-cover-hero-meta">
            <span className="guest-cover-hero-eyebrow">
              {language === 'ar' ? 'القائمة المباشرة' : 'LIVE DIGITAL MENU'}
            </span>
            <h2 className="guest-cover-hero-title">{cafeDisplayName}</h2>
            {(cuisineDisplay || hoursDisplay) && (
              <p className="guest-cover-hero-sub">
                {[cuisineDisplay, hoursDisplay].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          {cafe.logoUrl && (
            <img
              src={cafe.logoUrl}
              alt=""
              className="!static !w-14 !h-14 rounded-2xl object-cover border-2 border-white/30 bg-white shrink-0"
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="guest-menu-cover guest-cover-hero-card" data-testid="guest-cover-hero">
      {isVideo ? (
        <video
          ref={video}
          src={cafe.coverMediaUrl!}
          poster={coverPosterUrl || undefined}
          muted
          playsInline
          loop
          preload="metadata"
          onError={() => setMediaFailed(true)}
          aria-label={t('{name} welcome video', { name: cafeDisplayName })}
        />
      ) : (
        <img
          src={effectiveMediaUrl}
          onError={() => setMediaFailed(true)}
          alt={t('{name} atmosphere', { name: cafeDisplayName })}
        />
      )}
      <div className="guest-cover-hero-scrim" aria-hidden="true" />
      <div className="guest-cover-hero-overlay">
        <div className="guest-cover-hero-meta">
          <span className="guest-cover-hero-eyebrow">
            {isVideo
              ? language === 'ar'
                ? 'عرض فيديو مباشر'
                : 'LIVE ATMOSPHERE'
              : language === 'ar'
                ? 'مرحباً بكم'
                : 'WELCOME'}
          </span>
          <h2 className="guest-cover-hero-title">{cafeDisplayName}</h2>
          {(cuisineDisplay || hoursDisplay) && (
            <p className="guest-cover-hero-sub">
              {[cuisineDisplay, hoursDisplay].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        {isVideo && (
          <button
            type="button"
            className="guest-cover-play-pill"
            onClick={() => setPlaying(p => !p)}
            aria-label={playing ? 'Pause cover video' : 'Play cover video'}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
            <span>{playing ? (language === 'ar' ? 'إيقاف' : 'Pause') : language === 'ar' ? 'تشغيل' : 'Play'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function GuestMenuFiltersDialog({
  open,
  onOpenChange,
  filterTitleRef,
  language,
  dir,
  panelStyle,
  motion,
  group,
  setGroup,
  category,
  setCategory,
  filter,
  setFilter,
  available,
  categoryGroups,
  groupCategories,
  filteredCount,
  onReset,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filterTitleRef: RefObject<HTMLHeadingElement>;
  language: string;
  dir: 'ltr' | 'rtl';
  panelStyle: CSSProperties;
  motion: { enabled: boolean; reduced: boolean; paused: boolean; toggle: () => void };
  group: MenuGroup;
  setGroup: (group: MenuGroup) => void;
  category: string | null;
  setCategory: (category: string | null) => void;
  filter: 'all' | 'specials' | 'saved';
  setFilter: (filter: 'all' | 'specials' | 'saved') => void;
  available: MenuItem[];
  categoryGroups: Map<string, MenuGroup>;
  groupCategories: Category[];
  filteredCount: number;
  onReset: () => void;
}) {
  const { t, label } = useMenuLanguage();
  const visibleGroups = MENU_GROUPS.filter(
    g => g.id === 'all' || available.some(item => categoryGroups.get(item.categoryId) === g.id),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="guest-filter-panel guest-compact-filters"
        onOpenAutoFocus={event => {
          event.preventDefault();
          filterTitleRef.current?.focus({ preventScroll: true });
        }}
        lang={language}
        dir={dir}
        closeLabel={t('Close')}
        overlayClassName={'guest-glass-overlay ' + (!motion.enabled ? 'is-still' : '')}
        style={panelStyle}
        data-motion={motion.enabled ? 'on' : 'off'}
      >
        <div className="guest-filter-heading">
          <DialogTitle ref={filterTitleRef} tabIndex={-1}>
            {t('Filters')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t('Choose a menu type, category or saved items.')}
          </DialogDescription>
        </div>

        <div className="guest-filter-scroll space-y-4" role="region" aria-label={t('Filter options')} tabIndex={0}>
          <div className="space-y-2">
            <span className="block text-xs font-bold text-foreground/75">{t('Show')}</span>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[#F6F5FC] border border-[#E5E2F2]">
              {(
                [
                  ['all', t('All menu items')],
                  ['specials', t("Today's specials")],
                  ['saved', t('Saved')],
                ] as const
              ).map(([val, title]) => {
                const active = filter === val;
                return (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(val)}
                    className={`min-h-11 px-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-[#17132E] hover:bg-white'
                    }`}
                  >
                    {title}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-bold text-foreground/75">{t('Menu type')}</span>
            <div className="flex flex-wrap gap-2">
              {visibleGroups.map(g => {
                const active = group === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setGroup(g.id as MenuGroup);
                      setCategory(null);
                    }}
                    className={`min-h-11 px-3.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                        : 'bg-white text-[#17132E] border-[#E5E2F2] hover:bg-[#EFEAFF]'
                    }`}
                  >
                    {active && <Check size={13} />}
                    <span>{t(g.id === 'all' ? 'Everything' : g.label)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {groupCategories.length > 0 && (
            <div className="space-y-2">
              <span className="block text-xs font-bold text-foreground/75">{t('Category')}</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={!category}
                  onClick={() => setCategory(null)}
                  className={`min-h-11 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    !category
                      ? 'bg-[#EFEAFF] text-[#4B1FE0] border-[#6236FF]'
                      : 'bg-white text-[#17132E] border-[#E5E2F2]'
                  }`}
                >
                  {t('All categories')}
                </button>
                {groupCategories.map(c => {
                  const active = category === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategory(c.id)}
                      className={`min-h-11 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EFEAFF] text-[#4B1FE0] border-[#6236FF]'
                          : 'bg-white text-[#17132E] border-[#E5E2F2]'
                      }`}
                    >
                      {language === 'ar' && c.titleAr?.trim() ? c.titleAr : label(c.title)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="button"
            className="guest-panel-motion cursor-pointer"
            onClick={motion.toggle}
            disabled={motion.reduced}
            aria-label={t(
              motion.reduced
                ? 'Motion reduced by your device settings'
                : motion.paused
                  ? 'Resume animations'
                  : 'Pause animations',
            )}
          >
            {motion.enabled ? <Pause size={15} /> : <Play size={15} />}{' '}
            {t(motion.enabled ? 'Animations on' : 'Animations off')}
          </button>
        </div>

        <div className="guest-panel-actions">
          <button type="button" onClick={onReset} className="cursor-pointer">
            {t('Reset')}
          </button>
          <button type="button" onClick={() => onOpenChange(false)} className="cursor-pointer">
            {t(filteredCount === 1 ? 'Show {count} item' : 'Show {count} items', { count: filteredCount })}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
