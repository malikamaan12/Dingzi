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
import { getPushTransportStatus, isAllowedPushEndpoint } from '../server/pushService';
import { toPublicCafe } from '../server/hospitality/helpers';
import { smartPollInterval } from '../client/src/lib/useRealtimeStream';
import { checkBranchOrderingAvailability } from '../server/hospitality/operatingHours';
import { buildZReportCsv, encodeTenderReference, extractOrderTenderBreakdown } from '../server/hospitality/tenderAccounting';
import { buildTotpOtpAuthUri, computeTotpAt, generateTotpSecret, verifyTotpCode } from '../server/totpSecurity';
import { extractMediaId } from '../server/hospitality/mediaCleanup';
import { encodeZatcaTlvQr, decodeZatcaTlvQr } from '../shared/zatcaQr';
import { computeSeatSubChecks, expandOrderUnits } from '../shared/splitBill';
import { resolveVenueConfig } from '../shared/venueConfig';
import {
  computeAdaptiveTvGrid,
  extractVenueConfigMediaUrls,
  partitionTvSlides,
  resolvePrintDimensionsMm,
  resolveTvDisplayConfig,
  tvDisplayConfigSchema,
} from '../shared/menuShowcase';
import { buildPrintableMenuDocument } from '../client/src/lib/printMenuEngine';
import { publicMenuRequestAllowed } from '../server/publicMenuBoundary';
import { configuredOwnerQuotaBytes } from '../server/workerMediaStore';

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

// 6. Honest Push Transport Status & Universal All-Phone Web Push Endpoint Allowlist (Apple, Google, Samsung, Huawei, Mozilla, Opera)
const pushStatus = getPushTransportStatus();
assert.equal(pushStatus.webPushVapid, true);
assert.equal(typeof pushStatus.androidFcmV1, 'boolean');
assert.equal(typeof pushStatus.appleApns, 'boolean');
assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/QG5x123'), true, 'Apple iOS Web Push must be allowed');
assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true, 'Android Chrome FCM must be allowed');
assert.equal(isAllowedPushEndpoint('https://eu-west.push.samsungosp.com/v1/abc'), true, 'Samsung Internet push must be allowed');
assert.equal(isAllowedPushEndpoint('https://api.push.hicloud.com/v1/abc'), true, 'Huawei/Honor push must be allowed');
assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'), true, 'Firefox push must be allowed');
assert.equal(isAllowedPushEndpoint('https://msg.push.opera.com/v1/abc'), true, 'Opera Android push must be allowed');
assert.equal(isAllowedPushEndpoint('https://evil.example/push'), false, 'Arbitrary host must be rejected (SSRF protection)');
assert.equal(isAllowedPushEndpoint('http://169.254.169.254/latest/meta-data'), false, 'Metadata IP must be rejected');

// 7. Modular Operating Hours & Busy Pause Availability
const openBranch = {
  openTime: '08:00',
  closeTime: '23:00',
  openingHours: null,
  timezone: 'Asia/Qatar',
  venueConfig: { enforceOperatingHours: true },
};
assert.equal(
  checkBranchOrderingAvailability(openBranch, new Date('2026-12-11T09:00:00Z')).allowed,
  true,
  '12:00 Doha should be open',
);
assert.equal(
  checkBranchOrderingAvailability(openBranch, new Date('2026-12-11T00:30:00Z')).code,
  'OUTSIDE_HOURS',
  '03:30 Doha should be closed when enforceOperatingHours is on',
);
assert.equal(
  checkBranchOrderingAvailability(
    { ...openBranch, venueConfig: { ordersPausedUntil: new Date(Date.now() + 15 * 60_000).toISOString() } },
  ).code,
  'ORDERS_PAUSED',
  'Timed busy pause must block incoming orders',
);

