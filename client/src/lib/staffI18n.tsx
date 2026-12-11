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
  // Auth & Login
  'Hospitality Operations': { en: 'Hospitality Operations', ar: 'إدارة عمليات الضيافة' },
  'Work Email': { en: 'Work Email', ar: 'البريد الإلكتروني' },
  'Station PIN': { en: 'Station PIN', ar: 'رمز PIN للمحطة' },
  'Email address': { en: 'Email address', ar: 'البريد الإلكتروني' },
  'Password': { en: 'Password', ar: 'كلمة المرور' },
  'Forgot password?': { en: 'Forgot password?', ar: 'نسيت كلمة المرور؟' },
  'Sign in to dingzi': { en: 'Sign in to dingzi', ar: 'تسجيل الدخول إلى dingzi' },
  'Signing in…': { en: 'Signing in…', ar: 'جارٍ تسجيل الدخول…' },
  'Venue Slug or Name': { en: 'Venue Slug or Name', ar: 'معرّف أو اسم الفرع' },
  '6-Digit Reception / Station PIN': { en: '6-Digit Reception / Station PIN', ar: 'رمز PIN المكون من 6 أرقام' },
  '6-Digit Authenticator Code (2FA)': { en: '6-Digit Authenticator Code (2FA)', ar: 'رمز التحقق الثنائي (6 أرقام)' },
  'Send Password Reset Link': { en: 'Send Password Reset Link', ar: 'إرسال رابط إعادة التعيين' },
  'Back to sign in': { en: 'Back to sign in', ar: 'العودة لتسجيل الدخول' },
  // Front Desk & Pagers
  'Pagers & Pickup': { en: 'Pagers & Pickup', ar: 'أجهزة النداء والاستلام' },
  'Unpaid Bills': { en: 'Unpaid Bills', ar: 'فواتير غير مدفوعة' },
  'Waitlist & Bookings': { en: 'Waitlist & Bookings', ar: 'قائمة الانتظار والحجوزات' },
  'Give Guest a Pager': { en: 'Give Guest a Pager', ar: 'إصدار نداء لضيف' },
  'Guest Name or Receipt # (optional)': { en: 'Guest Name or Receipt # (optional)', ar: 'اسم الضيف أو رقم الفاتورة (اختياري)' },
  'Dispatch Cars': { en: 'Dispatch Cars', ar: 'توصيل للسيارات' },
  'Virtual Pager & Order Queue': { en: 'Virtual Pager & Order Queue', ar: 'طابور النداء الافتراضي والطلبات' },
  'Arm Device Push': { en: 'Arm Device Push', ar: 'تفعيل تنبيهات الجهاز' },
  'Counter Kiosk Display': { en: 'Counter Kiosk Display', ar: 'شاشة عرض الكاونتر' },
  'Exit Counter Kiosk': { en: 'Exit Counter Kiosk', ar: 'إغلاق شاشة الكاونتر' },
  'Clear Overdue': { en: 'Clear Overdue', ar: 'مسح التذاكر المتأخرة' },
  // Kitchen Prep KDS
  'Active Prep Board': { en: 'Active Prep Board', ar: 'لوحة التحضير النشطة' },
  'On Pass': { en: 'On Pass', ar: 'جاهز للتسليم' },
  'Barista prep & runner station': { en: 'Barista prep & runner station', ar: 'محطة الباريستا والمطبخ' },
  'Live': { en: 'Live', ar: 'متصل مباشر' },
  'Reconnecting': { en: 'Reconnecting', ar: 'إعادة الاتصال' },
  // Counter Orders & Bills
  'Counter Orders & Bills': { en: 'Counter Orders & Bills', ar: 'طلبات الكاونتر والفواتير' },
  'New Counter Order': { en: 'New Counter Order', ar: 'طلب كاونتر جديد' },
  'Promo Codes': { en: 'Promo Codes', ar: 'رموز الخصم' },
  'Shift Z-Report & CSV': { en: 'Shift Z-Report & CSV', ar: 'تقرير الوردية Z و CSV' },
  'Total Orders': { en: 'Total Orders', ar: 'إجمالي الطلبات' },
  'All Orders': { en: 'All Orders', ar: 'جميع الطلبات' },
  'Paid': { en: 'Paid', ar: 'مدفوع' },
  'Unpaid': { en: 'Unpaid', ar: 'غير مدفوع' },
  'Refunded': { en: 'Refunded', ar: 'مسترد' },
  'Guest QR': { en: 'Guest QR', ar: 'رمز QR للضيف' },
  'Edit Items': { en: 'Edit Items', ar: 'تعديل الأصناف' },
  'Move Table': { en: 'Move Table', ar: 'نقل الطاولة' },
  'Settle': { en: 'Settle', ar: 'تحصيل' },
  'Refund': { en: 'Refund', ar: 'استرداد' },
  'Split Bill': { en: 'Split Bill', ar: 'تقسيم الفاتورة' },
  'Receipt': { en: 'Receipt', ar: 'الفاتورة' },
  // Tables & Categories
  'Notify waiting guests, seat reservations, and view floor tables.': {
    en: 'Notify waiting guests, seat reservations, and view floor tables.',
    ar: 'تنبيه الضيوف بالانتظار وتسكين الحجوزات وإدارة طاولات الصالة.',
  },
  'Menu Categories & KDS Routing': { en: 'Menu Categories & KDS Routing', ar: 'فئات القائمة وتوجيه المطبخ' },
  'Create category': { en: 'Create category', ar: 'إضافة فئة جديدة' },
  'TV & Print Studio': { en: 'TV & Print Studio', ar: 'شاشات TV وطباعة القائمة' },
  'TV, Print & Live Menu Studio': { en: 'TV, Print & Live Menu Studio', ar: 'استوديو شاشات TV وطباعة وعرض القائمة' },
  'TV Message': { en: 'TV Message', ar: 'رسالة لشاشة TV' },
  'TV Announcement': { en: 'TV Announcement', ar: 'إعلان على شاشة TV' },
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
