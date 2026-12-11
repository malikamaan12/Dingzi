import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { platformSettings } from '@shared/schema';
import { decryptGatewaySecret, encryptGatewaySecret } from './payments/gateways';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function computeTotpAt(secretBase32: string, timestampMs = Date.now(), stepSecs = 30, digits = 6): string {
  const counter = Math.floor(timestampMs / 1000 / stepSecs);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);
  const key = decodeBase32(secretBase32);
  const hmac = createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % Math.pow(10, digits)).padStart(digits, '0');
}

export function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now(), windowSteps = 1): boolean {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return false;
  const providedBuf = Buffer.from(cleanCode, 'utf8');
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = computeTotpAt(secretBase32, nowMs + delta * 30_000);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (candidateBuf.length === providedBuf.length && timingSafeEqual(candidateBuf, providedBuf)) {
      return true;
    }
  }
  return false;
}

export function buildTotpOtpAuthUri(input: { issuer: string; accountName: string; secret: string }): string {
  const label = encodeURIComponent(`${input.issuer}:${input.accountName}`);
  const issuerParam = encodeURIComponent(input.issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(input.secret)}&issuer=${issuerParam}&algorithm=SHA1&digits=6&period=30`;
}

export interface StoredTotpRecord {
  enabled: boolean;
  secretEnc: string;
  pendingSecretEnc?: string | null;
  enabledAt?: string | null;
}

const totpSettingKey = (userId: string) => `user_totp_mfa:${userId}`;

export async function getUserTotpState(userId: string): Promise<{
  enabled: boolean;
  secret: string | null;
  pendingSecret: string | null;
  enabledAt: string | null;
}> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, totpSettingKey(userId)));
  const rec = row?.value as StoredTotpRecord | undefined;
  if (!rec) {
    return { enabled: false, secret: null, pendingSecret: null, enabledAt: null };
  }
  return {
    enabled: Boolean(rec.enabled),
    secret: decryptGatewaySecret(rec.secretEnc),
    pendingSecret: decryptGatewaySecret(rec.pendingSecretEnc),
    enabledAt: rec.enabledAt || null,
  };
}

export async function saveUserTotpPending(userId: string, pendingSecret: string) {
  const current = await getUserTotpState(userId);
  const value: StoredTotpRecord = {
    enabled: current.enabled,
    secretEnc: current.secret ? encryptGatewaySecret(current.secret) : '',
    pendingSecretEnc: encryptGatewaySecret(pendingSecret),
    enabledAt: current.enabledAt,
  };
  await db
    .insert(platformSettings)
    .values({ key: totpSettingKey(userId), value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
}

export async function activateUserTotp(userId: string, activeSecret: string) {
  const value: StoredTotpRecord = {
    enabled: true,
    secretEnc: encryptGatewaySecret(activeSecret),
    pendingSecretEnc: null,
    enabledAt: new Date().toISOString(),
  };
  await db
    .insert(platformSettings)
    .values({ key: totpSettingKey(userId), value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
}

export async function disableUserTotp(userId: string) {
  await db.delete(platformSettings).where(eq(platformSettings.key, totpSettingKey(userId)));
}
