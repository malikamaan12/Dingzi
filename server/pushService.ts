import { eq } from 'drizzle-orm';
import { db } from './db';
import { platformSettings, pushSubscriptions } from '@shared/schema';
import {
  createVapidAuthHeader,
  encryptWebPushAes128Gcm,
  generateVapidKeys,
  isAllowedPushEndpoint,
  type VapidKeyBundle,
} from './webPushCrypto';
import { workerRequests } from './workerContext';
import { getMessagingTransportStatus } from './guestMessaging';

export { isAllowedPushEndpoint };

const VAPID_SETTING_KEY = 'vapid_key_bundle_v1';
let cachedVapid: VapidKeyBundle | null = null;
let cachedFcmToken: { token: string; projectId: string; expiresAt: number } | null = null;
let cachedApnsJwt: { jwt: string; expiresAt: number } | null = null;

function readEnv(key: string): string {
  const workerEnv = workerRequests.getStore()?.env as Record<string, unknown> | undefined;
  const fromWorker = workerEnv?.[key];
  if (typeof fromWorker === 'string' && fromWorker.trim()) return fromWorker.trim();
  const fromProc = process.env[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

function parseFcmServiceAccount(): FirebaseServiceAccount | null {
  const raw = readEnv('FCM_SERVICE_ACCOUNT_JSON');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.project_id && parsed?.client_email && parsed?.private_key) {
      return {
        project_id: String(parsed.project_id),
        client_email: String(parsed.client_email),
        private_key: String(parsed.private_key),
      };
    }
  } catch {
    return null;
  }
  return null;
}

async function getFcmV1AccessToken(): Promise<{ token: string; projectId: string } | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedFcmToken && cachedFcmToken.expiresAt > nowSec + 120) {
    return { token: cachedFcmToken.token, projectId: cachedFcmToken.projectId };
  }
  const sa = parseFcmServiceAccount();
  if (!sa) return null;

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${claim}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(8_000),
  });
  const tokenJson: any = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokenJson?.access_token) return null;

  cachedFcmToken = {
    token: String(tokenJson.access_token),
    projectId: sa.project_id,
    expiresAt: nowSec + Number(tokenJson.expires_in || 3600),
  };
  return { token: cachedFcmToken.token, projectId: cachedFcmToken.projectId };
}

function hasApnsCredentials(): boolean {
  return Boolean(readEnv('APNS_KEY_P8') && readEnv('APNS_KEY_ID') && readEnv('APNS_TEAM_ID'));
}

