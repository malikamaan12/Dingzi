import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Grid2x2,
  Image as ImageIcon,
  Laptop,
  LayoutGrid,
  List,
  Monitor,
  Printer,
  Rows3,
  Save,
  Smartphone,
  Sparkles,
  Tv,
  Upload,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import { ScaledViewportStage } from '@/components/menu/ScaledViewportStage';
import { LiveMenuDevicePreview } from '@/components/menu/LiveMenuDevicePreview';
import { TvMenuBoardSurface } from '@/pages/tv-menu-board';
import {
  buildPrintableMenuDocument,
  downloadPrintableMenuHtml,
  printMenuDocument,
} from '@/lib/printMenuEngine';
import { apiRequest } from '@/lib/queryClient';
import { refreshCafe, uploadMedia, useManagerMenu } from '@/lib/managerMenu';
import { useToast } from '@/hooks/use-toast';
import { useStaffLanguage } from '@/lib/staffI18n';
import { publicExperienceOrigin } from '@shared/menuIdentity';
import { resolveVenueConfig, type VenueConfig } from '@shared/venueConfig';
import {
  MENU_LAYOUT_METADATA,
  PRINT_LOGO_FRAMES,
  PRINT_LOGO_SIZES,
  PRINT_PAPER_DIMENSIONS_MM,
  PRINT_PAPER_SIZES,
  type CoverDisplayMode,
  type MenuAnimationStyle,
  type MenuLayoutStyle,
  type PrintCoverBgMode,
  type PrintLogoFrame,
  type PrintLogoSize,
  type PrintPaperSize,
  type PrintTheme,
  type ResolvedPrintMenuConfig,
  type ResolvedTvDisplayConfig,
  type TvDensityMode,
  type TvLanguageMode,
  type TvOrientationMode,
  type TvTheme,
} from '@shared/menuShowcase';

const TV_SIMULATOR_PRESETS = [
  { id: 'landscape_16_9', label: '16:9 TV', width: 1920, height: 1080, maxH: 540 },
  { id: 'portrait_9_16', label: '9:16 Totem', width: 1080, height: 1920, maxH: 560 },
  { id: 'ultrawide_21_9', label: '21:9 Bar', width: 2560, height: 1080, maxH: 440 },
  { id: 'square_4_3', label: '4:3 Tablet', width: 1024, height: 768, maxH: 520 },
  { id: 'mobile_9_16', label: 'Mobile', width: 390, height: 844, maxH: 560 },
] as const;

