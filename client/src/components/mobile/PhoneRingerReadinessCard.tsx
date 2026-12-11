import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  Copy,
  Share,
  ShieldCheck,
  Smartphone,
  Vibrate,
  Volume2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { detectDeviceCapabilities } from '@/lib/mobileBridge';
import { playGuestTestChime } from '@/lib/lockScreenRinger';

export function PhoneRingerReadinessCard({
  cafeName,
  ticketCode,
  audioArmed,
  audioInterrupted,
  pushActive,
  pushNote,
  isReadySurface = false,
  language = 'en',
  onEnableAlerts,
  onTestFullAlert,
  testingPending = false,
}: {
  cafeName: string;
  ticketCode: string;
  audioArmed: boolean;
  audioInterrupted: boolean;
  pushActive: boolean;
  pushNote?: string;
  isReadySurface?: boolean;
  language?: 'en' | 'ar';
  onEnableAlerts: () => void | Promise<void>;
  onTestFullAlert?: () => void;
  testingPending?: boolean;
}) {
  const isAr = language === 'ar';
  const caps = useMemo(() => detectDeviceCapabilities(), [audioArmed, pushActive]);
  const [testingChime, setTestingChime] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const fullyArmed = audioArmed && !audioInterrupted;
  const anyAlertReady = fullyArmed || pushActive;

  async function handleQuickVolumeCheck() {
    setTestingChime(true);
    try {
      await playGuestTestChime({ cafeName, ticketCode });
      onTestFullAlert?.();
    } finally {
      window.setTimeout(() => setTestingChime(false), 1800);
    }
  }

  function handleCopySafariLink() {
    if (typeof window === 'undefined') return;
    navigator.clipboard?.writeText(window.location.href).catch(() => {});
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 2200);
  }

  const deviceHeadline = (() => {
    if (audioInterrupted) {
      return isAr
        ? 'تم إيقاف الصوت مؤقتاً (مكالمة أو تطبيق آخر) — اضغط لإعادة التفعيل'
        : 'Ringer paused by another app or call — tap to re-arm';
    }
    if (!audioArmed) {
      return isAr
        ? 'اضغط هنا ليرن هاتفك بصوت عالٍ حتى لو الشاشة مقفلة'
        : 'Tap to arm loud lock-screen ringing (iPhone & Android)';
    }
    if (caps.deviceKind === 'ios_pwa') {
      return isAr
        ? 'آيفون جاهز: رنين الخلفية وإشعارات Apple مفعّلة'
        : 'iPhone Armed: Background speaker + Apple lock-screen push active';
    }
    if (caps.deviceKind === 'ios_safari') {
      return isAr
        ? 'آيفون جاهز للرنين مع قفل الشاشة (أبقِ صفحة Safari مفتوحة)'
        : 'iPhone Armed for Lock Screen (keep Safari open; works even on Silent switch)';
    }
    if (caps.deviceKind === 'ios_other_browser') {
      return isAr
        ? 'رنين آيفون مفعّل في هذا المتصفح (افتحه في Safari لإشعارات الخلفية)'
        : 'iPhone Speaker Armed · Open in Safari + Add to Home Screen for closed-tab Push';
    }
    if (caps.deviceKind === 'android') {
      return pushActive
        ? isAr
          ? 'أندرويد جاهز بالكامل: رنين + اهتزاز + إشعار شاشة القفل'
          : 'Android Fully Armed: Speaker ringer, vibration & lock-screen push active'
        : isAr
          ? 'رنين أندرويد مفعّل — اضغط لتفعيل إشعارات شاشة القفل أيضاً'
          : 'Android Speaker Armed — tap to also allow lock-screen Push notifications';
    }
    return isAr
      ? 'تنبيهات الصوت وشاشة القفل مفعّلة'
      : 'Lock-screen speaker ringer & notifications armed';
  })();

  const cardSurfaceClass = isReadySurface
    ? 'bg-[#241E42] border-white/20 text-white'
    : audioInterrupted
      ? 'bg-[#FFF4F6] border-[#FF4D6D]/45 text-[#17132E]'
      : !audioArmed
        ? 'bg-[#EFEAFF] border-[#6236FF]/45 text-[#17132E]'
        : 'bg-[#F6F5FC] border-[#E5E2F2] text-[#17132E]';

  const mutedTextClass = isReadySurface ? 'text-white/75' : 'text-[#57507A]';

  return (
    <div
      data-testid="card-phone-ringer-readiness"
      className={`mt-5 rounded-2xl border p-3.5 sm:p-4 text-start space-y-3 transition-colors ${cardSurfaceClass}`}
    >
      {/* Top Actionable Status Row */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span
            className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${
              audioInterrupted
                ? 'bg-[#FF4D6D] text-white'
                : fullyArmed
                  ? 'bg-[#C8FF42] text-[#17132E]'
                  : 'bg-[#6236FF] text-white'
            }`}
          >
            {audioInterrupted ? (
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            ) : fullyArmed ? (
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Volume2 className="w-5 h-5" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0">
            <strong className="block text-sm font-bold leading-snug">{deviceHeadline}</strong>
            <span className={`block text-[11px] mt-0.5 leading-relaxed ${mutedTextClass}`}>
              {pushNote ||
                (isAr
                  ? 'ارفع صوت الوسائط ليكون الرنين واضحاً داخل الجيب أو المقهى.'
                  : 'Keep phone media volume up so the bell rings clearly inside your pocket or a busy café.')}
            </span>
          </div>
        </div>
      </div>

      {/* 3-Layer Readiness Telemetry Pills (Dual Cue: Icon + Label) */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
            fullyArmed
              ? isReadySurface
                ? 'bg-[#C8FF42]/20 border-[#C8FF42]/50 text-[#C8FF42]'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : isReadySurface
                ? 'bg-white/10 border-white/15 text-white/80'
                : 'bg-white border-[#E5E2F2] text-[#57507A]'
          }`}
        >
          <Volume2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>
            {fullyArmed
              ? isAr
                ? 'الرنين مفعّل'
                : 'Speaker Armed'
              : isAr
                ? 'اضغط لتفعيل الصوت'
                : 'Speaker Standby'}
          </span>
        </span>

        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
            pushActive
              ? isReadySurface
                ? 'bg-[#C8FF42]/20 border-[#C8FF42]/50 text-[#C8FF42]'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : isReadySurface
                ? 'bg-white/10 border-white/15 text-white/80'
                : 'bg-white border-[#E5E2F2] text-[#57507A]'
          }`}
        >
          <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>
            {pushActive
              ? isAr
                ? 'إشعارات القفل مفعّلة'
                : 'OS Push Active'
              : caps.deviceKind === 'ios_safari'
                ? isAr
                  ? 'آيفون Safari (قفل الشاشة بالصوت)'
                  : 'iPhone Lock Audio'
                : isAr
                  ? 'الإشعارات غير مفعّلة'
                  : 'Push Optional'}
          </span>
        </span>

        {caps.vibrationSupported && (
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border ${
              isReadySurface
                ? 'bg-white/10 border-white/15 text-white/85'
                : 'bg-white border-[#E5E2F2] text-[#57507A]'
            }`}
          >
            <Vibrate className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{isAr ? 'اهتزاز مدعوم' : 'Haptic Buzz'}</span>
          </span>
        )}
      </div>

      {/* Primary 44px+ Action Controls */}
      <div className="flex flex-col min-[440px]:flex-row gap-2">
        <Button
          type="button"
          onClick={() => void onEnableAlerts()}
          data-testid="button-enable-pager-alerts"
          className={`w-full min-[440px]:flex-1 min-h-12 rounded-xl font-bold cursor-pointer gap-2 ${
            !fullyArmed
              ? 'bg-[#6236FF] hover:bg-[#4B1FE0] text-white shadow-sm'
              : isReadySurface
                ? 'bg-white/12 hover:bg-white/20 text-white border border-white/20'
                : 'bg-white hover:bg-[#EFEAFF] text-[#17132E] border border-[#E5E2F2]'
          }`}
        >
          {fullyArmed ? (
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
          ) : (
            <BellRing className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {audioInterrupted
              ? isAr
                ? 'إعادة تفعيل الرنين الآن'
                : 'Re-Arm Lock-Screen Ring'
              : fullyArmed && (pushActive || caps.deviceKind === 'ios_safari')
                ? isAr
                  ? 'رنين شاشة القفل مفعّل'
                  : 'Lock-Screen Ring Active'
                : isAr
                  ? 'تفعيل الرنين وإشعارات القفل'
                  : 'Enable Lock-Screen Ring & Push'}
          </span>
        </Button>

        <Button
          type="button"
          variant="outline"
          disabled={testingChime || testingPending}
          onClick={() => void handleQuickVolumeCheck()}
          data-testid="button-test-pager-ring"
          className={`w-full min-[440px]:w-auto min-h-12 px-4 rounded-xl font-semibold cursor-pointer gap-1.5 shrink-0 ${
            isReadySurface
              ? 'border-white/25 bg-[#17132E] text-white hover:bg-[#312959]'
              : 'border-[#E5E2F2] bg-white text-[#17132E] hover:bg-[#EFEAFF]'
          }`}
        >
          <Volume2 className="w-4 h-4 text-[#6236FF] dark:text-[#C8FF42]" aria-hidden="true" />
          <span>
            {testingChime || testingPending
              ? isAr
                ? 'يرن الآن…'
                : 'Ringing…'
              : isAr
                ? 'تجربة الصوت'
                : 'Test Ring'}
          </span>
        </Button>
      </div>

      {/* Tailored iPhone Guidance (Compact, actionable, never spammy) */}
      {caps.deviceKind === 'ios_safari' && !pushActive && (
        <div
          className={`rounded-xl px-3 py-2 text-[11px] flex items-start gap-2 ${
            isReadySurface ? 'bg-white/10 text-white/85' : 'bg-white/85 border border-[#E5E2F2] text-[#57507A]'
          }`}
        >
          <Share className="w-3.5 h-3.5 text-[#6236FF] shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {isAr ? (
              <>
                <strong>نصيحة آيفون:</strong> أبقِ هذه الصفحة مفتوحة حتى لو أقفلت الشاشة. لتلقي تنبيهات Apple حتى عند إغلاق Safari، اضغط <strong>مشاركة ← إضافة إلى الشاشة الرئيسية</strong>.
              </>
            ) : (
              <>
                <strong>iPhone tip:</strong> Your phone rings while locked if Safari stays open. For closed-app Apple Push, tap <strong>Share → Add to Home Screen</strong>.
              </>
            )}
          </span>
        </div>
      )}

      {caps.deviceKind === 'ios_other_browser' && (
        <div
          className={`rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            isReadySurface ? 'bg-white/10 text-white/85' : 'bg-white/85 border border-[#E5E2F2] text-[#57507A]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5 text-[#6236FF] shrink-0" aria-hidden="true" />
            <span>
              {isAr
                ? 'افتح الرابط في Safari لتفعيل إشعارات آيفون الكاملة.'
                : 'Open this pass in Safari for full iPhone lock-screen support.'}
            </span>
          </span>
          <button
            type="button"
            onClick={handleCopySafariLink}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#6236FF] text-white font-bold cursor-pointer"
          >
            {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copiedUrl ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ الرابط' : 'Copy Link'}</span>
          </button>
        </div>
      )}

      {!anyAlertReady && caps.notificationPermission === 'denied' && (
        <p className={`text-[11px] ${mutedTextClass}`}>
          {isAr
            ? 'إشعارات المتصفح محظورة في إعدادات جهازك — سيعمل رنين الصوت الخلفي عند الضغط على الزر أعلاه.'
            : 'Browser notifications are blocked in phone settings — tapping Enable above still arms full lock-screen speaker ringing.'}
        </p>
      )}
    </div>
  );
}
