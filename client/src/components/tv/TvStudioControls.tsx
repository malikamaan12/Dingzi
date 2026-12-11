import { useState, type Dispatch, type SetStateAction } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BellRing,
  Check,
  Columns3,
  Film,
  Flame,
  Grid2x2,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  LayoutPanelLeft,
  ListOrdered,
  Megaphone,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { TvBroadcastComposerPanel } from '@/components/tv/TvQuickBroadcastDialog';
import { uploadMedia } from '@/lib/managerMenu';
import { useToast } from '@/hooks/use-toast';
import type {
  ResolvedTvDisplayConfig,
  TvAnimationStyle,
  TvComboOffer,
  TvDensityMode,
  TvDisplayMode,
  TvLanguageMode,
  TvLiveAnnouncement,
  TvOrientationMode,
  TvPlaylistSlide,
  TvPlaylistSlideKind,
  TvTheme,
  TvVisualTemplate,
} from '@shared/menuShowcase';
import type { Category, MenuItem } from '@shared/schema';

const DISPLAY_MODE_CARDS: ReadonlyArray<{
  id: TvDisplayMode;
  label: string;
  desc: string;
  icon: typeof LayoutGrid;
}> = [
  {
    id: 'n_per_screen',
    label: 'N Items per Screen',
    desc: 'Show 2, 3, 4, 5, 6, or 8 featured dishes per slide with auto-rotation',
    icon: Grid2x2,
  },
  {
    id: 'by_category',
    label: 'Screen by Category',
    desc: 'Dedicated screen per category (Burgers, Coffee, Desserts, etc.)',
    icon: Columns3,
  },
  {
    id: 'full_menu',
    label: 'Full Menu (Single Screen)',
    desc: 'Complete chalkboard menu with hero dish strip & multi-column sections',
    icon: LayoutGrid,
  },
  {
    id: 'combo_spotlight',
    label: "Combos & Today's Special",
    desc: 'High-impact combo meal deals rotated with your chef special',
    icon: Tag,
  },
  {
    id: 'promo_media',
    label: 'Promo Video / Cover',
    desc: 'Full-bleed promotional video or hero cover banner with offer badge',
    icon: Film,
  },
  {
    id: 'custom_playlist',
    label: 'Custom Slide Builder',
    desc: 'Mix menu grids, categories, combos, promo videos, and custom messages',
    icon: Layers,
  },
];

const VISUAL_TEMPLATE_CARDS: ReadonlyArray<{
  id: TvVisualTemplate;
  label: string;
  desc: string;
  icon: typeof LayoutGrid;
}> = [
  {
    id: 'split_hero_grid',
    label: 'Split Brand Sidebar + Grid',
    desc: 'Bold brand color left feature rail + dark dish grid with S/L variant prices',
    icon: LayoutPanelLeft,
  },
  {
    id: 'vertical_strips',
    label: 'Vertical Showcase Strips',
    desc: 'Alternating high-contrast color & cream vertical strips (2 to 5 dishes)',
    icon: Columns3,
  },
  {
    id: 'numbered_qsr_cards',
    label: 'Numbered QSR Meal Cards',
    desc: 'Left signature highlight + numbered 1–6 meal cards with bold price badges',
    icon: ListOrdered,
  },
  {
    id: 'photo_showcase_grid',
    label: 'Full-Bleed Photo Grid',
    desc: 'Edge-to-edge appetizing dish tiles with floating price pills',
    icon: ImageIcon,
  },
  {
    id: 'chalkboard_full',
    label: 'Chalkboard All-Items Board',
    desc: 'Top hero photo strip + 3–4 accent ribbon category columns on one screen',
    icon: LayoutGrid,
  },
  {
    id: 'category_boards',
    label: 'Classic Category Columns',
    desc: 'Clean structured café cards with bounded thumbnails & descriptions',
    icon: Layers,
  },
];

const ANIMATION_OPTIONS: ReadonlyArray<{ id: TvAnimationStyle; label: string }> = [
  { id: 'stagger_cards', label: 'Staggered Cards' },
  { id: 'zoom_ken_burns', label: 'Ken Burns Zoom' },
  { id: 'slide', label: 'Smooth Slide' },
  { id: 'fade', label: 'Crossfade' },
  { id: 'none', label: 'Static (Off)' },
];

