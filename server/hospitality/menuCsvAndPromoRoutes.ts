import type { Express } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { rateLimit } from '../httpSecurity';
import { publishRealtimeEvent } from '../realtimeHub';
import { isVenuePubliclyActive } from './helpers';
import { csvMenuRowSchema } from '@shared/menuCsv';
import {
  computeOrderTotalsWithVenueFees,
  evaluatePromoDiscountCents,
  resolveVenueConfig,
} from '@shared/venueConfig';
import {
  categories,
  menuItemPriceVariants,
  menuItems,
  promoCodes,
  promoDiscountTypes,
} from '@shared/schema';

export function normalizePromoCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

const promoMoneySchema = z
  .union([z.string(), z.number()])
  .transform(v => Number(v))
  .refine(n => Number.isFinite(n) && n >= 0 && n <= 99999999.99, 'Invalid amount');

export async function resolveAndRedeemPromoInTx(
  tx: any,
  restaurantId: string,
  rawCode: string,
  subtotalCents: number,
  currency: string,
): Promise<{
  promoId: string;
  code: string;
  discountCents: number;
  discountAmount: string;
}> {
  const cleanCode = normalizePromoCode(rawCode);
  if (!cleanCode) {
    throw Object.assign(new Error('Enter a valid promo code.'), { status: 400 });
  }

  const [promo] = await tx
    .select()
    .from(promoCodes)
    .where(and(eq(promoCodes.restaurantId, restaurantId), sql`upper(btrim(${promoCodes.code})) = ${cleanCode}`))
    .for('update');

  if (!promo || !promo.isActive) {
    throw Object.assign(new Error(`Promo code "${cleanCode}" is invalid or inactive.`), { status: 404 });
  }
  if (promo.expiresAt && new Date(promo.expiresAt).getTime() <= Date.now()) {
    throw Object.assign(new Error(`Promo code "${cleanCode}" has expired.`), { status: 409 });
  }
  if (promo.maxUses !== null && promo.maxUses !== undefined && promo.usedCount >= promo.maxUses) {
    throw Object.assign(new Error(`Promo code "${cleanCode}" has reached its usage limit.`), { status: 409 });
  }

  const evaluated = evaluatePromoDiscountCents(subtotalCents, {
    discountType: promo.discountType as 'percentage' | 'fixed',
    discountValue: promo.discountValue,
    minOrderSubtotal: promo.minOrderSubtotal,
    maxDiscountAmount: promo.maxDiscountAmount,
  });

  if (!evaluated.eligible) {
    if (subtotalCents < evaluated.minSubtotalCents) {
      throw Object.assign(
        new Error(
          `Minimum subtotal of ${(evaluated.minSubtotalCents / 100).toFixed(2)} ${currency} required for ${cleanCode}.`,
        ),
        { status: 409 },
      );
    }
    throw Object.assign(new Error(`Promo code "${cleanCode}" does not apply to this order.`), { status: 409 });
  }

  await tx
    .update(promoCodes)
    .set({ usedCount: sql`${promoCodes.usedCount} + 1` })
    .where(eq(promoCodes.id, promo.id));

  return {
    promoId: promo.id,
    code: promo.code.toUpperCase(),
    discountCents: evaluated.discountCents,
    discountAmount: (evaluated.discountCents / 100).toFixed(2),
  };
}

