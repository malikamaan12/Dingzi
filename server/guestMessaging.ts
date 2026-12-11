import { workerRequests } from './workerContext';

function readEnv(key: string): string {
  const workerEnv = workerRequests.getStore()?.env as Record<string, unknown> | undefined;
  const fromWorker = workerEnv?.[key];
  if (typeof fromWorker === 'string' && fromWorker.trim()) return fromWorker.trim();
  const fromProc = process.env[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

export function normalizeE164Phone(raw?: string | null, defaultCountryCode = '974'): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[\s().-]+/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1).replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (cleaned.startsWith('00')) {
    const digits = cleaned.slice(2).replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return null;
  // Standard 8-digit Qatar local mobile number (e.g. 55123456 -> +97455123456)
  if (digits.length === 8 && defaultCountryCode) {
    return `+${defaultCountryCode}${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function buildWhatsappDeepLink(phone?: string | null, message?: string): string | null {
  const e164 = normalizeE164Phone(phone);
  if (!e164) return null;
  const waDigits = e164.replace(/^\+/, '');
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${waDigits}${query}`;
}

export function extractFallbackPhoneFromNotes(notes?: string | null): string | null {
  if (!notes) return null;
  const m = notes.match(/\[ALERT_PHONE:(\+[0-9]{8,15})\]/);
  return m ? m[1] : null;
}

export function mergeFallbackPhoneIntoNotes(existingNotes: string | null | undefined, phoneE164: string): string {
  const cleaned = (existingNotes || '').replace(/\s*\[ALERT_PHONE:\+[0-9]{8,15}\]/g, '').trim();
  const tag = `[ALERT_PHONE:${phoneE164}]`;
  return cleaned ? `${cleaned} ${tag}`.slice(0, 500) : tag;
}

export function getMessagingTransportStatus() {
  const whatsappCloudConfigured = Boolean(
    readEnv('WHATSAPP_PHONE_NUMBER_ID') && readEnv('WHATSAPP_ACCESS_TOKEN'),
  );
  const twilioConfigured = Boolean(
    readEnv('TWILIO_ACCOUNT_SID') && readEnv('TWILIO_AUTH_TOKEN') && readEnv('TWILIO_FROM_NUMBER'),
  );
  return {
    whatsappCloudConfigured,
    twilioConfigured,
    anyConfigured: whatsappCloudConfigured || twilioConfigured,
  };
}

export interface GuestReadyMessageInput {
  phone?: string | null;
  cafeName: string;
  ticketCode: string;
  subtitle?: string | null;
  trackingUrl?: string | null;
  kind: 'pager' | 'waitlist';
}

export async function dispatchGuestReadyFallbackMessage(
  input: GuestReadyMessageInput,
): Promise<{ attempted: boolean; delivered: boolean; provider: 'whatsapp_cloud' | 'twilio' | 'none' }> {
  const toE164 = normalizeE164Phone(input.phone);
  if (!toE164) return { attempted: false, delivered: false, provider: 'none' };

  const headline =
    input.kind === 'waitlist'
      ? `${input.cafeName}: Your table (${input.ticketCode}) is READY!`
      : `${input.cafeName}: Order ${input.ticketCode} is READY for pickup!`;
  const detail = input.subtitle?.trim() ? `\n${input.subtitle.trim()}` : '';
  const link = input.trackingUrl ? `\nLive pass: ${input.trackingUrl}` : '';
  const bodyText = `${headline}${detail}${link}`;

  // 1) Meta WhatsApp Business Cloud API
  const waPhoneId = readEnv('WHATSAPP_PHONE_NUMBER_ID');
  const waToken = readEnv('WHATSAPP_ACCESS_TOKEN');
  if (waPhoneId && waToken) {
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(waPhoneId)}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${waToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toE164.replace(/^\+/, ''),
          type: 'text',
          text: { preview_url: false, body: bodyText },
        }),
        signal: AbortSignal.timeout(8_000),
      });
      await res.body?.cancel().catch(() => {});
      if (res.ok) return { attempted: true, delivered: true, provider: 'whatsapp_cloud' };
    } catch {
      // Fall through to Twilio if configured
    }
  }

  // 2) Twilio SMS or Twilio WhatsApp (`TWILIO_FROM_NUMBER` starting with `whatsapp:` sends WhatsApp)
  const twSid = readEnv('TWILIO_ACCOUNT_SID');
  const twToken = readEnv('TWILIO_AUTH_TOKEN');
  const twFrom = readEnv('TWILIO_FROM_NUMBER');
  if (twSid && twToken && twFrom) {
    try {
      const isWa = twFrom.toLowerCase().startsWith('whatsapp:');
      const form = new URLSearchParams({
        To: isWa ? `whatsapp:${toE164}` : toE164,
        From: twFrom,
        Body: bodyText,
      });
      const auth = Buffer.from(`${twSid}:${twToken}`, 'utf8').toString('base64');
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8_000),
        },
      );
      await res.body?.cancel().catch(() => {});
      return { attempted: true, delivered: res.ok, provider: 'twilio' };
    } catch {
      return { attempted: true, delivered: false, provider: 'twilio' };
    }
  }

  return { attempted: false, delivered: false, provider: 'none' };
}