async function getApnsJwt(): Promise<{ jwt: string; bundleId: string; host: string } | null> {
  if (!hasApnsCredentials()) return null;
  const bundleId = readEnv('APNS_BUNDLE_ID') || 'com.dingzi.app';
  const host =
    readEnv('APNS_SANDBOX').toLowerCase() === 'true'
      ? 'https://api.sandbox.push.apple.com'
      : 'https://api.push.apple.com';
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedApnsJwt && cachedApnsJwt.expiresAt > nowSec + 120) {
    return { jwt: cachedApnsJwt.jwt, bundleId, host };
  }

  const keyId = readEnv('APNS_KEY_ID');
  const teamId = readEnv('APNS_TEAM_ID');
  const p8 = readEnv('APNS_KEY_P8');

  const header = base64UrlEncode(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claims = base64UrlEncode(JSON.stringify({ iss: teamId, iat: nowSec }));
  const signingInput = `${header}.${claims}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(p8),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
  cachedApnsJwt = { jwt, expiresAt: nowSec + 45 * 60 };
  return { jwt, bundleId, host };
}

export function getPushTransportStatus() {
  const messaging = getMessagingTransportStatus();
  return {
    webPushVapid: true,
    androidFcmV1: Boolean(parseFcmServiceAccount()),
    appleApns: hasApnsCredentials(),
    whatsappCloud: messaging.whatsappCloudConfigured,
    twilioSms: messaging.twilioConfigured,
    guestMessagingFallback: messaging.anyConfigured,
  };
}

export async function getOrCreateVapidKeys(): Promise<VapidKeyBundle> {
  if (cachedVapid) return cachedVapid;

  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_JWK) {
    cachedVapid = {
      publicKeyBase64Url: process.env.VAPID_PUBLIC_KEY,
      privateJwk: JSON.parse(process.env.VAPID_PRIVATE_JWK),
      publicJwk: {},
    };
    return cachedVapid;
  }

  const [existing] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, VAPID_SETTING_KEY));
  if (existing?.value) {
    cachedVapid = existing.value as VapidKeyBundle;
    return cachedVapid;
  }

  const generated = await generateVapidKeys();
  await db
    .insert(platformSettings)
    .values({ key: VAPID_SETTING_KEY, value: generated })
    .onConflictDoNothing();
  const [stored] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, VAPID_SETTING_KEY));
  cachedVapid = (stored?.value as VapidKeyBundle) || generated;
  return cachedVapid;
}

export interface PushAlertPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  urgent?: boolean;
  ticketCode?: string;
}

export async function dispatchPushAlertToScopes(
  scopes: string[],
  payload: PushAlertPayload,
): Promise<{ attempted: number; delivered: number; pruned: number; statuses: number[] }> {
  const uniqueScopes = Array.from(new Set(scopes));
  if (!uniqueScopes.length) return { attempted: 0, delivered: 0, pruned: 0, statuses: [] };

  const allSubs = [];
  for (const scope of uniqueScopes) {
    const rows = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.scope, scope));
    allSubs.push(...rows);
  }

  if (!allSubs.length) return { attempted: 0, delivered: 0, pruned: 0, statuses: [] };

  const vapid = await getOrCreateVapidKeys();
  const jsonBody = JSON.stringify({
    ...payload,
    urgent: payload.urgent ?? true,
    sentAt: new Date().toISOString(),
  });

  const hasAndroidSubs = allSubs.some(s => s.platform === 'android_fcm' && s.nativeToken);
  const hasIosSubs = allSubs.some(s => s.platform === 'ios_apns' && s.nativeToken);
  const [fcmAuth, apnsAuth] = await Promise.all([
    hasAndroidSubs ? getFcmV1AccessToken().catch(() => null) : Promise.resolve(null),
    hasIosSubs ? getApnsJwt().catch(() => null) : Promise.resolve(null),
  ]);

  let delivered = 0;
  let pruned = 0;
  const statuses: number[] = [];

  await Promise.allSettled(
    allSubs.map(async sub => {
      try {
        if (sub.platform === 'web_push' && sub.p256dh && sub.auth) {
          if (!isAllowedPushEndpoint(sub.endpoint)) return;
          const encrypted = await encryptWebPushAes128Gcm(jsonBody, sub.p256dh, sub.auth);
          const authorization = await createVapidAuthHeader(sub.endpoint, vapid);
          const response = await fetch(sub.endpoint, {
            method: 'POST',
            redirect: 'manual',
            headers: {
              Authorization: authorization,
              'Content-Type': 'application/octet-stream',
              'Content-Encoding': 'aes128gcm',
              TTL: '300',
              Urgency: 'high',
              Topic: payload.tag.slice(0, 32).replace(/[^a-zA-Z0-9-_]/g, '-'),
            },
            body: encrypted as unknown as BodyInit,
            signal: AbortSignal.timeout(8_000),
          });
          await response.body?.cancel().catch(() => {});
          statuses.push(response.status);
          if (response.status >= 200 && response.status < 300) {
            delivered++;
            await db
              .update(pushSubscriptions)
              .set({ lastDeliveredAt: new Date() })
              .where(eq(pushSubscriptions.id, sub.id));
          } else if ([400, 401, 403, 404, 410].includes(response.status)) {
            pruned++;
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          }
        } else if (sub.platform === 'android_fcm' && sub.nativeToken && fcmAuth) {
          // Real Firebase Cloud Messaging HTTP v1 API (OAuth2 Bearer token)
          const response = await fetch(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcmAuth.projectId)}/messages:send`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${fcmAuth.token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                message: {
                  token: sub.nativeToken,
                  notification: { title: payload.title, body: payload.body },
                  data: {
                    tag: payload.tag,
                    url: payload.url,
                    ticketCode: payload.ticketCode || '',
                    urgent: String(payload.urgent ?? true),
                  },
                  android: {
                    priority: 'HIGH',
                    ttl: '300s',
                    notification: {
                      channel_id: 'pager_critical_alarm',
                      notification_priority: 'PRIORITY_MAX',
                      sound: 'default',
                      default_sound: true,
                      visibility: 'PUBLIC',
                      default_vibrate_timings: false,
                      vibrate_timings: ['0s', '0.5s', '0.15s', '0.5s', '0.15s', '0.8s'],
                    },
                  },
                },
              }),
              signal: AbortSignal.timeout(10_000),
            },
          );
          await response.body?.cancel().catch(() => {});
          statuses.push(response.status);
          if (response.ok) {
            delivered++;
            await db
              .update(pushSubscriptions)
              .set({ lastDeliveredAt: new Date() })
              .where(eq(pushSubscriptions.id, sub.id));
          } else if (response.status === 404 || response.status === 410) {
            pruned++;
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          }
        } else if (sub.platform === 'ios_apns' && sub.nativeToken && apnsAuth) {
          // Real Apple Push Notification service (APNs HTTP/2 token-based JWT ES256)
          const response = await fetch(`${apnsAuth.host}/3/device/${encodeURIComponent(sub.nativeToken)}`, {
            method: 'POST',
            headers: {
              Authorization: `bearer ${apnsAuth.jwt}`,
              'apns-topic': apnsAuth.bundleId,
              'apns-push-type': 'alert',
              'apns-priority': '10',
              'apns-collapse-id': payload.tag.slice(0, 64),
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              aps: {
                alert: { title: payload.title, body: payload.body },
                sound: 'default',
                'interruption-level': payload.urgent === false ? 'active' : 'time-sensitive',
              },
              url: payload.url,
              ticketCode: payload.ticketCode || '',
            }),
            signal: AbortSignal.timeout(10_000),
          });
          await response.body?.cancel().catch(() => {});
          statuses.push(response.status);
          if (response.ok) {
            delivered++;
            await db
              .update(pushSubscriptions)
              .set({ lastDeliveredAt: new Date() })
              .where(eq(pushSubscriptions.id, sub.id));
          } else if (response.status === 400 || response.status === 410) {
            pruned++;
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
          }
        }
      } catch {
        statuses.push(0);
      }
    }),
  );

  return { attempted: allSubs.length, delivered, pruned, statuses };
}
