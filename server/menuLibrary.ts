import type { Express } from 'express';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './db';
import { isAuthenticated } from './localAuth';
import { getAccessibleBranches } from './accessControl';
import { ObjectStorageService } from './localObjects';
import { categories, globalMenuItems, menuItems, menuItemPriceVariants, restaurants } from '@shared/schema';

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const idSchema = z.string().uuid();
const itemIdsSchema = z.array(idSchema).min(1).max(500).refine(ids => new Set(ids).size === ids.length, 'Select each item once');
const media = new ObjectStorageService();

export function mountMenuLibrary(app: Express) {
  app.get('/api/menu-library', isAuthenticated, async (req: any, res, next) => {
    try {
      const items = await db.select().from(globalMenuItems).where(eq(globalMenuItems.archived, false)).orderBy(asc(globalMenuItems.categoryTitle), asc(globalMenuItems.name));
      res.json(items.map(({ sourceImageUrl, ...item }) => ({ ...item, canManage: req.user.role === 'super_admin' || item.publisherId === req.user.id })));
    } catch (e) { next(e); }
  });

  app.get('/api/menu-library/targets', isAuthenticated, async (req: any, res, next) => {
    try {
      const accessible = req.user.role === 'super_admin' ? [] : await getAccessibleBranches(req);
      const accessibleIds = accessible.map(b => b.id);
      const targets = await db.select({ id: restaurants.id, name: restaurants.name, currency: restaurants.currency, theme: restaurants.theme }).from(restaurants)
        .where(req.user.role === 'super_admin' ? undefined : accessibleIds.length > 0 ? inArray(restaurants.id, accessibleIds) : eq(restaurants.userId, req.user.id)).orderBy(asc(restaurants.name));
      const cats = targets.length ? await db.select().from(categories).where(inArray(categories.restaurantId, targets.map(c => c.id))).orderBy(asc(categories.order)) : [];
      res.json(targets.map(c => ({ ...c, categories: cats.filter(cat => cat.restaurantId === c.id) })));
    } catch (e) { next(e); }
  });

  app.post('/api/menu-library/publish', isAuthenticated, async (req: any, res, next) => {
    const copies: string[] = [];
    try {
      const input = z.object({ restaurantId: idSchema, itemIds: itemIdsSchema.optional() }).parse(req.body);
      const accessible = req.user.role === 'super_admin' ? [] : await getAccessibleBranches(req);
      const canAccessBranch = (cafeId: string, ownerId: string) =>
        req.user.role === 'super_admin' || ownerId === req.user.id || accessible.some(b => b.id === cafeId);

      // Phase 1: Read candidates and perform HTTP media copies OUTSIDE any DB transaction/row lock.
      const [cafeSnap] = await db.select().from(restaurants).where(eq(restaurants.id, input.restaurantId));
      if (!cafeSnap || !canAccessBranch(cafeSnap.id, cafeSnap.userId)) {
        return res.status(403).json({ message: 'Choose a café you manage' });
      }
      const sourceSnap = await db
        .select({ item: menuItems, category: categories })
        .from(menuItems)
        .innerJoin(categories, eq(menuItems.categoryId, categories.id))
        .where(and(eq(categories.restaurantId, cafeSnap.id), input.itemIds ? inArray(menuItems.id, input.itemIds) : undefined))
        .orderBy(asc(categories.order), asc(menuItems.order));
      if (input.itemIds && sourceSnap.length !== input.itemIds.length) {
        return res.status(400).json({ message: 'Choose items from this café' });
      }
      if (process.env.CAFE_RUNTIME === 'workers' && sourceSnap.length > 1) {
        return res.status(400).json({ message: 'Save library items one at a time' });
      }
      const existingGlobals = sourceSnap.length
        ? await db.select().from(globalMenuItems).where(inArray(globalMenuItems.sourceItemId, sourceSnap.map(s => s.item.id)))
        : [];
      const existingBySourceId = new Map(existingGlobals.map(g => [g.sourceItemId, g]));
      const copiedImageByItemId = new Map<string, string | null>();
      for (const { item } of sourceSnap) {
        const existing = existingBySourceId.get(item.id);
        let imageUrl = existing?.sourceImageUrl === item.imageUrl ? existing.imageUrl : null;
        if (item.imageUrl && !imageUrl) {
          imageUrl = await media.copyForOwner(item.imageUrl, cafeSnap.userId);
          copies.push(imageUrl);
        }
        copiedImageByItemId.set(item.id, imageUrl);
      }

      // Phase 2: Short atomic DB transaction (zero external HTTP inside lock).
      const result = await db.transaction(async tx => {
        const [cafe] = await tx.select().from(restaurants).where(eq(restaurants.id, input.restaurantId)).for('update');
        if (!cafe || !canAccessBranch(cafe.id, cafe.userId)) return null;
        const source = await tx.select({ item: menuItems, category: categories }).from(menuItems).innerJoin(categories, eq(menuItems.categoryId, categories.id))
          .where(and(eq(categories.restaurantId, cafe.id), input.itemIds ? inArray(menuItems.id, input.itemIds) : undefined)).orderBy(asc(categories.order), asc(menuItems.order));
        if (input.itemIds && source.length !== input.itemIds.length) throw new Error('Choose items from this café');
        if (process.env.CAFE_RUNTIME === 'workers' && source.length > 1) throw new Error('Save library items one at a time');
        const variants = source.length ? await tx.select().from(menuItemPriceVariants).where(inArray(menuItemPriceVariants.menuItemId, source.map(s => s.item.id))).orderBy(asc(menuItemPriceVariants.order)) : [];
        for (const { item, category } of source) {
          const imageUrl = copiedImageByItemId.get(item.id) ?? null;
          const values = { sourceItemId: item.id, publisherId: cafe.userId, sourceCafe: cafe.name, currency: cafe.currency,
            categoryTitle: category.title, categoryTitleAr: category.titleAr,
            name: item.name, nameAr: item.nameAr, description: item.description, descriptionAr: item.descriptionAr,
            price: item.price, unit: item.unit,
            tags: item.tags || [], allergenTags: item.allergenTags || [], prepTimeMins: item.prepTimeMins || 10,
            sourceImageUrl: item.imageUrl, imageUrl, modifierGroups: item.modifierGroups || [],
            variants: item.hasMultiplePricing ? variants.filter(v => v.menuItemId === item.id).map(({ label, labelAr, price, unit }) => ({ label, labelAr, price, unit })) : [],
            archived: false, updatedAt: new Date() };
          await tx.insert(globalMenuItems).values(values).onConflictDoUpdate({ target: globalMenuItems.sourceItemId, set: values });
        }
        return { saved: source.length };
      });
      if (!result) {
        await Promise.all(copies.map(url => media.removeCopiedObject(url)));
        return res.status(403).json({ message: 'Choose a café you manage' });
      }
      res.json(result);
    } catch (e) {
      await Promise.all(copies.map(url => media.removeCopiedObject(url)));
      if (e instanceof Error && ['Choose items from this café','Save library items one at a time'].includes(e.message)) return res.status(400).json({ message: e.message });
      next(e);
    }
  });

  app.post('/api/menu-library/import', isAuthenticated, async (req: any, res, next) => {
    const copies: string[] = [];
    try {
      const input = z.object({ restaurantId: idSchema, itemIds: itemIdsSchema, categoryId: idSchema.optional(),
        isAvailable: z.boolean().default(false), acceptCurrencyDifference: z.boolean().default(false) }).parse(req.body);
      const accessible = req.user.role === 'super_admin' ? [] : await getAccessibleBranches(req);
      const canAccessBranch = (cafeId: string, ownerId: string) =>
        req.user.role === 'super_admin' || ownerId === req.user.id || accessible.some(b => b.id === cafeId);

      // Phase 1: Validate access & copy needed media OUTSIDE DB transaction so Hyperdrive locks stay sub-10ms.
      const [cafeSnap] = await db.select().from(restaurants).where(eq(restaurants.id, input.restaurantId));
      if (!cafeSnap || !canAccessBranch(cafeSnap.id, cafeSnap.userId)) {
        return res.status(403).json({ message: 'Choose a café you manage' });
      }
      if (process.env.CAFE_RUNTIME === 'workers' && input.itemIds.length > 1) {
        return res.status(400).json({ message: 'Add library items one at a time' });
      }
      const templateSnaps = await db
        .select()
        .from(globalMenuItems)
        .where(and(inArray(globalMenuItems.id, input.itemIds), eq(globalMenuItems.archived, false)))
        .orderBy(asc(globalMenuItems.categoryTitle), asc(globalMenuItems.name));
      if (templateSnaps.length !== input.itemIds.length) {
        return res.status(400).json({ message: 'Some library items are no longer available. Refresh and try again.' });
      }
      if (!input.acceptCurrencyDifference && templateSnaps.some(i => i.currency !== cafeSnap.currency)) {
        return res.status(400).json({ message: `Confirm copying prices into ${cafeSnap.currency}. Currency conversion is not automatic.` });
      }
      const snapCats = await db.select().from(categories).where(eq(categories.restaurantId, cafeSnap.id));
      if (input.categoryId && !snapCats.some(c => c.id === input.categoryId)) {
        return res.status(400).json({ message: 'Choose a category from the destination café' });
      }
      const snapExisting = snapCats.length
        ? await db.select({ categoryId: menuItems.categoryId, name: menuItems.name }).from(menuItems).where(inArray(menuItems.categoryId, snapCats.map(c => c.id)))
        : [];
      const snapNames = new Set(snapExisting.map(i => `${i.categoryId}:${normalize(i.name)}`));
      const copiedByTemplateId = new Map<string, string>();
      for (const tpl of templateSnaps) {
        const matchedCat = input.categoryId
          ? snapCats.find(c => c.id === input.categoryId)
          : snapCats.find(c => normalize(c.title) === normalize(tpl.categoryTitle));
        if (matchedCat && snapNames.has(`${matchedCat.id}:${normalize(tpl.name)}`)) continue;
        if (tpl.imageUrl) {
          const copiedUrl = await media.copyForOwner(tpl.imageUrl, cafeSnap.userId);
          copies.push(copiedUrl);
          copiedByTemplateId.set(tpl.id, copiedUrl);
        }
      }

      // Phase 2: Short locked transaction without any Storage HTTP calls.
      const usedCopies = new Set<string>();
      const result = await db.transaction(async tx => {
        const [cafe] = await tx.select().from(restaurants).where(eq(restaurants.id, input.restaurantId)).for('update');
        if (!cafe || !canAccessBranch(cafe.id, cafe.userId)) return { error: 'Choose a café you manage', status: 403 };
        const templates = await tx.select().from(globalMenuItems).where(and(inArray(globalMenuItems.id, input.itemIds), eq(globalMenuItems.archived, false))).orderBy(asc(globalMenuItems.categoryTitle), asc(globalMenuItems.name));
        if (templates.length !== input.itemIds.length) return { error: 'Some library items are no longer available. Refresh and try again.', status: 400 };
        if (!input.acceptCurrencyDifference && templates.some(i => i.currency !== cafe.currency)) return { error: `Confirm copying prices into ${cafe.currency}. Currency conversion is not automatic.`, status: 400 };
        const cats = await tx.select().from(categories).where(eq(categories.restaurantId, cafe.id));
        if (input.categoryId && !cats.some(c => c.id === input.categoryId)) return { error: 'Choose a category from the destination café', status: 400 };
        const existing = cats.length ? await tx.select().from(menuItems).where(inArray(menuItems.categoryId, cats.map(c => c.id))) : [];
        const names = new Set(existing.map(i => `${i.categoryId}:${normalize(i.name)}`));
        const createdIds: string[] = [], createdCategoryIds: string[] = [];
        let skipped = 0, categoryOrder = Math.max(-1, ...cats.map(c => c.order)) + 1;
        const nextOrder = new Map(cats.map(c => [c.id, Math.max(-1, ...existing.filter(i => i.categoryId === c.id).map(i => i.order)) + 1]));
        for (const template of templates) {
          let category = input.categoryId ? cats.find(c => c.id === input.categoryId)! : cats.find(c => normalize(c.title) === normalize(template.categoryTitle));
          if (!category) {
            [category] = await tx.insert(categories).values({ restaurantId: cafe.id, title: template.categoryTitle, titleAr: template.categoryTitleAr, order: categoryOrder++ }).returning();
            cats.push(category); createdCategoryIds.push(category.id);
          }
          const key = `${category.id}:${normalize(template.name)}`;
          if (names.has(key)) { skipped++; continue; }
          const imageUrl = copiedByTemplateId.get(template.id) || null;
          if (imageUrl) usedCopies.add(imageUrl);
          const order = nextOrder.get(category.id) || 0;
          nextOrder.set(category.id, order + 1);
          const [item] = await tx.insert(menuItems).values({ categoryId: category.id, name: template.name, nameAr: template.nameAr,
            description: template.description, descriptionAr: template.descriptionAr,
            price: template.price, unit: template.unit, imageUrl, tags: template.tags, allergenTags: template.allergenTags || [],
            prepTimeMins: template.prepTimeMins || 10, modifierGroups: template.modifierGroups || [], hasMultiplePricing: template.variants.length > 0,
            discount: '0', specialDate: null, isAvailable: input.isAvailable, order }).returning();
          if (template.variants.length) await tx.insert(menuItemPriceVariants).values(template.variants.map((v, order) => ({ ...v, menuItemId: item.id, discount: '0', order })));
          names.add(key); createdIds.push(item.id);
        }
        return { added: createdIds.length, skipped, createdIds, createdCategoryIds };
      });
      const unused = copies.filter(url => !usedCopies.has(url));
      if (unused.length) await Promise.all(unused.map(url => media.removeCopiedObject(url)));
      if ('error' in result) return res.status(result.status!).json({ message: result.error });
      res.json(result);
    } catch (e) { await Promise.all(copies.map(url => media.removeCopiedObject(url))); next(e); }
  });

  app.delete('/api/menu-library/:id', isAuthenticated, async (req: any, res, next) => {
    try {
      const id = idSchema.parse(req.params.id);
      const [item] = await db.update(globalMenuItems).set({ archived: true, updatedAt: new Date() })
        .where(and(eq(globalMenuItems.id, id), req.user.role === 'super_admin' ? undefined : eq(globalMenuItems.publisherId, req.user.id))).returning({ id: globalMenuItems.id });
      if (!item) return res.status(404).json({ message: 'Library item not found or belongs to another manager' });
      res.json({ success: true });
    } catch (e) { next(e); }
  });
}