// 8. Tender-Aware Accounting, Split Bills, Tips & CSV Z-Report
const splitRef = encodeTenderReference(null, {
  splitTenders: [
    { method: 'cash', amount: 40 },
    { method: 'card_pos', amount: 35 },
  ],
  tipAmount: 7.5,
});
const breakdown = extractOrderTenderBreakdown({
  paymentProvider: 'venue',
  paymentReference: splitRef,
  total: '75.00',
  refundedAmount: '0.00',
});
assert.equal(breakdown.tipCents, 750);
assert.equal(breakdown.allocations.length, 2);
assert.equal(breakdown.allocations[0].tender, 'cash');
assert.equal(breakdown.allocations[0].cents, 4000);
assert.equal(breakdown.allocations[1].tender, 'card_pos');
assert.equal(breakdown.allocations[1].cents, 3500);
const csv = buildZReportCsv({
  date: '2026-12-11',
  venueName: 'Urban Cafe',
  currency: 'QAR',
  regNumber: 'CR-12345',
  ordersCount: 2,
  paidCount: 2,
  unpaidCount: 0,
  refundedCount: 0,
  discountTotal: '0.00',
  netSubtotal: '75.00',
  taxLabel: 'VAT',
  taxPercent: 0,
  taxCollected: '0.00',
  serviceChargePercent: 0,
  serviceCollected: '0.00',
  tipsTotal: '7.50',
  grossPaidTotal: '75.00',
  unpaidOpenTotal: '0.00',
  refundedTotal: '0.00',
  byChannel: { dine_in: { count: 2, total: '75.00' } },
  byTender: { cash: { count: 1, total: '40.00' }, card_pos: { count: 1, total: '35.00' } },
  ticketsTotal: 2,
  collectedCount: 2,
  noShowCount: 0,
  avgPrepMins: 4.5,
});
assert.ok(csv.startsWith('\uFEFFSection,Metric / Breakdown'), 'CSV must start with UTF-8 BOM');
assert.ok(csv.includes('Cash Drawer'), 'CSV must include Cash Drawer tender breakdown');

// 9. RFC 6238 TOTP 2FA Generation & Verification
const totpSecret = generateTotpSecret();
const nowMs = Date.now();
const validTotp = computeTotpAt(totpSecret, nowMs);
assert.match(validTotp, /^\d{6}$/);
assert.equal(verifyTotpCode(totpSecret, validTotp, nowMs), true);
assert.equal(verifyTotpCode(totpSecret, '000000', nowMs) && validTotp !== '000000', false);
assert.ok(buildTotpOtpAuthUri({ issuer: 'dingzi', accountName: 'owner@cafe.qa', secret: totpSecret }).startsWith('otpauth://totp/'));

// 10. Media ID extraction for orphan storage cleanup & configurable quota
assert.equal(extractMediaId('/objects/11111111-1111-1111-1111-111111111111'), '11111111-1111-1111-1111-111111111111');
assert.equal(extractMediaId('https://external.cdn/foo.jpg'), null);
process.env.MEDIA_OWNER_QUOTA_MB = '200';
assert.equal(configuredOwnerQuotaBytes(), 200 * 1024 * 1024);
delete process.env.MEDIA_OWNER_QUOTA_MB;

// 11. GCC / ZATCA Phase-1 TLV QR round-trip (UTF-8 Arabic + VAT precision)
const zatcaB64 = encodeZatcaTlvQr({
  sellerName: 'مقهى أوربان · Urban Cafe',
  vatNumber: '310122393500003',
  timestamp: '2026-12-11T15:30:00Z',
  totalWithVat: '115.00',
  vatAmount: '15.00',
});
assert.ok(zatcaB64.length > 20, 'ZATCA TLV Base64 must be non-empty');
const decodedZatca = decodeZatcaTlvQr(zatcaB64);
assert.ok(decodedZatca, 'ZATCA TLV must decode cleanly');
assert.equal(decodedZatca.sellerName, 'مقهى أوربان · Urban Cafe');
assert.equal(decodedZatca.vatNumber, '310122393500003');
assert.equal(decodedZatca.totalWithVat, '115.00');
assert.equal(decodedZatca.vatAmount, '15.00');
assert.equal(resolveVenueConfig({}).receiptShowZatcaQr, true);

