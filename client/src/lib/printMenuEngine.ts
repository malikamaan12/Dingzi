import { escapeHtml, printHtmlSlip, resolveBrandReceiptPalette } from '@/lib/printBrandedReceipt';
import { CURRENCY_ARABIC_SYMBOLS, resolveVenueConfig } from '@shared/venueConfig';
import {
  resolvePrintDimensionsMm,
  resolvePrintMenuConfig,
  type PrintTheme,
  type ResolvedPrintMenuConfig,
} from '@shared/menuShowcase';
import type { Category, MenuItem, PriceVariant, PublicCafe } from '@shared/schema';

export interface PrintableMenuSection {
  categoryId: string;
  title: string;
  titleAr?: string | null;
  items: MenuItem[];
}

export interface PrintableMenuResult {
  html: string;
  pageLabels: string[];
  widthMm: number;
  heightMm: number;
  pageCount: number;
  itemCount: number;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0;
  const vals = [0, 2, 4].map(i => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
}

interface PrintThemePalette {
  paperBg: string;
  ink: string;
  muted: string;
  accent: string;
  border: string;
  panelBg: string;
  headingFont: string;
  bodyFont: string;
  frameStyle: string;
}

function resolvePrintThemePalette(
  theme: PrintTheme,
  brandTheme?: string | null,
  brandAccentHex?: string | null,
): PrintThemePalette {
  const brand = resolveBrandReceiptPalette(brandTheme, brandAccentHex);
  switch (theme) {
    case 'classic_bistro':
      return {
        paperBg: '#FBF8F1',
        ink: '#211811',
        muted: '#6E5A49',
        accent: '#7D4427',
        border: '#DECBB7',
        panelBg: '#F5EFE3',
        headingFont: '"Playfair Display", Georgia, "Times New Roman", serif',
        bodyFont: '"Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, -apple-system, sans-serif',
        frameStyle: 'double',
      };
    case 'midnight_velvet':
      return {
        paperBg: '#17132E',
        ink: '#FFFFFF',
        muted: '#C8C2E0',
        accent: '#C8FF42',
        border: 'rgba(255,255,255,0.16)',
        panelBg: '#241E42',
        headingFont: '"Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, sans-serif',
        bodyFont: '"Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, sans-serif',
        frameStyle: 'solid',
      };
    case 'dingzi_modern':
      return {
        paperBg: '#FFFFFF',
        ink: '#17132E',
        muted: '#57507A',
        accent: brand.accentHex,
        border: '#E5E2F2',
        panelBg: '#F6F5FC',
        headingFont: '"Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, sans-serif',
        bodyFont: '"Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, sans-serif',
        frameStyle: 'solid',
      };
    case 'editorial_serif':
    default:
      return {
        paperBg: '#FFFDFA',
        ink: '#17132E',
        muted: '#57507A',
        accent: brand.accentHex,
        border: '#E5DFD5',
        panelBg: '#F8F5EF',
        headingFont: '"Playfair Display", Georgia, serif',
        bodyFont: '"Plus Jakarta Sans", "IBM Plex Sans Arabic", system-ui, -apple-system, sans-serif',
        frameStyle: 'solid',
      };
  }
}

function absolutizeMediaUrl(url: string | null | undefined, origin: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:')) return trimmed;
  return `${origin.replace(/\/$/, '')}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

function formatPrintItemPrice(
  item: MenuItem,
  variantsByItem: Map<string, PriceVariant[]>,
  currency: string,
): string {
  if (item.hasMultiplePricing) {
    const vars = variantsByItem.get(item.id) || [];
    if (vars.length > 0) {
      return vars
        .map(v => {
          const net = Number(v.price) * (1 - Number(v.discount || 0) / 100);
          return `${escapeHtml(v.label)} ${net.toFixed(0)}`;
        })
        .join(' / ');
    }
  }
  const disc = Number(item.discount || 0);
  const raw = Number(item.price);
  const net = raw * (1 - disc / 100);
  if (disc > 0) {
    return `<span class="pm-price-old">${raw.toFixed(2)}</span> ${net.toFixed(2)} ${escapeHtml(currency)}`;
  }
  return `${net.toFixed(2)} ${escapeHtml(currency)}`;
}

/**
 * Estimates item slots per physical printed page based on sheet surface area,
 * column count, photo thumbnails, and description verbosity.
 */
function estimateItemsPerPrintPage(
  heightMm: number,
  cfg: ResolvedPrintMenuConfig,
): number {
  const usableHeight = Math.max(80, heightMm - 42); // margins + running header/footer
  const rowMm = cfg.showPhotos ? 22 : cfg.showDescriptions ? 15.5 : 10.5;
  const perCol = Math.max(4, Math.floor(usableHeight / rowMm));
  return Math.max(5, perCol * cfg.columns);
}

function paginatePrintSections(
  sections: PrintableMenuSection[],
  itemsPerPage: number,
): PrintableMenuSection[][] {
  const pages: PrintableMenuSection[][] = [];
  let current: PrintableMenuSection[] = [];
  let weight = 0;

  for (const sec of sections) {
    let offset = 0;
    const maxChunk = Math.max(4, itemsPerPage - 1);
    while (offset < sec.items.length) {
      const remaining = itemsPerPage - weight;
      if (current.length > 0 && remaining < 3) {
        pages.push(current);
        current = [];
        weight = 0;
      }
      const take = Math.max(3, Math.min(maxChunk, itemsPerPage - weight - 1));
      const slice = sec.items.slice(offset, offset + take);
      current.push({
        categoryId: sec.categoryId,
        title: offset > 0 ? `${sec.title} (cont.)` : sec.title,
        titleAr: sec.titleAr,
        items: slice,
      });
      weight += slice.length + 1.5;
      offset += slice.length;
      if (weight >= itemsPerPage) {
        pages.push(current);
        current = [];
        weight = 0;
      }
    }
  }
  if (current.length > 0) pages.push(current);
  return pages;
}

export function buildPrintableMenuDocument(params: {
  venue: PublicCafe;
  categories: Category[];
  items: MenuItem[];
  variants: PriceVariant[];
  config?: Partial<ResolvedPrintMenuConfig>;
  menuQrUrl?: string;
  qrSvgHtml?: string | null;
  origin?: string;
  previewPageIndex?: number | null;
}): PrintableMenuResult {
  const { venue, categories, items, variants, menuQrUrl, qrSvgHtml } = params;
  const origin = params.origin || (typeof window !== 'undefined' ? window.location.origin : '');
  const venueCfg = resolveVenueConfig(venue.venueConfig);
  const cfg: ResolvedPrintMenuConfig = resolvePrintMenuConfig({
    ...venueCfg.printMenu,
    ...params.config,
  });

  const { widthMm, heightMm } = resolvePrintDimensionsMm(cfg);
  const palette = resolvePrintThemePalette(cfg.theme, venue.theme, venue.brandAccentHex);
  const isRtlOnly = cfg.languageMode === 'ar';
  const isBilingual = cfg.languageMode === 'bilingual';
  const arCur = venueCfg.currencySymbolAr || CURRENCY_ARABIC_SYMBOLS[venue.currency] || venue.currency;
  const curDisplay = isRtlOnly ? arCur : venue.currency;

  const variantsByItem = new Map<string, PriceVariant[]>();
  for (const v of variants || []) {
    const arr = variantsByItem.get(v.menuItemId) || [];
    arr.push(v);
    variantsByItem.set(v.menuItemId, arr);
  }

  const selectedSet = cfg.selectedCategoryIds.length > 0 ? new Set(cfg.selectedCategoryIds) : null;
  const visibleCats = [...(categories || [])]
    .filter(c => (!cfg.activeItemsOnly || c.isVisible !== false) && (!selectedSet || selectedSet.has(c.id)))
    .sort((a, b) => a.order - b.order);

  const filteredItems = (items || []).filter(i => (!cfg.activeItemsOnly || i.isAvailable));

  const sections: PrintableMenuSection[] = visibleCats
    .map(c => ({
      categoryId: c.id,
      title: c.title,
      titleAr: c.titleAr,
      items: filteredItems.filter(i => i.categoryId === c.id),
    }))
    .filter(s => s.items.length > 0);

  const totalItemCount = sections.reduce((sum, s) => sum + s.items.length, 0);
  const logoSrc = absolutizeMediaUrl(venue.logoUrl, origin);
  const coverBgSrc = absolutizeMediaUrl(cfg.coverBackgroundUrl || venue.coverMediaUrl, origin);

  const coverTitleEn = cfg.coverTitle || venue.name;
  const coverTitleAr = cfg.coverTitleAr || venue.nameAr || '';
  const logoPx = cfg.coverLogoSize === 'sm' ? '56px' : cfg.coverLogoSize === 'md' ? '78px' : '104px';
  const logoRadius =
    cfg.coverLogoFrame === 'circle' ? '999px' : cfg.coverLogoFrame === 'rounded' ? '20px' : '0px';

  const renderItemRow = (item: MenuItem) => {
    const thumb = cfg.showPhotos && item.imageUrl ? absolutizeMediaUrl(item.imageUrl, origin) : '';
    const titlePrimary = isRtlOnly ? item.nameAr || item.name : item.name;
    const titleSecondary = isBilingual && item.nameAr ? item.nameAr : '';
    const desc = cfg.showDescriptions
      ? isRtlOnly
        ? item.descriptionAr || item.description || ''
        : item.description || item.descriptionAr || ''
      : '';
    const allergens =
      cfg.showAllergens && Array.isArray(item.allergenTags) && item.allergenTags.length > 0
        ? item.allergenTags.join(' · ')
        : '';
    const dietary =
      cfg.showSpecialBadges && Array.isArray(item.tags) && item.tags.length > 0
        ? item.tags.slice(0, 2)
        : [];
    const discPct = !item.hasMultiplePricing ? Math.round(Number(item.discount || 0)) : 0;
    const badgeTags: string[] = [];
    if (cfg.showSpecialBadges && Boolean(item.specialDate)) badgeTags.push(isRtlOnly ? 'مميز اليوم' : 'SPECIAL');
    if (cfg.showSpecialBadges && discPct > 0) badgeTags.push(`-${discPct}%`);
    dietary.forEach((tag: string) => badgeTags.push(tag));

    return `
      <div class="pm-item">
        ${thumb ? `<img class="pm-thumb" src="${escapeHtml(thumb)}" alt="" />` : ''}
        <div class="pm-item-copy">
          <div class="pm-item-head">
            <span class="pm-item-name">
              <strong>${escapeHtml(titlePrimary)}</strong>
              ${titleSecondary ? `<span class="pm-ar-inline" dir="rtl">${escapeHtml(titleSecondary)}</span>` : ''}
              ${badgeTags.map(b => `<span class="pm-badge">${escapeHtml(b)}</span>`).join('')}
            </span>
            <span class="pm-dots"></span>
            <span class="pm-price" dir="ltr">${formatPrintItemPrice(item, variantsByItem, curDisplay)}</span>
          </div>
          ${desc ? `<div class="pm-desc">${escapeHtml(desc)}</div>` : ''}
          ${allergens ? `<div class="pm-meta">${isRtlOnly ? 'مسببات الحساسية' : 'Allergens'}: ${escapeHtml(allergens)}</div>` : ''}
        </div>
      </div>`;
  };

  const renderSectionBlock = (sec: PrintableMenuSection) => `
    <section class="pm-section">
      <div class="pm-sec-hdr">
        <h2>${escapeHtml(isRtlOnly ? sec.titleAr || sec.title : sec.title)}</h2>
        ${isBilingual && sec.titleAr ? `<span class="pm-sec-ar" dir="rtl">${escapeHtml(sec.titleAr)}</span>` : ''}
      </div>
      <div class="pm-sec-items">
        ${sec.items.map(renderItemRow).join('')}
      </div>
    </section>`;

  const solidCoverInk = hexLuminance(palette.accent) > 0.44 ? '#17132E' : '#FFFFFF';
  const coverBackgroundCss = (() => {
    if (cfg.coverBgMode === 'custom_image' && coverBgSrc) {
      const alpha = Math.max(0.1, Math.min(0.92, cfg.coverOverlayOpacity));
      return `background: linear-gradient(rgba(18,14,34,${alpha}), rgba(18,14,34,${Math.min(0.95, alpha + 0.14)})), url('${escapeHtml(coverBgSrc)}') center/cover no-repeat; color: #FFFFFF;`;
    }
    if (cfg.coverBgMode === 'brand_solid') {
      return `background: ${escapeHtml(palette.accent)}; color: ${solidCoverInk};`;
    }
    if (cfg.coverBgMode === 'brand_gradient') {
      return `background: linear-gradient(145deg, #17132E 0%, ${escapeHtml(palette.accent)} 100%); color: #FFFFFF;`;
    }
    return `background: ${escapeHtml(palette.paperBg)}; color: ${escapeHtml(palette.ink)};`;
  })();
  const coverIsLight =
    (cfg.coverBgMode === 'minimal_frame' && palette.paperBg !== '#17132E') ||
    (cfg.coverBgMode === 'brand_solid' && solidCoverInk === '#17132E');

  const sheetsHtml: string[] = [];
  const pageLabels: string[] = [];
  const cropMarksHtml = cfg.showCropMarks
    ? '<span class="pm-crop pm-crop-tl"></span><span class="pm-crop pm-crop-tr"></span><span class="pm-crop pm-crop-bl"></span><span class="pm-crop pm-crop-br"></span>'
    : '';

  if (cfg.pageMode === 'single_page') {
    // Auto-scale typography subtly when fitting a large menu on one single sheet
    const areaFactor = (widthMm * heightMm) / (210 * 297);
    const pressure = totalItemCount / Math.max(12, Math.round(28 * areaFactor));
    const singleScale = pressure > 1.8 ? 0.72 : pressure > 1.3 ? 0.84 : pressure > 1.0 ? 0.92 : 1;

    pageLabels.push('Single Sheet');
    sheetsHtml.push(`
      <article class="pm-sheet pm-single pm-style-${cfg.itemStyle}" style="font-size:${(11.5 * singleScale).toFixed(1)}px;">
        ${cropMarksHtml}
        <div class="pm-single-hero" style="${coverBackgroundCss}">
          <div class="pm-single-hero-inner">
            ${
              cfg.coverShowLogo && logoSrc
                ? `<img class="pm-single-logo" src="${escapeHtml(logoSrc)}" style="border-radius:${logoRadius};" alt="" />`
                : ''
            }
            <div>
              ${cfg.coverEditionLabel ? `<div class="pm-edition" style="opacity:0.82;">${escapeHtml(cfg.coverEditionLabel)}</div>` : ''}
              <h1 class="pm-single-title">${escapeHtml(isRtlOnly ? coverTitleAr || coverTitleEn : coverTitleEn)}</h1>
              ${isBilingual && coverTitleAr ? `<div class="pm-single-title-ar" dir="rtl">${escapeHtml(coverTitleAr)}</div>` : ''}
              ${cfg.coverSubtitle ? `<div class="pm-single-sub">${escapeHtml(isRtlOnly ? cfg.coverSubtitleAr || cfg.coverSubtitle : cfg.coverSubtitle)}</div>` : ''}
            </div>
          </div>
          ${
            cfg.showQrOnBack && (qrSvgHtml || menuQrUrl)
              ? `<div class="pm-single-qr">${qrSvgHtml ? qrSvgHtml : `<span style="font-size:8px;font-family:monospace;">${escapeHtml(menuQrUrl)}</span>`}</div>`
              : ''
          }
        </div>
        <div class="pm-single-body" style="column-count:${cfg.columns};">
          ${sections.map(renderSectionBlock).join('')}
        </div>
        <footer class="pm-single-foot">
          <span>${escapeHtml([venue.address, venue.phone, venue.openingHours].filter(Boolean).join(' · '))}</span>
          <span>powered by dingzi</span>
        </footer>
      </article>`);
  } else {
    // MULTI-PAGE BOOKLET MODE
    let runningPageNum = 0;

    if (cfg.includeCoverPage) {
      runningPageNum++;
      pageLabels.push('Cover');
      sheetsHtml.push(`
        <article class="pm-sheet pm-cover" style="${coverBackgroundCss}">
          ${cropMarksHtml}
          <div class="pm-cover-frame" style="border-color:${coverIsLight ? escapeHtml(palette.border) : 'rgba(255,255,255,0.28)'};">
            <div class="pm-cover-top">
              ${cfg.coverEditionLabel ? `<span class="pm-cover-pill">${escapeHtml(cfg.coverEditionLabel)}</span>` : ''}
            </div>
            <div class="pm-cover-center">
              ${
                cfg.coverShowLogo && logoSrc
                  ? `<img class="pm-cover-logo" src="${escapeHtml(logoSrc)}" style="width:${logoPx};height:${logoPx};border-radius:${logoRadius};" alt="" />`
                  : ''
              }
              <h1 class="pm-cover-title">${escapeHtml(isRtlOnly ? coverTitleAr || coverTitleEn : coverTitleEn)}</h1>
              ${isBilingual && coverTitleAr ? `<div class="pm-cover-title-ar" dir="rtl">${escapeHtml(coverTitleAr)}</div>` : ''}
              <div class="pm-cover-rule"></div>
              ${cfg.coverSubtitle ? `<p class="pm-cover-sub">${escapeHtml(isRtlOnly ? cfg.coverSubtitleAr || cfg.coverSubtitle : cfg.coverSubtitle)}</p>` : ''}
              ${isBilingual && cfg.coverSubtitleAr ? `<p class="pm-cover-sub-ar" dir="rtl">${escapeHtml(cfg.coverSubtitleAr)}</p>` : ''}
            </div>
            <div class="pm-cover-bottom">
              ${venue.address ? `<div>${escapeHtml(venue.address)}</div>` : ''}
              ${venue.openingHours ? `<div>${escapeHtml(venue.openingHours)}</div>` : ''}
              ${venue.phone ? `<div style="font-family:monospace;">${escapeHtml(venue.phone)}</div>` : ''}
            </div>
          </div>
        </article>`);
    }

    const perPage = estimateItemsPerPrintPage(heightMm, cfg);
    const contentPages = paginatePrintSections(sections, perPage);

    contentPages.forEach((pageSections, idx) => {
      runningPageNum++;
      pageLabels.push(`Menu ${idx + 1}`);
      sheetsHtml.push(`
        <article class="pm-sheet pm-content-page pm-style-${cfg.itemStyle}">
          ${cropMarksHtml}
          <header class="pm-running-hdr">
            <span>${escapeHtml(venue.name)}</span>
            <span>${escapeHtml(cfg.coverEditionLabel || 'Menu')}</span>
          </header>
          <div class="pm-columns" style="column-count:${cfg.columns};">
            ${pageSections.map(renderSectionBlock).join('')}
          </div>
          <footer class="pm-running-ftr">
            <span>${escapeHtml(venueCfg.allergenNotice)}</span>
            <span class="pm-page-no">${String(runningPageNum).padStart(2, '0')}</span>
          </footer>
        </article>`);
    });

    if (cfg.includeBackCover) {
      runningPageNum++;
      pageLabels.push('Back Cover');
      sheetsHtml.push(`
        <article class="pm-sheet pm-back-cover">
          ${cropMarksHtml}
          <div class="pm-back-inner">
            ${
              cfg.coverShowLogo && logoSrc
                ? `<img src="${escapeHtml(logoSrc)}" style="width:68px;height:68px;object-fit:cover;border-radius:${logoRadius};border:1px solid ${escapeHtml(palette.border)};" alt="" />`
                : ''
            }
            <h2 class="pm-back-name">${escapeHtml(venue.name)}</h2>
            ${venue.nameAr ? `<div dir="rtl" class="pm-back-ar">${escapeHtml(venue.nameAr)}</div>` : ''}
            ${
              cfg.showQrOnBack && (qrSvgHtml || menuQrUrl)
                ? `<div class="pm-back-qr-box">
                     ${qrSvgHtml ? qrSvgHtml : `<div style="font-family:monospace;font-size:10px;word-break:break-all;">${escapeHtml(menuQrUrl)}</div>`}
                     <div class="pm-back-qr-cap">Scan for Live Digital Menu · امسح للقائمة الرقمية</div>
                   </div>`
                : ''
            }
            <p class="pm-back-note">${escapeHtml(cfg.backFooterNote)}</p>
            <div class="pm-back-meta">
              ${venue.address ? `<div>${escapeHtml(venue.address)}</div>` : ''}
              ${venue.openingHours ? `<div>${escapeHtml(venue.openingHours)}</div>` : ''}
              ${venue.phone ? `<div style="font-family:monospace;">${escapeHtml(venue.phone)}</div>` : ''}
            </div>
            <div class="pm-dingzi-stamp">powered by dingzi</div>
          </div>
        </article>`);
    }
  }

  const isNarrow = widthMm < 130;
  const padMm = isNarrow ? 7 : 12;

  const renderedSheets =
    typeof params.previewPageIndex === 'number' &&
    params.previewPageIndex >= 0 &&
    params.previewPageIndex < sheetsHtml.length
      ? [sheetsHtml[params.previewPageIndex]]
      : sheetsHtml;

  const html = `<!doctype html>
<html lang="${isRtlOnly ? 'ar' : 'en'}" dir="${isRtlOnly ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(venue.name)} — Print Menu (${widthMm}×${heightMm}mm)</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&family=JetBrains+Mono:wght@600;700&family=Playfair+Display:wght@700;800&family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap" rel="stylesheet" />
<style>
  @page {
    size: ${widthMm}mm ${heightMm}mm;
    margin: 0;
  }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body {
    margin: 0;
    padding: 0;
    background: #E5E2F2;
    color: ${escapeHtml(palette.ink)};
    font-family: ${palette.bodyFont};
  }
  .pm-sheet {
    width: ${widthMm}mm;
    height: ${heightMm}mm;
    background: ${escapeHtml(palette.paperBg)};
    margin: 10mm auto;
    position: relative;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    box-shadow: 0 12px 34px rgba(23, 19, 46, 0.16);
    display: flex;
    flex-direction: column;
  }
  .pm-sheet:last-child { page-break-after: auto; break-after: auto; }

  /* Cover Page */
  .pm-cover { padding: ${padMm}mm; }
  .pm-cover-frame {
    flex: 1;
    border: ${palette.frameStyle === 'double' ? '4px double' : '1.5px solid'};
    border-radius: 6mm;
    padding: ${padMm}mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    text-align: center;
  }
  .pm-cover-pill {
    display: inline-block;
    padding: 4px 14px;
    border-radius: 999px;
    border: 1px solid currentColor;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    opacity: 0.9;
  }
  .pm-cover-center { display: flex; flex-direction: column; align-items: center; gap: 10px; max-width: 85%; }
  .pm-cover-logo { object-fit: cover; border: 2px solid rgba(255,255,255,0.35); background: #FFF; }
  .pm-cover-title {
    margin: 4px 0 0;
    font-family: ${palette.headingFont};
    font-size: ${isNarrow ? '22px' : '34px'};
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.12;
  }
  .pm-cover-title-ar { font-size: ${isNarrow ? '17px' : '24px'}; font-weight: 700; opacity: 0.92; }
  .pm-cover-rule { width: 42px; height: 2px; background: currentColor; opacity: 0.45; margin: 4px 0; }
  .pm-cover-sub { margin: 0; font-size: 13px; opacity: 0.9; }
  .pm-cover-sub-ar { margin: 0; font-size: 12px; opacity: 0.85; }
  .pm-cover-bottom { font-size: 10px; opacity: 0.85; line-height: 1.5; }

  /* Inner Pages */
  .pm-content-page { padding: ${padMm}mm; justify-content: space-between; }
  .pm-running-hdr {
    display: flex;
    justify-content: space-between;
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: ${escapeHtml(palette.muted)};
    border-bottom: 1px solid ${escapeHtml(palette.border)};
    padding-bottom: 3mm;
    margin-bottom: 5mm;
  }
  .pm-columns {
    flex: 1;
    column-gap: ${isNarrow ? '5mm' : '8mm'};
    column-fill: balance;
    overflow: hidden;
  }
  .pm-section { break-inside: avoid; margin-bottom: 5mm; }
  .pm-sec-hdr {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1.5px solid ${escapeHtml(palette.accent)};
    padding-bottom: 1.8mm;
    margin-bottom: 2.5mm;
  }
  .pm-sec-hdr h2 {
    margin: 0;
    font-family: ${palette.headingFont};
    font-size: ${isNarrow ? '13px' : '15px'};
    font-weight: 800;
    color: ${escapeHtml(palette.accent)};
  }
  .pm-sec-ar { font-size: 11px; font-weight: 700; color: ${escapeHtml(palette.muted)}; }
  .pm-item {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    padding: 1.6mm 0;
    border-bottom: 0.6px dashed ${escapeHtml(palette.border)};
    break-inside: avoid;
  }
  .pm-item:last-child { border-bottom: 0; }
  .pm-thumb {
    width: 11mm;
    height: 11mm;
    border-radius: 2mm;
    object-fit: cover;
    flex-shrink: 0;
    border: 0.6px solid ${escapeHtml(palette.border)};
  }
  .pm-item-copy { flex: 1; min-width: 0; }
  .pm-item-head { display: flex; align-items: baseline; gap: 6px; font-size: 11px; }
  .pm-item-name { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 5px; }
  .pm-ar-inline { font-size: 10px; color: ${escapeHtml(palette.muted)}; font-weight: 600; }
  .pm-dots { flex: 1; border-bottom: 1px dotted ${escapeHtml(palette.border)}; min-width: 10px; }
  .pm-price { font-family: "JetBrains Mono", ui-monospace, monospace; font-weight: 800; font-size: 10.5px; color: ${escapeHtml(palette.accent)}; white-space: nowrap; }
  .pm-price-old { text-decoration: line-through; opacity: 0.52; font-weight: 600; font-size: 9px; margin-inline-end: 4px; color: ${escapeHtml(palette.muted)}; }
  .pm-badge { display: inline-block; padding: 1px 5px; border-radius: 4px; font-size: 7.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; background: ${escapeHtml(palette.panelBg)}; color: ${escapeHtml(palette.accent)}; border: 0.5px solid ${escapeHtml(palette.border)}; }
  .pm-desc { font-size: 9.2px; color: ${escapeHtml(palette.muted)}; margin-top: 1px; line-height: 1.4; }
  .pm-meta { font-size: 8px; color: ${escapeHtml(palette.muted)}; opacity: 0.8; margin-top: 1px; }

  /* Item Layout Style Variants (Modern Cards & Minimal Specialty) */
  .pm-style-modern_cards .pm-item {
    background: ${escapeHtml(palette.panelBg)};
    border: 0.7px solid ${escapeHtml(palette.border)};
    border-radius: 3mm;
    padding: 2.2mm 2.6mm;
    margin-bottom: 1.8mm;
  }
  .pm-style-modern_cards .pm-dots { display: none; }
  .pm-style-modern_cards .pm-item-head { justify-content: space-between; }
  .pm-style-cafe_minimal .pm-item {
    border-bottom: 0.5px solid ${escapeHtml(palette.border)};
    padding: 2mm 0;
  }
  .pm-style-cafe_minimal .pm-dots { display: none; }
  .pm-style-cafe_minimal .pm-item-head { justify-content: space-between; }
  .pm-style-cafe_minimal .pm-sec-hdr {
    border-bottom: 0;
    background: ${escapeHtml(palette.panelBg)};
    padding: 1.8mm 2.8mm;
    border-radius: 2mm;
    margin-bottom: 2.2mm;
  }

  /* Optional Print-Shop Cutting Crop Marks */
  .pm-crop {
    position: absolute;
    width: 6mm;
    height: 6mm;
    pointer-events: none;
    z-index: 30;
    border-color: rgba(23, 19, 46, 0.45);
    border-style: solid;
    border-width: 0;
  }
  .pm-crop-tl { top: 2.5mm; left: 2.5mm; border-top-width: 0.4mm; border-left-width: 0.4mm; }
  .pm-crop-tr { top: 2.5mm; right: 2.5mm; border-top-width: 0.4mm; border-right-width: 0.4mm; }
  .pm-crop-bl { bottom: 2.5mm; left: 2.5mm; border-bottom-width: 0.4mm; border-left-width: 0.4mm; }
  .pm-crop-br { bottom: 2.5mm; right: 2.5mm; border-bottom-width: 0.4mm; border-right-width: 0.4mm; }
  .pm-running-ftr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 8.5px;
    color: ${escapeHtml(palette.muted)};
    border-top: 1px solid ${escapeHtml(palette.border)};
    padding-top: 2.5mm;
    margin-top: 4mm;
  }
  .pm-page-no { font-family: ui-monospace, monospace; font-weight: 800; color: ${escapeHtml(palette.ink)}; }

  /* Single-Page Compact Mode */
  .pm-single-hero {
    padding: ${isNarrow ? '5mm' : '7mm'} ${padMm}mm;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .pm-single-hero-inner { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .pm-single-logo { width: 44px; height: 44px; object-fit: cover; border: 1.5px solid rgba(255,255,255,0.35); background: #FFF; }
  .pm-edition { font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.14em; }
  .pm-single-title { margin: 0; font-family: ${palette.headingFont}; font-size: ${isNarrow ? '16px' : '22px'}; font-weight: 800; line-height: 1.15; }
  .pm-single-title-ar { font-size: 13px; font-weight: 700; opacity: 0.9; }
  .pm-single-sub { font-size: 10px; opacity: 0.85; margin-top: 2px; }
  .pm-single-qr { background: #FFF; color: #17132E; padding: 4px; border-radius: 8px; flex-shrink: 0; }
  .pm-single-qr svg { width: 52px; height: 52px; display: block; }
  .pm-single-body { flex: 1; padding: 5mm ${padMm}mm; column-gap: 6mm; overflow: hidden; }
  .pm-single-foot {
    padding: 3mm ${padMm}mm;
    border-top: 1px solid ${escapeHtml(palette.border)};
    font-size: 8.5px;
    color: ${escapeHtml(palette.muted)};
    display: flex;
    justify-content: space-between;
  }

  /* Back Cover */
  .pm-back-cover { padding: ${padMm}mm; justify-content: center; align-items: center; }
  .pm-back-inner {
    flex: 1;
    width: 100%;
    border: 1.5px solid ${escapeHtml(palette.border)};
    border-radius: 6mm;
    padding: ${padMm}mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 10px;
  }
  .pm-back-name { margin: 4px 0 0; font-family: ${palette.headingFont}; font-size: 22px; font-weight: 800; }
  .pm-back-ar { font-size: 16px; color: ${escapeHtml(palette.muted)}; font-weight: 700; }
  .pm-back-qr-box {
    margin: 8px 0;
    padding: 12px;
    border-radius: 14px;
    background: #FFFFFF;
    color: #17132E;
    border: 1px solid ${escapeHtml(palette.border)};
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }
  .pm-back-qr-box svg { width: 112px; height: 112px; display: block; }
  .pm-back-qr-cap { font-size: 9.5px; font-weight: 700; color: #57507A; }
  .pm-back-note { margin: 0; max-width: 75%; font-size: 11px; color: ${escapeHtml(palette.muted)}; line-height: 1.5; }
  .pm-back-meta { font-size: 10px; color: ${escapeHtml(palette.muted)}; line-height: 1.55; }
  .pm-dingzi-stamp { margin-top: 12px; font-size: 9px; font-weight: 700; letter-spacing: 0.08em; color: ${escapeHtml(palette.muted)}; text-transform: lowercase; }

  @media print {
    html, body { background: transparent !important; }
    .pm-sheet { margin: 0 !important; box-shadow: none !important; }
  }
</style>
</head>
<body>
  ${renderedSheets.join('\n')}
</body>
</html>`;

  return {
    html,
    pageLabels,
    widthMm,
    heightMm,
    pageCount: sheetsHtml.length,
    itemCount: totalItemCount,
  };
}

export function printMenuDocument(html: string) {
  printHtmlSlip(html);
}

export function downloadPrintableMenuHtml(venueName: string, html: string, suffix = 'print-menu') {
  if (typeof window === 'undefined') return;
  const slug = (venueName || 'dingzi')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}-${suffix}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}
