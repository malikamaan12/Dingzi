import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export type PaymentGatewayKind = 'venue' | 'skipcash' | 'sadad';

export interface BranchGatewaySecrets {
  gatewayEnvironment?: 'sandbox' | 'live';
  skipcashKeyId?: string | null;
  skipcashSecret?: string | null;
  skipcashCheckoutUrl?: string | null;
  sadadMerchantId?: string | null;
  sadadSecret?: string | null;
  sadadCheckoutUrl?: string | null;
  posProvider?: 'generic' | 'foodics' | 'square' | 'odoo';
  posWebhookSecret?: string | null;
}

export interface PaymentSessionInput {
  targetKind?: 'order' | 'reservation';
  orderId: string;
  orderNumber: string;
  restaurantId: string;
  amount: string;
  currency: string;
  provider: 'skipcash' | 'sadad';
  customerName?: string | null;
  customerPhone?: string | null;
  returnOrigin: string;
  branchSecrets?: BranchGatewaySecrets;
}

export interface PaymentSessionResult {
  provider: 'skipcash' | 'sadad';
  paymentReference: string;
  checkoutMode: 'sandbox_interactive' | 'hosted_redirect';
  checkoutUrl: string;
  signatureToken: string;
}

function encryptionKey(useLegacySessionKey = false): Buffer {
  const material = useLegacySessionKey
    ? process.env.SESSION_SECRET || 'dingzi-local-dev-secret-key-material'
    : process.env.PAYMENT_VAULT_KEY || process.env.SESSION_SECRET || 'dingzi-local-dev-secret-key-material';
  return createHash('sha256').update(`dingzi:gateway-vault:v1:${material}`).digest();
}

