import { safeError } from './securityHeaders';
import { workerRequests } from './workerContext';

const lastAlertBySignature = new Map<string, number>();
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;

function readEnv(key: string): string {
  const workerEnv = workerRequests.getStore()?.env as Record<string, unknown> | undefined;
  const fromWorker = workerEnv?.[key];
  if (typeof fromWorker === 'string' && fromWorker.trim()) return fromWorker.trim();
  const fromProc = process.env[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

/**
 * Modular, rate-limited operational error alerting (Slack / Discord / Telegram / PagerDuty webhook or Sentry DSN).
 * Strips credentials/PII via safeError() and caps repeat alerts per signature to once every 5 minutes.
 */
export async function reportOperationalError(input: {
  source: string;
  path?: string;
  status?: number;
  error: unknown;
}): Promise<void> {
  const info = safeError(input.error);
  const signature = `${input.source}:${input.status || 500}:${info.type}:${info.code || 'none'}`;
  const now = Date.now();
  const prev = lastAlertBySignature.get(signature) || 0;
  if (now - prev < ALERT_COOLDOWN_MS) return;
  if (lastAlertBySignature.size > 200) lastAlertBySignature.clear();
  lastAlertBySignature.set(signature, now);

  const webhookUrl = readEnv('ALERT_WEBHOOK_URL');
  if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
    const summary = `[dingzi Alert] ${input.source} HTTP ${input.status || 500} (${info.type}${info.code ? ` / ${info.code}` : ''})${input.path ? ` on ${input.path}` : ''}`;
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: summary,
          content: summary,
          source: input.source,
          path: input.path || null,
          status: input.status || 500,
          error: info,
          at: new Date(now).toISOString(),
        }),
        signal: AbortSignal.timeout(5_000),
      });
      await res.body?.cancel().catch(() => {});
    } catch {
      // Never cascade alerting failures
    }
  }
}
