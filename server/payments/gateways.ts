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

export interface GatewayRefundResult {
  status: 'ledger_only' | 'gateway_settled' | 'manual_portal_required' | 'gateway_failed';
  gatewayRefundId?: string | null;
  message?: string;
}

export function buildSkipcashSignature(
  orderedFields: Array<[string, string | undefined | null]>,
  secretKey: string,
): string {
  const combined = orderedFields
    .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '')
    .map(([k, val]) => `${k}=${String(val).trim()}`)
    .join(',');
  return createHmac('sha256', secretKey).update(combined, 'utf8').digest('base64');
}

export function computeSadadChecksum(
  params: Record<string, string | number | boolean | null | undefined>,
  secretKey: string,
): string {
  const sortedKeys = Object.keys(params)
    .filter(k => k.toLowerCase() !== 'checksumhash' && params[k] !== undefined && params[k] !== null && String(params[k]) !== '')
    .sort((a, b) => a.localeCompare(b));
  const queryPart = sortedKeys.map(k => `&${k}=${String(params[k])}`).join('');
  return createHash('sha256').update(`${secretKey}${queryPart}`, 'utf8').digest('hex');
}

export function verifySkipcashNativeWebhookSignature(
  body: Record<string, unknown>,
  rawPayload: string,
  headerSignature: string,
  secretKey: string,
): boolean {
  const provided = (headerSignature || '').trim();
  if (!provided || !secretKey) return false;

  // 1) Official SkipCash Base64 HMAC-SHA256 over canonical webhook fields
  const canonicalOrdered: Array<[string, string | undefined]> = [
    ['PaymentId', body.PaymentId != null ? String(body.PaymentId) : undefined],
    ['Amount', body.Amount != null ? String(body.Amount) : undefined],
    ['StatusId', body.StatusId != null ? String(body.StatusId) : undefined],
    ['TransactionId', body.TransactionId != null ? String(body.TransactionId) : undefined],
    ['Custom1', body.Custom1 != null ? String(body.Custom1) : undefined],
    ['VisaId', body.VisaId != null ? String(body.VisaId) : undefined],
  ];
  const expectedB64 = buildSkipcashSignature(canonicalOrdered, secretKey);
  const a1 = createHash('sha256').update(expectedB64, 'utf8').digest();
  const b1 = createHash('sha256').update(provided, 'utf8').digest();
  if (timingSafeEqual(a1, b1)) return true;

  // 2) Raw-body HMAC-SHA256 (Base64 or Hex, optional sha256= prefix)
  const rawB64 = createHmac('sha256', secretKey).update(rawPayload, 'utf8').digest('base64');
  if (timingSafeEqual(createHash('sha256').update(rawB64, 'utf8').digest(), b1)) return true;

  const cleanHex = provided.toLowerCase().startsWith('sha256=') ? provided.slice(7).trim() : provided;
  if (/^[a-f0-9]{64}$/i.test(cleanHex)) {
    const rawHex = createHmac('sha256', secretKey).update(rawPayload, 'utf8').digest('hex');
    if (timingSafeEqual(Buffer.from(rawHex, 'hex'), Buffer.from(cleanHex, 'hex'))) return true;
  }

  return false;
}

export function verifySadadNativeWebhookChecksum(
  body: Record<string, unknown>,
  secretKey: string,
): boolean {
  const provided = typeof body.checksumhash === 'string' ? body.checksumhash.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(provided) || !secretKey) return false;
  const flat: Record<string, string | number | boolean | null | undefined> = {};
  for (const [k, v] of Object.entries(body)) {
    if (k.toLowerCase() === 'checksumhash') continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      flat[k] = v;
    }
  }
  const expected = computeSadadChecksum(flat, secretKey).toLowerCase();
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(provided, 'hex'));
}

function splitCustomerName(fullName?: string | null): { firstName: string; lastName: string } {
  const parts = String(fullName || 'Guest Customer')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { firstName: 'Guest', lastName: 'Customer' };
  if (parts.length === 1) return { firstName: parts[0].slice(0, 60), lastName: 'Guest' };
  return { firstName: parts[0].slice(0, 60), lastName: parts.slice(1).join(' ').slice(0, 60) };
}

