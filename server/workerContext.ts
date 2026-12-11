import { AsyncLocalStorage } from 'node:async_hooks';
import type { DurableObjectNamespace, ExecutionContext, R2Bucket } from '@cloudflare/workers-types';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '@shared/schema';

export interface WorkerEnvironment {
  APPLICATION_SURFACE: 'public' | 'management';
  HYPERDRIVE: { connectionString: string };
  ASSETS: { fetch(request: Request): Promise<Response> };
  BRANCH_HUB?: DurableObjectNamespace;
  MEDIA_BUCKET?: R2Bucket;
  MEDIA_STORAGE_PROVIDER?: 'r2' | 'supabase';
  MEDIA_OWNER_QUOTA_MB?: string;
  SESSION_SECRET: string;
  PAYMENT_VAULT_KEY?: string;
  PIN_LOOKUP_PEPPER?: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  STORAGE_BUCKET: string;
  PASSWORD_SERVICE_SECRET: string;
  PUBLIC_MENU_ORIGIN?: string;
  MANAGEMENT_ORIGIN?: string;
  FCM_SERVICE_ACCOUNT_JSON?: string;
  APNS_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_BUNDLE_ID?: string;
  APNS_SANDBOX?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM_NUMBER?: string;
  CF_API_TOKEN?: string;
  CF_ZONE_ID?: string;
  CF_CUSTOM_DOMAIN_TARGET?: string;
  RESEND_API_KEY?: string;
  POSTMARK_SERVER_TOKEN?: string;
  EMAIL_FROM?: string;
  EMAIL_WEBHOOK_URL?: string;
  ALERT_WEBHOOK_URL?: string;
  SENTRY_DSN?: string;
  SAAS_BILLING_PAYMENT_BASE_URL?: string;
  STRIPE_SECRET_KEY?: string;
}
export interface WorkerRequestContext {
  db: NodePgDatabase<typeof schema>;
  env: WorkerEnvironment;
  pending: Promise<unknown>[];
  ctx?: ExecutionContext;
}
export const workerRequests = new AsyncLocalStorage<WorkerRequestContext>();
export function workerContext() {
  const context = workerRequests.getStore();
  if (!context) throw new Error('Worker services require an active request');
  return context;
}
// DB-dependent finish listeners must complete before the request's DB connection is closed.
export function deferRequestTask(task: Promise<unknown>) {
  const guarded = task.catch(error => console.error('Deferred request task failed', { type: error?.name, code: error?.code }));
  workerRequests.getStore()?.pending.push(guarded);
  return guarded;
}
// Pure network side effects (Durable Object broadcasts, external webhooks) run in ctx.waitUntil AFTER DB client closes.
export function deferBackgroundTask(task: Promise<unknown>) {
  const guarded = task.catch(error => console.error('Background task failed', { type: error?.name, code: error?.code }));
  const store = workerRequests.getStore();
  if (store?.ctx) {
    store.ctx.waitUntil(guarded);
  } else if (store) {
    store.pending.push(guarded);
  }
  return guarded;
}