// 12. Split Bill by Item — exact cent-preserving proration across seats
const splitUnits = expandOrderUnits([
  { menuItemId: 'i1', name: 'Spanish Latte', quantity: 3, unitPrice: '20.00', modifiers: [], lineTotal: '60.00' },
  { menuItemId: 'i2', name: 'Saffron Cake', quantity: 1, unitPrice: '40.00', modifiers: [], lineTotal: '40.00' },
]);
assert.equal(splitUnits.length, 4, '3+1 quantities must expand to 4 assignable units');
const seatChecks = computeSeatSubChecks({
  units: splitUnits,
  assignments: { '0-0': 1, '0-1': 2, '0-2': 3, '1-0': 1 },
  seatCount: 3,
  orderDiscountCents: 1000, // 10.00 discount
  orderServiceCents: 500,   // 5.00 service
  orderTaxCents: 475,       // 4.75 VAT
  orderTotalCents: 9975,    // 99.75 grand total
});
const summedSeatTotals = seatChecks.reduce((s, c) => s + c.totalCents, 0);
assert.equal(summedSeatTotals, 9975, 'Sum of prorated seat totals must match grand total to the exact cent');
assert.equal(seatChecks[0].collapsedLines.length, 2);
assert.equal(seatChecks[1].units.length, 1);

// 13. Adaptive TV Menu Board, Multi-Size Print Menu Engine, Live Showcase Config & Public /tv/ Boundary
const tvPortrait = computeAdaptiveTvGrid({ viewportWidth: 1080, viewportHeight: 1920, orientation: 'auto', density: 'balanced' });
const tvLandscape = computeAdaptiveTvGrid({ viewportWidth: 1920, viewportHeight: 1080, orientation: 'auto', density: 'balanced' });
const tvUltrawide = computeAdaptiveTvGrid({ viewportWidth: 2560, viewportHeight: 1080, orientation: 'auto', density: 'balanced' });
assert.equal(tvPortrait.effectiveAspect, 'portrait');
assert.equal(tvPortrait.columns, 1);
assert.equal(tvLandscape.effectiveAspect, 'landscape');
assert.equal(tvLandscape.columns, 3);
assert.equal(tvUltrawide.effectiveAspect, 'ultrawide');
assert.equal(tvUltrawide.columns, 4);

const tvWallSlides1 = partitionTvSlides(
  [
    { categoryId: 'c1', title: 'Coffee', items: [1, 2, 3] },
    { categoryId: 'c2', title: 'Cold Drinks', items: [4, 5, 6] },
    { categoryId: 'c3', title: 'Bakery', items: [7, 8, 9] },
  ],
  { boardIndex: 1, boardCount: 3, itemsPerSlide: 12 },
);
const tvWallSlides3 = partitionTvSlides(
  [
    { categoryId: 'c1', title: 'Coffee', items: [1, 2, 3] },
    { categoryId: 'c2', title: 'Cold Drinks', items: [4, 5, 6] },
    { categoryId: 'c3', title: 'Bakery', items: [7, 8, 9] },
  ],
  { boardIndex: 3, boardCount: 3, itemsPerSlide: 12 },
);
assert.equal(tvWallSlides1[0][0].categoryId, 'c1');
assert.equal(tvWallSlides3[0][0].categoryId, 'c3');

// Print Menu Engine: custom dimensions, landscape flip, cover page, single vs multi-page, active filtering
const customDims = resolvePrintDimensionsMm({
  paperSize: 'custom',
  orientation: 'landscape',
  customWidthMm: 180,
  customHeightMm: 260,
});
assert.deepEqual(customDims, { widthMm: 260, heightMm: 180 });