export function encryptGatewaySecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(false), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptGatewaySecret(encoded?: string | null): string | null {
  if (!encoded) return null;
  const parts = encoded.split('.');
  if (parts.length !== 3) return null;
  const attempt = (legacy: boolean): string | null => {
    try {
      const iv = Buffer.from(parts[0], 'base64url');
      const tag = Buffer.from(parts[1], 'base64url');
      const ciphertext = Buffer.from(parts[2], 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey(legacy), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  };
  return attempt(false) ?? (process.env.PAYMENT_VAULT_KEY ? attempt(true) : null);
}

export function maskGatewayValue(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

function webhookSecret(provider: 'skipcash' | 'sadad', branchSecrets?: BranchGatewaySecrets): string | null {
  const branchSpecific =
    provider === 'skipcash' ? branchSecrets?.skipcashSecret : branchSecrets?.sadadSecret;
  if (branchSpecific && branchSpecific.length >= 16) {
    return branchSpecific;
  }
  // In explicit live production mode, fail closed when no branch-specific secret is configured
  if (branchSecrets?.gatewayEnvironment === 'live') {
    const envKey = provider === 'skipcash' ? process.env.SKIPCASH_WEBHOOK_SECRET : process.env.SADAD_WEBHOOK_SECRET;
    return envKey && envKey.length >= 16 ? envKey : null;
  }
  // Support existing sandbox secrets >= 8 chars or sandbox fallback
  if (branchSpecific && branchSpecific.length >= 8) {
    return branchSpecific;
  }
  const envKey = provider === 'skipcash' ? process.env.SKIPCASH_WEBHOOK_SECRET : process.env.SADAD_WEBHOOK_SECRET;
  if (envKey && envKey.length >= 16) return envKey;
  if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') return null;
  return `${process.env.SESSION_SECRET || 'local-dev-secret'}:${provider}:sandbox-webhook`;
}

export function signGatewayPayload(
  provider: 'skipcash' | 'sadad',
  payload: string,
  branchSecrets?: BranchGatewaySecrets,
): string {
  const secret = webhookSecret(provider, branchSecrets);
  if (!secret) {
    throw Object.assign(new Error(`Live ${provider} signing secret is not configured for this branch.`), { status: 503 });
  }
  return createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyGatewaySignature(
  provider: 'skipcash' | 'sadad',
  payload: string,
  signature: string,
  branchSecrets?: BranchGatewaySecrets,
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(signature || '')) return false;
  const secret = webhookSecret(provider, branchSecrets);
  if (!secret) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(payload).digest('hex'), 'hex');
  const provided = Buffer.from(signature, 'hex');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

/**
 * Pluggable Qatar/GCC payment gateway adapter (SkipCash & Sadad).
 * Supports per-branch encrypted credentials or environment secrets, with deterministic
 * HMAC-signed sandbox confirmation when hosted redirect URLs are not configured.
 */
export async function createPaymentCheckoutSession(
  input: PaymentSessionInput,
): Promise<PaymentSessionResult> {
  const kind = input.targetKind || 'order';
  const prefix = kind === 'reservation' ? 'DEP' : input.provider.toUpperCase();
  const paymentReference = `${prefix}-${randomUUID().slice(0, 12).toUpperCase()}`;
  const canonical = `${input.orderId}:${paymentReference}:${input.amount}:${input.currency}`;
  const signatureToken = signGatewayPayload(input.provider, canonical, input.branchSecrets);

  const envMode = input.branchSecrets?.gatewayEnvironment || 'sandbox';
  const liveEndpoint =
    input.provider === 'skipcash'
      ? input.branchSecrets?.skipcashCheckoutUrl || process.env.SKIPCASH_CHECKOUT_URL
      : input.branchSecrets?.sadadCheckoutUrl || process.env.SADAD_CHECKOUT_URL;

  if (envMode === 'live' && liveEndpoint && /^https:\/\//.test(liveEndpoint)) {
    const url = new URL(liveEndpoint);
    url.searchParams.set('ref', paymentReference);
    url.searchParams.set(kind === 'reservation' ? 'reservationId' : 'orderId', input.orderId);
    url.searchParams.set('amount', input.amount);
    url.searchParams.set('currency', input.currency);
    url.searchParams.set('returnUrl', `${input.returnOrigin}/menu/${input.restaurantId}`);
    if (input.provider === 'skipcash' && input.branchSecrets?.skipcashKeyId) {
      url.searchParams.set('keyId', input.branchSecrets.skipcashKeyId);
    }
    if (input.provider === 'sadad' && input.branchSecrets?.sadadMerchantId) {
      url.searchParams.set('merchantId', input.branchSecrets.sadadMerchantId);
    }
    return {
      provider: input.provider,
      paymentReference,
      checkoutMode: 'hosted_redirect',
      checkoutUrl: url.toString(),
      // Never disclose a signing/confirmation token to browsers in live production mode
      signatureToken: '',
    };
  }

  if (envMode === 'live') {
    throw Object.assign(
      new Error(`Live ${input.provider} checkout endpoint is not configured for this branch.`),
      { status: 503 },
    );
  }

  if (liveEndpoint && /^https:\/\//.test(liveEndpoint) && !input.branchSecrets?.gatewayEnvironment) {
    const url = new URL(liveEndpoint);
    url.searchParams.set('ref', paymentReference);
    url.searchParams.set(kind === 'reservation' ? 'reservationId' : 'orderId', input.orderId);
    url.searchParams.set('amount', input.amount);
    url.searchParams.set('currency', input.currency);
    return {
      provider: input.provider,
      paymentReference,
      checkoutMode: 'hosted_redirect',
      checkoutUrl: url.toString(),
      signatureToken: '',
    };
  }

  const confirmPath =
    kind === 'reservation'
      ? `/api/public/reservations/${input.orderId}/confirm-deposit`
      : `/api/public/payments/${input.orderId}/confirm-sandbox`;

  return {
    provider: input.provider,
    paymentReference,
    checkoutMode: 'sandbox_interactive',
    checkoutUrl: `${input.returnOrigin}${confirmPath}`,
    signatureToken,
  };
}

export function generatePosWebhookSecret(): string {
  return `dz_whsec_${randomBytes(24).toString('hex')}`;
}

export function signPosWebhookPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

/**
 * Verifies inbound POS webhook authenticity via either:
 * 1) HMAC-SHA256 signature header (`x-dingzi-signature` / `x-hub-signature-256` / `x-square-hmacsha256-signature`)
 *    formatted as `sha256=<hex>` or raw `<hex>`, OR
 * 2) `Authorization: Bearer <secret>` / `x-pos-secret: <secret>` (timing-safe comparison).
 */
export function verifyPosWebhookAuth(
  rawPayload: string,
  headers: {
    signature?: string | null;
    squareSignature?: string | null;
    notificationUrl?: string | null;
    authorization?: string | null;
    posSecretHeader?: string | null;
  },
  expectedSecret?: string | null,
): boolean {
  if (!expectedSecret || expectedSecret.length < 12) return false;

  // 1) Square Base64 HMAC-SHA256 over notificationUrl + rawBody
  const sqSig = (headers.squareSignature || '').trim();
  if (sqSig && headers.notificationUrl) {
    const expectedSqB64 = createHmac('sha256', expectedSecret)
      .update(headers.notificationUrl + rawPayload, 'utf8')
      .digest('base64');
    const a = createHash('sha256').update(expectedSqB64, 'utf8').digest();
    const b = createHash('sha256').update(sqSig, 'utf8').digest();
    if (timingSafeEqual(a, b)) return true;
  }

  // 2) Hex HMAC-SHA256 (`sha256=<hex>` or `<hex>`)
  const rawSig = (headers.signature || '').trim();
  if (rawSig) {
    const cleanHex = rawSig.toLowerCase().startsWith('sha256=') ? rawSig.slice(7).trim() : rawSig;
    if (/^[a-f0-9]{64}$/i.test(cleanHex)) {
      const expectedHex = signPosWebhookPayload(rawPayload, expectedSecret);
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      const providedBuf = Buffer.from(cleanHex, 'hex');
      if (expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf)) {
        return true;
      }
    }
  }

  // 3) Constant-time SHA-256 digest compare on Bearer / X-Pos-Secret (zero length side-channel)
  let bearer = (headers.posSecretHeader || '').trim();
  if (!bearer && headers.authorization) {
    const m = headers.authorization.match(/^Bearer\s+(.+)$/i);
    if (m) bearer = m[1].trim();
  }
  if (bearer) {
    const expectedDigest = createHash('sha256').update(expectedSecret, 'utf8').digest();
    const providedDigest = createHash('sha256').update(bearer, 'utf8').digest();
    if (timingSafeEqual(expectedDigest, providedDigest)) {
      return true;
    }
  }

  return false;
}