function isSkipcashApiEndpoint(url?: string | null): boolean {
  if (!url) return false;
  return /\/api\/v1\/payments\/?$/i.test(url.trim()) || /api\.skipcash\.app/i.test(url) || /skipcashtest\.azurewebsites\.net/i.test(url);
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

  // 1) Real SkipCash Qatar API v1 server-to-server session initialization
  if (
    envMode === 'live' &&
    input.provider === 'skipcash' &&
    input.branchSecrets?.skipcashKeyId &&
    input.branchSecrets?.skipcashSecret &&
    (!liveEndpoint || isSkipcashApiEndpoint(liveEndpoint))
  ) {
    const apiEndpoint =
      liveEndpoint && /\/api\/v1\/payments\/?$/i.test(liveEndpoint.trim())
        ? liveEndpoint.trim()
        : 'https://api.skipcash.app/api/v1/payments';
    const uid = randomUUID();
    const { firstName, lastName } = splitCustomerName(input.customerName);
    const phone = (input.customerPhone || '+97400000000').replace(/[^\d+]/g, '').slice(0, 20) || '+97400000000';
    const amountStr = Number(input.amount).toFixed(2);
    const custom1 = `${kind}:${input.orderId}`;
    const orderedFields: Array<[string, string]> = [
      ['Uid', uid],
      ['KeyId', input.branchSecrets.skipcashKeyId.trim()],
      ['Amount', amountStr],
      ['FirstName', firstName],
      ['LastName', lastName],
      ['Phone', phone],
      ['Email', 'guest@dingzi.app'],
      ['TransactionId', paymentReference],
      ['Custom1', custom1],
    ];
    const authSignature = buildSkipcashSignature(orderedFields, input.branchSecrets.skipcashSecret);
    const bodyObj = Object.fromEntries(orderedFields);

    let apiRes: Response;
    try {
      apiRes = await fetch(apiEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: authSignature,
        },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw Object.assign(new Error('Could not reach SkipCash payment API. Please try again.'), { status: 502 });
    }

    const parsed: any = await apiRes.json().catch(() => null);
    const payUrl = parsed?.resultObj?.payUrl || parsed?.payUrl;
    const remotePaymentId = parsed?.resultObj?.id || parsed?.id;
    if (!apiRes.ok || !payUrl || !/^https:\/\//i.test(String(payUrl))) {
      const detail = parsed?.errorMessage || parsed?.message || `HTTP ${apiRes.status}`;
      throw Object.assign(new Error(`SkipCash rejected payment initialization (${detail}).`), { status: 502 });
    }

    return {
      provider: 'skipcash',
      paymentReference: typeof remotePaymentId === 'string' && remotePaymentId.trim() ? remotePaymentId.trim() : paymentReference,
      checkoutMode: 'hosted_redirect',
      checkoutUrl: String(payUrl),
      signatureToken: '',
    };
  }

  // 2) Live Hosted Checkout / Sadad Web Checkout 2.1 signed redirect
  if (envMode === 'live' && liveEndpoint && /^https:\/\//.test(liveEndpoint)) {
    const url = new URL(liveEndpoint);
    if (input.provider === 'sadad' && input.branchSecrets?.sadadMerchantId && input.branchSecrets?.sadadSecret) {
      const sadadParams: Record<string, string> = {
        merchant_id: input.branchSecrets.sadadMerchantId.trim(),
        ORDER_ID: paymentReference,
        WEBSITE: input.returnOrigin,
        TXN_AMOUNT: Number(input.amount).toFixed(2),
        CALLBACK_URL: `${input.returnOrigin}/menu/${input.restaurantId}`,
        WEBSITE_REF_NO: `${kind}:${input.orderId}`,
      };
      const checksumhash = computeSadadChecksum(sadadParams, input.branchSecrets.sadadSecret);
      for (const [k, v] of Object.entries(sadadParams)) {
        url.searchParams.set(k, v);
      }
      url.searchParams.set('checksumhash', checksumhash);
    } else {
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

/**
 * Dispatches a real gateway refund when a live SkipCash or Sadad transaction is refunded.
 * Returns `ledger_only` for venue/external POS/sandbox orders, `gateway_settled` when SkipCash
 * confirms the reversal, or `manual_portal_required` / `gateway_failed` so staff are never misled
 * into believing a customer's card was refunded when only the local ledger changed.
 */
export async function dispatchLiveGatewayRefund(input: {
  provider: string | null | undefined;
  paymentReference: string | null | undefined;
  refundAmount: string;
  reason: string;
  branchSecrets?: BranchGatewaySecrets;
}): Promise<GatewayRefundResult> {
  const provider = (input.provider || '').toLowerCase();
  if (
    (provider !== 'skipcash' && provider !== 'sadad') ||
    input.branchSecrets?.gatewayEnvironment !== 'live'
  ) {
    return { status: 'ledger_only' };
  }

  if (
    provider === 'skipcash' &&
    input.branchSecrets.skipcashKeyId &&
    input.branchSecrets.skipcashSecret &&
    input.paymentReference
  ) {
    const base =
      input.branchSecrets.skipcashCheckoutUrl && isSkipcashApiEndpoint(input.branchSecrets.skipcashCheckoutUrl)
        ? new URL(input.branchSecrets.skipcashCheckoutUrl).origin
        : 'https://api.skipcash.app';
    const refundUrl = `${base}/api/v1/payments/refund`;
    const amountStr = Number(input.refundAmount).toFixed(2);
    const ordered: Array<[string, string]> = [
      ['Id', input.paymentReference.trim()],
      ['KeyId', input.branchSecrets.skipcashKeyId.trim()],
      ['Amount', amountStr],
    ];
    const authSignature = buildSkipcashSignature(ordered, input.branchSecrets.skipcashSecret);
    try {
      const res = await fetch(refundUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: authSignature,
        },
        body: JSON.stringify({
          Id: input.paymentReference.trim(),
          KeyId: input.branchSecrets.skipcashKeyId.trim(),
          Amount: amountStr,
          Reason: input.reason.slice(0, 200),
        }),
        signal: AbortSignal.timeout(12_000),
      });
      const json: any = await res.json().catch(() => null);
      if (res.ok && (!json?.returnCode || Number(json.returnCode) === 200)) {
        return {
          status: 'gateway_settled',
          gatewayRefundId: json?.resultObj?.id || json?.id || input.paymentReference,
        };
      }
      return {
        status: 'gateway_failed',
        message: json?.errorMessage || json?.message || `SkipCash refund returned HTTP ${res.status}`,
      };
    } catch {
      return {
        status: 'gateway_failed',
        message: 'Could not reach SkipCash refund API.',
      };
    }
  }

  return {
    status: 'manual_portal_required',
    message: `Live ${provider.toUpperCase()} card reversal must be completed in your ${provider.toUpperCase()} merchant portal before recording the refund here.`,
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