export default function AdminMenuStudioPage() {
  const { toast } = useToast();
  const { t } = useStaffLanguage();
  const menuQuery = useManagerMenu();
  const cafe = menuQuery.data?.restaurant || null;
  const categories = menuQuery.data?.categories || [];
  const items = menuQuery.data?.items || [];
  const variants = menuQuery.data?.variants || [];

  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [tvPreviewPreset, setTvPreviewPreset] = useState<(typeof TV_SIMULATOR_PRESETS)[number]['id']>('landscape_16_9');
  const [printPreviewDevice, setPrintPreviewDevice] = useState<'laptop' | 'mobile'>('laptop');
  const [tvWallScreens, setTvWallScreens] = useState<number>(1);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const hiddenQrRef = useRef<HTMLDivElement>(null);
  const [qrSvgHtml, setQrSvgHtml] = useState<string | null>(null);

  // Studio editable state hydrated from cafe.venueConfig
  const [menuLayoutStyle, setMenuLayoutStyle] = useState<MenuLayoutStyle>('card');
  const [allowGuestLayoutSwitch, setAllowGuestLayoutSwitch] = useState(true);
  const [menuAnimationStyle, setMenuAnimationStyle] = useState<MenuAnimationStyle>('subtle');
  const [menuBackgroundImageUrl, setMenuBackgroundImageUrl] = useState('');
  const [menuBackgroundOpacity, setMenuBackgroundOpacity] = useState(0.16);
  const [coverDisplayMode, setCoverDisplayMode] = useState<CoverDisplayMode>('hero_media');
  const [coverMediaUrl, setCoverMediaUrl] = useState('');
  const [coverMediaType, setCoverMediaType] = useState<'image' | 'video' | 'gif' | null>(null);
  const [coverPosterUrl, setCoverPosterUrl] = useState('');

  const [tvCfg, setTvCfg] = useState<ResolvedTvDisplayConfig>(() => resolveVenueConfig(null).tvDisplay);
  const [printCfg, setPrintCfg] = useState<ResolvedPrintMenuConfig>(() => resolveVenueConfig(null).printMenu);
  const [hydratedId, setHydratedId] = useState<string | null>(null);

  useEffect(() => {
    if (!cafe || hydratedId === cafe.id) return;
    const resolved = resolveVenueConfig(cafe.venueConfig);
    setMenuLayoutStyle(resolved.menuLayoutStyle);
    setAllowGuestLayoutSwitch(resolved.allowGuestLayoutSwitch);
    setMenuAnimationStyle(resolved.menuAnimationStyle);
    setMenuBackgroundImageUrl(resolved.menuBackgroundImageUrl);
    setMenuBackgroundOpacity(resolved.menuBackgroundOpacity);
    setCoverDisplayMode(resolved.coverDisplayMode);
    setCoverMediaUrl(cafe.coverMediaUrl || '');
    setCoverMediaType((cafe.coverMediaType as 'image' | 'video' | 'gif' | null) || null);
    setCoverPosterUrl(resolved.coverPosterUrl);
    setTvCfg(resolved.tvDisplay);
    setPrintCfg(resolved.printMenu);
    setHydratedId(cafe.id);
  }, [cafe, hydratedId]);

  const publicOrigin = publicExperienceOrigin(typeof window !== 'undefined' ? window.location.origin : '');
  const slugOrId = cafe?.slug || cafe?.id || '';
  const liveMenuUrl = cafe
    ? cafe.slug
      ? `${publicOrigin}/v/${cafe.slug}`
      : `${publicOrigin}/menu/${cafe.id}`
    : '';

  // Capture crisp vector QR SVG once mounted so print engine embeds true vector QR codes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const svg = hiddenQrRef.current?.querySelector('svg')?.outerHTML || null;
      if (svg) setQrSvgHtml(svg);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [liveMenuUrl]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!cafe) throw new Error('No active café selected');
      const existingRaw = (cafe.venueConfig && typeof cafe.venueConfig === 'object' ? cafe.venueConfig : {}) as VenueConfig;
      const nextVenueConfig: VenueConfig = {
        ...existingRaw,
        menuLayoutStyle,
        allowGuestLayoutSwitch,
        menuAnimationStyle,
        menuBackgroundImageUrl: menuBackgroundImageUrl || undefined,
        menuBackgroundOpacity,
        coverDisplayMode,
        coverPosterUrl: coverPosterUrl || undefined,
        tvDisplay: { ...tvCfg },
        printMenu: { ...printCfg },
      };
      const res = await apiRequest('POST', '/api/restaurant', {
        coverMediaUrl: coverMediaUrl || null,
        coverMediaType: coverMediaUrl ? coverMediaType : null,
        venueConfig: nextVenueConfig,
      });
      return res.json();
    },
    onSuccess: async () => {
      await refreshCafe('profile');
      await refreshCafe();
      toast({
        title: 'Menu Showcase, TV & Print settings saved',
        description: 'Live guest menus, TV menu boards, and print templates are now updated.',
      });
    },
    onError: (e: Error) => toast({ title: 'Could not save studio settings', description: e.message, variant: 'destructive' }),
  });

  async function handleAssetUpload(
    file: File | undefined,
    target: 'coverMedia' | 'coverPoster' | 'menuBg' | 'tvBg' | 'printCoverBg',
  ) {
    if (!file) return;
    setUploadingKey(target);
    try {
      const url = await uploadMedia(file, 'cover');
      if (target === 'coverMedia') {
        setCoverMediaUrl(url);
        setCoverMediaType(
          file.type.startsWith('video/') ? 'video' : file.type === 'image/gif' ? 'gif' : 'image',
        );
      } else if (target === 'coverPoster') {
        setCoverPosterUrl(url);
      } else if (target === 'menuBg') {
        setMenuBackgroundImageUrl(url);
      } else if (target === 'tvBg') {
        setTvCfg(prev => ({ ...prev, backgroundImageUrl: url }));
      } else if (target === 'printCoverBg') {
        setPrintCfg(prev => ({ ...prev, coverBackgroundUrl: url, coverBgMode: 'custom_image' }));
      }
      toast({ title: 'Media uploaded', description: 'Click Save Studio Settings to publish.' });
    } catch (e) {
      toast({ title: 'Upload failed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setUploadingKey(null);
    }
  }

  function copyLink(url: string) {
    navigator.clipboard?.writeText(url);
    setCopiedUrl(url);
    toast({ title: 'URL copied to clipboard' });
    window.setTimeout(() => setCopiedUrl(null), 2000);
  }

  const simulatedCafe = useMemo(() => {
    if (!cafe) return null;
    return {
      ...cafe,
      coverMediaUrl: coverMediaUrl || null,
      coverMediaType,
      venueConfig: {
        ...(cafe.venueConfig && typeof cafe.venueConfig === 'object' ? cafe.venueConfig : {}),
        menuLayoutStyle,
        allowGuestLayoutSwitch,
        menuAnimationStyle,
        menuBackgroundImageUrl,
        menuBackgroundOpacity,
        coverDisplayMode,
        coverPosterUrl,
        tvDisplay: tvCfg,
        printMenu: printCfg,
      },
    };
  }, [
    cafe,
    coverMediaUrl,
    coverMediaType,
    menuLayoutStyle,
    allowGuestLayoutSwitch,
    menuAnimationStyle,
    menuBackgroundImageUrl,
    menuBackgroundOpacity,
    coverDisplayMode,
    coverPosterUrl,
    tvCfg,
    printCfg,
  ]);

  const printableDoc = useMemo(() => {
    if (!simulatedCafe) return null;
    return buildPrintableMenuDocument({
      venue: simulatedCafe as any,
      categories,
      items,
      variants,
      config: printCfg,
      menuQrUrl: liveMenuUrl,
      qrSvgHtml,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
    });
  }, [simulatedCafe, categories, items, variants, printCfg, liveMenuUrl, qrSvgHtml]);

  if (menuQuery.isLoading) return <p role="status">Loading TV &amp; Print Studio…</p>;
  if (!cafe || !simulatedCafe) {
    return <div className="manager-panel p-8">Create your café profile first to configure TV boards and printed menus.</div>;
  }

  const activeSimPreset = TV_SIMULATOR_PRESETS.find(p => p.id === tvPreviewPreset) || TV_SIMULATOR_PRESETS[0];

  const buildTvUrl = (board = 1, total = 1) => {
    const qs = new URLSearchParams();
    if (total > 1) {
      qs.set('board', String(board));
      qs.set('of', String(total));
    }
    const q = qs.toString();
    return `${publicOrigin}/tv/${encodeURIComponent(slugOrId)}${q ? `?${q}` : ''}`;
  };

  return (
    <div className="space-y-6 max-w-6xl" data-testid="page-menu-studio">
      {/* Hidden vector QR generator for print engine */}
      <div ref={hiddenQrRef} className="sr-only" aria-hidden="true">
        {liveMenuUrl && <LocalQrBox url={liveMenuUrl} size={140} />}
      </div>

      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-border">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
            {t('TV, Print & Live Menu Studio')}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Design adaptive TV signage for any screen proportion, build multi-size printed menu booklets, and style your live animated guest menu.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            asChild
            className="min-h-11 rounded-xl cursor-pointer gap-1.5"
          >
            <a href={`${liveMenuUrl}?layout=${menuLayoutStyle}&animate=${menuAnimationStyle}`} target="_blank" rel="noreferrer">
              <ExternalLink className="w-4 h-4 text-[#6236FF]" />
              <span>Preview Live Menu</span>
            </a>
          </Button>
          <Button
            type="button"
            disabled={saveMutation.isPending || Boolean(uploadingKey)}
            onClick={() => saveMutation.mutate()}
            data-testid="button-save-menu-studio"
            className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-2"
          >
            <Save className="w-4 h-4" />
            <span>{saveMutation.isPending ? 'Saving…' : 'Save Studio Settings'}</span>
          </Button>
        </div>
      </header>

      <Tabs defaultValue="live" className="space-y-5">
        <TabsList className="flex flex-nowrap overflow-x-auto no-scrollbar h-auto gap-1.5 p-1.5 rounded-2xl w-full sm:w-fit">
          <TabsTrigger value="live" data-testid="tab-studio-live" className="min-h-11 rounded-xl cursor-pointer gap-2 px-4 whitespace-nowrap">
            <Sparkles className="w-4 h-4" />
            <span>Live Menu &amp; Cover</span>
          </TabsTrigger>
          <TabsTrigger value="tv" data-testid="tab-studio-tv" className="min-h-11 rounded-xl cursor-pointer gap-2 px-4 whitespace-nowrap">
            <Tv className="w-4 h-4" />
            <span>Digital TV Board</span>
          </TabsTrigger>
          <TabsTrigger value="print" data-testid="tab-studio-print" className="min-h-11 rounded-xl cursor-pointer gap-2 px-4 whitespace-nowrap">
            <Printer className="w-4 h-4" />
            <span>Print Menu Builder</span>
          </TabsTrigger>
        </TabsList>

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* TAB 1: LIVE MENU PRESENTATION, COVER VIDEO/THUMB & PAGE BACKGROUND  */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        <TabsContent value="live" className="space-y-5 mt-0">
          {/* Interactive Mobile & Laptop Live Preview Screen */}
          <LiveMenuDevicePreview
            cafe={simulatedCafe as any}
            categories={categories}
            items={items}
            layoutStyle={menuLayoutStyle}
            allowGuestLayoutSwitch={allowGuestLayoutSwitch}
            animationStyle={menuAnimationStyle}
            coverDisplayMode={coverDisplayMode}
            coverPosterUrl={coverPosterUrl}
            backgroundImageUrl={menuBackgroundImageUrl}
            backgroundOpacity={menuBackgroundOpacity}
            defaultDevice="both"
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Layout & Animation Selector */}
            <section className="manager-panel p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <LayoutGrid className="w-5 h-5 text-[#6236FF]" />
                  <span>Live Menu Layout &amp; Animations</span>
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Choose the default guest viewing experience — List, Thumbnail, Cards, Bento, Open Book, or Magazine Showcase.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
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
                  const active = menuLayoutStyle === key;
                  const meta = MENU_LAYOUT_METADATA[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      data-testid={`button-studio-layout-${key}`}
                      onClick={() => setMenuLayoutStyle(key)}
                      className={`p-3 rounded-2xl border text-start transition-all cursor-pointer space-y-1.5 ${
                        active
                          ? 'border-[#6236FF] bg-[#EFEAFF] dark:bg-[#241E42] ring-2 ring-[#6236FF]/25'
                          : 'border-border bg-card hover:bg-muted/40'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <Icon className={`w-4 h-4 ${active ? 'text-[#6236FF]' : 'text-muted-foreground'}`} />
                        {active && <Check className="w-4 h-4 text-[#6236FF]" />}
                      </div>
                      <strong className="block text-sm font-bold">{meta.label}</strong>
                      <span className="block text-[11px] text-muted-foreground leading-snug">{meta.shortDesc}</span>
                    </button>
                  );
                })}
              </div>

              <label className="flex items-center justify-between gap-3 rounded-2xl border p-3.5 cursor-pointer">
                <div>
                  <strong className="text-sm block">Allow Guests to Switch Preview Style on Page</strong>
                  <span className="text-xs text-muted-foreground">
                    Shows the compact List / Thumb / Card / Bento / Book / Showcase switcher &amp; Animated toggle.
                  </span>
                </div>
                <Switch checked={allowGuestLayoutSwitch} onCheckedChange={setAllowGuestLayoutSwitch} />
              </label>

              <div className="space-y-2">
                <Label>Animated Preview Preset (respects OS reduced-motion)</Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      ['none', 'Static'],
                      ['subtle', 'Subtle Hover'],
                      ['editorial', 'Editorial Reveal'],
                      ['showcase', 'Showcase + Zoom'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setMenuAnimationStyle(id)}
                      className={`min-h-11 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        menuAnimationStyle === id
                          ? 'bg-[#6236FF] text-white border-[#6236FF]'
                          : 'bg-card border-border hover:bg-muted/50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Cover Video / Image / Thumbnail + Custom Live Background */}
            <section className="manager-panel p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Video className="w-5 h-5 text-[#6236FF]" />
                  <span>Cover Media (Video / Image / Thumbnail) &amp; Page Background</span>
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Control how your cover displays and attach an optional video thumbnail poster or bespoke menu page background.
                </p>
              </div>

              <div className="space-y-2">
                <Label>Cover Display Format</Label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['hero_media', 'Full Hero'],
                      ['thumbnail_banner', 'Thumbnail Card'],
                      ['minimal', 'Minimal Header'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setCoverDisplayMode(mode)}
                      className={`min-h-11 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        coverDisplayMode === mode
                          ? 'bg-[#6236FF] text-white border-[#6236FF]'
                          : 'bg-card border-border hover:bg-muted/50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Cover Media Upload (Video MP4 / Image / GIF) */}
              <div className="space-y-2 pt-2 border-t">
                <Label>Primary Cover (Image, GIF, or MP4 Video)</Label>
                {coverMediaUrl &&
                  (coverMediaType === 'video' ? (
                    <video
                      src={coverMediaUrl}
                      poster={coverPosterUrl || undefined}
                      controls
                      className="rounded-2xl w-full max-h-40 object-cover border"
                    />
                  ) : (
                    <img src={coverMediaUrl} alt="Cover" className="rounded-2xl w-full max-h-40 object-cover border" />
                  ))}
                <div className="flex flex-wrap gap-2">
                  <label className="manager-upload min-h-11">
                    <Upload className="w-4 h-4" />
                    <span>{uploadingKey === 'coverMedia' ? 'Uploading…' : 'Upload Image / Video'}</span>
                    <input
                      type="file"
                      className="sr-only"
                      accept="image/png,image/jpeg,image/webp,image/gif,video/mp4"
                      onChange={e => handleAssetUpload(e.target.files?.[0], 'coverMedia')}
                    />
                  </label>
                  {coverMediaUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11 cursor-pointer"
                      onClick={() => {
                        setCoverMediaUrl('');
                        setCoverMediaType(null);
                      }}
                    >
                      Remove Cover
                    </Button>
                  )}
                </div>
              </div>

              {/* Cover Thumbnail / Video Poster Image */}
              <div className="space-y-2 pt-2 border-t">
                <Label>Cover Thumbnail / Video Poster Image (optional)</Label>
                <div className="flex flex-wrap items-center gap-3">
                  {coverPosterUrl && (
                    <img src={coverPosterUrl} alt="Thumbnail poster" className="w-16 h-16 rounded-xl object-cover border" />
                  )}
                  <label className="manager-upload min-h-11">
                    <Upload className="w-4 h-4" />
                    <span>{uploadingKey === 'coverPoster' ? 'Uploading…' : 'Upload Thumbnail Poster'}</span>
                    <input
                      type="file"
                      className="sr-only"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={e => handleAssetUpload(e.target.files?.[0], 'coverPoster')}
                    />
                  </label>
                  {coverPosterUrl && (
                    <Button type="button" variant="ghost" className="min-h-11 cursor-pointer" onClick={() => setCoverPosterUrl('')}>
                      Remove
                    </Button>
                  )}
                </div>
              </div>

              {/* Custom Live Page Background Image */}
              <div className="space-y-2.5 pt-2 border-t">
                <Label>Custom Menu Page Background Image (optional)</Label>
                <div className="flex flex-wrap items-center gap-3">
                  {menuBackgroundImageUrl && (
                    <img src={menuBackgroundImageUrl} alt="Page backdrop" className="w-16 h-16 rounded-xl object-cover border" />
                  )}
                  <label className="manager-upload min-h-11">
                    <Upload className="w-4 h-4" />
                    <span>{uploadingKey === 'menuBg' ? 'Uploading…' : 'Upload Background Image'}</span>
                    <input
                      type="file"
                      className="sr-only"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={e => handleAssetUpload(e.target.files?.[0], 'menuBg')}
                    />
                  </label>
                  {menuBackgroundImageUrl && (
                    <Button type="button" variant="ghost" className="min-h-11 cursor-pointer" onClick={() => setMenuBackgroundImageUrl('')}>
                      Clear Background
                    </Button>
                  )}
                </div>
                {menuBackgroundImageUrl && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Background Visibility</span>
                      <span className="font-mono font-bold">{Math.round(menuBackgroundOpacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.75}
                      step={0.05}
                      value={menuBackgroundOpacity}
                      onChange={e => setMenuBackgroundOpacity(Number(e.target.value))}
                      className="w-full accent-[#6236FF]"
                    />
                  </div>
                )}
              </div>
            </section>
          </div>
        </TabsContent>

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* TAB 2: ADAPTIVE DIGITAL TV MENU BOARD STUDIO                        */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        <TabsContent value="tv" className="space-y-5 mt-0">
          {/* Live Multi-Proportion TV Simulator */}
          <section className="manager-panel p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Monitor className="w-5 h-5 text-[#6236FF]" />
                  <span>Live Adaptive TV Screen Preview</span>
                </h2>
                <p className="text-xs text-muted-foreground">
                  Test how your live board adapts automatically across Landscape 16:9 TVs, Portrait 9:16 totems, Ultrawide 21:9 bars, and 4:3 tablets.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TV_SIMULATOR_PRESETS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`button-tv-sim-${p.id}`}
                    onClick={() => setTvPreviewPreset(p.id)}
                    className={`min-h-10 px-3 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                      tvPreviewPreset === p.id
                        ? 'bg-[#6236FF] text-white border-[#6236FF]'
                        : 'bg-card border-border hover:bg-muted/50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-3xl bg-[#0F0C20] p-3 sm:p-5 border border-[#2C2452] overflow-hidden">
              <div className="flex items-center justify-between gap-2 pb-3 text-[11px] text-white/65 font-mono">
                <span>
                  {activeSimPreset.label} · {activeSimPreset.width} × {activeSimPreset.height}px
                </span>
                <span>Auto-scaled WYSIWYG</span>
              </div>
              <ScaledViewportStage
                logicalWidth={activeSimPreset.width}
                logicalHeight={activeSimPreset.height}
                maxHeightPx={activeSimPreset.maxH}
              >
                <div className="w-full h-full rounded-2xl overflow-hidden shadow-2xl border border-white/15">
                  <TvMenuBoardSurface
                    data={{ restaurant: simulatedCafe as any, categories, items, variants }}
                    configOverride={tvCfg}
                    boardIndex={1}
                    boardCount={tvWallScreens}
                    viewportOverride={{ width: activeSimPreset.width, height: activeSimPreset.height }}
                    isEmbeddedPreview
                  />
                </div>
              </ScaledViewportStage>
            </div>

            {/* Multi-TV Launch Links */}
            <div className="rounded-2xl border bg-[#F6F5FC] dark:bg-muted/30 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong className="text-sm block">TV Screen Kiosk Links (Zero Login Required)</strong>
                  <span className="text-xs text-muted-foreground">
                    Open these URLs in any Smart TV, Fire Stick, Raspberry Pi, or iPad browser. Updates live when items sell out.
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground me-1">Multi-TV Wall:</span>
                  {[1, 2, 3, 4].map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setTvWallScreens(n)}
                      className={`min-h-9 min-w-9 px-2.5 rounded-lg font-mono text-xs font-bold border cursor-pointer ${
                        tvWallScreens === n
                          ? 'bg-[#17132E] text-white border-[#17132E]'
                          : 'bg-card border-border hover:bg-muted'
                      }`}
                    >
                      {n} TV{n > 1 ? 's' : ''}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {Array.from({ length: tvWallScreens }, (_, idx) => {
                  const num = idx + 1;
                  const url = buildTvUrl(num, tvWallScreens);
                  return (
                    <div
                      key={num}
                      className="flex items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <strong className="block font-semibold">
                          {tvWallScreens > 1 ? `TV Screen ${num} of ${tvWallScreens}` : 'Primary TV Menu Board'}
                        </strong>
                        <span className="font-mono text-[11px] text-muted-foreground block truncate">{url}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          onClick={() => copyLink(url)}
                          aria-label={`Copy TV ${num} link`}
                          className="h-9 w-9 rounded-lg cursor-pointer"
                        >
                          {copiedUrl === url ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                        </Button>
                        <Button type="button" size="sm" asChild className="h-9 rounded-lg bg-[#6236FF] text-white cursor-pointer">
                          <a href={url} target="_blank" rel="noreferrer">
                            Launch
                          </a>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* TV Board Configuration Grid */}
          <section className="manager-panel p-5 sm:p-6 space-y-5">
            <h2 className="text-lg font-bold">TV Signage Configuration</h2>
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
                <Label htmlFor="tv-cols">Columns Override</Label>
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

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {(
                [
                  ['showPhotos', 'Item Photos'],
                  ['showDescriptions', 'Descriptions'],
                  ['showQrCorner', 'Menu QR Code'],
                  ['showClock', 'Live Clock'],
                  ['showSpecialSpotlight', 'Special Banner'],
                  ['animateTransitions', 'Animated Slides'],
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

            {/* Optional Category Filter for Dedicated TV Screens */}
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

            {/* TV Background Upload */}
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
                    onChange={e => handleAssetUpload(e.target.files?.[0], 'tvBg')}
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
        </TabsContent>

        {/* ════════════════════════════════════════════════════════════════════ */}
        {/* TAB 3: MULTI-SIZE PRINT MENU BUILDER + COVER PAGE DESIGNER          */}
        {/* ════════════════════════════════════════════════════════════════════ */}
        <TabsContent value="print" className="space-y-5 mt-0">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Left Builder Controls */}
            <div className="xl:col-span-5 space-y-4">
              {/* Paper Dimensions & Page Mode */}
              <section className="manager-panel p-5 space-y-4">
                <h2 className="text-base font-bold">1. Paper Size, Orientation &amp; Pages</h2>

                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <Label htmlFor="print-paper-size">Paper Size Preset</Label>
                    <select
                      id="print-paper-size"
                      data-testid="select-print-paper-size"
                      className="manager-select w-full h-11 mt-1"
                      value={printCfg.paperSize}
                      onChange={e => setPrintCfg(prev => ({ ...prev, paperSize: e.target.value as PrintPaperSize }))}
                    >
                      {PRINT_PAPER_SIZES.map(sz => (
                        <option key={sz} value={sz}>
                          {sz === 'custom' ? 'Custom Size (Any mm × mm)' : PRINT_PAPER_DIMENSIONS_MM[sz].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {printCfg.paperSize === 'custom' && (
                    <>
                      <div>
                        <Label htmlFor="print-custom-w">Width (mm)</Label>
                        <Input
                          id="print-custom-w"
                          type="number"
                          min={60}
                          max={600}
                          value={printCfg.customWidthMm}
                          onChange={e => setPrintCfg(prev => ({ ...prev, customWidthMm: Number(e.target.value) || 210 }))}
                          className="h-11 mt-1 font-mono"
                        />
                      </div>
                      <div>
                        <Label htmlFor="print-custom-h">Height (mm)</Label>
                        <Input
                          id="print-custom-h"
                          type="number"
                          min={80}
                          max={850}
                          value={printCfg.customHeightMm}
                          onChange={e => setPrintCfg(prev => ({ ...prev, customHeightMm: Number(e.target.value) || 297 }))}
                          className="h-11 mt-1 font-mono"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <Label>Page Mode</Label>
                    <div className="grid grid-cols-2 gap-1.5 mt-1">
                      {(
                        [
                          ['multi_page', 'Multi-Page'],
                          ['single_page', 'Single Sheet'],
                        ] as const
                      ).map(([m, lbl]) => (
                        <button
                          key={m}
                          type="button"
                          data-testid={`button-print-mode-${m}`}
                          onClick={() => setPrintCfg(prev => ({ ...prev, pageMode: m }))}
                          className={`min-h-11 px-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                            printCfg.pageMode === m
                              ? 'bg-[#6236FF] text-white border-[#6236FF]'
                              : 'bg-card border-border'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <Label>Orientation</Label>
                    <div className="grid grid-cols-2 gap-1.5 mt-1">
                      {(['portrait', 'landscape'] as const).map(ori => (
                        <button
                          key={ori}
                          type="button"
                          onClick={() => setPrintCfg(prev => ({ ...prev, orientation: ori }))}
                          className={`min-h-11 px-2 rounded-xl border text-xs font-semibold capitalize cursor-pointer ${
                            printCfg.orientation === ori
                              ? 'bg-[#6236FF] text-white border-[#6236FF]'
                              : 'bg-card border-border'
                          }`}
                        >
                          {ori}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="print-theme">Print Style Theme</Label>
                    <select
                      id="print-theme"
                      className="manager-select w-full h-11 mt-1"
                      value={printCfg.theme}
                      onChange={e => setPrintCfg(prev => ({ ...prev, theme: e.target.value as PrintTheme }))}
                    >
                      <option value="editorial_serif">Editorial Luxury Serif</option>
                      <option value="dingzi_modern">Modern Clean Brand</option>
                      <option value="classic_bistro">Classic Café Bistro</option>
                      <option value="midnight_velvet">Midnight Velvet (Dark)</option>
                    </select>
                  </div>

                  <div>
                    <Label htmlFor="print-cols">Columns</Label>
                    <select
                      id="print-cols"
                      className="manager-select w-full h-11 mt-1"
                      value={printCfg.columns}
                      onChange={e => setPrintCfg(prev => ({ ...prev, columns: Number(e.target.value) as 1 | 2 | 3 }))}
                    >
                      <option value={1}>1 Column</option>
                      <option value={2}>2 Columns</option>
                      <option value={3}>3 Columns</option>
                    </select>
                  </div>

                  <div className="col-span-2">
                    <Label htmlFor="print-lang">Menu Language</Label>
                    <select
                      id="print-lang"
                      className="manager-select w-full h-11 mt-1"
                      value={printCfg.languageMode}
                      onChange={e => setPrintCfg(prev => ({ ...prev, languageMode: e.target.value as TvLanguageMode }))}
                    >
                      <option value="bilingual">Bilingual (English + Arabic)</option>
                      <option value="en">English Only</option>
                      <option value="ar">Arabic RTL Only</option>
                    </select>
                  </div>
                </div>

                {/* Optional Print Category Filter */}
                {categories.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t">
                    <div className="flex items-center justify-between text-xs">
                      <Label className="text-xs">Categories to Print (empty = all)</Label>
                      {printCfg.selectedCategoryIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPrintCfg(prev => ({ ...prev, selectedCategoryIds: [] }))}
                          className="text-[#6236FF] font-semibold cursor-pointer hover:underline"
                        >
                          All Categories
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {categories.map(c => {
                        const selected = printCfg.selectedCategoryIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setPrintCfg(prev => ({
                                ...prev,
                                selectedCategoryIds: selected
                                  ? prev.selectedCategoryIds.filter(id => id !== c.id)
                                  : [...prev.selectedCategoryIds, c.id],
                              }))
                            }
                            className={`min-h-8 px-2.5 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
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

                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['activeItemsOnly', 'Active Items Only'],
                      ['showPhotos', 'Item Thumbnails'],
                      ['showDescriptions', 'Descriptions'],
                      ['showAllergens', 'Allergens'],
                      ['showQrOnBack', 'Live Menu QR'],
                      ['includeBackCover', 'Back Cover Page'],
                    ] as const
                  ).map(([field, lbl]) => (
                    <label key={field} className="flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs font-semibold cursor-pointer">
                      <span>{lbl}</span>
                      <Switch
                        checked={Boolean(printCfg[field])}
                        onCheckedChange={checked => setPrintCfg(prev => ({ ...prev, [field]: checked }))}
                      />
                    </label>
                  ))}
                </div>
              </section>

              {/* Cover Page & Custom Branding */}
              <section className="manager-panel p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold">2. Cover Page &amp; Café Branding</h2>
                  {printCfg.pageMode === 'multi_page' && (
                    <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                      <span>Include Cover</span>
                      <Switch
                        checked={printCfg.includeCoverPage}
                        onCheckedChange={checked => setPrintCfg(prev => ({ ...prev, includeCoverPage: checked }))}
                      />
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="print-cover-bg">Cover Background Style</Label>
                    <select
                      id="print-cover-bg"
                      className="manager-select w-full h-11 mt-1"
                      value={printCfg.coverBgMode}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverBgMode: e.target.value as PrintCoverBgMode }))}
                    >
                      <option value="brand_gradient">Brand Gradient</option>
                      <option value="brand_solid">Brand Solid Color</option>
                      <option value="minimal_frame">Minimal Framed Paper</option>
                      <option value="custom_image">Custom Background Image</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="print-edition">Edition Tag</Label>
                    <Input
                      id="print-edition"
                      value={printCfg.coverEditionLabel}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverEditionLabel: e.target.value }))}
                      placeholder="Seasonal Menu"
                      className="h-11 mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="print-title-en">Cover Title (EN)</Label>
                    <Input
                      id="print-title-en"
                      value={printCfg.coverTitle}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverTitle: e.target.value }))}
                      placeholder={cafe.name}
                      className="h-11 mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="print-title-ar">Cover Title (AR)</Label>
                    <Input
                      id="print-title-ar"
                      dir="rtl"
                      value={printCfg.coverTitleAr}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverTitleAr: e.target.value }))}
                      placeholder={cafe.nameAr || 'قائمة المقهى'}
                      className="h-11 mt-1"
                    />
                  </div>
                  <div className="col-span-2">
                    <Label htmlFor="print-sub-en">Cover Tagline</Label>
                    <Input
                      id="print-sub-en"
                      value={printCfg.coverSubtitle}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverSubtitle: e.target.value }))}
                      className="h-11 mt-1"
                    />
                  </div>
                </div>

                {/* Custom Cover Background Upload */}
                <div className="space-y-2 pt-2 border-t">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {printCfg.coverBackgroundUrl && (
                      <img src={printCfg.coverBackgroundUrl} alt="Cover bg" className="w-12 h-16 rounded-lg object-cover border" />
                    )}
                    <label className="manager-upload min-h-10 text-xs">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingKey === 'printCoverBg' ? 'Uploading…' : 'Upload Cover Background'}</span>
                      <input
                        type="file"
                        className="sr-only"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={e => handleAssetUpload(e.target.files?.[0], 'printCoverBg')}
                      />
                    </label>
                    {printCfg.coverBackgroundUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-10 cursor-pointer"
                        onClick={() => setPrintCfg(prev => ({ ...prev, coverBackgroundUrl: '', coverBgMode: 'brand_gradient' }))}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  {printCfg.coverBgMode === 'custom_image' && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Text Readability Overlay Scrim</span>
                        <span className="font-mono">{Math.round(printCfg.coverOverlayOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={0.85}
                        step={0.05}
                        value={printCfg.coverOverlayOpacity}
                        onChange={e => setPrintCfg(prev => ({ ...prev, coverOverlayOpacity: Number(e.target.value) }))}
                        className="w-full accent-[#6236FF]"
                      />
                    </div>
                  )}
                </div>

                {/* Logo Options */}
                <div className="grid grid-cols-3 gap-2 pt-2 border-t items-end">
                  <label className="flex items-center justify-between gap-2 rounded-xl border p-2.5 h-11 text-xs font-semibold cursor-pointer">
                    <span>Show Logo</span>
                    <Switch
                      checked={printCfg.coverShowLogo}
                      onCheckedChange={checked => setPrintCfg(prev => ({ ...prev, coverShowLogo: checked }))}
                    />
                  </label>
                  <div>
                    <Label className="text-[11px]">Logo Size</Label>
                    <select
                      className="manager-select w-full h-11 mt-1 text-xs"
                      value={printCfg.coverLogoSize}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverLogoSize: e.target.value as PrintLogoSize }))}
                    >
                      {PRINT_LOGO_SIZES.map(sz => (
                        <option key={sz} value={sz}>
                          {sz.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label className="text-[11px]">Logo Frame</Label>
                    <select
                      className="manager-select w-full h-11 mt-1 text-xs"
                      value={printCfg.coverLogoFrame}
                      onChange={e => setPrintCfg(prev => ({ ...prev, coverLogoFrame: e.target.value as PrintLogoFrame }))}
                    >
                      {PRINT_LOGO_FRAMES.map(f => (
                        <option key={f} value={f} className="capitalize">
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </section>
            </div>

            {/* Right Live Scaled Multi-Page Print Sheet Preview */}
            <div className="xl:col-span-7 space-y-3">
              <div className="manager-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge className="bg-[#EFEAFF] text-[#4B1FE0] border border-[#E5E2F2] font-mono">
                    {printableDoc?.widthMm} × {printableDoc?.heightMm} mm
                  </Badge>
                  <Badge variant="outline" className="font-mono">
                    {printableDoc?.pageCount || 0} page{printableDoc?.pageCount === 1 ? '' : 's'}
                  </Badge>
                  <Badge variant="outline" className="font-mono">
                    {printableDoc?.itemCount || 0} {printCfg.activeItemsOnly ? 'active' : 'total'} items
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-xl border p-0.5 bg-muted/40">
                    <button
                      type="button"
                      onClick={() => setPrintPreviewDevice('mobile')}
                      className={`min-h-9 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                        printPreviewDevice === 'mobile' ? 'bg-[#6236FF] text-white' : 'text-muted-foreground'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Mobile</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintPreviewDevice('laptop')}
                      className={`min-h-9 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                        printPreviewDevice === 'laptop' ? 'bg-[#6236FF] text-white' : 'text-muted-foreground'
                      }`}
                    >
                      <Laptop className="w-3.5 h-3.5" />
                      <span>Laptop</span>
                    </button>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!printableDoc}
                    onClick={() => printableDoc && downloadPrintableMenuHtml(cafe.name, printableDoc.html)}
                    className="min-h-11 rounded-xl cursor-pointer gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download HTML</span>
                  </Button>
                  <Button
                    type="button"
                    disabled={!printableDoc}
                    data-testid="button-print-menu-pdf"
                    onClick={() => printableDoc && printMenuDocument(printableDoc.html)}
                    className="min-h-11 rounded-xl bg-[#17132E] hover:bg-[#241E42] text-white cursor-pointer gap-2 font-semibold"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print / Save as PDF</span>
                  </Button>
                </div>
              </div>

              <div className="rounded-3xl border bg-[#E5E2F2] dark:bg-[#17132E] p-3 sm:p-4 overflow-hidden shadow-inner">
                {printableDoc && (() => {
                  const logicalSheetW = Math.max(420, Math.round(printableDoc.widthMm * 3.78) + 84);
                  const logicalSheetH = Math.max(540, Math.round(printableDoc.heightMm * 3.78) + 84);
                  const frameMaxH = printPreviewDevice === 'mobile' ? 560 : 720;
                  return (
                    <div
                      className={
                        printPreviewDevice === 'mobile'
                          ? 'max-w-[360px] mx-auto rounded-[28px] bg-[#17132E] p-2.5 border border-[#2C2452] shadow-xl'
                          : 'w-full'
                      }
                    >
                      {printPreviewDevice === 'mobile' && (
                        <div className="w-20 h-3.5 rounded-full bg-black/80 mx-auto mb-2" aria-hidden="true" />
                      )}
                      <ScaledViewportStage
                        logicalWidth={logicalSheetW}
                        logicalHeight={logicalSheetH}
                        maxHeightPx={frameMaxH}
                      >
                        <iframe
                          title="Print Menu Live Preview"
                          srcDoc={printableDoc.html}
                          className="w-full h-full rounded-2xl bg-white border-0"
                        />
                      </ScaledViewportStage>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
