import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  HardDrive,
  Mail,
  Plus,
  Printer,
  RefreshCw,
  Settings2,
  Trash2,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { printHtmlSlip } from '@/lib/printBrandedReceipt';
import { apiRequest, queryClient } from '@/lib/queryClient';
import type { SaasInvoice, Tenant } from '@shared/schema';

interface EnrichedSaasTenant extends Tenant {
  branchCount: number;
  ownerEmail: string | null;
  ownerName: string | null;
}

interface EnrichedSaasInvoice extends SaasInvoice {
  tenantName?: string;
}

interface SaasBillingResponse {
  kpis: {
    mrrQar: string;
    arrQar: string;
    paidRevenueQar: string;
    openReceivablesQar: string;
    countsByStatus: Record<string, number>;
  };
  planDefaults: Record<'starter' | 'growth' | 'scale', { label: string; monthlyRateQar: string; defaultMaxBranches: number }>;
  tenants: EnrichedSaasTenant[];
  invoices: EnrichedSaasInvoice[];
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function printSaasTaxInvoice(invoice: EnrichedSaasInvoice, tenantName: string) {
  const created = new Date(invoice.createdAt).toLocaleDateString('en-GB');
  const pStart = new Date(invoice.periodStart).toLocaleDateString('en-GB');
  const pEnd = new Date(invoice.periodEnd).toLocaleDateString('en-GB');
  const due = new Date(invoice.dueAt).toLocaleDateString('en-GB');
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>dingzi SaaS Invoice ${escapeHtml(invoice.invoiceNumber)}</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #17132E; background: #fff; margin: 0; }
  .bar { height: 8px; background: #6236FF; border-radius: 99px; margin-bottom: 20px; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #E5E2F2; padding-bottom: 16px; }
  .brand { font-size: 28px; font-weight: 900; letter-spacing: -0.03em; color: #17132E; }
  .pill { display: inline-block; padding: 4px 12px; border-radius: 99px; font-size: 12px; font-weight: 800; text-transform: uppercase; background: ${
    invoice.status === 'paid' ? '#C8FF42' : '#EFEAFF'
  }; color: #17132E; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 20px 0; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 14px; }
  th { text-align: left; background: #F6F5FC; padding: 10px 12px; border-bottom: 1px solid #E5E2F2; font-size: 12px; text-transform: uppercase; color: #57507A; }
  td { padding: 14px 12px; border-bottom: 1px solid #E5E2F2; }
  .tot { margin-top: 20px; margin-left: auto; width: 280px; background: #EFEAFF; padding: 14px 18px; border-radius: 16px; display: flex; justify-content: space-between; font-weight: 800; font-size: 16px; }
  .ftr { margin-top: 36px; font-size: 11px; color: #57507A; text-align: center; border-top: 1px dashed #E5E2F2; padding-top: 12px; }
</style></head>
<body>
  <div class="bar"></div>
  <div class="hdr">
    <div>
      <div class="brand">dingzi</div>
      <div style="font-size:12px;color:#57507A;">Hospitality Operating Platform · Doha, Qatar</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:18px;font-weight:800;font-family:monospace;">${escapeHtml(invoice.invoiceNumber)}</div>
      <div style="font-size:12px;color:#57507A;margin:4px 0;">SaaS Subscription Tax Invoice · فاتورة اشتراك</div>
      <span class="pill">${escapeHtml(invoice.status)}</span>
    </div>
  </div>
  <div class="grid">
    <div>
      <strong style="color:#57507A;font-size:11px;text-transform:uppercase;">Billed To</strong>
      <div style="font-size:16px;font-weight:700;margin-top:4px;">${escapeHtml(tenantName)}</div>
      <div>Subscription Period: ${escapeHtml(pStart)} – ${escapeHtml(pEnd)}</div>
    </div>
    <div style="text-align:right;">
      <div><strong>Issue Date:</strong> ${escapeHtml(created)}</div>
      <div><strong>Due Date:</strong> ${escapeHtml(due)}</div>
      ${
        invoice.paidAt
          ? `<div><strong>Settled On:</strong> ${escapeHtml(new Date(invoice.paidAt).toLocaleDateString('en-GB'))}</div>`
          : ''
      }
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Plan &amp; Description</th>
        <th>Cycle</th>
        <th style="text-align:right;">Amount (${escapeHtml(invoice.currency)})</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          <strong>dingzi ${escapeHtml(invoice.planTier.toUpperCase())} Plan</strong>
          <div style="font-size:12px;color:#57507A;">Digital QR Menus, Virtual Pagers, Floor KDS &amp; Cloud Realtime</div>
        </td>
        <td style="text-transform:capitalize;">${escapeHtml(invoice.billingCycle)}</td>
        <td style="text-align:right;font-family:monospace;font-weight:700;">${escapeHtml(invoice.amount)} ${escapeHtml(invoice.currency)}</td>
      </tr>
    </tbody>
  </table>
  <div class="tot">
    <span>Total · الإجمالي</span>
    <span style="font-family:monospace;">${escapeHtml(invoice.amount)} ${escapeHtml(invoice.currency)}</span>
  </div>
  <div class="ftr">Thank you for partnering with dingzi · شكراً لشراكتكم مع dingzi</div>
</body></html>`;
  printHtmlSlip(html);
}

export function SaasBillingPanel() {
  const { toast } = useToast();
  const billingQuery = useQuery<SaasBillingResponse>({
    queryKey: ['/api/super-admin/saas-billing'],
  });
  const storageStatsQuery = useQuery<{
    backend: 'r2' | 'supabase' | 'local_disk';
    totalObjects: number;
    totalMb: number;
    orphanObjects: number;
    reclaimableMb: number;
    ownerQuotaMb: number;
  }>({
    queryKey: ['/api/super-admin/storage/stats'],
    staleTime: 60_000,
  });

  const [editingTenant, setEditingTenant] = useState<EnrichedSaasTenant | null>(null);
  const [planTier, setPlanTier] = useState<'starter' | 'growth' | 'scale'>('growth');
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [monthlyRate, setMonthlyRate] = useState('599.00');
  const [maxBranches, setMaxBranches] = useState(3);
  const [subStatus, setSubStatus] = useState<'trial' | 'active' | 'past_due' | 'cancelled'>('active');

  const runCycleMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/super-admin/saas-billing/run-cycle', {});
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/super-admin/saas-billing'] });
      toast({
        title: 'Billing & Dunning Cycle Completed',
        description: `Generated ${data.generatedCount} renewal(s), emailed ${data.emailedCount}, flagged ${data.markedPastDueCount} past-due (grace: ${data.gracePeriodDays}d).`,
      });
    },
    onError: (e: Error) => toast({ title: 'Billing cycle failed', description: e.message, variant: 'destructive' }),
  });

  const emailInvoiceMutation = useMutation({
    mutationFn: async (invoiceId: string) => {
      const res = await apiRequest('POST', `/api/super-admin/saas-invoices/${invoiceId}/email`, {});
      return res.json();
    },
    onSuccess: data => {
      toast({
        title: data.ok ? `Invoice emailed to ${data.sentTo}` : 'Email provider not configured',
        description: data.ok
          ? `Delivered via ${data.provider}.`
          : 'Configure RESEND_API_KEY, POSTMARK_SERVER_TOKEN, or EMAIL_WEBHOOK_URL to send automatic emails.',
        variant: data.ok ? 'default' : 'destructive',
      });
    },
    onError: (e: Error) => toast({ title: 'Could not email invoice', description: e.message, variant: 'destructive' }),
  });

  const pruneOrphansMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/super-admin/media/prune-orphans', { minAgeHours: 24 });
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/super-admin/storage/stats'] });
      toast({
        title: `Storage Cleanup Done`,
        description: `Scanned ${data.scanned} unreferenced object(s), removed ${data.deleted} orphan file(s).`,
      });
    },
    onError: (e: Error) => toast({ title: 'Media cleanup failed', description: e.message, variant: 'destructive' }),
  });

  const updatePlanMutation = useMutation({
    mutationFn: async () => {
      if (!editingTenant) throw new Error('No tenant selected');
      const res = await apiRequest('PATCH', `/api/super-admin/tenants/${editingTenant.id}/billing`, {
        planTier,
        billingCycle,
        monthlyRateQar: monthlyRate,
        maxBranches: Number(maxBranches) || 1,
        subscriptionStatus: subStatus,
      });
      return res.json();
    },
    onSuccess: () => {
      setEditingTenant(null);
      void queryClient.invalidateQueries({ queryKey: ['/api/super-admin/saas-billing'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/super-admin/portfolio-analytics'] });
      toast({ title: 'Tenant subscription plan & branch quota updated' });
    },
    onError: (e: Error) => toast({ title: 'Could not update plan', description: e.message, variant: 'destructive' }),
  });

  const issueInvoiceMutation = useMutation({
    mutationFn: async ({ tenantId, status }: { tenantId: string; status: 'open' | 'paid' }) => {
      const res = await apiRequest('POST', `/api/super-admin/tenants/${tenantId}/invoices`, { status });
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/super-admin/saas-billing'] });
      toast({ title: `Issued ${data?.invoice?.invoiceNumber || 'SaaS invoice'}` });
    },
    onError: (e: Error) => toast({ title: 'Could not issue invoice', description: e.message, variant: 'destructive' }),
  });

  const invoiceStatusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'paid' | 'void' }) => {
      const res = await apiRequest('PATCH', `/api/super-admin/saas-invoices/${id}`, { status });
      return res.json();
    },
    onSuccess: (_d, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['/api/super-admin/saas-billing'] });
      toast({ title: vars.status === 'paid' ? 'Invoice marked Paid & cycle renewed' : 'Invoice voided' });
    },
    onError: (e: Error) => toast({ title: 'Could not update invoice', description: e.message, variant: 'destructive' }),
  });

  const data = billingQuery.data;
  const kpis = data?.kpis;
  const tenantsList = data?.tenants || [];
  const invoicesList = data?.invoices || [];

  return (
    <div className="space-y-5" data-testid="panel-saas-billing">
      {/* SaaS Revenue KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" role="status">
        <div className="rounded-2xl border bg-card p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Monthly Recurring (MRR)</span>
            <TrendingUp className="w-4 h-4 text-[#6236FF]" />
          </div>
          <strong className="block text-2xl font-display font-extrabold font-mono">
            {kpis?.mrrQar ?? '0.00'} QAR
          </strong>
          <span className="text-xs text-muted-foreground block">
            {kpis?.countsByStatus?.active ?? 0} active · {kpis?.countsByStatus?.trial ?? 0} trial
          </span>
        </div>

        <div className="rounded-2xl border bg-card p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Annualized Run-Rate (ARR)</span>
            <CreditCard className="w-4 h-4 text-[#6236FF]" />
          </div>
          <strong className="block text-2xl font-display font-extrabold font-mono">
            {kpis?.arrQar ?? '0.00'} QAR
          </strong>
          <span className="text-xs text-muted-foreground block">12-month projected platform ARR</span>
        </div>

        <div className="rounded-2xl border bg-card p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Collected SaaS Billings</span>
            <CheckCircle2 className="w-4 h-4 text-[#6236FF]" />
          </div>
          <strong className="block text-2xl font-display font-extrabold font-mono">
            {kpis?.paidRevenueQar ?? '0.00'} QAR
          </strong>
          <span className="text-xs text-muted-foreground block">Settled SaaS tax invoices</span>
        </div>

        <div className="rounded-2xl border bg-card p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Open Receivables</span>
            <Clock className="w-4 h-4 text-[#6236FF]" />
          </div>
          <strong className="block text-2xl font-display font-extrabold font-mono">
            {kpis?.openReceivablesQar ?? '0.00'} QAR
          </strong>
          <span className="text-xs text-muted-foreground block">
            {kpis?.countsByStatus?.past_due ?? 0} past-due accounts
          </span>
        </div>
      </div>

      {/* Storage Engine & Quota Telemetry */}
      {storageStatsQuery.data && (
        <div
          className="rounded-2xl border bg-[#F6F5FC] dark:bg-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          data-testid="panel-platform-storage-stats"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EFEAFF] dark:bg-[#241E42] flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-[#6236FF]" />
            </div>
            <div className="space-y-0.5 text-xs sm:text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-foreground">Object Storage Engine</strong>
                <Badge className="bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C4B5FD] border border-[#E5E2F2] dark:border-[#6236FF]/35 text-[11px]">
                  {storageStatsQuery.data.backend === 'r2'
                    ? 'Cloudflare R2 (Zero Egress)'
                    : storageStatsQuery.data.backend === 'supabase'
                      ? 'Supabase Storage + Edge Cache'
                      : 'Local Disk (Dev)'}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                <strong className="font-mono text-foreground">{storageStatsQuery.data.totalObjects}</strong> files (
                <strong className="font-mono text-foreground">{storageStatsQuery.data.totalMb} MB</strong>) ·{' '}
                <strong className="font-mono text-foreground">{storageStatsQuery.data.orphanObjects}</strong> orphan(s) (
                <strong className="font-mono text-foreground">{storageStatsQuery.data.reclaimableMb} MB</strong> reclaimable) · Branch quota:{' '}
                <strong className="font-mono text-foreground">{storageStatsQuery.data.ownerQuotaMb} MB</strong>
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pruneOrphansMutation.isPending}
            onClick={() => pruneOrphansMutation.mutate()}
            className="min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{pruneOrphansMutation.isPending ? 'Pruning…' : 'Prune Orphan Media'}</span>
          </Button>
        </div>
      )}

      {/* Tenant Subscription Plans & Quotas */}
      <Card className="rounded-2xl">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg">Tenant Subscription Plans &amp; Branch Quotas</CardTitle>
            <CardDescription>
              Manage configured subscription tiers, branch limits, automated recurring renewals, and orphan storage cleanup.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pruneOrphansMutation.isPending}
              onClick={() => pruneOrphansMutation.mutate()}
              className="min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{pruneOrphansMutation.isPending ? 'Pruning…' : 'Prune Orphan Media'}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={runCycleMutation.isPending}
              onClick={() => runCycleMutation.mutate()}
              className="min-h-10 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5 text-xs"
              data-testid="button-run-billing-cycle"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{runCycleMutation.isPending ? 'Running Cycle…' : 'Run Recurring Cycle'}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {tenantsList.map(t => (
            <div
              key={t.id}
              data-testid={`row-saas-tenant-${t.id}`}
              className="rounded-2xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-base">{t.name}</strong>
                  <Badge className="bg-[#EFEAFF] text-[#4B1FE0] dark:bg-[#312959] dark:text-[#C4B5FD] border border-[#E5E2F2] dark:border-[#6236FF]/35 capitalize text-[11px]">
                    {t.planTier} · {t.billingCycle}
                  </Badge>
                  <Badge
                    className={
                      t.subscriptionStatus === 'active'
                        ? 'bg-[#C8FF42] text-[#17132E] border-0 font-bold'
                        : t.subscriptionStatus === 'trial'
                          ? 'bg-[#6236FF] text-white border-0'
                          : 'bg-destructive/15 text-destructive border-0'
                    }
                  >
                    {t.subscriptionStatus.replace('_', ' ')}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t.ownerEmail || 'Owner account'} · Branches:{' '}
                  <strong className="font-mono text-foreground">
                    {t.branchCount}/{t.maxBranches}
                  </strong>
                  {t.nextBillingAt && (
                    <span> · Next renewal {new Date(t.nextBillingAt).toLocaleDateString('en-GB')}</span>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="me-2 text-start lg:text-end">
                  <strong className="font-mono text-base block">{t.monthlyRateQar} QAR/mo</strong>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingTenant(t);
                    setPlanTier((t.planTier as any) || 'growth');
                    setBillingCycle((t.billingCycle as any) || 'monthly');
                    setMonthlyRate(String(t.monthlyRateQar || '599.00'));
                    setMaxBranches(t.maxBranches || 3);
                    setSubStatus((t.subscriptionStatus as any) || 'active');
                  }}
                  className="min-h-11 rounded-xl cursor-pointer gap-1.5"
                >
                  <Settings2 className="w-4 h-4" />
                  <span>Edit Plan</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={issueInvoiceMutation.isPending}
                  onClick={() => issueInvoiceMutation.mutate({ tenantId: t.id, status: 'open' })}
                  data-testid={`button-issue-invoice-${t.id}`}
                  className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Issue Invoice</span>
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* SaaS Tax Invoices Ledger */}
      <Card className="rounded-2xl">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#6236FF]" />
            SaaS Invoices Ledger ({invoicesList.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {invoicesList.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">
              No SaaS invoices issued yet. Click Issue Invoice on any tenant above.
            </p>
          ) : (
            invoicesList.map(inv => (
              <div
                key={inv.id}
                className="rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="font-mono">{inv.invoiceNumber}</strong>
                    <span>· {inv.tenantName || 'Organization'}</span>
                    <Badge
                      variant={inv.status === 'paid' ? 'default' : 'outline'}
                      className={inv.status === 'paid' ? 'bg-[#C8FF42] text-[#17132E] border-0 font-bold' : ''}
                    >
                      {inv.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {inv.planTier.toUpperCase()} ({inv.billingCycle}) · Due{' '}
                    {new Date(inv.dueAt).toLocaleDateString('en-GB')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-mono me-2">
                    {inv.amount} {inv.currency}
                  </strong>
                  {inv.status === 'open' && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => invoiceStatusMutation.mutate({ id: inv.id, status: 'paid' })}
                        disabled={invoiceStatusMutation.isPending}
                        className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Mark Paid</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => invoiceStatusMutation.mutate({ id: inv.id, status: 'void' })}
                        disabled={invoiceStatusMutation.isPending}
                        className="min-h-11 rounded-xl cursor-pointer gap-1"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Void</span>
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={emailInvoiceMutation.isPending}
                    onClick={() => emailInvoiceMutation.mutate(inv.id)}
                    className="min-h-11 rounded-xl cursor-pointer gap-1.5"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Email</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => printSaasTaxInvoice(inv, inv.tenantName || 'dingzi Partner')}
                    className="min-h-11 rounded-xl cursor-pointer gap-1.5"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print Invoice</span>
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Edit Tenant Plan Modal */}
      <Dialog open={Boolean(editingTenant)} onOpenChange={open => !open && setEditingTenant(null)}>
        <DialogContent className="max-w-md rounded-3xl">
          {editingTenant && (
            <>
              <DialogHeader>
                <DialogTitle>Subscription Plan · {editingTenant.name}</DialogTitle>
                <DialogDescription>
                  Adjust SaaS tier, monthly rate, branch quota, and account billing status.
                </DialogDescription>
              </DialogHeader>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  updatePlanMutation.mutate();
                }}
                className="space-y-4 text-sm"
              >
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['starter', 'Starter', '299.00', 1],
                      ['growth', 'Growth', '599.00', 3],
                      ['scale', 'Scale', '1199.00', 10],
                    ] as const
                  ).map(([id, label, rate, branches]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setPlanTier(id);
                        setMonthlyRate(rate);
                        setMaxBranches(Math.max(editingTenant.branchCount || 1, branches));
                      }}
                      className={`p-3 rounded-xl border-2 text-start cursor-pointer min-h-11 ${
                        planTier === id ? 'border-[#6236FF] bg-[#EFEAFF]/60 dark:bg-[#312959]' : 'border-border'
                      }`}
                    >
                      <strong className="block text-xs">{label}</strong>
                      <span className="block font-mono text-[11px] text-muted-foreground">{rate} QAR</span>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Billing Cycle</Label>
                    <select
                      className="manager-select w-full min-h-11 text-sm"
                      value={billingCycle}
                      onChange={e => setBillingCycle(e.target.value as any)}
                    >
                      <option value="monthly">Monthly</option>
                      <option value="annual">Annual (2 mos free)</option>
                    </select>
                  </div>
                  <div>
                    <Label className="text-xs">Status</Label>
                    <select
                      className="manager-select w-full min-h-11 text-sm"
                      value={subStatus}
                      onChange={e => setSubStatus(e.target.value as any)}
                    >
                      <option value="active">Active</option>
                      <option value="trial">Trial</option>
                      <option value="past_due">Past Due</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Monthly Rate (QAR)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={monthlyRate}
                      onChange={e => setMonthlyRate(e.target.value)}
                      className="min-h-11 font-mono"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Max Branch Quota</Label>
                    <Input
                      type="number"
                      min={1}
                      max={200}
                      value={maxBranches}
                      onChange={e => setMaxBranches(Number(e.target.value) || 1)}
                      className="min-h-11 font-mono"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditingTenant(null)}
                    className="min-h-11 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={updatePlanMutation.isPending}
                    className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer"
                  >
                    {updatePlanMutation.isPending ? 'Saving…' : 'Save Plan'}
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