const samplePrintDoc = buildPrintableMenuDocument({
  venue: {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Urban Cafe',
    nameAr: 'مقهى أوربان',
    slug: 'urban-cafe',
    currency: 'QAR',
    logoUrl: '/objects/22222222-2222-2222-2222-222222222222',
  } as any,
  categories: [{ id: 'cat-1', restaurantId: '11111111-1111-1111-1111-111111111111', title: 'Coffee', titleAr: 'قهوة', order: 0, isVisible: true } as any],
  items: [
    { id: 'm1', categoryId: 'cat-1', name: 'Flat White', nameAr: 'فلات وايت', price: '22.00', discount: '0', isAvailable: true, hasMultiplePricing: false } as any,
    { id: 'm2', categoryId: 'cat-1', name: 'Sold Out Cake', price: '30.00', discount: '0', isAvailable: false, hasMultiplePricing: false } as any,
  ],
  variants: [],
  config: {
    paperSize: 'a5',
    orientation: 'portrait',
    pageMode: 'multi_page',
    includeCoverPage: true,
    includeBackCover: true,
    activeItemsOnly: true,
  },
  origin: 'https://dingzi-menu.amaanmalik12.workers.dev',
});
assert.equal(samplePrintDoc.itemCount, 1, 'Active-only print menu must exclude unavailable items');
assert.equal(samplePrintDoc.pageCount, 3, 'Cover + 1 content page + Back cover = 3 pages');
assert.ok(samplePrintDoc.html.includes('size: 148mm 210mm'), 'Print CSS must emit exact A5 @page dimensions');

const singleSheetDoc = buildPrintableMenuDocument({
  venue: { id: '11111111-1111-1111-1111-111111111111', name: 'Urban Cafe', currency: 'QAR', brandAccentHex: '#C8FF42' } as any,
  categories: [{ id: 'cat-1', restaurantId: '11111111-1111-1111-1111-111111111111', title: 'Coffee', order: 0, isVisible: true } as any],
  items: [{ id: 'm1', categoryId: 'cat-1', name: 'Espresso', price: '16.00', discount: '20', specialDate: '2026-12-11', tags: ['Signature'], isAvailable: true, hasMultiplePricing: false } as any],
  variants: [],
  config: { paperSize: 'dl_tent', pageMode: 'single_page', itemStyle: 'modern_cards', showCropMarks: true, coverBgMode: 'brand_solid', theme: 'dingzi_modern' },
});
assert.equal(singleSheetDoc.pageCount, 1, 'Single-page mode must always emit 1 sheet');
assert.equal(singleSheetDoc.pageLabels[0], 'Single Sheet');
assert.ok(singleSheetDoc.html.includes('size: 99mm 210mm'), 'DL tent must emit 99mm x 210mm');
assert.ok(singleSheetDoc.html.includes('pm-crop-tl'), 'Crop marks must render when showCropMarks=true');
assert.ok(singleSheetDoc.html.includes('pm-price-old'), 'Discounted print items must show crossed-out original price');
assert.ok(singleSheetDoc.html.includes('color: #17132E'), 'Bright brand_solid cover must auto-switch to dark #17132E ink');
assert.equal(samplePrintDoc.pageLabels.length, 3, 'Multi-page booklet must emit pageLabels for page-by-page preview');

// Media ACL extraction (including TV promo video/image + combo photos) & public /tv/ origin boundary
const cfgMedia = extractVenueConfigMediaUrls({
  coverPosterUrl: '/objects/11111111-1111-1111-1111-111111111111',
  menuBackgroundImageUrl: '/objects/22222222-2222-2222-2222-222222222222',
  tvDisplay: {
    backgroundImageUrl: '/objects/33333333-3333-3333-3333-333333333333',
    promo: {
      imageUrl: '/objects/55555555-5555-5555-5555-555555555555',
      videoUrl: '/objects/66666666-6666-6666-6666-666666666666',
    },
    combos: [
      {
        id: 'combo-1',
        title: 'Burger Duo',
        price: '39 QAR',
        imageUrl: '/objects/77777777-7777-7777-7777-777777777777',
      },
    ],
  },
  printMenu: { coverBackgroundUrl: '/objects/44444444-4444-4444-4444-444444444444' },
});
assert.equal(cfgMedia.length, 7, 'All 7 venueConfig uploaded media URLs (including TV promo video/image & combos) must be extracted for ACL/orphan safety');