const SLIDE_KIND_LABELS: Record<TvPlaylistSlideKind, string> = {
  featured_grid: 'Featured N-Item Grid',
  category: 'Single Category Board',
  full_menu: 'Full Menu Chalkboard',
  combos: 'Combo Offers Deck',
  today_special: "Today's Special Spotlight",
  promo_media: 'Promo Video / Cover Takeover',
  custom_message: 'Custom Message / Announcement',
};

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function TvStudioControls({
  tvCfg,
  setTvCfg,
  categories,
  items,
  currency,
  uploadingKey,
  onUploadTvBg,
  onPreviewLiveAnnouncement,
}: {
  tvCfg: ResolvedTvDisplayConfig;
  setTvCfg: Dispatch<SetStateAction<ResolvedTvDisplayConfig>>;
  categories: Category[];
  items: MenuItem[];
  currency: string;
  uploadingKey: string | null;
  onUploadTvBg: (file: File | undefined) => void;
  onPreviewLiveAnnouncement?: (announcement: TvLiveAnnouncement | null) => void;
}) {
  const { toast } = useToast();
  const [localUploading, setLocalUploading] = useState<string | null>(null);
  const [newSlideKind, setNewSlideKind] = useState<TvPlaylistSlideKind>('featured_grid');

  const availableItems = items.filter(i => i.isAvailable);
  const photoItems = availableItems.filter(i => Boolean(i.imageUrl));

  async function uploadPromoAsset(file: File | undefined, kind: 'image' | 'video') {
    if (!file) return;
    setLocalUploading(`promo-${kind}`);
    try {
      const url = await uploadMedia(file, 'cover');
      setTvCfg(prev => ({
        ...prev,
        promo: {
          ...prev.promo,
          useVenueCover: false,
          ...(kind === 'video' ? { videoUrl: url } : { imageUrl: url }),
        },
      }));
      toast({
        title: kind === 'video' ? 'Promotional video uploaded' : 'Promotional image uploaded',
        description: 'Click Save Studio Settings to publish to connected TVs.',
      });
    } catch (e) {
      toast({ title: 'Upload failed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setLocalUploading(null);
    }
  }

  async function uploadComboPhoto(comboId: string, file: File | undefined) {
    if (!file) return;
    setLocalUploading(`combo-${comboId}`);
    try {
      const url = await uploadMedia(file, 'menu_item');
      setTvCfg(prev => ({
        ...prev,
        combos: prev.combos.map(c => (c.id === comboId ? { ...c, imageUrl: url } : c)),
      }));
      toast({ title: 'Combo photo uploaded' });
    } catch (e) {
      toast({ title: 'Upload failed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setLocalUploading(null);
    }
  }

  function addCombo() {
    const sampleItem = photoItems[tvCfg.combos.length % Math.max(1, photoItems.length)];
    const nextCombo: TvComboOffer = {
      id: makeId('combo'),
      title: `Signature Combo ${tvCfg.combos.length + 1}`,
      titleAr: '',
      itemsSummary: 'Main + Crispy Side + Cold Drink',
      price: `29 ${currency}`,
      compareAtPrice: `38 ${currency}`,
      badge: 'SAVE 25%',
      imageUrl: sampleItem?.imageUrl || '',
    };
    setTvCfg(prev => ({ ...prev, combos: [...prev.combos, nextCombo] }));
  }

  function updateCombo(id: string, patch: Partial<TvComboOffer>) {
    setTvCfg(prev => ({
      ...prev,
      combos: prev.combos.map(c => (c.id === id ? { ...c, ...patch } : c)),
    }));
  }

  function removeCombo(id: string) {
    setTvCfg(prev => ({
      ...prev,
      combos: prev.combos.filter(c => c.id !== id),
    }));
  }

  function addCustomSlide(kind: TvPlaylistSlideKind) {
    const firstCat = categories[0];
    const slide: TvPlaylistSlide = {
      id: makeId('slide'),
      kind,
      title:
        kind === 'category'
          ? firstCat?.title || 'Category'
          : kind === 'custom_message'
            ? 'Chef Announcement'
            : SLIDE_KIND_LABELS[kind],
      categoryId: kind === 'category' ? firstCat?.id : undefined,
      itemCount: kind === 'featured_grid' ? tvCfg.itemsPerScreen || 5 : undefined,
      template: kind === 'featured_grid' || kind === 'category' ? tvCfg.visualTemplate : undefined,
      durationSecs: Math.max(6, tvCfg.autoRotateSecs || 12),
      message: kind === 'custom_message' ? 'Fresh batch coming out now — ask at the counter!' : undefined,
      messageAr: kind === 'custom_message' ? 'وجبات طازجة الآن — اطلب من الكاونتر' : undefined,
    };
    setTvCfg(prev => ({
      ...prev,
      displayMode: 'custom_playlist',
      customSlides: [...prev.customSlides, slide],
    }));
  }

  function updateSlide(id: string, patch: Partial<TvPlaylistSlide>) {
    setTvCfg(prev => ({
      ...prev,
      customSlides: prev.customSlides.map(s => (s.id === id ? { ...s, ...patch } : s)),
    }));
  }

  function moveSlide(index: number, delta: -1 | 1) {
    setTvCfg(prev => {
      const next = [...prev.customSlides];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, customSlides: next };
    });
  }

  function removeSlide(id: string) {
    setTvCfg(prev => ({
      ...prev,
      customSlides: prev.customSlides.filter(s => s.id !== id),
    }));
  }

  const showItemsPerScreen =
    tvCfg.displayMode === 'n_per_screen' || tvCfg.displayMode === 'by_category';

  return (
    <div className="space-y-5">
      {/* 1. COMMERCIAL TV DISPLAY MODE + ITEMS PER SCREEN + VISUAL TEMPLATE + ANIMATION */}
      <section className="manager-panel p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#6236FF]" />
              <span>1. Display Mode, Visual Layout &amp; Animations</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Pick a 1-click commercial signage preset below, or fine-tune items per screen, visual template, and motion.
            </p>
          </div>
        </div>

        {/* 1-Click Commercial TV Quick-Start Presets */}
        <div className="space-y-2">
          <Label className="text-xs uppercase tracking-wider text-muted-foreground">
            1-Click Commercial TV Presets
          </Label>
          <div className="flex flex-wrap gap-2">
            {(
              [
                {
                  id: 'qsr_5_strips',
                  label: '5-Strip QSR Showcase',
                  patch: {
                    displayMode: 'n_per_screen' as TvDisplayMode,
                    visualTemplate: 'vertical_strips' as TvVisualTemplate,
                    itemsPerScreen: 5,
                    animationStyle: 'stagger_cards' as TvAnimationStyle,
                    theme: 'warm_espresso' as TvTheme,
                  },
                },
                {
                  id: 'split_sidebar_grid',
                  label: 'Split Brand Rail + 6 Photo Grid',
                  patch: {
                    displayMode: 'n_per_screen' as TvDisplayMode,
                    visualTemplate: 'split_hero_grid' as TvVisualTemplate,
                    itemsPerScreen: 7,
                    animationStyle: 'stagger_cards' as TvAnimationStyle,
                    theme: 'midnight_slate' as TvTheme,
                  },
                },
                {
                  id: 'numbered_qsr',
                  label: 'Numbered 1–6 Meal Cards',
                  patch: {
                    displayMode: 'n_per_screen' as TvDisplayMode,
                    visualTemplate: 'numbered_qsr_cards' as TvVisualTemplate,
                    itemsPerScreen: 7,
                    animationStyle: 'slide' as TvAnimationStyle,
                    theme: 'editorial_light' as TvTheme,
                  },
                },
                {
                  id: 'full_chalkboard',
                  label: 'Full Single-Screen Chalkboard',
                  patch: {
                    displayMode: 'full_menu' as TvDisplayMode,
                    visualTemplate: 'chalkboard_full' as TvVisualTemplate,
                    animationStyle: 'fade' as TvAnimationStyle,
                    theme: 'midnight_slate' as TvTheme,
                  },
                },
                {
                  id: 'portrait_totem',
                  label: '9:16 Vertical Lobby Totem',
                  patch: {
                    orientation: 'portrait_9_16' as TvOrientationMode,
                    displayMode: 'n_per_screen' as TvDisplayMode,
                    visualTemplate: 'photo_showcase_grid' as TvVisualTemplate,
                    itemsPerScreen: 4,
                    animationStyle: 'zoom_ken_burns' as TvAnimationStyle,
                    theme: 'brand_signature' as TvTheme,
                  },
                },
                {
                  id: 'combo_promo',
                  label: 'Combos & Today Special Loop',
                  patch: {
                    displayMode: 'combo_spotlight' as TvDisplayMode,
                    animationStyle: 'zoom_ken_burns' as TvAnimationStyle,
                    theme: 'midnight_slate' as TvTheme,
                  },
                },
              ] as const
            ).map(preset => (
              <button
                key={preset.id}
                type="button"
                data-testid={`button-tv-preset-${preset.id}`}
                onClick={() =>
                  setTvCfg(prev => ({
                    ...prev,
                    ...preset.patch,
                    animateTransitions: preset.patch.animationStyle !== 'none',
                  }))
                }
                className="min-h-10 px-3.5 rounded-xl border border-[#6236FF]/30 bg-[#EFEAFF]/70 hover:bg-[#6236FF] hover:text-white text-[#4B1FE0] dark:bg-[#241E42] dark:text-[#C8FF42] dark:hover:bg-[#6236FF] dark:hover:text-white text-xs font-bold cursor-pointer transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Display Mode Cards */}
        <div className="space-y-2">
          <Label className="text-xs uppercase tracking-wider text-muted-foreground">Display Strategy</Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {DISPLAY_MODE_CARDS.map(card => {
              const Icon = card.icon;
              const active = tvCfg.displayMode === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  data-testid={`button-tv-mode-${card.id}`}
                  onClick={() => setTvCfg(prev => ({ ...prev, displayMode: card.id }))}
                  className={`p-3.5 rounded-2xl border text-start cursor-pointer transition-all space-y-1 ${
                    active
                      ? 'border-[#6236FF] bg-[#EFEAFF] dark:bg-[#241E42] ring-2 ring-[#6236FF]/25'
                      : 'border-border bg-card hover:bg-muted/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-bold text-sm">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#6236FF] dark:text-[#C8FF42]' : 'text-muted-foreground'}`} />
                      <span>{card.label}</span>
                    </span>
                    {active && <Check className="w-4 h-4 text-[#6236FF] dark:text-[#C8FF42] shrink-0" />}
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{card.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick Items-Per-Screen Pills (2, 3, 4, 5, 6, 8, 10) */}
        {showItemsPerScreen && (
          <div className="rounded-2xl border bg-[#F6F5FC] dark:bg-muted/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <strong className="text-sm block">Items Shown Per Screen</strong>
              <span className="text-xs text-muted-foreground">
                Pick exact item count per TV slide (e.g. 5 vertical strips, 4 or 6 meal cards, or 8 photo grid items).
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[2, 3, 4, 5, 6, 8, 10].map(count => (
                <button
                  key={count}
                  type="button"
                  data-testid={`button-tv-count-${count}`}
                  onClick={() => setTvCfg(prev => ({ ...prev, itemsPerScreen: count }))}
                  className={`min-h-10 min-w-10 px-3 rounded-xl font-mono text-xs font-extrabold border cursor-pointer transition-colors ${
                    tvCfg.itemsPerScreen === count
                      ? 'bg-[#6236FF] text-white border-[#6236FF]'
                      : 'bg-background border-border hover:bg-muted'
                  }`}
                >
                  {count}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 6 Commercial Visual Placement Templates */}
        <div className="space-y-2">
          <Label className="text-xs uppercase tracking-wider text-muted-foreground">
            Commercial Visual Placement Template
          </Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {VISUAL_TEMPLATE_CARDS.map(tpl => {
              const Icon = tpl.icon;
              const active = tvCfg.visualTemplate === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`button-tv-template-${tpl.id}`}
                  onClick={() =>
                    setTvCfg(prev => ({
                      ...prev,
                      visualTemplate: tpl.id,
                      // Smart item-count nudge when selecting Vertical Strips if currently too high
                      itemsPerScreen:
                        tpl.id === 'vertical_strips' && prev.itemsPerScreen > 5
                          ? 5
                          : tpl.id === 'numbered_qsr_cards' && prev.itemsPerScreen < 4
                            ? 6
                            : prev.itemsPerScreen,
                    }))
                  }
                  className={`p-3.5 rounded-2xl border text-start cursor-pointer transition-all space-y-1 ${
                    active
                      ? 'border-[#6236FF] bg-[#EFEAFF] dark:bg-[#241E42] ring-2 ring-[#6236FF]/25'
                      : 'border-border bg-card hover:bg-muted/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-bold text-sm">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#6236FF] dark:text-[#C8FF42]' : 'text-muted-foreground'}`} />
                      <span>{tpl.label}</span>
                    </span>
                    {active && <Check className="w-4 h-4 text-[#6236FF] dark:text-[#C8FF42] shrink-0" />}
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{tpl.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Animation Style Selector */}
        <div className="space-y-2">
          <Label className="text-xs uppercase tracking-wider text-muted-foreground">
            Slide Transition &amp; Motion Style
          </Label>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {ANIMATION_OPTIONS.map(opt => (
              <button
                key={opt.id}
                type="button"
                data-testid={`button-tv-anim-${opt.id}`}
                onClick={() =>
                  setTvCfg(prev => ({
                    ...prev,
                    animationStyle: opt.id,
                    animateTransitions: opt.id !== 'none',
                  }))
                }
                className={`min-h-11 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                  tvCfg.animationStyle === opt.id
                    ? 'bg-[#6236FF] text-white border-[#6236FF]'
                    : 'bg-card border-border hover:bg-muted/50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 2. CUSTOM SLIDE PLAYLIST BUILDER */}
      <section className="manager-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#6236FF]" />
              <span>2. Custom TV Slide Playlist Builder</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Build an exact loop for your TV wall — combine specific categories, 5-strip showcases, combo deals, promo videos, and custom announcements.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={newSlideKind}
              onChange={e => setNewSlideKind(e.target.value as TvPlaylistSlideKind)}
              aria-label="New slide type"
              className="manager-select h-11 text-xs font-semibold"
            >
              {(Object.keys(SLIDE_KIND_LABELS) as TvPlaylistSlideKind[]).map(k => (
                <option key={k} value={k}>
                  {SLIDE_KIND_LABELS[k]}
                </option>
              ))}
            </select>
            <Button
              type="button"
              onClick={() => addCustomSlide(newSlideKind)}
              data-testid="button-tv-add-slide"
              className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Add Slide</span>
            </Button>
          </div>
        </div>

        {tvCfg.customSlides.length === 0 ? (
          <div className="rounded-2xl border border-dashed p-5 text-center text-xs text-muted-foreground space-y-2">
            <p>
              No custom playlist slides yet. Add a slide above to build a custom TV loop, or keep using automatic rotation from Display Strategy.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <Button type="button" size="sm" variant="outline" onClick={() => addCustomSlide('featured_grid')} className="min-h-9 rounded-xl cursor-pointer">
                + Featured Items Slide
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => addCustomSlide('combos')} className="min-h-9 rounded-xl cursor-pointer">
                + Combo Deals Slide
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => addCustomSlide('promo_media')} className="min-h-9 rounded-xl cursor-pointer">
                + Promo Video / Cover
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {tvCfg.displayMode !== 'custom_playlist' && (
              <div className="rounded-xl bg-[#EFEAFF] dark:bg-[#241E42] border border-[#6236FF]/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#4B1FE0] dark:text-[#C8FF42]">
                  Your custom playlist has {tvCfg.customSlides.length} slide(s). Switch Display Strategy to Custom Slide Builder to play them live.
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setTvCfg(prev => ({ ...prev, displayMode: 'custom_playlist' }))}
                  className="min-h-9 rounded-lg bg-[#6236FF] text-white cursor-pointer"
                >
                  Activate Custom Playlist
                </Button>
              </div>
            )}

            {tvCfg.customSlides.map((slide, idx) => (
              <div
                key={slide.id}
                className="rounded-2xl border bg-card p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-7 w-7 rounded-lg bg-[#17132E] text-[#C8FF42] font-mono font-bold text-xs grid place-items-center">
                      {idx + 1}
                    </span>
                    <strong className="text-sm">{SLIDE_KIND_LABELS[slide.kind]}</strong>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      disabled={idx === 0}
                      onClick={() => moveSlide(idx, -1)}
                      aria-label="Move slide up"
                      className="h-9 w-9 rounded-lg cursor-pointer"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      disabled={idx === tvCfg.customSlides.length - 1}
                      onClick={() => moveSlide(idx, 1)}
                      aria-label="Move slide down"
                      className="h-9 w-9 rounded-lg cursor-pointer"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => removeSlide(slide.id)}
                      aria-label="Delete slide"
                      className="h-9 w-9 rounded-lg text-destructive cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <Label className="text-xs">Slide Heading</Label>
                    <Input
                      value={slide.title || ''}
                      onChange={e => updateSlide(slide.id, { title: e.target.value })}
                      placeholder="Optional slide title"
                      className="h-10 mt-1"
                    />
                  </div>

                  {slide.kind === 'category' && (
                    <div>
                      <Label className="text-xs">Category</Label>
                      <select
                        value={slide.categoryId || ''}
                        onChange={e => updateSlide(slide.id, { categoryId: e.target.value })}
                        className="manager-select w-full h-10 mt-1 text-xs"
                      >
                        {categories.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {(slide.kind === 'featured_grid' || slide.kind === 'category') && (
                    <>
                      <div>
                        <Label className="text-xs">Visual Template</Label>
                        <select
                          value={slide.template || tvCfg.visualTemplate}
                          onChange={e => updateSlide(slide.id, { template: e.target.value as TvVisualTemplate })}
                          className="manager-select w-full h-10 mt-1 text-xs"
                        >
                          {VISUAL_TEMPLATE_CARDS.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <Label className="text-xs">Items on Slide</Label>
                        <Input
                          type="number"
                          min={2}
                          max={16}
                          value={slide.itemCount ?? 5}
                          onChange={e =>
                            updateSlide(slide.id, {
                              itemCount: Math.max(2, Math.min(16, Number(e.target.value) || 5)),
                            })
                          }
                          className="h-10 mt-1 font-mono"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <Label className="text-xs">Duration (seconds)</Label>
                    <Input
                      type="number"
                      min={4}
                      max={120}
                      value={slide.durationSecs ?? 12}
                      onChange={e =>
                        updateSlide(slide.id, {
                          durationSecs: Math.max(4, Math.min(120, Number(e.target.value) || 12)),
                        })
                      }
                      className="h-10 mt-1 font-mono"
                    />
                  </div>
                </div>

                {slide.kind === 'custom_message' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <Label className="text-xs">Custom Slide Message (EN)</Label>
                      <Input
                        value={slide.message || ''}
                        onChange={e => updateSlide(slide.id, { message: e.target.value })}
                        placeholder="e.g. Weekend Brunch served 8 AM – 2 PM"
                        className="h-10 mt-1"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Custom Slide Message (AR)</Label>
                      <Input
                        dir="rtl"
                        value={slide.messageAr || ''}
                        onChange={e => updateSlide(slide.id, { messageAr: e.target.value })}
                        placeholder="فطور نهاية الأسبوع من 8 صباحاً حتى 2 ظهراً"
                        className="h-10 mt-1"
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. COMBO OFFERS, TODAY'S SPECIAL & PROMOTIONAL VIDEO / COVER SLIDE */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Combo Offers & Today's Special */}
        <section className="manager-panel p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Tag className="w-5 h-5 text-[#6236FF]" />
                <span>3. Combo Offers &amp; Today&apos;s Special</span>
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Design dedicated combo cards and choose your signature Today&apos;s Special dish for TV spotlights.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={addCombo}
              data-testid="button-tv-add-combo"
              className="min-h-10 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add Combo</span>
            </Button>
          </div>

          {/* Today's Special Picker */}
          <div className="rounded-2xl border bg-[#F6F5FC] dark:bg-muted/25 p-3.5 space-y-1.5">
            <Label htmlFor="tv-special-item" className="text-xs flex items-center gap-1.5 font-bold">
              <Flame className="w-3.5 h-3.5 text-[#6236FF]" />
              <span>Pinned Today&apos;s Special Dish on TV</span>
            </Label>
            <select
              id="tv-special-item"
              value={tvCfg.featuredSpecialItemId}
              onChange={e => setTvCfg(prev => ({ ...prev, featuredSpecialItemId: e.target.value }))}
              className="manager-select w-full h-10 text-xs"
            >
              <option value="">Auto-detect from Today&apos;s Special items in Menu</option>
              {availableItems.map(item => (
                <option key={item.id} value={item.id}>
                  {item.name} ({Number(item.price).toFixed(2)} {currency})
                </option>
              ))}
            </select>
          </div>

          {tvCfg.combos.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-5 text-center text-xs text-muted-foreground">
              No custom combo deals yet. Tap <strong>Add Combo</strong> to showcase meal bundles with crossed-out savings prices on your TV board.
            </div>
          ) : (
            <div className="space-y-3 max-h-[460px] overflow-y-auto pe-1">
              {tvCfg.combos.map((combo, idx) => (
                <div key={combo.id} className="rounded-2xl border bg-card p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#6236FF]">
                      Combo #{idx + 1}
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => removeCombo(combo.id)}
                      aria-label={`Remove combo ${idx + 1}`}
                      className="h-8 w-8 text-destructive cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Input
                      value={combo.title}
                      onChange={e => updateCombo(combo.id, { title: e.target.value })}
                      placeholder="Combo Title (e.g. Duo Burger Meal)"
                      className="h-10 text-xs"
                    />
                    <Input
                      dir="rtl"
                      value={combo.titleAr || ''}
                      onChange={e => updateCombo(combo.id, { titleAr: e.target.value })}
                      placeholder="اسم العرض بالعربية"
                      className="h-10 text-xs"
                    />
                  </div>

                  <Input
                    value={combo.itemsSummary || ''}
                    onChange={e => updateCombo(combo.id, { itemsSummary: e.target.value })}
                    placeholder="Includes: 2 Burgers + Large Fries + 2 Drinks"
                    className="h-10 text-xs"
                  />

                  <div className="grid grid-cols-3 gap-2">
                    <Input
                      value={combo.price}
                      onChange={e => updateCombo(combo.id, { price: e.target.value })}
                      placeholder={`29 ${currency}`}
                      className="h-10 text-xs font-mono font-bold"
                    />
                    <Input
                      value={combo.compareAtPrice || ''}
                      onChange={e => updateCombo(combo.id, { compareAtPrice: e.target.value })}
                      placeholder={`Was 38 ${currency}`}
                      className="h-10 text-xs font-mono"
                    />
                    <Input
                      value={combo.badge || ''}
                      onChange={e => updateCombo(combo.id, { badge: e.target.value })}
                      placeholder="SAVE 25%"
                      className="h-10 text-xs font-bold uppercase"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {combo.imageUrl && (
                      <img
                        src={combo.imageUrl}
                        alt={combo.title}
                        className="w-12 h-12 rounded-xl object-cover border shrink-0"
                      />
                    )}
                    <label className="manager-upload min-h-10 text-xs">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{localUploading === `combo-${combo.id}` ? 'Uploading…' : 'Upload Photo'}</span>
                      <input
                        type="file"
                        className="sr-only"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={e => uploadComboPhoto(combo.id, e.target.files?.[0])}
                      />
                    </label>
                    {photoItems.length > 0 && (
                      <select
                        value=""
                        onChange={e => {
                          if (e.target.value) updateCombo(combo.id, { imageUrl: e.target.value });
                        }}
                        aria-label="Pick menu dish photo"
                        className="manager-select h-10 text-xs flex-1 min-w-[140px]"
                      >
                        <option value="">Or pick menu dish photo…</option>
                        {photoItems.map(pi => (
                          <option key={pi.id} value={pi.imageUrl || ''}>
                            {pi.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Promotional Video / Cover Image Slide Studio */}
        <section className="manager-panel p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Film className="w-5 h-5 text-[#6236FF]" />
              <span>4. Promo Video &amp; Cover Banner Slide</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Play a muted looping MP4 video or full-bleed cover image with your offer headline and QR code on TV screens.
            </p>
          </div>

          <label className="flex items-center justify-between gap-3 rounded-2xl border p-3.5 cursor-pointer">
            <div>
              <strong className="text-sm block">Use Venue Cover Image / Video Automatically</strong>
              <span className="text-xs text-muted-foreground">
                Turn off to upload a separate TV-only promo video or widescreen banner below.
              </span>
            </div>
            <Switch
              checked={tvCfg.promo.useVenueCover}
              onCheckedChange={checked =>
                setTvCfg(prev => ({ ...prev, promo: { ...prev.promo, useVenueCover: checked } }))
              }
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Promo Badge</Label>
              <Input
                value={tvCfg.promo.badge}
                onChange={e => setTvCfg(prev => ({ ...prev, promo: { ...prev.promo, badge: e.target.value } }))}
                placeholder="LIMITED OFFER / WEEKEND SPECIAL"
                className="h-10 mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Price / Discount Stamp</Label>
              <Input
                value={tvCfg.promo.priceLabel}
                onChange={e => setTvCfg(prev => ({ ...prev, promo: { ...prev.promo, priceLabel: e.target.value } }))}
                placeholder="e.g. UP TO 50% OFF or 24 QAR"
                className="h-10 mt-1 font-mono font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Headline (English)</Label>
              <Input
                value={tvCfg.promo.headline}
                onChange={e => setTvCfg(prev => ({ ...prev, promo: { ...prev.promo, headline: e.target.value } }))}
                placeholder="Freshly Crafted Specials"
                className="h-10 mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Headline (Arabic)</Label>
              <Input
                dir="rtl"
                value={tvCfg.promo.headlineAr}
                onChange={e => setTvCfg(prev => ({ ...prev, promo: { ...prev.promo, headlineAr: e.target.value } }))}
                placeholder="عروض اليوم الطازجة"
                className="h-10 mt-1"
              />
            </div>
          </div>

          <div>
            <Label className="text-xs">Subheadline / Promo Note</Label>
            <Input
              value={tvCfg.promo.subheadline}
              onChange={e => setTvCfg(prev => ({ ...prev, promo: { ...prev.promo, subheadline: e.target.value } }))}
              placeholder="Order at the counter or scan the QR code to skip the line"
              className="h-10 mt-1"
            />
          </div>

          <div className="space-y-2.5 pt-2 border-t">
            {tvCfg.promo.videoUrl && (
              <video
                src={tvCfg.promo.videoUrl}
                poster={tvCfg.promo.imageUrl || undefined}
                controls
                muted
                className="rounded-2xl w-full max-h-36 object-cover border"
              />
            )}
            {!tvCfg.promo.videoUrl && tvCfg.promo.imageUrl && (
              <img
                src={tvCfg.promo.imageUrl}
                alt="TV promo cover"
                className="rounded-2xl w-full max-h-36 object-cover border"
              />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label className="manager-upload min-h-11">
                <Upload className="w-4 h-4" />
                <span>{localUploading === 'promo-video' ? 'Uploading…' : 'Upload Promo Video (MP4)'}</span>
                <input
                  type="file"
                  className="sr-only"
                  accept="video/mp4"
                  onChange={e => uploadPromoAsset(e.target.files?.[0], 'video')}
                />
              </label>
              <label className="manager-upload min-h-11">
                <Upload className="w-4 h-4" />
                <span>{localUploading === 'promo-image' ? 'Uploading…' : 'Upload Promo Image'}</span>
                <input
                  type="file"
                  className="sr-only"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={e => uploadPromoAsset(e.target.files?.[0], 'image')}
                />
              </label>
              {(tvCfg.promo.videoUrl || tvCfg.promo.imageUrl) && (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 cursor-pointer"
                  onClick={() =>
                    setTvCfg(prev => ({
                      ...prev,
                      promo: { ...prev.promo, videoUrl: '', imageUrl: '', useVenueCover: true },
                    }))
                  }
                >
                  Reset Media
                </Button>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 4. LIVE COUNTER CALL & CUSTOM TV BROADCAST SYSTEM */}
      <section className="manager-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-[#6236FF]" />
              <span>5. Live Counter Call &amp; Custom TV Broadcast</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Push an instant order callout (like &ldquo;Order A-014 Ready at Pickup Counter&rdquo;) or custom message onto every connected branch TV. Pagers buzzed from Staff Console also trigger TV callouts automatically.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs font-semibold cursor-pointer">
            <span className="flex items-center gap-1.5">
              <BellRing className="w-4 h-4 text-[#6236FF]" />
              <span>Auto-Show Pager Calls &amp; Ready Bar</span>
            </span>
            <Switch
              checked={tvCfg.showCounterCalls}
              onCheckedChange={checked => setTvCfg(prev => ({ ...prev, showCounterCalls: checked }))}
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs font-semibold cursor-pointer">
            <span>Chime Sound on TV Callout</span>
            <Switch
              checked={tvCfg.counterCallSound}
              onCheckedChange={checked => setTvCfg(prev => ({ ...prev, counterCallSound: checked }))}
            />
          </label>
          <div>
            <Input
              value={tvCfg.counterCallLabel}
              onChange={e => setTvCfg(prev => ({ ...prev, counterCallLabel: e.target.value }))}
              placeholder="Default Counter Label (e.g. Pickup Counter)"
              aria-label="Default counter label"
              className="h-full min-h-11 text-xs"
            />
          </div>
        </div>

        <TvBroadcastComposerPanel
          defaultCounterLabel={tvCfg.counterCallLabel || 'Pickup Counter'}
          onBroadcastSuccess={ann => onPreviewLiveAnnouncement?.(ann)}
          onClearSuccess={() => onPreviewLiveAnnouncement?.(null)}
        />
      </section>

      {/* 5. SCREEN PROPORTION, THEME, DENSITY, CATEGORIES & BACKGROUND */}
      <section className="manager-panel p-5 sm:p-6 space-y-5">
        <h2 className="text-lg font-bold">6. Screen Proportions, Theme &amp; Backdrop</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <Label htmlFor="tv-orientation">Screen Proportion Mode</Label>
            <select
              id="tv-orientation"
              className="manager-select w-full h-11 mt-1"
              value={tvCfg.orientation}
              onChange={e => setTvCfg(prev => ({ ...prev, orientation: e.target.value as TvOrientationMode }))}
            >
              <option value="auto">Auto-Detect Any Screen Size</option>
              <option value="landscape_16_9">Landscape 16:9 (HD/4K TV)</option>
              <option value="portrait_9_16">Portrait 9:16 (Vertical Totem)</option>
              <option value="ultrawide_21_9">Ultrawide 21:9 / Dual Bar</option>
              <option value="square_4_3">Square / 4:3 Tablet</option>
            </select>
          </div>
          <div>
            <Label htmlFor="tv-theme">Signage Theme</Label>
            <select
              id="tv-theme"
              className="manager-select w-full h-11 mt-1"
              value={tvCfg.theme}
              onChange={e => setTvCfg(prev => ({ ...prev, theme: e.target.value as TvTheme }))}
            >
              <option value="midnight_slate">Midnight Indigo (Dark)</option>
              <option value="editorial_light">Editorial Daylight (Light)</option>
              <option value="warm_espresso">Warm Espresso Roastery</option>
              <option value="brand_signature">Venue Brand Signature</option>
            </select>
          </div>
          <div>
            <Label htmlFor="tv-density">Text &amp; Row Density</Label>
            <select
              id="tv-density"
              className="manager-select w-full h-11 mt-1"
              value={tvCfg.density}
              onChange={e => setTvCfg(prev => ({ ...prev, density: e.target.value as TvDensityMode }))}
            >
              <option value="spacious">Spacious (Large Type)</option>
              <option value="balanced">Balanced (Default)</option>
              <option value="dense">Dense (Maximum Items)</option>
            </select>
          </div>
          <div>
            <Label htmlFor="tv-lang">Display Language</Label>
            <select
              id="tv-lang"
              className="manager-select w-full h-11 mt-1"
              value={tvCfg.languageMode}
              onChange={e => setTvCfg(prev => ({ ...prev, languageMode: e.target.value as TvLanguageMode }))}
            >
              <option value="bilingual">Dual Bilingual (EN + AR)</option>
              <option value="en">English Only</option>
              <option value="ar">Arabic RTL Only</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <Label htmlFor="tv-cols">Columns Override (Category Mode)</Label>
            <select
              id="tv-cols"
              className="manager-select w-full h-11 mt-1"
              value={tvCfg.columnsOverride}
              onChange={e => setTvCfg(prev => ({ ...prev, columnsOverride: Number(e.target.value) }))}
            >
              <option value={0}>Auto (Adapts to screen width)</option>
              <option value={1}>1 Column (Vertical)</option>
              <option value={2}>2 Columns</option>
              <option value={3}>3 Columns</option>
              <option value={4}>4 Columns (Ultrawide)</option>
            </select>
          </div>
          <div>
            <Label htmlFor="tv-rotate">Auto-Rotate Slide Interval (seconds)</Label>
            <Input
              id="tv-rotate"
              type="number"
              min={0}
              max={120}
              value={tvCfg.autoRotateSecs}
              onChange={e => setTvCfg(prev => ({ ...prev, autoRotateSecs: Math.max(0, Number(e.target.value) || 0) }))}
              className="h-11 mt-1 font-mono"
            />
          </div>
          <div>
            <Label htmlFor="tv-ticker">Bottom Ticker Message (optional)</Label>
            <Input
              id="tv-ticker"
              maxLength={220}
              placeholder="e.g. Free Wi-Fi: UrbanGuest · Ask for Oat Milk"
              value={tvCfg.footerTicker}
              onChange={e => setTvCfg(prev => ({ ...prev, footerTicker: e.target.value }))}
              className="h-11 mt-1"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {(
            [
              ['showPhotos', 'Item Photos'],
              ['showDescriptions', 'Descriptions'],
              ['showQrCorner', 'Menu QR Code'],
              ['showClock', 'Live Clock'],
              ['showSpecialSpotlight', 'Special Pill'],
            ] as const
          ).map(([field, label]) => (
            <label
              key={field}
              className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs font-semibold cursor-pointer"
            >
              <span>{label}</span>
              <Switch
                checked={Boolean(tvCfg[field])}
                onCheckedChange={checked => setTvCfg(prev => ({ ...prev, [field]: checked }))}
              />
            </label>
          ))}
        </div>

        {categories.length > 0 && (
          <div className="space-y-2 pt-3 border-t">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs">Categories Shown on TV (empty = all visible categories)</Label>
              {tvCfg.selectedCategoryIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTvCfg(prev => ({ ...prev, selectedCategoryIds: [] }))}
                  className="text-xs text-[#6236FF] font-semibold cursor-pointer hover:underline"
                >
                  Show All
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {categories.map(c => {
                const selected = tvCfg.selectedCategoryIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      setTvCfg(prev => ({
                        ...prev,
                        selectedCategoryIds: selected
                          ? prev.selectedCategoryIds.filter(id => id !== c.id)
                          : [...prev.selectedCategoryIds, c.id],
                      }))
                    }
                    className={`min-h-9 px-3 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#6236FF] text-white border-[#6236FF]'
                        : 'bg-card border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {c.title}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t">
          <div className="flex flex-wrap items-center gap-3">
            {tvCfg.backgroundImageUrl && (
              <img src={tvCfg.backgroundImageUrl} alt="TV background" className="w-16 h-10 rounded-lg object-cover border" />
            )}
            <label className="manager-upload min-h-11">
              <Upload className="w-4 h-4" />
              <span>{uploadingKey === 'tvBg' ? 'Uploading…' : 'Custom TV Background Image'}</span>
              <input
                type="file"
                className="sr-only"
                accept="image/png,image/jpeg,image/webp"
                onChange={e => onUploadTvBg(e.target.files?.[0])}
              />
            </label>
            {tvCfg.backgroundImageUrl && (
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 cursor-pointer"
                onClick={() => setTvCfg(prev => ({ ...prev, backgroundImageUrl: '' }))}
              >
                Remove TV Background
              </Button>
            )}
          </div>
          {tvCfg.backgroundImageUrl && (
            <div className="w-48 space-y-1">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Image Visibility</span>
                <span className="font-mono">{Math.round(tvCfg.backgroundOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.85}
                step={0.05}
                value={tvCfg.backgroundOpacity}
                onChange={e => setTvCfg(prev => ({ ...prev, backgroundOpacity: Number(e.target.value) }))}
                className="w-full accent-[#6236FF]"
              />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
