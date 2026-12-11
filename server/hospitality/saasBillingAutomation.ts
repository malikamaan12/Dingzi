import type { Express } from 'express';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import { isSuperAdmin } from '../localAuth';
import { sendTransactionalEmail } from '../emailService';
import { workerRequests } from '../workerContext';
import { platformSettings, saasInvoices, tenants, users } from '@shared/schema';
import { resolvePlatformConfig } from '@shared/venueConfig';

function readEnv(key: string): string {
  const workerEnv = workerRequests.getStore()?.env as Record<string, unknown> | undefined;
  const fromWorker = workerEnv?.[key];
  if (typeof fromWorker === 'string' && fromWorker.trim()) return fromWorker.trim();
  const fromProc = process.env[key];
  return typeof fromProc === 'string' ? fromProc.trim() : '';
}

function buildInvoicePaymentUrl(invoiceNumber: string, amount: string, currency: string): string | null {
  const base = readEnv('SAAS_BILLING_PAYMENT_BASE_URL');
  if (!base || !/^https:\/\//i.test(base)) return null;
  try {
    const u = new URL(base);
    u.searchParams.set('invoice', invoiceNumber);
    u.searchParams.set('amount', amount);
    u.searchParams.set('currency', currency);
    return u.toString();
  } catch {
    return null;
  }
}

async function emailTenantInvoice(opts: {
  ownerEmail: string;
  tenantName: string;
  invoiceNumber: string;
  amount: string;
  currency: string;
  planTier: string;
  billingCycle: string;
  dueAt: Date | null;
  senderName: string;
}) {
  const payUrl = buildInvoicePaymentUrl(opts.invoiceNumber, opts.amount, opts.currency);
  const dueStr = opts.dueAt ? opts.dueAt.toISOString().slice(0, 10) : 'Due upon receipt';
  const payCtaHtml = payUrl
    ? `<p style="margin:24px 0"><a href="${payUrl}" style="display:inline-block;background:#6236FF;color:#FFFFFF;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:12px">Pay Invoice (${opts.amount} ${opts.currency})</a></p>`
    : '';
  return sendTransactionalEmail({
    to: opts.ownerEmail,
    subject: `${opts.senderName} Tax Invoice ${opts.invoiceNumber} · ${opts.amount} ${opts.currency}`,
    text: `Invoice ${opts.invoiceNumber} for ${opts.tenantName}\nPlan: ${opts.planTier} (${opts.billingCycle})\nAmount Due: ${opts.amount} ${opts.currency}\nDue Date: ${dueStr}${payUrl ? `\nPay online: ${payUrl}` : ''}`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#17132E"><h2 style="margin:0 0 8px">${opts.senderName} Subscription Invoice</h2><p style="color:#57507A;font-size:14px;margin:0 0 20px">${opts.tenantName} · Invoice <strong>${opts.invoiceNumber}</strong></p><table style="width:100%;border-collapse:collapse;font-size:14px"><tr><td style="padding:8px 0;border-bottom:1px solid #E5E2F2;color:#57507A">Plan</td><td style="padding:8px 0;border-bottom:1px solid #E5E2F2;text-align:right;font-weight:600">${opts.planTier} (${opts.billingCycle})</td></tr><tr><td style="padding:8px 0;border-bottom:1px solid #E5E2F2;color:#57507A">Due Date</td><td style="padding:8px 0;border-bottom:1px solid #E5E2F2;text-align:right">${dueStr}</td></tr><tr><td style="padding:10px 0;font-weight:700">Total Due</td><td style="padding:10px 0;text-align:right;font-weight:800;font-size:16px">${opts.amount} ${opts.currency}</td></tr></table>${payCtaHtml}</div>`,
  });
}

/**
 * Modular SaaS Recurring Billing & Dunning Cycle:
 * - Generates renewal invoices for active tenants whose nextBillingAt <= now
 * - Flags tenants with open invoices past configurable grace period (platformConfig.saasGracePeriodDays) as `past_due`
 * - Dispatches branded QAR tax invoices via modular emailService
 */
export function mountSaasBillingAutomationRoutes(app: Express) {
  app.post('/api/super-admin/saas-billing/run-cycle', isSuperAdmin, async (_req, res, next) => {
    try {
      const [cfgRow] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'platform_config_v1'));
      const platformCfg = resolvePlatformConfig(cfgRow?.value as any);
      const graceDays = platformCfg.saasGracePeriodDays;
      const now = new Date();
      const graceCutoffMs = now.getTime() - graceDays * 24 * 60 * 60 * 1000;

      const [allTenants, allOwners, openInvoices] = await Promise.all([
        db.select().from(tenants),
        db.select({ id: users.id, email: users.email }).from(users),
        db.select().from(saasInvoices).where(eq(saasInvoices.status, 'open')),
      ]);
      const ownerEmailById = new Map(allOwners.map(u => [u.id, u.email]));
      const openByTenant = new Map<string, typeof openInvoices>();
      for (const inv of openInvoices) {
        const list = openByTenant.get(inv.tenantId) || [];
        list.push(inv);
        openByTenant.set(inv.tenantId, list);
      }

      let generatedCount = 0;
      let emailedCount = 0;
      let markedPastDueCount = 0;

      for (const tenant of allTenants) {
        if (tenant.status === 'suspended' || tenant.subscriptionStatus === 'cancelled') continue;

        // 1) Flag overdue unpaid invoices past configured grace window
        const tenantOpen = openByTenant.get(tenant.id) || [];
        const hasOverdue = tenantOpen.some(inv => inv.dueAt && new Date(inv.dueAt).getTime() < graceCutoffMs);
        if (hasOverdue && tenant.subscriptionStatus !== 'past_due') {
          await db
            .update(tenants)
            .set({ subscriptionStatus: 'past_due', updatedAt: now })
            .where(eq(tenants.id, tenant.id));
          markedPastDueCount++;
        }

        // 2) Generate renewal invoice when nextBillingAt <= now and no open renewal invoice already exists
        if (
          tenant.subscriptionStatus === 'active' &&
          tenant.nextBillingAt &&
          new Date(tenant.nextBillingAt).getTime() <= now.getTime() &&
          tenantOpen.length === 0
        ) {
          const cycle = tenant.billingCycle === 'annual' ? 'annual' : 'monthly';
          const periodStart = now;
          const periodEnd = new Date(now);
          if (cycle === 'annual') periodEnd.setFullYear(periodEnd.getFullYear() + 1);
          else periodEnd.setMonth(periodEnd.getMonth() + 1);

          const dueAt = new Date(now.getTime() + graceDays * 24 * 60 * 60 * 1000);
          const rate = Number(tenant.monthlyRateQar || 0);
          const amount = (cycle === 'annual' ? rate * 10 : rate).toFixed(2);
          const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
          const invoiceNumber = `INV-${ym}-${randomBytes(4).toString('hex').toUpperCase()}`;

          const [created] = await db
            .insert(saasInvoices)
            .values({
              tenantId: tenant.id,
              invoiceNumber,
              planTier: tenant.planTier || 'growth',
              billingCycle: cycle,
              amount,
              currency: platformCfg.defaultCurrency || 'QAR',
              status: 'open',
              periodStart,
              periodEnd,
              dueAt,
              notes: 'Auto-generated recurring cycle invoice',
            })
            .returning();
          generatedCount++;

          const ownerEmail = tenant.ownerUserId ? ownerEmailById.get(tenant.ownerUserId) : null;
          if (ownerEmail && created) {
            const mail = await emailTenantInvoice({
              ownerEmail,
              tenantName: tenant.name,
              invoiceNumber: created.invoiceNumber,
              amount: created.amount,
              currency: created.currency,
              planTier: created.planTier,
              billingCycle: created.billingCycle,
              dueAt: created.dueAt,
              senderName: platformCfg.defaultSenderName,
            });
            if (mail.sent) emailedCount++;
          }
        }
      }

      res.json({
        ok: true,
        gracePeriodDays: graceDays,
        generatedCount,
        emailedCount,
        markedPastDueCount,
      });
    } catch (e) {
      next(e);
    }
  });

  app.post('/api/super-admin/saas-invoices/:id/email', isSuperAdmin, async (req, res, next) => {
    try {
      const invoiceId = z.string().uuid().parse(req.params.id);
      const [invoice] = await db.select().from(saasInvoices).where(eq(saasInvoices.id, invoiceId));
      if (!invoice) return res.status(404).json({ message: 'Invoice not found' });
      const [tenant] = await db.select().from(tenants).where(eq(tenants.id, invoice.tenantId));
      const [owner] = tenant?.ownerUserId
        ? await db.select({ email: users.email }).from(users).where(eq(users.id, tenant.ownerUserId))
        : [];
      if (!owner?.email) {
        return res.status(400).json({ message: 'Tenant organization has no assigned owner email.' });
      }
      const [cfgRow] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, 'platform_config_v1'));
      const platformCfg = resolvePlatformConfig(cfgRow?.value as any);
      const mail = await emailTenantInvoice({
        ownerEmail: owner.email,
        tenantName: tenant?.name || 'Organization',
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.amount,
        currency: invoice.currency,
        planTier: invoice.planTier,
        billingCycle: invoice.billingCycle,
        dueAt: invoice.dueAt,
        senderName: platformCfg.defaultSenderName,
      });
      res.json({ ok: mail.sent, provider: mail.provider, sentTo: owner.email });
    } catch (e) {
      next(e);
    }
  });
}