export function mountMenuCsvAndPromoRoutes(app: Express) {
  const clientIp = (req: any) =>
    String((process.env.CAFE_RUNTIME === 'workers' ? req.get?.('CF-Connecting-IP') : undefined) || req.ip || 'local');
  const promoValidateLimiter = rateLimit(40, 10 * 60_000, clientIp);

  // ===== 1. PUBLIC GUEST PROMO CODE VALIDATION =====
  app.post('/api/public/promo/validate', promoValidateLimiter, async (req, res, next) => {
    try {
      const body = z
        .object({
          restaurantId: z.string().uuid(),
          code: z.string().trim().min(1).max(40),
          subtotal: promoMoneySchema,
        })
        .strict()
        .parse(req.body);

      const restaurant = await storage.getRestaurantById(body.restaurantId);
      if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
        return res.status(404).json({ message: 'Venue unavailable' });
      }

      const cleanCode = normalizePromoCode(body.code);
      if (!cleanCode) {
        return res.status(400).json({ message: 'Enter a valid promo code.' });
      }

      const [promo] = await db
        .select()
        .from(promoCodes)
        .where(
          and(eq(promoCodes.restaurantId, restaurant.id), sql`upper(btrim(${promoCodes.code})) = ${cleanCode}`),
        );

      if (!promo || !promo.isActive) {
        return res.status(404).json({ message: `Promo code "${cleanCode}" is invalid or inactive.` });
      }
      if (promo.expiresAt && new Date(promo.expiresAt).getTime() <= Date.now()) {
        return res.status(409).json({ message: `Promo code "${cleanCode}" has expired.` });
      }
      if (promo.maxUses !== null && promo.maxUses !== undefined && promo.usedCount >= promo.maxUses) {
        return res.status(409).json({ message: `Promo code "${cleanCode}" has reached its usage limit.` });
      }

      const subtotalCents = Math.round(body.subtotal * 100);
      const evaluated = evaluatePromoDiscountCents(subtotalCents, {
        discountType: promo.discountType as 'percentage' | 'fixed',
        discountValue: promo.discountValue,
        minOrderSubtotal: promo.minOrderSubtotal,
        maxDiscountAmount: promo.maxDiscountAmount,
      });

      if (!evaluated.eligible) {
        if (subtotalCents < evaluated.minSubtotalCents) {
          return res.status(409).json({
            message: `Minimum order of ${(evaluated.minSubtotalCents / 100).toFixed(2)} ${restaurant.currency} required for ${cleanCode}.`,
          });
        }
        return res.status(409).json({ message: `Promo code "${cleanCode}" requires items in your cart.` });
      }

      const cfg = resolveVenueConfig(restaurant.venueConfig);
      const totals = computeOrderTotalsWithVenueFees(subtotalCents, cfg, evaluated.discountCents);

      res.json({
        valid: true,
        promo: {
          code: promo.code.toUpperCase(),
          label: promo.label,
          labelAr: promo.labelAr,
          discountType: promo.discountType,
          discountValue: promo.discountValue,
          minOrderSubtotal: promo.minOrderSubtotal,
          maxDiscountAmount: promo.maxDiscountAmount,
        },
        discountCents: evaluated.discountCents,
        discountAmount: totals.discountAmount,
        totals,
      });
    } catch (e) {
      next(e);
    }
  });

  // ===== 2. STAFF PROMO CODES MANAGEMENT =====
  app.get('/api/hospitality/promos', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const rows = await db
        .select()
        .from(promoCodes)
        .where(eq(promoCodes.restaurantId, cafe.id))
        .orderBy(desc(promoCodes.createdAt));

      res.json({ promos: rows, currency: cafe.currency });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/hospitality/promos', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const body = z
        .object({
          code: z.string().trim().min(2).max(32),
          label: z.string().trim().max(120).optional().nullable(),
          labelAr: z.string().trim().max(120).optional().nullable(),
          discountType: z.enum(promoDiscountTypes).default('percentage'),
          discountValue: promoMoneySchema.refine(n => n > 0, 'Discount value must be greater than 0'),
          minOrderSubtotal: promoMoneySchema.default(0),
          maxDiscountAmount: promoMoneySchema.optional().nullable(),
          maxUses: z.number().int().min(1).max(1000000).optional().nullable(),
          expiresAt: z.string().datetime().optional().nullable(),
          isActive: z.boolean().default(true),
        })
        .strict()
        .parse(req.body);

      const cleanCode = normalizePromoCode(body.code);
      if (cleanCode.length < 2) {
        return res.status(400).json({ message: 'Promo code must have at least 2 letters or numbers.' });
      }
      if (body.discountType === 'percentage' && body.discountValue > 100) {
        return res.status(400).json({ message: 'Percentage discount cannot exceed 100%.' });
      }
      if (body.maxDiscountAmount !== null && body.maxDiscountAmount !== undefined && body.maxDiscountAmount <= 0) {
        return res.status(400).json({ message: 'Maximum discount cap must be greater than zero (or leave blank for no cap).' });
      }

      const [existing] = await db
        .select({ id: promoCodes.id })
        .from(promoCodes)
        .where(and(eq(promoCodes.restaurantId, cafe.id), sql`upper(btrim(${promoCodes.code})) = ${cleanCode}`));
      if (existing) {
        return res.status(409).json({ message: `Promo code "${cleanCode}" already exists in this branch.` });
      }

      const [created] = await db
        .insert(promoCodes)
        .values({
          restaurantId: cafe.id,
          code: cleanCode,
          label: body.label?.trim() || null,
          labelAr: body.labelAr?.trim() || null,
          discountType: body.discountType,
          discountValue: body.discountValue.toFixed(2),
          minOrderSubtotal: body.minOrderSubtotal.toFixed(2),
          maxDiscountAmount:
            body.maxDiscountAmount && body.maxDiscountAmount > 0 ? body.maxDiscountAmount.toFixed(2) : null,
          maxUses: body.maxUses ?? null,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          isActive: body.isActive,
        })
        .returning();

      res.status(201).json({ promo: created });
    } catch (e: any) {
      if (e.code === '23505' || e.cause?.code === '23505') {
        return res.status(409).json({ message: 'A promo code with that name already exists.' });
      }
      next(e);
    }
  });

  app.patch('/api/hospitality/promos/:id', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const id = z.string().uuid().parse(req.params.id);

      const body = z
        .object({
          isActive: z.boolean().optional(),
          label: z.string().trim().max(120).optional().nullable(),
          labelAr: z.string().trim().max(120).optional().nullable(),
          minOrderSubtotal: promoMoneySchema.optional(),
          maxUses: z.number().int().min(1).max(1000000).optional().nullable(),
          expiresAt: z.string().datetime().optional().nullable(),
        })
        .strict()
        .parse(req.body);

      const patch: Record<string, unknown> = {};
      if (body.isActive !== undefined) patch.isActive = body.isActive;
      if (body.label !== undefined) patch.label = body.label?.trim() || null;
      if (body.labelAr !== undefined) patch.labelAr = body.labelAr?.trim() || null;
      if (body.minOrderSubtotal !== undefined) patch.minOrderSubtotal = body.minOrderSubtotal.toFixed(2);
      if (body.maxUses !== undefined) patch.maxUses = body.maxUses;
      if (body.expiresAt !== undefined) patch.expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ message: 'Provide at least one field to update.' });
      }

      const [updated] = await db
        .update(promoCodes)
        .set(patch)
        .where(and(eq(promoCodes.id, id), eq(promoCodes.restaurantId, cafe.id)))
        .returning();

      if (!updated) return res.status(404).json({ message: 'Promo code not found in this branch' });
      res.json({ promo: updated });
    } catch (e) {
      next(e);
    }
  });

  app.delete('/api/hospitality/promos/:id', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const id = z.string().uuid().parse(req.params.id);

      const deleted = await db
        .delete(promoCodes)
        .where(and(eq(promoCodes.id, id), eq(promoCodes.restaurantId, cafe.id)))
        .returning();

      if (!deleted.length) return res.status(404).json({ message: 'Promo code not found in this branch' });
      res.json({ deleted: true });
    } catch (e) {
      next(e);
    }
  });

  // ===== 3. ATOMIC BULK CSV / SPREADSHEET MENU IMPORTER =====
  app.post('/api/hospitality/menu/import-csv', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });

      const body = z
        .object({
          duplicateStrategy: z.enum(['update_existing', 'skip_existing']).default('update_existing'),
          rows: z.array(csvMenuRowSchema).min(1).max(250),
        })
        .strict()
        .parse(req.body);

      const summary = await db.transaction(async tx => {
        const existingCats = await tx
          .select()
          .from(categories)
          .where(eq(categories.restaurantId, cafe.id))
          .orderBy(asc(categories.order));

        const catByLowerTitle = new Map<string, typeof categories.$inferSelect>();
        let nextCatOrder = existingCats.reduce((max, c) => Math.max(max, c.order), -1) + 1;
        for (const c of existingCats) {
          catByLowerTitle.set(c.title.trim().toLowerCase(), c);
        }

        const existingCatIds = existingCats.map(c => c.id);
        const existingItems = existingCatIds.length
          ? await tx.select().from(menuItems).where(inArray(menuItems.categoryId, existingCatIds))
          : [];
        const existingItemIds = existingItems.map(i => i.id);
        const existingVariants = existingItemIds.length
          ? await tx.select().from(menuItemPriceVariants).where(inArray(menuItemPriceVariants.menuItemId, existingItemIds))
          : [];
        const variantsByItemId = new Map<string, (typeof menuItemPriceVariants.$inferSelect)[]>();
        for (const v of existingVariants) {
          const list = variantsByItemId.get(v.menuItemId) || [];
          list.push(v);
          variantsByItemId.set(v.menuItemId, list);
        }
        const itemByCatAndName = new Map<string, typeof menuItems.$inferSelect>();
        let nextItemOrder = existingItems.reduce((max, i) => Math.max(max, i.order), -1) + 1;
        for (const item of existingItems) {
          itemByCatAndName.set(`${item.categoryId}::${item.name.trim().toLowerCase()}`, item);
        }

        let categoriesCreated = 0;
        let itemsCreated = 0;
        let itemsUpdated = 0;
        let itemsSkipped = 0;

        for (const row of body.rows) {
          const catKey = row.category.trim().toLowerCase();
          let targetCat = catByLowerTitle.get(catKey);
          if (!targetCat) {
            const [insertedCat] = await tx
              .insert(categories)
              .values({
                restaurantId: cafe.id,
                title: row.category.trim(),
                titleAr: row.categoryAr?.trim() || null,
                menuGroup: row.menuGroup,
                isVisible: true,
                order: nextCatOrder++,
              })
              .returning();
            targetCat = insertedCat;
            catByLowerTitle.set(catKey, insertedCat);
            categoriesCreated++;
          } else if (row.categoryAr?.trim() && !targetCat.titleAr) {
            const [updatedCat] = await tx
              .update(categories)
              .set({ titleAr: row.categoryAr.trim() })
              .where(eq(categories.id, targetCat.id))
              .returning();
            if (updatedCat) {
              targetCat = updatedCat;
              catByLowerTitle.set(catKey, updatedCat);
            }
          }

          const itemKey = `${targetCat.id}::${row.name.trim().toLowerCase()}`;
          const existingItem = itemByCatAndName.get(itemKey);
          const hasVariants = row.variants.length > 0;

          if (existingItem) {
            if (body.duplicateStrategy === 'skip_existing') {
              itemsSkipped++;
              continue;
            }
            const [savedItem] = await tx
              .update(menuItems)
              .set({
                nameAr: row.nameAr?.trim() || existingItem.nameAr,
                description: row.description?.trim() ?? existingItem.description,
                descriptionAr: row.descriptionAr?.trim() ?? existingItem.descriptionAr,
                price: hasVariants ? row.variants[0].price : row.price,
                discount: row.discount || '0',
                unit: row.unit || existingItem.unit,
                prepTimeMins: row.prepTimeMins,
                tags: row.tags.length > 0 ? row.tags : existingItem.tags,
                allergenTags: row.allergenTags.length > 0 ? row.allergenTags : existingItem.allergenTags,
                hasMultiplePricing: hasVariants,
                isAvailable: row.isAvailable,
                updatedAt: new Date(),
              })
              .where(eq(menuItems.id, existingItem.id))
              .returning();

            const prevVariants = variantsByItemId.get(existingItem.id) || [];
            if (!hasVariants) {
              if (prevVariants.length) {
                await tx.delete(menuItemPriceVariants).where(eq(menuItemPriceVariants.menuItemId, existingItem.id));
                variantsByItemId.set(existingItem.id, []);
              }
            } else {
              const prevByLabel = new Map(prevVariants.map(v => [v.label.trim().toLowerCase(), v]));
              const keptIds = new Set<string>();
              const nextVariantRows: (typeof menuItemPriceVariants.$inferSelect)[] = [];
              for (let vIdx = 0; vIdx < row.variants.length; vIdx++) {
                const v = row.variants[vIdx];
                const match = prevByLabel.get(v.label.trim().toLowerCase());
                if (match) {
                  keptIds.add(match.id);
                  const [updatedVar] = await tx
                    .update(menuItemPriceVariants)
                    .set({
                      label: v.label,
                      labelAr: v.labelAr || match.labelAr,
                      price: v.price,
                      unit: row.unit || match.unit,
                      order: vIdx,
                    })
                    .where(eq(menuItemPriceVariants.id, match.id))
                    .returning();
                  if (updatedVar) nextVariantRows.push(updatedVar);
                } else {
                  const [insertedVar] = await tx
                    .insert(menuItemPriceVariants)
                    .values({
                      menuItemId: existingItem.id,
                      label: v.label,
                      labelAr: v.labelAr || null,
                      price: v.price,
                      discount: '0',
                      unit: row.unit || 'serving',
                      order: vIdx,
                    })
                    .returning();
                  if (insertedVar) nextVariantRows.push(insertedVar);
                }
              }
              const toRemove = prevVariants.filter(v => !keptIds.has(v.id)).map(v => v.id);
              if (toRemove.length) {
                await tx.delete(menuItemPriceVariants).where(inArray(menuItemPriceVariants.id, toRemove));
              }
              variantsByItemId.set(existingItem.id, nextVariantRows);
            }
            if (savedItem) itemByCatAndName.set(itemKey, savedItem);
            itemsUpdated++;
          } else {
            const [insertedItem] = await tx
              .insert(menuItems)
              .values({
                categoryId: targetCat.id,
                name: row.name.trim(),
                nameAr: row.nameAr?.trim() || null,
                description: row.description?.trim() || null,
                descriptionAr: row.descriptionAr?.trim() || null,
                price: hasVariants ? row.variants[0].price : row.price,
                discount: row.discount || '0',
                unit: row.unit || 'serving',
                prepTimeMins: row.prepTimeMins,
                tags: row.tags,
                allergenTags: row.allergenTags,
                hasMultiplePricing: hasVariants,
                isAvailable: row.isAvailable,
                order: nextItemOrder++,
              })
              .returning();

            if (hasVariants) {
              await tx.insert(menuItemPriceVariants).values(
                row.variants.map((v, vIdx) => ({
                  menuItemId: insertedItem.id,
                  label: v.label,
                  labelAr: v.labelAr || null,
                  price: v.price,
                  discount: '0',
                  unit: row.unit || 'serving',
                  order: vIdx,
                })),
              );
            }
            itemByCatAndName.set(itemKey, insertedItem);
            itemsCreated++;
          }
        }

        return {
          categoriesCreated,
          itemsCreated,
          itemsUpdated,
          itemsSkipped,
        };
      });

      publishRealtimeEvent([`branch:${cafe.id}`], {
        type: 'menu.updated',
        branchId: cafe.id,
        data: summary,
      });

      res.status(201).json(summary);
    } catch (e) {
      next(e);
    }
  });
}
