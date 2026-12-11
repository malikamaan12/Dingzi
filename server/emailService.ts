import { workerRequests } from './workerContext';

function readEnv(key: string): string {
  const workerEnv = workerRequests.getStore()?.env as Record<string, unknown> | undefined;
  const fromWorker = workerEnv?.[key];
  if (typeof fromWorker === 'string' && fromWorker.trim()) return fromWorker.trim();
  const fromProc = process.env[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

export function getEmailTransportStatus() {
  const resend = Boolean(readEnv('RESEND_API_KEY'));
  const postmark = Boolean(readEnv('POSTMARK_SERVER_TOKEN'));
  const webhook = Boolean(readEnv('EMAIL_WEBHOOK_URL'));
  return {
    resend,
    postmark,
    webhook,
    configured: resend || postmark || webhook,
    from: readEnv('EMAIL_FROM') || 'noreply@dingzi.app',
  };
}

export interface TransactionalEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Modular, zero-dependency transactional email dispatcher (Cloudflare Workers & Node compatible).
 * Supports Resend, Postmark, or a custom HTTPS email relay webhook configured via environment variables.
 */
export async function sendTransactionalEmail(
  input: TransactionalEmailInput,
): Promise<{ sent: boolean; provider: 'resend' | 'postmark' | 'webhook' | 'unconfigured' }> {
  const from = readEnv('EMAIL_FROM') || 'dingzi <noreply@dingzi.app>';

  const resendKey = readEnv('RESEND_API_KEY');
  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel().catch(() => {});
      return { sent: res.ok, provider: 'resend' };
    } catch {
      return { sent: false, provider: 'resend' };
    }
  }

  const postmarkToken = readEnv('POSTMARK_SERVER_TOKEN');
  if (postmarkToken) {
    try {
      const res = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          'X-Postmark-Server-Token': postmarkToken,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          From: from,
          To: input.to,
          Subject: input.subject,
          HtmlBody: input.html,
          TextBody: input.text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel().catch(() => {});
      return { sent: res.ok, provider: 'postmark' };
    } catch {
      return { sent: false, provider: 'postmark' };
    }
  }

  const webhookUrl = readEnv('EMAIL_WEBHOOK_URL');
  if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, ...input }),
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel().catch(() => {});
      return { sent: res.ok, provider: 'webhook' };
    } catch {
      return { sent: false, provider: 'webhook' };
    }
  }

  return { sent: false, provider: 'unconfigured' };
}
