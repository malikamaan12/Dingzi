import type { Express } from 'express';
import { randomBytes, randomInt } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated, isSuperAdmin } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { rateLimit } from '../httpSecurity';
import bcrypt from '../passwords';
import { computeStationPinLookup, formatStationPinSecret } from '../pinSecurity';
import { publishRealtimeEvent } from '../realtimeHub';
import { deferRequestTask } from '../workerContext';
import { dispatchPushAlertToScopes } from '../pushService';
import { loadPlatformConfig } from './platformSettingsRoutes';
import { seedStarterCatalogInTx } from './starterMenuTemplates';
import { branchLocalDate } from './helpers';
import { stationPinSchema } from '@shared/rbac';
import {
  RECEIPT_STYLES,
  STARTER_MENU_TEMPLATES,
  SUPPORTED_CURRENCIES,
  resolveVenueConfig,
} from '@shared/venueConfig';
import {
  accessAudit,
  diningTables,
  diningZones,
  emailSchema,
  onboardingApplications,
  onboardingApplicationStatuses,
  orderingModes,
  pagerTickets,
  passwordSchema,
  restaurants,
  serviceBays,
  smartTags,
  staffAssignments,
  tenants,
  users,
} from '@shared/schema';

const VENUE_THEMES = ['dingzi', 'e3', 'forest', 'terracotta', 'ocean', 'plum'] as const;

export function toCleanVenueSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export const provisionTurnkeySchema = z
  .object({
    tenantMode: z.enum(['new_tenant', 'existing_tenant']).default('new_tenant'),
    tenantId: z.string().uuid().optional().nullable(),
    tenantName: z.string().trim().max(150).optional().nullable(),
    maxBranches: z.number().int().min(1).max(200).optional(),

    restaurantName: z.string().trim().min(2).max(120),
    restaurantNameAr: z.string().trim().max(120).optional().nullable(),
    slug: z
      .string()
      .trim()
      .max(80)
      .regex(/^[a-z0-9-]*$/, 'Slug may only contain lowercase letters, numbers, and hyphens')
      .optional()
      .nullable(),
    cuisineType: z.string().trim().max(120).optional().nullable(),
    cuisineTypeAr: z.string().trim().max(120).optional().nullable(),
    address: z.string().trim().max(240).optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
    openingHours: z.string().trim().max(120).optional().nullable(),
    openTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM format')
      .optional(),
    closeTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM format')
      .optional(),

    theme: z.enum(VENUE_THEMES).optional(),
    brandAccentHex: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional()
      .nullable(),
    currency: z.enum(SUPPORTED_CURRENCIES).optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
    receiptStyle: z.enum(RECEIPT_STYLES).optional(),
    receiptRegNumber: z.string().trim().max(80).optional().nullable(),

    orderingMode: z.enum(orderingModes).default('cart_pay_at_venue'),
    reservationsEnabled: z.boolean().default(true),
    waitlistEnabled: z.boolean().default(true),
    driveThruEnabled: z.boolean().default(false),

    seedStarterFloor: z.boolean().default(true),
    seedStarterSmartTags: z.boolean().default(true),
    tableCount: z.number().int().min(0).max(40).optional(),
    bayCount: z.number().int().min(0).max(12).optional(),
    coasterCount: z.number().int().min(0).max(24).optional(),
    starterMenuTemplate: z.enum(STARTER_MENU_TEMPLATES).default('empty'),

    ownerFirstName: z.string().trim().max(100).optional().nullable(),
    ownerLastName: z.string().trim().max(100).optional().nullable(),
    ownerEmail: emailSchema.optional().nullable(),
    ownerPassword: passwordSchema.optional().nullable(),
    ownerPin: stationPinSchema.optional().nullable(),

    createStationPins: z.boolean().default(false),
    deskPin: stationPinSchema.optional().nullable(),
    prepPin: stationPinSchema.optional().nullable(),

    applicationId: z.string().uuid().optional().nullable(),
  })
  .strict();

export type ProvisionTurnkeyInput = z.infer<typeof provisionTurnkeySchema>;

const TRIVIAL_PINS = new Set([
  '000000', '111111', '222222', '333333', '444444', '555555', '666666', '777777', '888888', '999999',
  '123456', '654321', '012345', '987654', '214365', '547698', '314365', '647698',
]);

function pickConflictFreePin(
  preferred: string | null | undefined,
  _fallbackBase: number,
  tenantId: string | null,
  takenLookupHashes: Set<string>,
  takenPlainPins: Set<string>,
): string {
  const tryAccept = (pin: string): boolean => {
    if (takenPlainPins.has(pin)) return false;
    if (tenantId) {
      const lookup = computeStationPinLookup(tenantId, pin);
      if (takenLookupHashes.has(lookup)) return false;
      takenLookupHashes.add(lookup);
    }
    takenPlainPins.add(pin);
    return true;
  };

  if (preferred && /^\d{6}$/.test(preferred) && tryAccept(preferred)) {
    return preferred;
  }

  for (let attempt = 0; attempt < 256; attempt++) {
    const candidate = String(randomInt(100000, 1000000));
    if (TRIVIAL_PINS.has(candidate)) continue;
    if (tryAccept(candidate)) return candidate;
  }
  throw Object.assign(new Error('Could not generate a unique 6-digit Station PIN.'), { status: 503 });
}

