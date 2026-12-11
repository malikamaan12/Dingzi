import { type Express, type RequestHandler } from 'express';
import { storage } from './storage';
import { db } from './db';
import { categories, restaurants, menuItems, menuItemPriceVariants, diningZones, diningTables, serviceBays, aggregatorLinks, smartTags, sessions, tenants, users, insertMenuItemSchema, insertPriceVariantSchema, cafeProfileSchema, passwordSchema } from '@shared/schema';
import { CATEGORY_MENU_GROUPS } from '@shared/venueConfig';
import { extractVenueConfigMediaUrls } from '@shared/menuShowcase';
import { toPublicCafe } from './hospitality/helpers';
import { eq, and, ne, sql } from 'drizzle-orm';
import { isAuthenticated } from './localAuth';
import bcrypt from './passwords';
import { z } from 'zod';
import { ObjectStorageService } from './localObjects';
import { getManagedCafe, mediaOwner } from './accessControl';
import { mountPricingControls } from './pricingControls';
import { rateLimit } from './httpSecurity';
import { cleanupUnusedMediaUrl } from './hospitality/mediaCleanup';
import { deferRequestTask } from './workerContext';
const profileFields = [
  'name','nameAr','slug','customDomain','theme','brandAccentHex','currency','timezone','logoUrl','coverMediaUrl','coverMediaType',
  'cuisineType','cuisineTypeAr','address','addressAr','phone','openingHours','openingHoursAr','openTime','closeTime',
  'venueConfig','orderingMode','paymentGateway','googleMapsReviewUrl',
  'reservationsEnabled','waitlistEnabled','driveThruEnabled','pagerMiniGameEnabled',
  'slotIntervalMins','defaultTurnDurationMins','reservationDepositAmount',
];
export function mountCafeControls(app: Express) {
  const guarded: RequestHandler = async (req: any, res, next) => {
    try {
      const cleanPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
      // Enforce ownership on the original API, including moved category/item IDs.
      if (cleanPath.startsWith('/api/super-admin') || !cleanPath.startsWith('/api/')) return next();
      const publicMatch = cleanPath.match(/^\/api\/(restaurant|categories|menu-items)\/public\/([^/]+)$/) || cleanPath.match(/^\/api\/price-variants\/public\/restaurant\/([^/]+)$/);
      if (publicMatch) {
        const id = publicMatch.length === 3 ? publicMatch[2] : publicMatch[1];
        const cafe = await storage.getRestaurantById(id);
        if (!cafe || cafe.hidden || cafe.status !== 'active') return res.status(404).json({ message: 'Café unavailable' });
        if (cafe.tenantId) {
          const [parentTenant] = await db.select({ status: tenants.status }).from(tenants).where(eq(tenants.id, cafe.tenantId));
          if (parentTenant?.status === 'suspended') return res.status(404).json({ message: 'Café unavailable' });
        }
      }
      const variantPublic = cleanPath.match(/^\/api\/price-variants\/public\/([^/]+)$/);
      if (variantPublic) {
        const menuItemId = variantPublic[1];
        if (!z.string().uuid().safeParse(menuItemId).success) return res.sendStatus(404);
        const [visibleRow] = await db
          .select({ id: menuItems.id, tenantStatus: tenants.status })
          .from(menuItems)
          .innerJoin(categories, eq(menuItems.categoryId, categories.id))
          .innerJoin(restaurants, eq(categories.restaurantId, restaurants.id))
          .leftJoin(tenants, eq(restaurants.tenantId, tenants.id))
          .where(
            and(
              eq(menuItems.id, menuItemId),
              eq(menuItems.isAvailable, true),
              eq(categories.isVisible, true),
              eq(restaurants.hidden, false),
              eq(restaurants.status, 'active'),
            ),
          )
          .limit(1);
        if (!visibleRow || visibleRow.tenantStatus === 'suspended') return res.sendStatus(404);
      }
      const resource = cleanPath.match(/^\/api\/(restaurant|categories|menu-items|price-variants)(?:\/|$)/);
      if (!resource || cleanPath.includes('/public/')) return next();
      const user = req.user || await storage.getUser(req.session?.userId || '');
      if (!user) return res.status(401).json({ message: 'Unauthorized' });
      req.user = user;
      const cafe = await getManagedCafe(req);
      if (resource[1] === 'restaurant') {
        if (req.method === 'POST') {
          if (req.body.userId && req.body.userId !== (cafe?.userId || user.id)) return res.status(403).json({ message: 'Café ownership cannot be changed here' });
          if (['role','status','hidden','subscriptionStatus','subscriptionPlan','monthlyFee','lastPaymentDate','nextPaymentDue','suspensionReason','activeSince'].some(k => k in req.body)) return res.status(403).json({ message: 'Platform controls require the super admin dashboard' });
          if (Object.keys(req.body).some(k => ![...profileFields, 'userId', 'expectedUpdatedAt'].includes(k))) return res.status(400).json({ message: 'Unknown café profile field' });
          const picked = Object.fromEntries(profileFields.filter(k => req.body[k] !== undefined).map(k => [k, req.body[k]]));
          const parsed = cafeProfileSchema.parse(picked);
          for (const field of ['logoUrl','coverMediaUrl'] as const) if (parsed[field]) {
            try {
              const media = new ObjectStorageService();
              await media.trySetObjectEntityAclPolicy(String(parsed[field]), { owner: cafe?.userId || user.id, visibility: 'public' });
              const kind = await media.mediaType(String(parsed[field]), field !== 'coverMediaUrl');
              if (field === 'coverMediaUrl') parsed.coverMediaType = kind;
            }
            catch { return res.status(400).json({ message: 'Choose media uploaded by your café account' }); }
          }
          const promoVideoPath = (parsed.venueConfig as any)?.tvDisplay?.promo?.videoUrl;
          for (const cfgUrl of extractVenueConfigMediaUrls(parsed.venueConfig as Record<string, any> | undefined)) {
            try {
              const media = new ObjectStorageService();
              await media.trySetObjectEntityAclPolicy(cfgUrl, { owner: cafe?.userId || user.id, visibility: 'public' });
              await media.mediaType(cfgUrl, cfgUrl !== promoVideoPath);
            } catch {
              return res.status(400).json({ message: 'Choose background/promo media uploaded by your café account' });
            }
          }
          if ('coverMediaUrl' in parsed && !parsed.coverMediaUrl) parsed.coverMediaType = null;
          const expectedUpdatedAt = req.body.expectedUpdatedAt === undefined ? undefined : z.string().datetime().parse(req.body.expectedUpdatedAt);
          req.body = { ...parsed, userId: cafe?.userId || user.id, expectedUpdatedAt };
        }
        return next();
      }
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const id = req.path.split('/')[3];
      const [cats, items, variants] = await Promise.all([
        req.body?.categoryId || resource[1] === 'categories' && (id || ['POST','PUT'].includes(req.method)) ? storage.getCategoriesByRestaurantId(cafe.id) : Promise.resolve([]),
        req.body?.menuItemId || id && (resource[1] === 'menu-items' || resource[1] === 'price-variants' && req.method === 'GET') ? storage.getMenuItemsByRestaurantId(cafe.id) : Promise.resolve([]),
        id && resource[1] === 'price-variants' && req.method !== 'GET' ? storage.getPriceVariantsByRestaurantId(cafe.id) : Promise.resolve([]),
      ]);
      if (resource[1] === 'categories' && ['POST','PUT'].includes(req.method)) {
        req.body.title = z.string().trim().min(1).max(100).parse(req.body.title);
        if (cats.some(c => c.id !== id && c.title.toLowerCase() === req.body.title.toLowerCase())) return res.status(400).json({ message: 'A category with this name already exists' });
      }
      if (req.body?.restaurantId && req.body.restaurantId !== cafe.id) return res.sendStatus(403);
      if (req.body?.categoryId && !cats.some(c => c.id === req.body.categoryId)) return res.sendStatus(403);
      if (req.body?.menuItemId && !items.some(i => i.id === req.body.menuItemId)) return res.sendStatus(403);
      if (resource[1] === 'menu-items' && ['POST','PUT'].includes(req.method) && req.body?.imageUrl) {
        try { const media = new ObjectStorageService(); await media.trySetObjectEntityAclPolicy(req.body.imageUrl, { owner: cafe.userId, visibility: 'public' }); await media.mediaType(req.body.imageUrl, true); }
        catch { return res.status(400).json({ message: 'Choose a photo uploaded for this café' }); }
      }
      if (id && id !== 'image') {
        const owned = resource[1] === 'categories' ? cats.some(c => c.id === id) : resource[1] === 'menu-items' ? items.some(i => i.id === id) : req.method === 'GET' ? items.some(i => i.id === id) : variants.some(v => v.id === id);
        if (!owned) return res.status(404).json({ message: 'Item not found' });
      }
      next();
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: error.issues.map(i => i.message).join(', ') });
      next(error);
    }
  };
  app.use(guarded);
  mountPricingControls(app);
  app.post('/api/restaurant', isAuthenticated, async (req: any, res, next) => {
    try {
      const managed = await getManagedCafe(req);
      if (!managed) {
        return res.status(404).json({ message: 'No active venue workspace assigned. Ask a Super Admin to provision your café.' });
      }
      const { userId: _ignoredUserId, expectedUpdatedAt, ...profile } = req.body;
      const data = cafeProfileSchema.parse(profile);
      const { result, previousLogoUrl, previousCoverUrl, previousCfgUrls } = await db.transaction(async tx => {
        const [current] = await tx.select().from(restaurants).where(eq(restaurants.id, managed.id)).for('update');
        if (!current) throw Object.assign(new Error('Café not found'), { status: 404 });
        if (expectedUpdatedAt && current.updatedAt?.getTime() !== new Date(expectedUpdatedAt).getTime()) throw Object.assign(new Error('This café profile changed after you opened it. Reload before saving.'), { status: 409 });
        const [cafe] = await tx.update(restaurants).set({ ...data, version: (current.version || 1) + 1, updatedAt: new Date() }).where(eq(restaurants.id, current.id)).returning();
        return {
          result: cafe,
          previousLogoUrl: current.logoUrl,
          previousCoverUrl: current.coverMediaUrl,
          previousCfgUrls: extractVenueConfigMediaUrls(current.venueConfig as Record<string, any> | null),
        };
      });
      if (previousLogoUrl && previousLogoUrl !== result.logoUrl) {
        deferRequestTask(cleanupUnusedMediaUrl(previousLogoUrl, result.logoUrl));
      }
      if (previousCoverUrl && previousCoverUrl !== result.coverMediaUrl) {
        deferRequestTask(cleanupUnusedMediaUrl(previousCoverUrl, result.coverMediaUrl));
      }
      const nextCfgUrls = new Set(extractVenueConfigMediaUrls(result.venueConfig as Record<string, any> | null));
      for (const oldUrl of previousCfgUrls) {
        if (!nextCfgUrls.has(oldUrl)) {
          deferRequestTask(cleanupUnusedMediaUrl(oldUrl, null));
        }
      }
      res.json(result);
    } catch(e: any) {
      if (e?.code === '23505' || e?.cause?.code === '23505') {
        return res.status(409).json({ message: 'That slug or custom domain is already claimed by another venue.' });
      }
      next(e);
    }
  });
  app.get('/api/manager-menu', isAuthenticated, async (req: any, res, next) => {
    try {
      const restaurant = await getManagedCafe(req);
      if (!restaurant) return res.json({ restaurant: null, categories: [], items: [], variants: [] });
      const [cats, items, variants] = await Promise.all([storage.getCategoriesByRestaurantId(restaurant.id), storage.getMenuItemsByRestaurantId(restaurant.id), storage.getPriceVariantsByRestaurantId(restaurant.id)]);
      res.json({ restaurant, categories: cats, items, variants });
    } catch (e) { next(e); }
  });
  // Save the item and all of its price options together, or roll back both.
  app.post('/api/manager-menu', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const data = insertMenuItemSchema.extend({ order: z.number().int().min(0).optional() }).parse(req.body.item);
      if (data.imageUrl) {
        try { const media = new ObjectStorageService(); await media.trySetObjectEntityAclPolicy(data.imageUrl, { owner: await mediaOwner(req), visibility: 'public' }); await media.mediaType(data.imageUrl, true); }
        catch { return res.status(400).json({ message: 'Choose a photo uploaded by your café account' }); }
      }
      const cats = await storage.getCategoriesByRestaurantId(cafe.id);
      if (!cats.some(c => c.id === data.categoryId)) return res.status(403).json({ message: 'Choose a category from your café' });
      const id = req.body.id;
      if (id && !(await storage.getMenuItemsByRestaurantId(cafe.id)).some(i => i.id === id)) return res.status(404).json({ message: 'Item not found' });
      const options = z.array(insertPriceVariantSchema.omit({ menuItemId: true })).max(3).parse(req.body.variants || []);
      if (data.hasMultiplePricing && !options.length) return res.status(400).json({ message: 'Add at least one price option' });
      if (!data.hasMultiplePricing && options.length) return res.status(400).json({ message: 'Enable multiple pricing to save price options' });
      if (new Set(options.map(v => v.label.toLowerCase())).size !== options.length) return res.status(400).json({ message: 'Price option labels must be unique' });
      const values = { ...data, price: String(data.price), discount: String(data.discount || 0) };
      const revision = req.body.expectedUpdatedAt === undefined ? undefined : z.string().datetime().parse(req.body.expectedUpdatedAt);
      const { result, previousImageUrl } = await db.transaction(async tx => {
        let oldImg: string | null = null;
        if (id) {
          const [current] = await tx.select().from(menuItems).where(eq(menuItems.id, id)).for('update');
          if (!current) throw Object.assign(new Error('Item not found'), { status: 404 });
          if (revision && current.updatedAt?.getTime() !== new Date(revision).getTime()) throw Object.assign(new Error('This item changed after you opened it. Close the editor, refresh, and try again.'), { status: 409 });
          oldImg = current.imageUrl ?? null;
        }
        const [item] = id ? await tx.update(menuItems).set({ ...values, updatedAt: new Date() }).where(eq(menuItems.id, id)).returning() : await tx.insert(menuItems).values(values).returning();
        await tx.delete(menuItemPriceVariants).where(eq(menuItemPriceVariants.menuItemId, item.id));
        const variants = options.length ? await tx.insert(menuItemPriceVariants).values(options.map((v, order) => ({ ...v, menuItemId: item.id, price: String(v.price), discount: String(v.discount || 0), order }))).returning() : [];
        return { result: { ...item, variants }, previousImageUrl: oldImg };
      });
      if (previousImageUrl && previousImageUrl !== result.imageUrl) {
        deferRequestTask(cleanupUnusedMediaUrl(previousImageUrl, result.imageUrl));
      }
      res.json(result);
    } catch (e) { if (e instanceof z.ZodError) return res.status(400).json({ message: e.issues.map(i => i.message).join(', ') }); next(e); }
  });
  app.put('/api/category-order', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.sendStatus(404);
      const ids = z.array(z.string()).parse(req.body.ids);
      const owned = await storage.getCategoriesByRestaurantId(cafe.id);
      if (ids.length !== owned.length || new Set(ids).size !== ids.length || ids.some(id => !owned.some(c => c.id === id))) return res.status(400).json({ message: 'Order must contain every category from your café once' });
      await db.transaction(async tx => { for (let order = 0; order < ids.length; order++) await tx.update(categories).set({ order }).where(eq(categories.id, ids[order])); });
      res.json({ success: true });
    } catch(e) { next(e); }
  });
  app.get('/api/cafes', async (_req, res, next) => {
    try {
      const rows = await db
        .select({
          id: restaurants.id,
          name: restaurants.name,
          nameAr: restaurants.nameAr,
          slug: restaurants.slug,
          theme: restaurants.theme,
          brandAccentHex: restaurants.brandAccentHex,
          cuisineType: restaurants.cuisineType,
          cuisineTypeAr: restaurants.cuisineTypeAr,
          logoUrl: restaurants.logoUrl,
          orderingMode: restaurants.orderingMode,
          reservationsEnabled: restaurants.reservationsEnabled,
          waitlistEnabled: restaurants.waitlistEnabled,
          driveThruEnabled: restaurants.driveThruEnabled,
          tenantStatus: tenants.status,
        })
        .from(restaurants)
        .leftJoin(tenants, eq(restaurants.tenantId, tenants.id))
        .where(and(eq(restaurants.status, 'active'), eq(restaurants.hidden, false)))
        .limit(200);
      res.json(
        rows
          .filter(c => c.tenantStatus !== 'suspended')
          .map(({ tenantStatus: _ts, ...c }) => ({
            ...c,
            nameAr: c.nameAr ?? null,
            cuisineTypeAr: c.cuisineTypeAr ?? null,
          })),
      );
    } catch (e) {
      next(e);
    }
  });
  app.get('/api/menu/public/:id', async (req, res, next) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const restaurant = await storage.getRestaurantById(id);
      if (!restaurant || restaurant.hidden || restaurant.status !== 'active') return res.status(404).json({ message: 'Café unavailable' });
      if (restaurant.tenantId) {
        const [parentTenant] = await db.select({ status: tenants.status }).from(tenants).where(eq(tenants.id, restaurant.tenantId));
        if (parentTenant?.status === 'suspended') return res.status(404).json({ message: 'Café unavailable' });
      }
      const [allCats, allItems, allVariants] = await Promise.all([storage.getCategoriesByRestaurantId(id), storage.getMenuItemsByRestaurantId(id), storage.getPriceVariantsByRestaurantId(id)]);
      const cats = allCats.filter(c => c.isVisible !== false);
      const visibleCatIds = new Set(cats.map(c => c.id));
      const items = allItems.filter(item => item.isAvailable && visibleCatIds.has(item.categoryId));
      const visibleIds = new Set(items.map(item => item.id));
      res.json({ restaurant: toPublicCafe(restaurant), categories: cats, items, variants: allVariants.filter(v => visibleIds.has(v.menuItemId)) });
    } catch (e) { next(e); }
  });
  app.put('/api/categories/:id', isAuthenticated, async (req, res, next) => {
    try { res.json(await storage.updateCategory(req.params.id, z.object({ title: z.string().trim().min(1).max(100).optional(), titleAr: z.string().trim().max(100).nullable().optional(), menuGroup: z.enum(CATEGORY_MENU_GROUPS).nullable().optional(), isVisible: z.boolean().optional(), availableFrom: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), availableUntil: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), order: z.number().int().min(0).optional() }).parse(req.body))); } catch(e) { next(e); }
  });
  app.get('/api/cafe-backup', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.sendStatus(404);
      const [cats, items, variants, zones, tables, bays, aggregators, tags] = await Promise.all([
        storage.getCategoriesByRestaurantId(cafe.id),
        storage.getMenuItemsByRestaurantId(cafe.id),
        storage.getPriceVariantsByRestaurantId(cafe.id),
        db.select().from(diningZones).where(eq(diningZones.restaurantId, cafe.id)),
        db.select().from(diningTables).where(eq(diningTables.restaurantId, cafe.id)),
        db.select().from(serviceBays).where(eq(serviceBays.restaurantId, cafe.id)),
        db.select().from(aggregatorLinks).where(eq(aggregatorLinks.restaurantId, cafe.id)),
        db.select().from(smartTags).where(eq(smartTags.restaurantId, cafe.id)),
      ]);
      res.attachment('dingzi-branch-backup.json').json({
        version: 2,
        exportedAt: new Date().toISOString(),
        restaurant: cafe,
        categories: cats,
        menuItems: items,
        priceVariants: variants,
        diningZones: zones,
        diningTables: tables,
        serviceBays: bays,
        aggregatorLinks: aggregators,
        smartTags: tags.map(({ activeTicketId: _transient, ...rest }) => rest),
      });
    } catch(e) { next(e); }
  });
  app.delete('/api/cafe-menu', isAuthenticated, async (req: any, res, next) => {
    try {
      if (req.body.confirmation !== 'CLEAR MENU') return res.status(400).json({ message: 'Type CLEAR MENU to confirm' });
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.sendStatus(404);
      await db.delete(categories).where(eq(categories.restaurantId, cafe.id));
      res.json({ success: true });
    } catch(e) { next(e); }
  });
  app.put('/api/account/password', isAuthenticated, rateLimit(5, 15 * 60 * 1000, req => (req as any).user.id), async (req: any, res, next) => {
    try {
      const data = z.object({ currentPassword: z.string().max(72), newPassword: passwordSchema }).strict().parse(req.body);
      if (!await bcrypt.compare(data.currentPassword, req.user.password)) return res.status(400).json({ message: 'Current password is incorrect' });
      const password = await bcrypt.hash(data.newPassword, 12);
      await db.transaction(async tx => {
        await tx.update(users).set({ password, updatedAt: new Date() }).where(eq(users.id, req.user.id));
        await tx.delete(sessions).where(and(sql`${sessions.sess}->>'userId' = ${req.user.id}`, ne(sessions.sid, req.sessionID)));
      });
      res.json({ success: true });
    } catch(e) { next(e); }
  });
}
