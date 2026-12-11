import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Languages } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type StaffLanguage = 'en' | 'ar';

const STORAGE_KEY = 'dingzi-staff-language';

/**
 * Single declarative bilingual dictionary for the Staff Operations Portal.
 * Keeps UI components free of hardcoded language ternaries.
 */
const STAFF_DICTIONARY: Readonly<Record<string, { en: string; ar: string }>> = {
  'Live Service': { en: 'Live Service', ar: 'الخدمة المباشرة' },
  'Menu & Floor': { en: 'Menu & Floor', ar: 'القائمة والصالة' },
  'Venue Setup': { en: 'Venue Setup', ar: 'إعداد الفرع' },
  'Platform': { en: 'Platform', ar: 'المنصة' },
  'Portfolio Overview': { en: 'Portfolio Overview', ar: 'نظرة عامة على الفروع' },
  'Branch Overview': { en: 'Branch Overview', ar: 'لوحة الفرع' },
  'Front Desk': { en: 'Front Desk', ar: 'مكتب الاستقبال' },
  'Counter Orders': { en: 'Counter Orders', ar: 'طلبات الكاونتر' },
  'Tables & Seating': { en: 'Tables & Seating', ar: 'الطاولات والحجوزات' },
  'Curbside Cars': { en: 'Curbside Cars', ar: 'خدمة السيارات' },
  'Kitchen Prep': { en: 'Kitchen Prep', ar: 'شاشة التحضير' },
  'Pager Queue': { en: 'Pager Queue', ar: 'طابور النداء' },
  'Customer QR Screen': { en: 'Customer QR Screen', ar: 'شاشة QR للعملاء' },
  'Menu Items': { en: 'Menu Items', ar: 'أصناف القائمة' },
  'Categories': { en: 'Categories', ar: 'الفئات' },
  'Global Menu Library': { en: 'Global Menu Library', ar: 'مكتبة القوائم العامة' },
  'QR & NFC Tags': { en: 'QR & NFC Tags', ar: 'رموز QR و NFC' },
  'Venue & Brand': { en: 'Venue & Brand', ar: 'الهوية والفرع' },
  'Ordering, Payments & POS': { en: 'Ordering, Payments & POS', ar: 'الطلب والدفع و POS' },
  'Branch Analytics': { en: 'Branch Analytics', ar: 'تحليلات الفرع' },
  'Push & Mobile App': { en: 'Push & Mobile App', ar: 'التنبيهات والتطبيق' },
  'Team & PINs': { en: 'Team & PINs', ar: 'الفريق وأرقام PIN' },
  'Account & Backup': { en: 'Account & Backup', ar: 'الحساب والنسخ الاحتياطي' },
  'All Venues': { en: 'All Venues', ar: 'جميع الفروع' },
  'Platform Accounts': { en: 'Platform Accounts', ar: 'حسابات المنصة' },
  'Platform Settings': { en: 'Platform Settings', ar: 'إعدادات المنصة' },
  'Access Audit': { en: 'Access Audit', ar: 'سجل الدخول' },
  'My Account': { en: 'My Account', ar: 'حسابي' },
  'Sign out': { en: 'Sign out', ar: 'تسجيل الخروج' },
  'Signing out…': { en: 'Signing out…', ar: 'جارٍ الخروج…' },
  'Return to Platform': { en: 'Return to Platform', ar: 'العودة إلى المنصة' },
  'Open Branch': { en: 'Open Branch', ar: 'فتح الفرع' },
  'Orders Paused': { en: 'Orders Paused', ar: 'الطلبات متوقفة مؤقتاً' },
  'Pause Orders': { en: 'Pause Orders', ar: 'إيقاف الطلبات مؤقتاً' },
  'Resume Orders': { en: 'Resume Orders', ar: 'استئناف الطلبات' },
  'Pause 15 min': { en: 'Pause 15 min', ar: 'إيقاف 15 دقيقة' },
  'Pause 30 min': { en: 'Pause 30 min', ar: 'إيقاف 30 دقيقة' },
  'Pause 60 min': { en: 'Pause 60 min', ar: 'إيقاف 60 دقيقة' },
  'Pause Until Resumed': { en: 'Pause Until Resumed', ar: 'إيقاف حتى الاستئناف' },
  'Desk': { en: 'Desk', ar: 'الاستقبال' },
  'Orders': { en: 'Orders', ar: 'الطلبات' },
  'Prep': { en: 'Prep', ar: 'التحضير' },
  'Tables': { en: 'Tables', ar: 'الطاولات' },
  'Pagers': { en: 'Pagers', ar: 'النداء' },
  'Menu': { en: 'Menu', ar: 'القائمة' },
  'Venues': { en: 'Venues', ar: 'الفروع' },
  'Onboard': { en: 'Onboard', ar: 'إضافة فرع' },
  'Accounts': { en: 'Accounts', ar: 'الحسابات' },
  'Library': { en: 'Library', ar: 'المكتبة' },
  'CMS': { en: 'CMS', ar: 'المحتوى' },
  'Kitchen': { en: 'Kitchen', ar: 'المطبخ' },
  'Queue': { en: 'Queue', ar: 'الطابور' },
  'Curbside': { en: 'Curbside', ar: 'السيارات' },
  'QR Screen': { en: 'QR Screen', ar: 'شاشة QR' },
  'Portfolio': { en: 'Portfolio', ar: 'المجموعة' },
  'Branch': { en: 'Branch', ar: 'الفرع' },
  'Overview': { en: 'Overview', ar: 'اللوحة' },
};

interface StaffLanguageContextValue {
  lang: StaffLanguage;
  dir: 'ltr' | 'rtl';
  setLang: (next: StaffLanguage) => void;
  toggleLang: () => void;
  t: (key: string) => string;
}

const StaffLanguageContext = createContext<StaffLanguageContextValue>({
  lang: 'en',
  dir: 'ltr',
  setLang: () => {},
  toggleLang: () => {},
  t: key => key,
});

export function StaffLanguageProvider({
  defaultLang = 'en',
  children,
}: {
  defaultLang?: StaffLanguage;
  children: ReactNode;
}) {
  const [lang, setLangState] = useState<StaffLanguage>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'ar') return saved;
    } catch {
      // ignore storage restrictions
    }
    return defaultLang;
  });

  const setLang = (next: StaffLanguage) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const toggleLang = () => setLang(lang === 'en' ? 'ar' : 'en');
  const dir: 'ltr' | 'rtl' = lang === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);

  const t = (key: string) => STAFF_DICTIONARY[key]?.[lang] ?? key;

  return (
    <StaffLanguageContext.Provider value={{ lang, dir, setLang, toggleLang, t }}>
      {children}
    </StaffLanguageContext.Provider>
  );
}

export function useStaffLanguage() {
  return useContext(StaffLanguageContext);
}

export function StaffLanguageToggle({ className = '' }: { className?: string }) {
  const { lang, toggleLang } = useStaffLanguage();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={toggleLang}
      aria-label={lang === 'en' ? 'Switch staff portal to Arabic' : 'Switch staff portal to English'}
      data-testid="button-staff-language-toggle"
      className={`min-h-11 px-3 rounded-xl gap-1.5 text-xs font-semibold cursor-pointer ${className}`}
    >
      <Languages className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>{lang === 'en' ? 'عربي' : 'EN'}</span>
    </Button>
  );
}