export async function provisionTurnkeyVenue(
  body: ProvisionTurnkeyInput,
  actor: { id: string; email: string; role: 'super_admin' | 'tenant_owner'; actionLabel: string },
  options?: { enforceStrictTenantQuota?: boolean },
) {
  const platformCfg = await loadPlatformConfig();

  if (body.tenantMode === 'new_tenant') {
    if (!body.ownerEmail || !body.ownerPassword || !body.ownerFirstName || !body.ownerLastName) {
      throw Object.assign(
        new Error('Provide the Tenant Owner name, email, and initial password (10+ characters).'),
        { status: 400 },
      );
    }
    const existingUser = await storage.getUserByEmail(body.ownerEmail);
    if (existingUser) {
      throw Object.assign(new Error('That owner email is already registered on the platform.'), {
        status: 409,
      });
    }
  } else if (!body.tenantId) {
    throw Object.assign(new Error('Select an existing Tenant Brand Group.'), { status: 400 });
  }

  const baseSlug = toCleanVenueSlug(body.slug || body.restaurantName) || `venue-${Date.now().toString(36)}`;
  const [allCafes, allUsers, existingTenantAssigns] = await Promise.all([
    storage.getAllRestaurants(),
    storage.getAllUsers(),
    body.tenantMode === 'existing_tenant' && body.tenantId
      ? db
          .select({ pinLookupHash: staffAssignments.pinLookupHash })
          .from(staffAssignments)
          .where(
            and(
              eq(staffAssignments.isActive, true),
              or(
                eq(staffAssignments.pinTenantId, body.tenantId),
                eq(staffAssignments.tenantId, body.tenantId),
              ),
            ),
          )
      : Promise.resolve([]),
  ]);

  const usedSlugs = new Set(allCafes.map(c => (c.slug || '').toLowerCase()).filter(Boolean));
  let resolvedSlug = baseSlug;
  let suffix = 2;
  while (usedSlugs.has(resolvedSlug)) {
    resolvedSlug = `${baseSlug}-${suffix++}`;
  }

  const usedEmails = new Set(allUsers.map(u => u.email.toLowerCase()));
  const uniqueStaffEmail = (prefix: string) => {
    const base = `${prefix}.${resolvedSlug}@dingzi.staff`.toLowerCase();
    if (!usedEmails.has(base)) {
      usedEmails.add(base);
      return base;
    }
    let idx = 2;
    while (usedEmails.has(`${prefix}.${resolvedSlug}.${idx}@dingzi.staff`)) idx++;
    const next = `${prefix}.${resolvedSlug}.${idx}@dingzi.staff`;
    usedEmails.add(next);
    return next;
  };

  const takenLookupHashes = new Set(
    existingTenantAssigns.map(a => a.pinLookupHash).filter((v): v is string => Boolean(v)),
  );
  const takenPlainPins = new Set<string>();
  if (body.tenantMode === 'new_tenant' && body.ownerPin) {
    takenPlainPins.add(body.ownerPin);
  }

  const resolvedDeskPin = body.createStationPins
    ? pickConflictFreePin(
        body.deskPin,
        214365,
        body.tenantMode === 'existing_tenant' ? body.tenantId || null : null,
        takenLookupHashes,
        takenPlainPins,
      )
    : null;
  const resolvedPrepPin = body.createStationPins
    ? pickConflictFreePin(
        body.prepPin,
        547698,
        body.tenantMode === 'existing_tenant' ? body.tenantId || null : null,
        takenLookupHashes,
        takenPlainPins,
      )
    : null;

  const deskEmail = resolvedDeskPin ? uniqueStaffEmail('desk') : null;
  const prepEmail = resolvedPrepPin ? uniqueStaffEmail('prep') : null;
  const deskStationPw = `DzSt#${randomBytes(20).toString('base64url')}`;
  const prepStationPw = `DzSt#${randomBytes(20).toString('base64url')}`;

  // Perform all bcrypt work outside the DB transaction for Worker & Hyperdrive safety
  const [hashedOwnerPw, hashedOwnerPin, hashedDeskPw, hashedPrepPw, hashedDeskPin, hashedPrepPin] =
    await Promise.all([
      body.tenantMode === 'new_tenant' && body.ownerPassword
        ? bcrypt.hash(body.ownerPassword, 12)
        : Promise.resolve(null),
      body.tenantMode === 'new_tenant' && body.ownerPin
        ? bcrypt.hash(formatStationPinSecret(body.ownerPin), 12)
        : Promise.resolve(null),
      resolvedDeskPin ? bcrypt.hash(deskStationPw, 12) : Promise.resolve(null),
      resolvedPrepPin ? bcrypt.hash(prepStationPw, 12) : Promise.resolve(null),
      resolvedDeskPin ? bcrypt.hash(formatStationPinSecret(resolvedDeskPin), 12) : Promise.resolve(null),
      resolvedPrepPin ? bcrypt.hash(formatStationPinSecret(resolvedPrepPin), 12) : Promise.resolve(null),
    ]);

  return db.transaction(async tx => {
    let activeTenant: typeof tenants.$inferSelect;
    let ownerUser: typeof users.$inferSelect;

    if (body.tenantMode === 'existing_tenant') {
      const [existingTenant] = await tx
        .select()
        .from(tenants)
        .where(eq(tenants.id, body.tenantId!))
        .for('update');
      if (!existingTenant) {
        throw Object.assign(new Error('Selected Tenant Group was not found.'), { status: 404 });
      }
      const branchCountRows = await tx
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(eq(restaurants.tenantId, existingTenant.id));

      if (branchCountRows.length >= existingTenant.maxBranches) {
        if (options?.enforceStrictTenantQuota) {
          throw Object.assign(
            new Error(
              `Your organization has reached its ${existingTenant.maxBranches}-branch limit. Contact dingzi Super-Admin to expand your branch quota.`,
            ),
            { status: 403 },
          );
        }
        const bumpedQuota = branchCountRows.length + 1;
        const [updatedT] = await tx
          .update(tenants)
          .set({ maxBranches: bumpedQuota })
          .where(eq(tenants.id, existingTenant.id))
          .returning();
        activeTenant = updatedT;
      } else {
        activeTenant = existingTenant;
      }

      const fallbackUserId = existingTenant.ownerUserId || actor.id;
      const [foundOwner] = await tx.select().from(users).where(eq(users.id, fallbackUserId));
      if (!foundOwner) {
        throw Object.assign(new Error('Tenant owner account could not be resolved.'), { status: 400 });
      }
      ownerUser = foundOwner;
    } else {
      const [insertedUser] = await tx
        .insert(users)
        .values({
          email: body.ownerEmail!,
          password: hashedOwnerPw!,
          firstName: body.ownerFirstName!,
          lastName: body.ownerLastName!,
          role: 'admin',
        })
        .returning();

      const groupName = body.tenantName?.trim() || body.restaurantName;
      const groupSlugBase = toCleanVenueSlug(groupName) || `org-${insertedUser.id.slice(0, 8)}`;
      const [existingOrgSlug] = await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.slug, groupSlugBase));

      const [insertedTenant] = await tx
        .insert(tenants)
        .values({
          name: groupName,
          slug: existingOrgSlug ? `${groupSlugBase}-${Date.now().toString(36).slice(-4)}` : groupSlugBase,
          ownerUserId: insertedUser.id,
          status: 'active',
          maxBranches: body.maxBranches ?? platformCfg.defaultNewTenantMaxBranches,
        })
        .returning();

      await tx.update(users).set({ tenantId: insertedTenant.id }).where(eq(users.id, insertedUser.id));

      const pinLookupHash = body.ownerPin
        ? computeStationPinLookup(insertedTenant.id, body.ownerPin)
        : null;

      await tx.insert(staffAssignments).values({
        userId: insertedUser.id,
        restaurantId: null,
        tenantId: insertedTenant.id,
        pinTenantId: pinLookupHash ? insertedTenant.id : null,
        staffRole: 'tenant_owner',
        pinHash: hashedOwnerPin,
        pinLookupHash,
        isActive: true,
      });

      activeTenant = insertedTenant;
      ownerUser = insertedUser;
    }

    const initialVenueConfig: Record<string, unknown> = {};
    if (body.receiptStyle) initialVenueConfig.receiptStyle = body.receiptStyle;
    if (body.receiptRegNumber?.trim()) initialVenueConfig.receiptRegNumber = body.receiptRegNumber.trim();

    const [cafe] = await tx
      .insert(restaurants)
      .values({
        userId: ownerUser.id,
        tenantId: activeTenant.id,
        name: body.restaurantName,
        nameAr: body.restaurantNameAr?.trim() || null,
        slug: resolvedSlug,
        theme: body.theme || 'e3',
        brandAccentHex: body.brandAccentHex || null,
        cuisineType: body.cuisineType?.trim() || null,
        cuisineTypeAr: body.cuisineTypeAr?.trim() || null,
        address: body.address?.trim() || null,
        phone: body.phone?.trim() || null,
        openingHours: body.openingHours?.trim() || 'Daily · 08:00 AM – 11:00 PM',
        openTime: body.openTime || '08:00',
        closeTime: body.closeTime || '23:00',
        currency: body.currency || platformCfg.defaultCurrency,
        timezone: body.timezone || platformCfg.defaultTimezone,
        venueConfig: initialVenueConfig as any,
        orderingMode: body.orderingMode,
        reservationsEnabled: body.reservationsEnabled,
        waitlistEnabled: body.waitlistEnabled,
        driveThruEnabled: body.driveThruEnabled,
        pagerMiniGameEnabled: true,
      })
      .returning();

    const effectiveTableCount =
      body.tableCount !== undefined ? body.tableCount : body.seedStarterFloor ? 4 : 0;
    const effectiveBayCount =
      body.bayCount !== undefined ? body.bayCount : body.driveThruEnabled ? 2 : 0;
    const effectiveCoasterCount =
      body.coasterCount !== undefined ? body.coasterCount : body.seedStarterSmartTags ? 3 : 0;

    let tablesCreated = 0;
    let baysCreated = 0;
    let firstTableId: string | null = null;
    let firstTableQrToken: string | null = null;
    let firstBayId: string | null = null;

    if (effectiveTableCount > 0) {
      const [z1] = await tx
        .insert(diningZones)
        .values({ restaurantId: cafe.id, name: 'Main Dining Room', nameAr: 'الصالة الرئيسية', order: 0 })
        .returning();
      const [z2] = await tx
        .insert(diningZones)
        .values({ restaurantId: cafe.id, name: 'Outdoor Terrace', nameAr: 'التراس الخارجي', order: 1 })
        .returning();

      const tableSpecs = Array.from({ length: effectiveTableCount }, (_, idx) => {
        const num = idx + 1;
        const inTerrace = num > Math.ceil(effectiveTableCount * 0.75);
        return {
          restaurantId: cafe.id,
          zoneId: inTerrace ? z2.id : z1.id,
          tableCode: `T-${String(num).padStart(2, '0')}`,
          minCovers: num === 1 ? 1 : 2,
          maxCovers: inTerrace ? 6 : 4,
          isCombinable: num > 1,
        };
      });
      const tableRows = await tx.insert(diningTables).values(tableSpecs).returning();
      tablesCreated = tableRows.length;
      firstTableId = tableRows[0]?.id || null;
      firstTableQrToken = tableRows[0]?.qrToken || null;
    }

    if (effectiveBayCount > 0) {
      const baySpecs = Array.from({ length: effectiveBayCount }, (_, idx) => ({
        restaurantId: cafe.id,
        code: `BAY-${String(idx + 1).padStart(2, '0')}`,
        label: `Curbside Pickup Spot ${idx + 1}`,
        bayType: 'curbside' as const,
        order: idx,
      }));
      const bayRows = await tx.insert(serviceBays).values(baySpecs).returning();
      baysCreated = bayRows.length;
      firstBayId = bayRows[0]?.id || null;
    }

    let smartTagsCreated = 0;
    let firstCoasterToken: string | null = null;
    if (body.seedStarterSmartTags) {
      const tagSpecs: (typeof smartTags.$inferInsert)[] = [
        {
          restaurantId: cafe.id,
          tagCode: 'MENU-MAIN',
          label: 'Counter Menu Stand (QR + NFC)',
          hardwareKind: 'dual_qr_nfc',
          targetType: 'venue_menu',
        },
        {
          restaurantId: cafe.id,
          tagCode: 'HOST-WL',
          label: 'Entrance Walk-In Waitlist Stand',
          hardwareKind: 'dual_qr_nfc',
          targetType: 'waitlist_join',
        },
        ...(firstTableId
          ? [
              {
                restaurantId: cafe.id,
                tagCode: 'TBL-T01',
                label: 'Table T-01 Ordering Disc',
                hardwareKind: 'dual_qr_nfc' as const,
                targetType: 'dining_table' as const,
                tableId: firstTableId,
              },
            ]
          : []),
        ...(firstBayId
          ? [
              {
                restaurantId: cafe.id,
                tagCode: 'BAY-01-SIGN',
                label: 'Curbside Bay 1 Sign',
                hardwareKind: 'dual_qr_nfc' as const,
                targetType: 'curbside_bay' as const,
                bayId: firstBayId,
              },
            ]
          : []),
        ...Array.from({ length: effectiveCoasterCount }, (_, idx) => ({
          restaurantId: cafe.id,
          tagCode: `COASTER-${String(idx + 1).padStart(2, '0')}`,
          label: `Reusable Pager Coaster #${String(idx + 1).padStart(2, '0')}`,
          hardwareKind: 'coaster_puck' as const,
          targetType: 'reusable_pager' as const,
        })),
      ];
      const insertedTags = await tx.insert(smartTags).values(tagSpecs).returning();
      smartTagsCreated = insertedTags.length;
      const firstCoaster = insertedTags.find(t => t.targetType === 'reusable_pager');
      firstCoasterToken = firstCoaster?.token || null;
    }

    // Seed optional starter menu atomically inside the same transaction
    const catalogSummary = await seedStarterCatalogInTx(tx, cafe.id, body.starterMenuTemplate);

    // Provision optional Front Desk & Kitchen Prep Station PIN accounts atomically
    let deskStaff: { email: string; pin: string } | null = null;
    let prepStaff: { email: string; pin: string } | null = null;

    if (body.createStationPins && deskEmail && resolvedDeskPin && hashedDeskPw && hashedDeskPin) {
      const [deskUser] = await tx
        .insert(users)
        .values({
          email: deskEmail,
          password: hashedDeskPw,
          firstName: 'Front',
          lastName: 'Desk',
          role: 'admin',
          tenantId: activeTenant.id,
        })
        .returning();
      await tx.insert(staffAssignments).values({
        userId: deskUser.id,
        restaurantId: cafe.id,
        tenantId: null,
        pinTenantId: activeTenant.id,
        staffRole: 'host_cashier',
        pinHash: hashedDeskPin,
        pinLookupHash: computeStationPinLookup(activeTenant.id, resolvedDeskPin),
        isActive: true,
      });
      deskStaff = { email: deskEmail, pin: resolvedDeskPin };
    }

    if (body.createStationPins && prepEmail && resolvedPrepPin && hashedPrepPw && hashedPrepPin) {
      const [prepUser] = await tx
        .insert(users)
        .values({
          email: prepEmail,
          password: hashedPrepPw,
          firstName: 'Kitchen',
          lastName: 'Station',
          role: 'admin',
          tenantId: activeTenant.id,
        })
        .returning();
      await tx.insert(staffAssignments).values({
        userId: prepUser.id,
        restaurantId: cafe.id,
        tenantId: null,
        pinTenantId: activeTenant.id,
        staffRole: 'prep_barista',
        pinHash: hashedPrepPin,
        pinLookupHash: computeStationPinLookup(activeTenant.id, resolvedPrepPin),
        isActive: true,
      });
      prepStaff = { email: prepEmail, pin: resolvedPrepPin };
    }

    // If launched from a pending Partner Onboarding Application, mark it approved & linked
    if (body.applicationId) {
      await tx
        .update(onboardingApplications)
        .set({
          status: 'approved',
          reviewedByEmail: actor.email,
          reviewedAt: new Date(),
          provisionedRestaurantId: cafe.id,
        })
        .where(eq(onboardingApplications.id, body.applicationId));
    }

    await tx.insert(accessAudit).values({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      tenantId: activeTenant.id,
      cafeId: cafe.id,
      cafeName: cafe.name,
      action: actor.actionLabel,
      status: 201,
    });

    return {
      cafe,
      tenant: activeTenant,
      ownerEmail: ownerUser.email,
      deskStaff,
      prepStaff,
      seededSummary: {
        tablesCreated,
        baysCreated,
        smartTagsCreated,
        categoriesCreated: catalogSummary.categoriesCreated,
        menuItemsCreated: catalogSummary.menuItemsCreated,
        firstTableQrToken,
        firstCoasterToken,
      },
    };
  });
}

