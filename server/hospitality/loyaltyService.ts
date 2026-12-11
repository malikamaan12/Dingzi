import type { Express } from 'express';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { storage } from '../storage';
import { isAuthenticated } from '../localAuth';
import { getManagedCafe } from '../accessControl';
import { rateLimit } from '../httpSecurity';
import { normalizeE164Phone } from '../guestMessaging';
import { platformSettings, type Restaurant } from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';
import { isVenuePubliclyActive } from './helpers';

interface GuestLoyaltyRecord {
  stamps: number;
  rewardsAvailable: number;
  totalOrders: number;
  lastOrderAt: string;
}

type BranchLoyaltyLedger = Record<string, GuestLoyaltyRecord>;

const ledgerKey = (restaurantId: string) => `branch_loyalty_v1:${restaurantId}`;

function phoneHash(restaurantId: string, e164Phone: string): string {
  return createHash('sha256').update(`${restaurantId}:${e164Phone}`).digest('hex').slice(0, 32);
}

async function loadLedger(restaurantId: string): Promise<BranchLoyaltyLedger> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, ledgerKey(restaurantId)));
  if (!row?.value || typeof row.value !== 'object') return {};
  return { ...(row.value as BranchLoyaltyLedger) };
}

async function saveLedger(restaurantId: string, ledger: BranchLoyaltyLedger) {
  const entries = Object.entries(ledger)
    .sort((a, b) => Date.parse(b[1].lastOrderAt || '0') - Date.parse(a[1].lastOrderAt || '0'))
    .slice(0, 2000);
  const bounded = Object.fromEntries(entries);
  await db
    .insert(platformSettings)
    .values({ key: ledgerKey(restaurantId), value: bounded, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value: bounded, updatedAt: new Date() },
    });
}

export async function awardLoyaltyStamp(
  restaurant: Pick<Restaurant, 'id' | 'venueConfig'>,
  rawPhone?: string | null,
): Promise<void> {
  const cfg = resolveVenueConfig(restaurant.venueConfig);
  if (!cfg.loyaltyEnabled) return;
  const e164 = normalizeE164Phone(rawPhone);
  if (!e164) return;

  const key = phoneHash(restaurant.id, e164);
  const ledger = await loadLedger(restaurant.id);
  const prev = ledger[key] || { stamps: 0, rewardsAvailable: 0, totalOrders: 0, lastOrderAt: '' };
  let nextStamps = prev.stamps + 1;
  let nextRewards = prev.rewardsAvailable;
  if (nextStamps >= cfg.loyaltyTargetStamps) {
    nextStamps -= cfg.loyaltyTargetStamps;
    nextRewards += 1;
  }
  ledger[key] = {
    stamps: nextStamps,
    rewardsAvailable: nextRewards,
    totalOrders: prev.totalOrders + 1,
    lastOrderAt: new Date().toISOString(),
  };
  await saveLedger(restaurant.id, ledger);
}

export async function getGuestLoyaltyProgress(
  restaurant: Pick<Restaurant, 'id' | 'venueConfig'>,
  rawPhone?: string | null,
) {
  const cfg = resolveVenueConfig(restaurant.venueConfig);
  const e164 = normalizeE164Phone(rawPhone);
  if (!cfg.loyaltyEnabled || !e164) {
    return {
      enabled: cfg.loyaltyEnabled,
      stamps: 0,
      targetStamps: cfg.loyaltyTargetStamps,
      rewardsAvailable: 0,
      totalOrders: 0,
      rewardLabel: cfg.loyaltyRewardLabel,
      rewardLabelAr: cfg.loyaltyRewardLabelAr,
    };
  }
  const ledger = await loadLedger(restaurant.id);
  const rec = ledger[phoneHash(restaurant.id, e164)];
  return {
    enabled: true,
    stamps: rec?.stamps || 0,
    targetStamps: cfg.loyaltyTargetStamps,
    rewardsAvailable: rec?.rewardsAvailable || 0,
    totalOrders: rec?.totalOrders || 0,
    rewardLabel: cfg.loyaltyRewardLabel,
    rewardLabelAr: cfg.loyaltyRewardLabelAr,
  };
}

export function mountLoyaltyRoutes(app: Express) {
  app.get(
    '/api/public/loyalty/:restaurantId',
    rateLimit(40, 5 * 60 * 1000, req => `loy:${req.ip || 'anon'}`),
    async (req, res, next) => {
      try {
        const restaurantId = z.string().uuid().parse(req.params.restaurantId);
        const phone = typeof req.query.phone === 'string' ? req.query.phone : '';
        const restaurant = await storage.getRestaurantById(restaurantId);
        if (!restaurant || !(await isVenuePubliclyActive(restaurant))) {
          return res.status(404).json({ message: 'Venue unavailable' });
        }
        res.json(await getGuestLoyaltyProgress(restaurant, phone));
      } catch (e) {
        next(e);
      }
    },
  );

  app.post('/api/hospitality/loyalty/redeem', isAuthenticated, async (req: any, res, next) => {
    try {
      const cafe = await getManagedCafe(req);
      if (!cafe) return res.status(404).json({ message: 'Set up your café first' });
      const { phone } = z.object({ phone: z.string().trim().min(6).max(40) }).strict().parse(req.body);
      const e164 = normalizeE164Phone(phone);
      if (!e164) return res.status(400).json({ message: 'Enter a valid guest mobile number.' });

      const key = phoneHash(cafe.id, e164);
      const ledger = await loadLedger(cafe.id);
      const rec = ledger[key];
      if (!rec || rec.rewardsAvailable <= 0) {
        return res.status(409).json({ message: 'No unlocked loyalty rewards available for this number yet.' });
      }
      ledger[key] = {
        ...rec,
        rewardsAvailable: rec.rewardsAvailable - 1,
        lastOrderAt: new Date().toISOString(),
      };
      await saveLedger(cafe.id, ledger);
      res.json({ redeemed: true, remainingRewards: ledger[key].rewardsAvailable, stamps: ledger[key].stamps });
    } catch (e) {
      next(e);
    }
  });
}
