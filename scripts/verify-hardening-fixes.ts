import assert from 'node:assert/strict';
import {
  buildSkipcashSignature,
  computeSadadChecksum,
  verifySadadNativeWebhookChecksum,
  verifySkipcashNativeWebhookSignature,
} from '../server/payments/gateways';
import {
  buildWhatsappDeepLink,
  extractFallbackPhoneFromNotes,
  mergeFallbackPhoneIntoNotes,
  normalizeE164Phone,
} from '../server/guestMessaging';
import { getPushTransportStatus } from '../server/pushService';
import { toPublicCafe } from '../server/hospitality/helpers';
import { smartPollInterval } from '../client/src/lib/useRealtimeStream';

// 1. SkipCash API v1 HMAC-SHA256 Base64 & Native Webhook Verification
const skipSecret = 'test_skipcash_secret_key_2026_abcd';
const skipPayload = {
  PaymentId: '9f8e7d6c-1234-4321-abcd-1234567890ab',
  Amount: '45.00',
  StatusId: 2,
  TransactionId: 'SKIPCASH-ABC123',
  Custom1: 'order:11111111-1111-1111-1111-111111111111',
  VisaId: 'VISA-999',
};
const skipSig = buildSkipcashSignature(
  [
    ['PaymentId', skipPayload.PaymentId],
    ['Amount', skipPayload.Amount],
    ['StatusId', String(skipPayload.StatusId)],
    ['TransactionId', skipPayload.TransactionId],
    ['Custom1', skipPayload.Custom1],
    ['VisaId', skipPayload.VisaId],
  ],
  skipSecret,
);
assert.equal(
  verifySkipcashNativeWebhookSignature(skipPayload, JSON.stringify(skipPayload), skipSig, skipSecret),
  true,
  'Valid SkipCash native webhook signature must verify',
);
assert.equal(
  verifySkipcashNativeWebhookSignature(
    { ...skipPayload, Amount: '450.00' },
    JSON.stringify({ ...skipPayload, Amount: '450.00' }),
    skipSig,
    skipSecret,
  ),
  false,
  'Tampered SkipCash webhook amount must be rejected',
);

// 2. Sadad Qatar SHA-256 checksumhash & Native Webhook Verification
const sadadSecret = 'test_sadad_secret_key_2026_xyz123';
const sadadFields = {
  invoiceNumber: 'SD64573479587',
  isTestMode: 0,
  merchantId: '123567',
  message: 'success',
  transactionNumber: 'SD2418209648273',
  transactionStatus: 3,
  txnAmount: 55,
  websiteRefNo: 'order:11111111-1111-1111-1111-111111111111',
};
const sadadHash = computeSadadChecksum(sadadFields, sadadSecret);
assert.match(sadadHash, /^[a-f0-9]{64}$/);
assert.equal(
  verifySadadNativeWebhookChecksum({ ...sadadFields, checksumhash: sadadHash }, sadadSecret),
  true,
  'Valid Sadad native checksumhash must verify',
);
assert.equal(
  verifySadadNativeWebhookChecksum({ ...sadadFields, txnAmount: 550, checksumhash: sadadHash }, sadadSecret),
  false,
  'Tampered Sadad webhook amount must fail checksumhash',
);

// 3. Guest Phone Normalization, WhatsApp Deep Link & Notes Backup Phone
assert.equal(normalizeE164Phone('5512 3456'), '+97455123456');
assert.equal(normalizeE164Phone('+974 3300 1122'), '+97433001122');
assert.equal(normalizeE164Phone('0097466778899'), '+97466778899');
assert.equal(normalizeE164Phone('123'), null);
const waLink = buildWhatsappDeepLink('55123456', 'Order A-012 is READY!');
assert.ok(waLink?.startsWith('https://wa.me/97455123456?text='));
const mergedNotes = mergeFallbackPhoneIntoNotes('Extra hot oat milk', '+97455123456');
assert.equal(extractFallbackPhoneFromNotes(mergedNotes), '+97455123456');
assert.ok(mergedNotes.includes('Extra hot oat milk'));

// 4. toPublicCafe strips sensitive operational fields while preserving public toggles
const pubCafe = toPublicCafe({
  id: '11111111-1111-1111-1111-111111111111',
  userId: 'u1',
  tenantId: null,
  name: 'Test Cafe',
  nameAr: null,
  slug: 'test-cafe',
  customDomain: null,
  theme: 'classic',
  brandAccentHex: null,
  currency: 'QAR',
  timezone: 'Asia/Qatar',
  logoUrl: null,
  coverMediaUrl: null,
  coverMediaType: null,
  cuisineType: null,
  cuisineTypeAr: null,
  address: null,
  addressAr: null,
  phone: null,
  openingHours: null,
  openingHoursAr: null,
  openTime: '08:00',
  closeTime: '23:00',
  venueConfig: {
    requireOrderPin: true,
    dailyOrderPin: '9988',
    requirePhoneForPayAtVenue: true,
    posOutboundWebhookUrl: 'https://secret.internal.pos/hook',
    kitchenPrinterUrl: 'http://127.0.0.1:9191/print',
  },
  orderingMode: 'cart_pay_at_venue',
  paymentGateway: 'none',
  googleMapsReviewUrl: null,
  reservationsEnabled: true,
  waitlistEnabled: true,
  driveThruEnabled: false,
  pagerMiniGameEnabled: true,
  slotIntervalMins: 30,
  defaultTurnDurationMins: 90,
  reservationDepositAmount: '0.00',
  upiId: null,
  upiName: null,
  status: 'active',
  hidden: false,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any);
assert.equal((pubCafe.venueConfig as any).requireOrderPin, true);
assert.equal((pubCafe.venueConfig as any).dailyOrderPin, undefined, 'dailyOrderPin must never leak publicly');
assert.equal((pubCafe.venueConfig as any).posOutboundWebhookUrl, undefined, 'posOutboundWebhookUrl must never leak publicly');
assert.equal((pubCafe.venueConfig as any).kitchenPrinterUrl, undefined, 'kitchenPrinterUrl must never leak publicly');

// 5. Smart Polling Helper
assert.equal(smartPollInterval(true, 8000), 60_000);
assert.equal(smartPollInterval(false, 8000), 8000);
assert.equal(smartPollInterval(false, 8000, { stopped: true }), false);
assert.equal(smartPollInterval(true, 8000, { stopped: true }), false);

// 6. Honest Push Transport Status
const pushStatus = getPushTransportStatus();
assert.equal(pushStatus.webPushVapid, true);
assert.equal(typeof pushStatus.androidFcmV1, 'boolean');
assert.equal(typeof pushStatus.appleApns, 'boolean');

console.log('PASS: SkipCash v1 & Sadad native webhooks, WhatsApp/SMS normalization, public venueConfig redaction, smart polling backoff, and push transport diagnostics verified.');