// Commercial TV Display Schema: modes, templates, animations, combos, promo, custom playlist & live callouts
const parsedTv = tvDisplayConfigSchema.parse({
  displayMode: 'custom_playlist',
  visualTemplate: 'vertical_strips',
  itemsPerScreen: 5,
  animationStyle: 'zoom_ken_burns',
  showCounterCalls: true,
  counterCallSound: true,
  counterCallLabel: 'Barista Pass',
  combos: [
    {
      id: 'c1',
      title: 'Classic Combo',
      itemsSummary: 'Burger + Fries + Drink',
      price: '29 QAR',
      compareAtPrice: '38 QAR',
      badge: 'SAVE 25%',
    },
  ],
  promo: {
    headline: 'Weekend Burger Special',
    badge: '50% OFF',
    useVenueCover: false,
  },
  customSlides: [
    { id: 's1', kind: 'featured_grid', template: 'vertical_strips', itemCount: 5, durationSecs: 10 },
    { id: 's2', kind: 'combos', durationSecs: 12 },
    { id: 's3', kind: 'promo_media', durationSecs: 15 },
    { id: 's4', kind: 'custom_message', title: 'Fresh Out', message: 'Croissants just baked!', durationSecs: 8 },
  ],
  liveAnnouncement: {
    id: 'ann-1',
    kind: 'pager_call',
    badge: 'NOW SERVING',
    ticketCode: 'A-014',
    customerName: 'Sara',
    counterLabel: 'Barista Pass',
    message: 'Order A-014 is ready for pickup',
    pushedAt: new Date().toISOString(),
    expiresAt: null,
  },
});
const resolvedTv = resolveTvDisplayConfig(parsedTv);
assert.equal(resolvedTv.displayMode, 'custom_playlist');
assert.equal(resolvedTv.visualTemplate, 'vertical_strips');
assert.equal(resolvedTv.itemsPerScreen, 5);
assert.equal(resolvedTv.animationStyle, 'zoom_ken_burns');
assert.equal(resolvedTv.combos.length, 1);
assert.equal(resolvedTv.customSlides.length, 4);
assert.equal(resolvedTv.liveAnnouncement?.ticketCode, 'A-014');

assert.equal(
  publicMenuRequestAllowed(new Request('https://dingzi-menu.amaanmalik12.workers.dev/tv/urban-cafe')),
  true,
  'Public guest Worker must allow /tv/:slug signage route',
);
assert.equal(
  publicMenuRequestAllowed(new Request('https://dingzi-menu.amaanmalik12.workers.dev/api/public/tv-live/urban-cafe')),
  true,
  'Public guest Worker must allow /api/public/tv-live/:slug endpoint',
);
assert.equal(
  publicMenuRequestAllowed(
    new Request('https://dingzi-menu.amaanmalik12.workers.dev/api/public/stream/tv/11111111-1111-1111-1111-111111111111'),
  ),
  true,
  'Public guest Worker must allow /api/public/stream/tv/:id realtime stream',
);
assert.equal(
  publicMenuRequestAllowed(new Request('https://dingzi-menu.amaanmalik12.workers.dev/api/hospitality/tv/broadcast', { method: 'POST' })),
  false,
  'Public guest Worker must block staff TV broadcast POST endpoint',
);
assert.equal(
  publicMenuRequestAllowed(new Request('https://dingzi-menu.amaanmalik12.workers.dev/admin/menu-studio')),
  false,
  'Public guest Worker must continue blocking /admin/menu-studio',
);

console.log('PASS: All 13 modular verification suites passed (Gateways, Messaging, Redaction, Polling, Hours/Pause, Tenders/CSV, TOTP 2FA, Storage Quota/Cleanup, ZATCA TLV QR, Split Bill by Seat, Commercial TV Board + Live Broadcast, Multi-Size Print Menu Engine & Live Showcase).');
process.exit(0);