async function buildVenueHandoffSummary(cafeId: string) {
  const cafe = await storage.getRestaurantById(cafeId);
  if (!cafe) return null;

  const [tenantRows, ownerRows, tables, bays, tags, cats, items, assigns] = await Promise.all([
    cafe.tenantId ? db.select().from(tenants).where(eq(tenants.id, cafe.tenantId)) : Promise.resolve([]),
    db.select().from(users).where(eq(users.id, cafe.userId)),
    db.select().from(diningTables).where(eq(diningTables.restaurantId, cafe.id)).orderBy(asc(diningTables.tableCode)),
    db.select().from(serviceBays).where(eq(serviceBays.restaurantId, cafe.id)).orderBy(asc(serviceBays.order)),
    db.select().from(smartTags).where(eq(smartTags.restaurantId, cafe.id)).orderBy(asc(smartTags.tagCode)),
    storage.getCategoriesByRestaurantId(cafe.id),
    storage.getMenuItemsByRestaurantId(cafe.id),
    db
      .select()
      .from(staffAssignments)
      .where(
        and(
          eq(staffAssignments.isActive, true),
          or(
            eq(staffAssignments.restaurantId, cafe.id),
            ...(cafe.tenantId
              ? [and(isNull(staffAssignments.restaurantId), eq(staffAssignments.tenantId, cafe.tenantId))]
              : []),
          ),
        ),
      ),
  ]);

  const assignUserIds = Array.from(new Set(assigns.map(a => a.userId)));
  const rosterUsers =
    assignUserIds.length > 0
      ? await db
          .select({ id: users.id, email: users.email, firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(inArray(users.id, assignUserIds))
      : [];
  const userMap = new Map(rosterUsers.map(u => [u.id, u]));
  const staffRoster = assigns.map(a => {
    const u = userMap.get(a.userId);
    return {
      email: u?.email || '',
      name: [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || 'Staff',
      staffRole: a.staffRole,
      hasStationPin: Boolean(a.pinHash),
    };
  });

  return {
    cafe: {
      id: cafe.id,
      name: cafe.name,
      nameAr: cafe.nameAr,
      slug: cafe.slug,
      theme: cafe.theme,
      brandAccentHex: cafe.brandAccentHex,
      orderingMode: cafe.orderingMode,
      openingHours: cafe.openingHours,
      currency: cafe.currency,
    },
    tenantName: tenantRows[0]?.name || cafe.name,
    ownerEmail: ownerRows[0]?.email || '',
    counts: {
      categories: cats.length,
      menuItems: items.length,
      tables: tables.length,
      bays: bays.length,
      smartTags: tags.length,
      coasters: tags.filter(t => t.targetType === 'reusable_pager').length,
    },
    sampleTokens: {
      firstTableCode: tables[0]?.tableCode || null,
      firstTableQrToken: tables[0]?.qrToken || null,
      firstBayCode: bays[0]?.code || null,
      firstBayQrToken: bays[0]?.qrToken || null,
      firstCoasterCode: tags.find(t => t.targetType === 'reusable_pager')?.tagCode || null,
      firstCoasterToken: tags.find(t => t.targetType === 'reusable_pager')?.token || null,
    },
    staffRoster,
  };
}

export function mountOnboardingRoutes(app: Express) {
  const clientIp = (req: any) =>
    process.env.CAFE_RUNTIME === 'workers'
      ? String(req.get?.('CF-Connecting-IP') || req.ip || 'local')
      : String(req.ip || 'local');
  const applyLimiter = rateLimit(8, 3600_000, clientIp);
  const slugCheckLimiter = rateLimit(60, 60_000, clientIp);

  // ===== 1. PUBLIC SLUG AVAILABILITY CHECK =====
  app.get('/api/public/onboarding/slug-check', slugCheckLimiter, async (req, res, next) => {
    try {
      const raw = String(req.query.slug || '').trim();
      const cleaned = toCleanVenueSlug(raw);
      if (!cleaned || cleaned.length < 2) {
        return res.json({ slug: cleaned, available: false, reason: 'Use at least 2 letters or numbers.' });
      }
      const matchingRows = await db
        .select({ slug: restaurants.slug })
        .from(restaurants)
        .where(or(sql`lower(${restaurants.slug}) = ${cleaned}`, sql`lower(${restaurants.slug}) LIKE ${`${cleaned}-%`}`))
        .limit(200);
      const set = new Set(matchingRows.map(r => (r.slug || '').toLowerCase()).filter(Boolean));
      const taken = set.has(cleaned);
      let suggested = cleaned;
      if (taken) {
        let sfx = 2;
        while (set.has(`${cleaned}-${sfx}`)) sfx++;
        suggested = `${cleaned}-${sfx}`;
      }
      res.json({ slug: cleaned, available: !taken, suggested });
    } catch (e) {
      next(e);
    }
  });

  // ===== 2. PUBLIC PARTNER CAFÉ / RESTAURANT ONBOARDING APPLICATION =====
  app.post('/api/public/onboarding/apply', applyLimiter, async (req, res, next) => {
    try {
      const body = z
        .object({
          venueName: z.string().trim().min(2).max(120),
          venueNameAr: z.string().trim().max(120).optional().nullable(),
          desiredSlug: z.string().trim().max(80).optional().nullable(),
          cuisineType: z.string().trim().max(120).optional().nullable(),
          cityDistrict: z.string().trim().max(160).optional().nullable(),
          branchCountEstimate: z.number().int().min(1).max(200).default(1),
          orderingMode: z.enum(orderingModes).default('cart_pay_at_venue'),
          wantsTables: z.boolean().default(true),
          wantsWaitlist: z.boolean().default(true),
          wantsCurbside: z.boolean().default(false),
          contactFirstName: z.string().trim().min(1).max(100),
          contactLastName: z.string().trim().min(1).max(100),
          contactEmail: emailSchema,
          contactPhone: z.string().trim().min(5).max(40),
          notes: z.string().trim().max(600).optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const cleanSlug = body.desiredSlug ? toCleanVenueSlug(body.desiredSlug) : toCleanVenueSlug(body.venueName);

      const [created] = await db
        .insert(onboardingApplications)
        .values({
          venueName: body.venueName,
          venueNameAr: body.venueNameAr?.trim() || null,
          desiredSlug: cleanSlug || null,
          cuisineType: body.cuisineType?.trim() || null,
          cityDistrict: body.cityDistrict?.trim() || null,
          branchCountEstimate: body.branchCountEstimate,
          orderingMode: body.orderingMode,
          wantsTables: body.wantsTables,
          wantsWaitlist: body.wantsWaitlist,
          wantsCurbside: body.wantsCurbside,
          contactFirstName: body.contactFirstName,
          contactLastName: body.contactLastName,
          contactEmail: body.contactEmail,
          contactPhone: body.contactPhone,
          notes: body.notes?.trim() || null,
          status: 'pending',
        })
        .returning();

      res.status(201).json({
        applicationId: created.id,
        referenceCode: `OB-${created.id.slice(0, 6).toUpperCase()}`,
        venueName: created.venueName,
        desiredSlug: created.desiredSlug,
        status: created.status,
      });
    } catch (e) {
      next(e);
    }
  });

  // ===== 3. SUPER-ADMIN PARTNER ONBOARDING APPLICATIONS INBOX =====
  app.get('/api/super-admin/onboarding/applications', isSuperAdmin, async (_req, res, next) => {
    try {
      const [rows, allCafes] = await Promise.all([
        db.select().from(onboardingApplications).orderBy(desc(onboardingApplications.createdAt)).limit(200),
        storage.getAllRestaurants(),
      ]);
      const cafeById = new Map(allCafes.map(c => [c.id, c]));
      const pendingCount = rows.filter(r => r.status === 'pending').length;
      res.json({
        pendingCount,
        applications: rows.map(r => {
          const linkedCafe = r.provisionedRestaurantId ? cafeById.get(r.provisionedRestaurantId) : null;
          return {
            ...r,
            referenceCode: `OB-${r.id.slice(0, 6).toUpperCase()}`,
            provisionedCafeSlug: linkedCafe?.slug || null,
            provisionedCafeName: linkedCafe?.name || null,
          };
        }),
      });
    } catch (e) {
      next(e);
    }
  });

  app.patch('/api/super-admin/onboarding/applications/:id', isSuperAdmin, async (req: any, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const body = z
        .object({
          status: z.enum(onboardingApplicationStatuses),
          reviewNote: z.string().trim().max(400).optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const [updated] = await db
        .update(onboardingApplications)
        .set({
          status: body.status,
          reviewNote: body.reviewNote !== undefined ? body.reviewNote : undefined,
          reviewedByEmail: req.user.email,
          reviewedAt: new Date(),
        })
        .where(eq(onboardingApplications.id, id))
        .returning();

      if (!updated) return res.status(404).json({ message: 'Onboarding application not found' });
      res.json({ application: updated });
    } catch (e) {
      next(e);
    }
  });

  // ===== 4. PRINTABLE WELCOME & QR HANDOFF SUMMARY (SUPER-ADMIN & OWNER) =====
  app.get('/api/super-admin/restaurants/:id/handoff-summary', isSuperAdmin, async (req, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const summary = await buildVenueHandoffSummary(id);
      if (!summary) return res.status(404).json({ message: 'Venue not found' });
      res.json(summary);
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/hospitality/onboarding/handoff-summary', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const summary = await buildVenueHandoffSummary(cafe.id);
      res.json(summary);
    } catch (e) {
      next(e);
    }
  });

  // ===== 5. CAFÉ OWNER DAY-1 GO-LIVE WIZARD ACTIONS =====
  app.post('/api/hospitality/onboarding/seed-starter-menu', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const effectiveRole = req.effectiveStaffRole || req.user?.staffRole || 'branch_manager';
      if (req.user?.role !== 'super_admin' && !['tenant_owner', 'branch_manager'].includes(effectiveRole)) {
        return res.status(403).json({ message: 'Only branch managers and tenant owners can seed starter menus.' });
      }

      const { template } = z
        .object({
          template: z.enum(['specialty_cafe', 'casual_dining', 'artisan_dessert', 'traditional_majlis', 'library_sample']),
        })
        .strict()
        .parse(req.body);

      const existingItems = await storage.getMenuItemsByRestaurantId(cafe.id);
      if (existingItems.length > 0) {
        return res.status(409).json({
          message: 'This venue already has menu items. Edit or add items in the Menu Editor.',
        });
      }

      const seeded = await db.transaction(async tx => seedStarterCatalogInTx(tx, cafe.id, template));
      res.status(201).json(seeded);
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/onboarding/test-pager', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const ticketDate = branchLocalDate(cafe.timezone);
      const existingRows = await db
        .select()
        .from(pagerTickets)
        .where(
          and(
            eq(pagerTickets.restaurantId, cafe.id),
            eq(pagerTickets.ticketCode, 'TEST-01'),
            sql`${pagerTickets.status} IN ('waiting', 'preparing', 'ready')`,
          ),
        )
        .orderBy(desc(pagerTickets.queuedAt))
        .limit(1);

      if (existingRows[0]) {
        const [resetTicket] = await db
          .update(pagerTickets)
          .set({
            status: 'waiting',
            readyAt: null,
            acknowledgedAt: null,
          })
          .where(eq(pagerTickets.id, existingRows[0].id))
          .returning();

        publishRealtimeEvent([`branch:${cafe.id}`, `pager:${resetTicket.trackingToken}`], {
          type: 'pager.updated',
          branchId: cafe.id,
          data: { ticket: resetTicket },
        });
        return res.json({ ticket: resetTicket });
      }

      const [created] = await db
        .insert(pagerTickets)
        .values({
          restaurantId: cafe.id,
          ticketDate,
          dailySeq: 0,
          ticketCode: 'TEST-01',
          source: 'auto_number',
          customerName: 'Onboarding Dry-Run',
          notes: 'Day-1 lock-screen ringer verification pass',
          status: 'waiting',
          estimatedPrepMins: 3,
        })
        .returning();

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'pager.created',
        branchId: cafe.id,
        data: { ticket: created },
      });

      res.status(201).json({ ticket: created });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/onboarding/test-pager/ring', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const cfg = resolveVenueConfig(cafe.venueConfig);

      const [existing] = await db
        .select()
        .from(pagerTickets)
        .where(
          and(
            eq(pagerTickets.restaurantId, cafe.id),
            eq(pagerTickets.ticketCode, 'TEST-01'),
            sql`${pagerTickets.status} IN ('waiting', 'preparing', 'ready')`,
          ),
        )
        .orderBy(desc(pagerTickets.queuedAt))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ message: 'Start a Test Pager first, then ring it.' });
      }

      const now = new Date();
      const verifiedIso = now.toISOString();
      const nextVenueCfg = {
        ...(cafe.venueConfig || {}),
        onboardingTestRingVerifiedAt: verifiedIso,
      };

      const [updatedTicket] = await db.transaction(async tx => {
        const [saved] = await tx
          .update(pagerTickets)
          .set({
            status: 'ready',
            preparingAt: existing.preparingAt || now,
            readyAt: now,
            buzzCount: (existing.buzzCount || 0) + 1,
            lastBuzzedAt: now,
            acknowledgedAt: null,
          })
          .where(eq(pagerTickets.id, existing.id))
          .returning();

        await tx
          .update(restaurants)
          .set({ venueConfig: nextVenueCfg as any, updatedAt: now })
          .where(eq(restaurants.id, cafe.id));

        return [saved];
      });

      publishRealtimeEvent([`branch:${cafe.id}`, `pager:${updatedTicket.trackingToken}`], {
        type: 'pager.buzzed',
        branchId: cafe.id,
        data: { ticket: updatedTicket },
      });

      deferRequestTask(
        dispatchPushAlertToScopes([`pager:${updatedTicket.trackingToken}`], {
          title: `${cafe.name} · Test Pager ${updatedTicket.ticketCode} Ready!`,
          body: cfg.pagerReadySubtitle,
          tag: `pager-${updatedTicket.ticketCode}`,
          url: `/pager/${updatedTicket.trackingToken}`,
          ticketCode: updatedTicket.ticketCode,
          urgent: true,
        }),
      );

      res.json({ ticket: updatedTicket, onboardingTestRingVerifiedAt: verifiedIso });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/onboarding/guide-state', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const { action } = z
        .object({ action: z.enum(['dismiss', 'reopen']) })
        .strict()
        .parse(req.body);

      const nextCfg = { ...(cafe.venueConfig || {}) };
      if (action === 'dismiss') {
        nextCfg.onboardingGuideDismissedAt = new Date().toISOString();
      } else {
        delete nextCfg.onboardingGuideDismissedAt;
      }

      await db
        .update(restaurants)
        .set({ venueConfig: nextCfg as any, updatedAt: new Date() })
        .where(eq(restaurants.id, cafe.id));

      res.json({
        onboardingGuideDismissedAt: nextCfg.onboardingGuideDismissedAt || null,
      });
    } catch (e) {
      next(e);
    }
  });

  // ===== 6. MULTI-BRANCH TENANT OWNER SELF-SERVE BRANCH LAUNCH =====
  app.post('/api/hospitality/portfolio/branches', isAuthenticated, async (req: any, res, next) => {
    try {
      const isPlatform = req.user?.role === 'super_admin';
      const effectiveRole = req.effectiveStaffRole || req.user?.staffRole;
      if (!isPlatform && effectiveRole !== 'tenant_owner') {
        return res.status(403).json({ message: 'Only Tenant Owners can launch new branches in this portfolio.' });
      }

      const activeCafe = await getManagedCafe(req);
      const targetTenantId = req.tenantContext?.id || req.user?.tenantContext?.id || req.user?.tenantId || activeCafe?.tenantId;
      if (!targetTenantId) {
        return res.status(400).json({ message: 'No multi-branch Tenant Group is linked to your account.' });
      }

      const branchSchema = z
        .object({
          restaurantName: z.string().trim().min(2).max(120),
          restaurantNameAr: z.string().trim().max(120).optional().nullable(),
          slug: z
            .string()
            .trim()
            .max(80)
            .regex(/^[a-z0-9-]*$/, 'Slug may only contain lowercase letters, numbers, and hyphens')
            .optional()
            .nullable(),
          cuisineType: z.string().trim().max(120).optional().nullable(),
          address: z.string().trim().max(240).optional().nullable(),
          phone: z.string().trim().max(40).optional().nullable(),
          theme: z.enum(VENUE_THEMES).optional(),
          orderingMode: z.enum(orderingModes).default('cart_pay_at_venue'),
          reservationsEnabled: z.boolean().default(true),
          waitlistEnabled: z.boolean().default(true),
          driveThruEnabled: z.boolean().default(false),
          tableCount: z.number().int().min(0).max(40).default(4),
          starterMenuTemplate: z.enum(STARTER_MENU_TEMPLATES).default('specialty_cafe'),
          createStationPins: z.boolean().default(true),
        })
        .strict()
        .parse(req.body);

      const created = await provisionTurnkeyVenue(
        {
          tenantMode: 'existing_tenant',
          tenantId: targetTenantId,
          restaurantName: branchSchema.restaurantName,
          restaurantNameAr: branchSchema.restaurantNameAr || null,
          slug: branchSchema.slug || null,
          cuisineType: branchSchema.cuisineType || activeCafe?.cuisineType || null,
          address: branchSchema.address || null,
          phone: branchSchema.phone || activeCafe?.phone || null,
          theme: (branchSchema.theme || (activeCafe?.theme as any) || 'e3'),
          currency: (activeCafe?.currency as any) || undefined,
          timezone: activeCafe?.timezone || undefined,
          orderingMode: branchSchema.orderingMode,
          reservationsEnabled: branchSchema.reservationsEnabled,
          waitlistEnabled: branchSchema.waitlistEnabled,
          driveThruEnabled: branchSchema.driveThruEnabled,
          seedStarterFloor: branchSchema.tableCount > 0,
          seedStarterSmartTags: true,
          tableCount: branchSchema.tableCount,
          bayCount: branchSchema.driveThruEnabled ? 2 : 0,
          coasterCount: 3,
          starterMenuTemplate: branchSchema.starterMenuTemplate,
          createStationPins: branchSchema.createStationPins,
        },
        {
          id: req.user.id,
          email: req.user.email,
          role: isPlatform ? 'super_admin' : 'tenant_owner',
          actionLabel: 'POST /api/hospitality/portfolio/branches',
        },
        { enforceStrictTenantQuota: !isPlatform },
      );

      res.status(201).json(created);
    } catch (e: any) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      if (e.code === '23505' || e.cause?.code === '23505') {
        return res.status(409).json({ message: 'Duplicate slug or station PIN conflict.' });
      }
      next(e);
    }
  });
}
