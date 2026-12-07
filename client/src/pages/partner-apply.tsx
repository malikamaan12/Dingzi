import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, Globe, Store } from 'lucide-react';
import { DingziWordmark } from '@/components/staff-brand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import type { OrderingMode } from '@shared/schema';

function slugifyName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export default function PartnerApplyPage() {
  const { toast } = useToast();
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  const [venueName, setVenueName] = useState('');
  const [venueNameAr, setVenueNameAr] = useState('');
  const [desiredSlug, setDesiredSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugStatus, setSlugStatus] = useState<{ available: boolean; suggested?: string } | null>(null);
  const [cuisineType, setCuisineType] = useState('');
  const [cityDistrict, setCityDistrict] = useState('');
  const [branchCountEstimate, setBranchCountEstimate] = useState(1);
  const [orderingMode, setOrderingMode] = useState<OrderingMode>('cart_pay_at_venue');
  const [wantsTables, setWantsTables] = useState(true);
  const [wantsWaitlist, setWantsWaitlist] = useState(true);
  const [wantsCurbside, setWantsCurbside] = useState(false);

  const [contactFirstName, setContactFirstName] = useState('');
  const [contactLastName, setContactLastName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<{ referenceCode: string; venueName: string; desiredSlug: string | null } | null>(
    null,
  );

  useEffect(() => {
    if (!slugTouched) {
      setDesiredSlug(slugifyName(venueName));
    }
  }, [venueName, slugTouched]);

  useEffect(() => {
    const clean = desiredSlug.trim();
    if (clean.length < 2) {
      setSlugStatus(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/public/onboarding/slug-check?slug=${encodeURIComponent(clean)}`);
        if (res.ok) {
          const data = await res.json();
          setSlugStatus({ available: Boolean(data.available), suggested: data.suggested });
        }
      } catch {
        /* non-blocking */
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [desiredSlug]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest('POST', '/api/public/onboarding/apply', {
        venueName: venueName.trim(),
        venueNameAr: venueNameAr.trim() || null,
        desiredSlug: desiredSlug.trim() || null,
        cuisineType: cuisineType.trim() || null,
        cityDistrict: cityDistrict.trim() || null,
        branchCountEstimate: Math.max(1, Math.min(200, Number(branchCountEstimate) || 1)),
        orderingMode,
        wantsTables,
        wantsWaitlist,
        wantsCurbside,
        contactFirstName: contactFirstName.trim(),
        contactLastName: contactLastName.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
        notes: notes.trim() || null,
      });
      const data = await res.json();
      setSubmitted({
        referenceCode: data.referenceCode,
        venueName: data.venueName,
        desiredSlug: data.desiredSlug,
      });
    } catch (err: any) {
      toast({
        title: lang === 'ar' ? 'تعذّر إرسال الطلب' : 'Could not submit application',
        description: err?.message || 'Check required fields and try again.',
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div dir={dir} lang={lang} className="min-h-dvh bg-[#FFFFFF] text-[#17132E]">
      <header className="sticky top-0 z-20 border-b border-[#E5E2F2] bg-white/90 backdrop-blur-md">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center cursor-pointer" aria-label="dingzi home">
            <DingziWordmark tone="light" />
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLang(prev => (prev === 'en' ? 'ar' : 'en'))}
              data-testid="button-apply-lang-toggle"
              className="min-h-11 px-3.5 rounded-full border border-[#E5E2F2] bg-[#F6F5FC] hover:bg-[#EFEAFF] text-xs font-semibold text-[#17132E] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#6236FF]" />
              <span>{lang === 'en' ? 'العربية' : 'English'}</span>
            </button>
            <Link
              href="/"
              className="min-h-11 px-3.5 rounded-full border border-[#E5E2F2] text-xs font-semibold text-[#57507A] hover:text-[#17132E] inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{lang === 'ar' ? 'العودة' : 'Directory'}</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 sm:px-6 py-8 sm:py-12">
        {submitted ? (
          <section
            data-testid="onboarding-application-confirmed"
            className="rounded-3xl bg-[#17132E] text-white border-2 border-[#C8FF42] p-6 sm:p-8 space-y-5 shadow-xl"
          >
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-extrabold">
              <CheckCircle2 className="w-4 h-4" />
              <span>{lang === 'ar' ? 'تم استلام طلب الانضمام' : 'Application Received'}</span>
            </span>

            <div className="space-y-1.5">
              <h1 className="text-2xl sm:text-3xl font-display font-extrabold">
                {lang === 'ar'
                  ? `شكراً! جاري تجهيز مساحة ${submitted.venueName}`
                  : `${submitted.venueName} is queued for launch`}
              </h1>
              <p className="text-sm text-white/80 leading-relaxed">
                {lang === 'ar'
                  ? 'سيقوم فريق دِنغزي بمراجعة طلبك وتفعيل المنيو الرقمي ورموز الطاولات وأرقام دخول الأجهزة اللوحية.'
                  : 'Our platform team will activate your digital menu, table QR discs, lock-screen virtual pagers, and tablet Station PINs.'}
              </p>
            </div>

            <div className="rounded-2xl bg-[#241E42] border border-white/10 p-4 grid sm:grid-cols-2 gap-3 text-xs font-mono">
              <div>
                <span className="text-white/60 block font-sans">
                  {lang === 'ar' ? 'رقم المرجع' : 'Application Reference'}
                </span>
                <strong className="text-base text-[#C8FF42]">{submitted.referenceCode}</strong>
              </div>
              {submitted.desiredSlug && (
                <div>
                  <span className="text-white/60 block font-sans">
                    {lang === 'ar' ? 'الرابط المحجوز' : 'Requested Short Link'}
                  </span>
                  <strong className="text-base text-white">/v/{submitted.desiredSlug}</strong>
                </div>
              )}
            </div>

            <div className="pt-1">
              <Button
                asChild
                className="min-h-11 rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-extrabold cursor-pointer"
              >
                <Link href="/">{lang === 'ar' ? 'استكشاف المطاعم والمقاهي' : 'Explore Live Venues'}</Link>
              </Button>
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFEAFF] text-[#4B1FE0] text-xs font-bold">
                <Store className="w-3.5 h-3.5" />
                <span>
                  {lang === 'ar' ? 'انضم إلى منصة دِنغزي للضيافة' : 'Partner Your Café or Restaurant'}
                </span>
              </span>
              <h1
                style={{ letterSpacing: dir === 'rtl' ? '0' : '-0.025em' }}
                className="text-2xl sm:text-3xl font-display font-extrabold text-[#17132E]"
              >
                {lang === 'ar'
                  ? 'منيو رقمي، طاولات، وجرس استلام على شاشة القفل — بدون أجهزة'
                  : 'Digital menus, table QRs, and lock-screen pagers — zero hardware.'}
              </h1>
              <p className="text-sm text-[#57507A]">
                {lang === 'ar'
                  ? 'أرسل بيانات مقهاك أو مطعمك خلال دقيقة واحدة وسنجهز لك حساب المالك وأرقام دخول الكاشير والمطبخ.'
                  : 'Submit your venue details in 60 seconds. We provision your menu, QR stands, branded receipts, and tablet PINs turnkey.'}
              </p>
            </div>

            <form
              onSubmit={handleSubmit}
              data-testid="form-partner-onboarding-apply"
              className="rounded-3xl border border-[#E5E2F2] bg-[#F6F5FC]/60 p-5 sm:p-7 space-y-6"
            >
              {/* Venue Identity */}
              <div className="space-y-4">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#57507A] flex items-center gap-2">
                  <Store className="w-4 h-4 text-[#6236FF]" />
                  <span>{lang === 'ar' ? '1. بيانات المقهى أو المطعم' : '1. Venue Identity'}</span>
                </h2>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="apply-venue-name">
                      {lang === 'ar' ? 'اسم العلامة (بالإنجليزية) *' : 'Venue Name (English) *'}
                    </Label>
                    <Input
                      id="apply-venue-name"
                      required
                      value={venueName}
                      onChange={e => setVenueName(e.target.value)}
                      placeholder="e.g. Oryx Specialty Coffee"
                      data-testid="input-apply-venue-name"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="apply-venue-ar">
                      {lang === 'ar' ? 'الاسم بالعربية (اختياري)' : 'Arabic Name (optional)'}
                    </Label>
                    <Input
                      id="apply-venue-ar"
                      dir="rtl"
                      value={venueNameAr}
                      onChange={e => setVenueNameAr(e.target.value)}
                      placeholder="مثال: أوريكس للقهوة المختصة"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-4 items-end">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 min-h-5">
                      <Label htmlFor="apply-slug">{lang === 'ar' ? 'الرابط المختصر' : 'Guest Link (/v/…)'}</Label>
                      {slugStatus && (
                        <span
                          className={`text-[11px] font-semibold ${
                            slugStatus.available ? 'text-[#4B1FE0]' : 'text-[#57507A]'
                          }`}
                        >
                          {slugStatus.available ? 'Available' : `Try ${slugStatus.suggested}`}
                        </span>
                      )}
                    </div>
                    <Input
                      id="apply-slug"
                      value={desiredSlug}
                      onChange={e => {
                        setSlugTouched(true);
                        setDesiredSlug(slugifyName(e.target.value));
                      }}
                      placeholder="oryx-coffee"
                      className="min-h-11 bg-white border-[#E5E2F2] font-mono text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center min-h-5">
                      <Label htmlFor="apply-cuisine">{lang === 'ar' ? 'نوع المطبخ / المفهوم' : 'Concept / Cuisine'}</Label>
                    </div>
                    <Input
                      id="apply-cuisine"
                      value={cuisineType}
                      onChange={e => setCuisineType(e.target.value)}
                      placeholder="Specialty Coffee & Bakery"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center min-h-5">
                      <Label htmlFor="apply-branches">{lang === 'ar' ? 'عدد الفروع' : 'Branches'}</Label>
                    </div>
                    <Input
                      id="apply-branches"
                      type="number"
                      min={1}
                      max={200}
                      value={branchCountEstimate}
                      onChange={e => setBranchCountEstimate(Number(e.target.value) || 1)}
                      className="min-h-11 bg-white border-[#E5E2F2] font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="apply-city">{lang === 'ar' ? 'المدينة والحي' : 'City & District'}</Label>
                  <Input
                    id="apply-city"
                    value={cityDistrict}
                    onChange={e => setCityDistrict(e.target.value)}
                    placeholder="Msheireb Downtown, Doha"
                    className="min-h-11 bg-white border-[#E5E2F2]"
                  />
                </div>
              </div>

              {/* Service Mode */}
              <div className="space-y-3 pt-2 border-t border-[#E5E2F2]">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#57507A] flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#6236FF]" />
                  <span>{lang === 'ar' ? '2. طريقة الخدمة المطلوبة' : '2. Preferred Service Flow'}</span>
                </h2>

                <div className="grid sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      ['browse_and_pager', lang === 'ar' ? 'منيو + جرس استلام' : 'Browse + Virtual Pager'],
                      ['cart_pay_at_venue', lang === 'ar' ? 'طلب من الطاولة ودفع بالفرع' : 'Order & Pay at Venue'],
                      ['full_online_checkout', lang === 'ar' ? 'دفع إلكتروني مباشر' : 'Online Card Checkout'],
                    ] as const
                  ).map(([id, title]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setOrderingMode(id)}
                      className={`min-h-12 px-3.5 py-2.5 rounded-2xl border-2 text-xs font-bold text-start transition-colors cursor-pointer ${
                        orderingMode === id
                          ? 'border-[#6236FF] bg-[#EFEAFF] text-[#17132E]'
                          : 'border-[#E5E2F2] bg-white text-[#57507A]'
                      }`}
                    >
                      {title}
                    </button>
                  ))}
                </div>

                <div className="grid sm:grid-cols-3 gap-2.5 text-xs font-medium">
                  <label className="min-h-11 px-3 rounded-xl border border-[#E5E2F2] bg-white flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wantsTables}
                      onChange={e => setWantsTables(e.target.checked)}
                      className="accent-[#6236FF] w-4 h-4"
                    />
                    <span>{lang === 'ar' ? 'طاولات وحجوزات' : 'Dine-In Tables & Bookings'}</span>
                  </label>
                  <label className="min-h-11 px-3 rounded-xl border border-[#E5E2F2] bg-white flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wantsWaitlist}
                      onChange={e => setWantsWaitlist(e.target.checked)}
                      className="accent-[#6236FF] w-4 h-4"
                    />
                    <span>{lang === 'ar' ? 'طابور انتظار ذكي' : 'Walk-In Waitlist'}</span>
                  </label>
                  <label className="min-h-11 px-3 rounded-xl border border-[#E5E2F2] bg-white flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wantsCurbside}
                      onChange={e => setWantsCurbside(e.target.checked)}
                      className="accent-[#6236FF] w-4 h-4"
                    />
                    <span>{lang === 'ar' ? 'استلام من السيارة' : 'Curbside Car Pickup'}</span>
                  </label>
                </div>
              </div>

              {/* Owner Contact */}
              <div className="space-y-4 pt-2 border-t border-[#E5E2F2]">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#57507A]">
                  {lang === 'ar' ? '3. بيانات المالك أو المدير' : '3. Owner / Founder Contact'}
                </h2>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="apply-fname">{lang === 'ar' ? 'الاسم الأول *' : 'First Name *'}</Label>
                    <Input
                      id="apply-fname"
                      required
                      value={contactFirstName}
                      onChange={e => setContactFirstName(e.target.value)}
                      data-testid="input-apply-first-name"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="apply-lname">{lang === 'ar' ? 'اسم العائلة *' : 'Last Name *'}</Label>
                    <Input
                      id="apply-lname"
                      required
                      value={contactLastName}
                      onChange={e => setContactLastName(e.target.value)}
                      data-testid="input-apply-last-name"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="apply-email">{lang === 'ar' ? 'البريد الإلكتروني للعمل *' : 'Work Email *'}</Label>
                    <Input
                      id="apply-email"
                      type="email"
                      required
                      value={contactEmail}
                      onChange={e => setContactEmail(e.target.value)}
                      placeholder="founder@venue.qa"
                      data-testid="input-apply-email"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="apply-phone">{lang === 'ar' ? 'رقم الجوال / واتساب *' : 'Phone / WhatsApp *'}</Label>
                    <Input
                      id="apply-phone"
                      required
                      value={contactPhone}
                      onChange={e => setContactPhone(e.target.value)}
                      placeholder="+974 5500 0000"
                      data-testid="input-apply-phone"
                      className="min-h-11 bg-white border-[#E5E2F2]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="apply-notes">{lang === 'ar' ? 'ملاحظات إضافية (اختياري)' : 'Launch Notes (optional)'}</Label>
                  <Textarea
                    id="apply-notes"
                    rows={2}
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder={
                      lang === 'ar'
                        ? 'مثال: نرغب بالربط مع إيصالات ثنائية اللغة و8 طاولات'
                        : 'e.g. Opening next week in Katara with 8 indoor tables and bilingual receipts'
                    }
                    className="bg-white border-[#E5E2F2]"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  type="submit"
                  disabled={submitting}
                  data-testid="button-submit-onboarding-apply"
                  className="min-h-12 px-7 rounded-2xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-2"
                >
                  <span>
                    {submitting
                      ? lang === 'ar'
                        ? 'جاري الإرسال…'
                        : 'Submitting…'
                      : lang === 'ar'
                        ? 'إرسال طلب الانضمام'
                        : 'Request Turnkey Onboarding'}
                  </span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </Button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
