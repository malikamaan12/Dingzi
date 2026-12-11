import { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Flame, Plus } from 'lucide-react';
import { MenuImage } from '@/components/menu/GuestMenuParts';
import { localizedEntityText, useMenuLanguage } from '@/lib/menuLanguage';
import { formatCurrencyForLocale } from '@shared/venueConfig';
import type { Category, MenuItem, PriceVariant, PublicCafe } from '@shared/schema';

interface OpenBookMenuViewProps {
  restaurant: PublicCafe;
  categories: Category[];
  items: MenuItem[];
  variantsByItem: Map<string, PriceVariant[]>;
  today: string;
  currencySymbolAr?: string | null;
  orderingEnabled: boolean;
  cartQtyByItemId: Map<string, number>;
  canQuickAddItem: (item: MenuItem) => boolean;
  onOpenItem: (item: MenuItem) => void;
  onQuickAdd: (item: MenuItem) => void;
}

interface BookPageModel {
  id: string;
  pageNumber: number;
  categoryTitle: string;
  categoryTitleAr?: string | null;
  items: MenuItem[];
}

export function OpenBookMenuView({
  restaurant,
  categories,
  items,
  variantsByItem,
  today,
  currencySymbolAr,
  orderingEnabled,
  cartQtyByItemId,
  canQuickAddItem,
  onOpenItem,
  onQuickAdd,
}: OpenBookMenuViewProps) {
  const { language, dir, t, label } = useMenuLanguage();
  const [spreadIndex, setSpreadIndex] = useState(0);

  const pages = useMemo<BookPageModel[]>(() => {
    const out: BookPageModel[] = [];
    let num = 1;
    for (const cat of categories) {
      const catItems = items.filter(i => i.categoryId === cat.id);
      if (!catItems.length) continue;
      // Split large chapters into comfortable 7-item book pages
      for (let i = 0; i < catItems.length; i += 7) {
        const chunk = catItems.slice(i, i + 7);
        const title = localizedEntityText(language, cat.title, cat.titleAr, label);
        out.push({
          id: `${cat.id}-${i}`,
          pageNumber: num++,
          categoryTitle: i > 0 ? `${title} · ${Math.floor(i / 7) + 1}` : title,
          categoryTitleAr: cat.titleAr,
          items: chunk,
        });
      }
    }
    return out;
  }, [categories, items, language, label]);

  const totalSpreads = Math.max(1, Math.ceil(pages.length / 2));

  useEffect(() => {
    if (spreadIndex >= totalSpreads) setSpreadIndex(0);
  }, [spreadIndex, totalSpreads]);

  const leftPage = pages[spreadIndex * 2] || null;
  const rightPage = pages[spreadIndex * 2 + 1] || null;
  const curLabel = formatCurrencyForLocale(restaurant.currency, language, currencySymbolAr);

  const renderItemPrice = (item: MenuItem) => {
    if (item.hasMultiplePricing) {
      const vars = variantsByItem.get(item.id) || [];
      const min = vars.length
        ? Math.min(...vars.map(v => Number(v.price) * (1 - Number(v.discount || 0) / 100)))
        : Number(item.price);
      return `${language === 'ar' ? 'من ' : 'from '}${min.toFixed(2)} ${curLabel}`;
    }
    const net = Number(item.price) * (1 - Number(item.discount || 0) / 100);
    return `${net.toFixed(2)} ${curLabel}`;
  };

  const renderBookPage = (page: BookPageModel | null, side: 'left' | 'right') => {
    if (!page) {
      return (
        <div className="min-h-[420px] p-6 sm:p-8 flex flex-col items-center justify-center text-center bg-[#FAF8F4] text-[#57507A]">
          <BookOpen className="w-8 h-8 text-[#6236FF]/40 mb-3" />
          <p className="font-display font-bold text-[#17132E] text-lg">
            {localizedEntityText(language, restaurant.name, restaurant.nameAr, label)}
          </p>
          <p className="text-xs mt-1 max-w-xs">
            {language === 'ar'
              ? 'شكراً لتصفحك قائمتنا — اضغط على أي صنف للطلب الفوري.'
              : 'End of menu — tap any item on previous pages to customize or order.'}
          </p>
        </div>
      );
    }

    return (
      <div
        className={`relative min-h-[440px] p-5 sm:p-8 flex flex-col justify-between bg-[#FFFDFA] text-[#17132E] ${
          side === 'left'
            ? 'lg:border-e border-[#E5E2F2] lg:shadow-[inset_-14px_0_24px_-18px_rgba(23,19,46,0.16)]'
            : 'lg:shadow-[inset_14px_0_24px_-18px_rgba(23,19,46,0.16)]'
        }`}
      >
        <div className="space-y-4">
          <div className="flex items-baseline justify-between gap-3 pb-3 border-b-2 border-[#17132E]/12">
            <h2 className="text-xl sm:text-2xl font-display font-extrabold tracking-tight text-[#17132E]">
              {page.categoryTitle}
            </h2>
            <span className="font-mono text-[11px] font-semibold text-[#57507A] uppercase tracking-widest">
              {language === 'ar' ? `صفحة ${page.pageNumber}` : `p. ${page.pageNumber}`}
            </span>
          </div>

          <ul className="divide-y divide-dashed divide-[#E5E2F2]">
            {page.items.map(item => {
              const name = localizedEntityText(language, item.name, item.nameAr, label);
              const desc =
                item.description || item.descriptionAr
                  ? localizedEntityText(language, item.description || '', item.descriptionAr, label)
                  : '';
              const qty = cartQtyByItemId.get(item.id) || 0;
              return (
                <li
                  key={item.id}
                  className="py-3 flex items-start gap-3 group"
                >
                  {item.imageUrl && (
                    <button
                      type="button"
                      onClick={() => onOpenItem(item)}
                      className="w-12 h-12 rounded-xl overflow-hidden border border-[#E5E2F2] shrink-0 cursor-pointer"
                    >
                      <MenuImage item={item} category={page.categoryTitle} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenItem(item)}
                    className="flex-1 min-w-0 text-start cursor-pointer"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-sm sm:text-[15px] text-[#17132E] group-hover:text-[#4B1FE0] transition-colors inline-flex items-center gap-1.5">
                        <bdi>{name}</bdi>
                        {item.specialDate === today && (
                          <Flame className="w-3.5 h-3.5 text-[#6236FF] shrink-0" aria-hidden="true" />
                        )}
                      </span>
                      <span className="font-mono font-bold text-xs sm:text-sm text-[#4B1FE0] shrink-0">
                        <bdi dir="ltr">{renderItemPrice(item)}</bdi>
                      </span>
                    </div>
                    {desc && (
                      <p className="text-xs text-[#57507A] line-clamp-2 mt-0.5 leading-relaxed">
                        <bdi>{desc}</bdi>
                      </p>
                    )}
                  </button>
                  {orderingEnabled && (
                    <button
                      type="button"
                      onClick={() => (canQuickAddItem(item) ? onQuickAdd(item) : onOpenItem(item))}
                      aria-label={t('View {name}', { name })}
                      className={`min-h-10 min-w-10 px-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                        qty > 0
                          ? 'bg-[#6236FF] text-white border-[#6236FF]'
                          : 'bg-[#F6F5FC] text-[#17132E] border-[#E5E2F2] hover:bg-[#EFEAFF]'
                      }`}
                    >
                      {qty > 0 ? qty : <Plus className="w-4 h-4" />}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="pt-4 mt-4 border-t border-[#E5E2F2] flex items-center justify-between text-[11px] text-[#57507A] font-mono">
          <span>{localizedEntityText(language, restaurant.name, restaurant.nameAr, label)}</span>
          <span>{String(page.pageNumber).padStart(2, '0')} / {String(pages.length).padStart(2, '0')}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4" data-testid="guest-open-book-view">
      {/* Chapter Quick Jump Bar */}
      {totalSpreads > 1 && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: totalSpreads }, (_, idx) => {
              const p1 = pages[idx * 2];
              const active = idx === spreadIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSpreadIndex(idx)}
                  className={`min-h-10 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#17132E] text-white border-[#17132E]'
                      : 'bg-white text-[#17132E] border-[#E5E2F2] hover:bg-[#EFEAFF]'
                  }`}
                >
                  {p1 ? p1.categoryTitle : `${idx + 1}`}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={spreadIndex <= 0}
              onClick={() => setSpreadIndex(s => Math.max(0, s - 1))}
              aria-label={language === 'ar' ? 'الصفحة السابقة' : 'Previous spread'}
              className="min-h-11 px-3 rounded-xl border border-[#E5E2F2] bg-white text-[#17132E] text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer hover:bg-[#EFEAFF]"
            >
              {dir === 'rtl' ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              <span>{language === 'ar' ? 'السابق' : 'Prev'}</span>
            </button>
            <span className="font-mono text-xs font-bold px-2 text-[#57507A]">
              {spreadIndex + 1} / {totalSpreads}
            </span>
            <button
              type="button"
              disabled={spreadIndex >= totalSpreads - 1}
              onClick={() => setSpreadIndex(s => Math.min(totalSpreads - 1, s + 1))}
              aria-label={language === 'ar' ? 'الصفحة التالية' : 'Next spread'}
              className="min-h-11 px-3 rounded-xl border border-[#E5E2F2] bg-white text-[#17132E] text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer hover:bg-[#EFEAFF]"
            >
              <span>{language === 'ar' ? 'التالي' : 'Next'}</span>
              {dir === 'rtl' ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      {/* Open Two-Page Book Spread */}
      <div
        key={spreadIndex}
        className="guest-book-spread rounded-3xl border-2 border-[#17132E]/15 bg-[#17132E]/5 p-1.5 sm:p-2.5 shadow-lg overflow-hidden"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 rounded-2xl overflow-hidden border border-[#E5E2F2] bg-[#FFFDFA]">
          {renderBookPage(leftPage, 'left')}
          {renderBookPage(rightPage, 'right')}
        </div>
      </div>
    </div>
  );
}
