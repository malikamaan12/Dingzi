import { useState } from 'react';
import { useLocation, Link } from 'wouter';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  BellRing,
  Building2,
  Car,
  CheckCircle2,
  Clock,
  ExternalLink,
  Network,
  Plus,
  Printer,
  Receipt,
  UserCog,
  Users,
  Wifi,
} from 'lucide-react';
import { DingziMark } from '@/components/staff-brand';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { printWelcomeHandoffSheet } from '@/lib/printWelcomeHandoffSheet';
import { printSaasTaxInvoice } from '@/components/super-admin/SaasBillingPanel';
import { useRealtimeStream } from '@/lib/useRealtimeStream';
import type { StarterMenuTemplateId } from '@shared/venueConfig';
import type { OrderingMode, SaasInvoice, Tenant } from '@shared/schema';

interface TenantBranchSummary {
  id: string;
  name: string;
  slug: string | null;
  status: string;
  theme: string;
  orderingMode: string;
  currency: string;
  isCurrentBranch: boolean;
  activeTickets: number;
  waitingCount: number;
  preparingCount: number;
  readyCount: number;
  arrivedBaysCount: number;
  waitlistWaitingCount: number;
  totalTickets: number;
  avgPrepMins: number;
  peakHour: string;
  totalOrders: number;
  revenue: string;
  reservations: number;
  aggregatorClicks: number;
  qrScans: number;
  nfcTaps: number;
  visibleMenuItems: number;
  soldOutItems: number;
}

interface TenantAnalyticsResponse {
  totals: {
    branchesCount: number;
    maxBranches?: number;
    activeTicketsNow: number;
    arrivedCurbsideNow: number;
    waitingPartiesNow: number;
    totalTickets: number;
    totalOrders: number;
    combinedRevenue: string;
    currency: string;
    totalQrScans: number;
    totalNfcTaps: number;
    avgPrepMins: number;
  } | null;
  branches: TenantBranchSummary[];
}

export default function AdminPortfolioPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();

  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [branchName, setBranchName] = useState('');
  const [branchNameAr, setBranchNameAr] = useState('');
  const [branchSlug, setBranchSlug] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchMode, setBranchMode] = useState<OrderingMode>('cart_pay_at_venue');
  const [branchMenu, setBranchMenu] = useState<StarterMenuTemplateId>('specialty_cafe');
  const [branchLaunched, setBranchLaunched] = useState<{
    id: string;
    name: string;
    slug: string;
    deskPin?: string;
    prepPin?: string;
    menuItemsCreated: number;
    tablesCreated: number;
    smartTagsCreated: number;
  } | null>(null);

  const portfolioQuery = useQuery<TenantAnalyticsResponse>({
    queryKey: ['/api/hospitality/tenant-analytics'],
    refetchInterval: 8_000,
  });

  const saasBillingQuery = useQuery<{
    tenant: Tenant | null;
    branchCount: number;
    invoices: SaasInvoice[];
  }>({
    queryKey: ['/api/hospitality/saas-billing'],
  });

  useRealtimeStream('/api/hospitality/stream', () => {
    void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/tenant-analytics'] });
  });

  const switchBranchMutation = useMutation({
    mutationFn: async ({ restaurantId, targetPath }: { restaurantId: string; targetPath: string }) => {
      const res = await apiRequest('POST', '/api/hospitality/switch-branch', { restaurantId });
      const updated = await res.json();
      return { updated, targetPath };
    },
    onSuccess: ({ updated, targetPath }) => {
      queryClient.setQueryData(['/api/auth/user'], updated);
      void queryClient.invalidateQueries();
      toast({ title: `Switched workspace to ${updated.cafeContext?.name || 'branch'}` });
      navigate(targetPath);
    },
    onError: (e: Error) => {
      toast({ title: 'Could not switch branch', description: e.message, variant: 'destructive' });
    },
  });

  const launchBranchMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/portfolio/branches', {
        restaurantName: branchName.trim(),
        restaurantNameAr: branchNameAr.trim() || null,
        slug: branchSlug.trim() || null,
        address: branchAddress.trim() || null,
        orderingMode: branchMode,
        reservationsEnabled: true,
        waitlistEnabled: true,
        driveThruEnabled: false,
        tableCount: 4,
        starterMenuTemplate: branchMenu,
        createStationPins: true,
      });
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/tenant-analytics'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/auth/user'] });
      setBranchLaunched({
        id: data.cafe.id,
        name: data.cafe.name,
        slug: data.cafe.slug,
        deskPin: data.deskStaff?.pin,
        prepPin: data.prepStaff?.pin,
        menuItemsCreated: data.seededSummary?.menuItemsCreated ?? 0,
        tablesCreated: data.seededSummary?.tablesCreated ?? 0,
        smartTagsCreated: data.seededSummary?.smartTagsCreated ?? 0,
      });
      toast({ title: `${data.cafe.name} launched and live!` });
    },
    onError: (e: Error) => {
      toast({ title: 'Could not launch branch', description: e.message, variant: 'destructive' });
    },
  });

  if (portfolioQuery.isLoading) {
    return (
      <div className="p-8 text-sm text-muted-foreground" role="status">
        Loading multi-branch portfolio command center…
      </div>
    );
  }

  const branches = portfolioQuery.data?.branches || [];
  const totals = portfolioQuery.data?.totals;
  const groupName = user?.tenantContext?.name || 'Multi-Branch Portfolio';
  const maxBranches = totals?.maxBranches ?? user?.tenantContext?.maxBranches ?? branches.length;
  const canLaunchBranch =
    (user?.staffRole === 'tenant_owner' || user?.role === 'super_admin') && branches.length < maxBranches;

  return (
    <div className="space-y-6 max-w-[1500px]" data-testid="page-tenant-portfolio">
      {/* Multi-Branch Tenant Owner Command Hero */}
      <section className="rounded-3xl bg-[#17132E] text-white border border-[#241E42] p-5 sm:p-7 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <DingziMark size={34} />
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-extrabold">
                <Network className="w-3.5 h-3.5" />
                Tenant Owner Portfolio
              </span>
              <span className="px-3 py-1 rounded-full bg-[#241E42] text-white/85 text-xs font-mono">
                {branches.length} / {maxBranches} Branches Used
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight">
              {groupName}
            </h1>
            <p className="text-sm text-white/75 max-w-2xl">
              Compare live order queues, prep SLAs, curbside arrivals, and settled revenue across every branch in your group — jump into any branch console in one tap.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {canLaunchBranch && (
              <Button
                type="button"
                onClick={() => {
                  setBranchLaunched(null);
                  setBranchName('');
                  setBranchNameAr('');
                  setBranchSlug('');
                  setBranchAddress('');
                  setNewBranchOpen(true);
                }}
                data-testid="button-open-launch-branch"
                className="min-h-11 rounded-2xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-extrabold cursor-pointer gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Launch New Branch</span>
              </Button>
            )}
            <Button asChild className="min-h-11 rounded-2xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-1.5">
              <Link href="/admin">
                <Building2 className="w-4 h-4" />
                <span>Active Branch Console</span>
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11 rounded-2xl border-white/20 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5">
              <Link href="/admin/team">
                <UserCog className="w-4 h-4" />
                <span>Group Staff &amp; Roles</span>
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11 rounded-2xl border-white/20 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5">
              <Link href="/admin/analytics">
                <BarChart3 className="w-4 h-4" />
                <span>Deep SLA Analytics</span>
              </Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Group KPI Pulse */}
      {saasBillingQuery.data?.tenant && (
        <section
          data-testid="section-tenant-saas-plan"
          className="rounded-2xl border bg-card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-sm font-display">
                dingzi {(saasBillingQuery.data.tenant.planTier || 'growth').toUpperCase()} Subscription
              </strong>
              <Badge className="bg-[#EFEAFF] text-[#4B1FE0] border border-[#E5E2F2] uppercase text-[11px]">
                {saasBillingQuery.data.tenant.billingCycle} · {saasBillingQuery.data.tenant.monthlyRateQar} QAR/mo
              </Badge>
              <Badge
                className={
                  saasBillingQuery.data.tenant.subscriptionStatus === 'active'
                    ? 'bg-[#C8FF42] text-[#17132E] border-0 font-bold'
                    : 'bg-[#6236FF] text-white border-0'
                }
              >
                {saasBillingQuery.data.tenant.subscriptionStatus}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Branch Quota: <strong className="font-mono text-foreground">{branches.length}/{maxBranches}</strong>
              {saasBillingQuery.data.tenant.nextBillingAt && (
                <span>
                  {' '}
                  · Next renewal {new Date(saasBillingQuery.data.tenant.nextBillingAt).toLocaleDateString('en-GB')}
                </span>
              )}
            </p>
          </div>

          {saasBillingQuery.data.invoices.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {saasBillingQuery.data.invoices.slice(0, 2).map(inv => (
                <Button
                  key={inv.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => printSaasTaxInvoice(inv, groupName)}
                  className="min-h-11 rounded-xl cursor-pointer gap-1.5 font-mono text-xs"
                >
                  <Printer className="w-3.5 h-3.5 text-[#6236FF]" />
                  <span>
                    {inv.invoiceNumber} ({inv.status})
                  </span>
                </Button>
              ))}
            </div>
          )}
        </section>
      )}

      {totals && (
        <section className="grid grid-cols-2 lg:grid-cols-6 gap-3 sm:gap-4" role="status" aria-live="polite">
          <div className="rounded-2xl border bg-card p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Group Revenue</span>
              <Receipt className="w-4 h-4 text-[#6236FF]" />
            </div>
            <strong className="block text-2xl font-display font-extrabold font-mono">
              {totals.combinedRevenue} {totals.currency}
            </strong>
            <span className="text-xs text-muted-foreground block">{totals.totalOrders} total orders</span>
          </div>

          <div className="rounded-2xl border bg-card p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Live Queues</span>
              <BellRing className="w-4 h-4 text-[#6236FF]" />
            </div>
            <strong className="block text-2xl font-display font-extrabold font-mono">
              {totals.activeTicketsNow}
            </strong>
            <span className="text-xs text-muted-foreground block">{totals.totalTickets} cumulative pagers</span>
          </div>

          <div className="rounded-2xl border bg-card p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Avg Prep SLA</span>
              <Clock className="w-4 h-4 text-[#6236FF]" />
            </div>
            <strong className="block text-2xl font-display font-extrabold font-mono">
              {totals.avgPrepMins}m
            </strong>
            <span className="text-xs text-muted-foreground block">Across {totals.branchesCount} branches</span>
          </div>

          <div className="rounded-2xl border bg-card p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Arrived Cars</span>
              <Car className="w-4 h-4 text-[#6236FF]" />
            </div>
            <strong className="block text-2xl font-display font-extrabold font-mono">
              {totals.arrivedCurbsideNow}
            </strong>
            <span className="text-xs text-muted-foreground block">Curbside &amp; drive-thru</span>
          </div>

          <div className="rounded-2xl border bg-card p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Waitlist Now</span>
              <Users className="w-4 h-4 text-[#6236FF]" />
            </div>
            <strong className="block text-2xl font-display font-extrabold font-mono">
              {totals.waitingPartiesNow}
            </strong>
            <span className="text-xs text-muted-foreground block">Parties waiting for tables</span>
          </div>

          <div className="rounded-2xl border bg-card p-4 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>QR &amp; NFC</span>
              <Wifi className="w-4 h-4 text-[#6236FF]" />
            </div>
            <strong className="block text-2xl font-display font-extrabold font-mono">
              {totals.totalQrScans + totals.totalNfcTaps}
            </strong>
            <span className="text-xs text-muted-foreground block">
              {totals.totalQrScans} QR · {totals.totalNfcTaps} NFC
            </span>
          </div>
        </section>
      )}

      {/* Live Branch Matrix Cards */}
      <section className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
        {branches.map(branch => (
          <article
            key={branch.id}
            data-testid={`card-portfolio-branch-${branch.id}`}
            className={`rounded-3xl border p-5 space-y-4 bg-card transition-colors ${
              branch.isCurrentBranch ? 'border-[#6236FF] ring-2 ring-[#6236FF]/25' : 'border-border'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-display font-bold truncate">{branch.name}</h2>
                  {branch.isCurrentBranch && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#EFEAFF] text-[#4B1FE0] text-xs font-bold">
                      Selected
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground font-mono mt-0.5">
                  {branch.slug ? `/v/${branch.slug}` : branch.orderingMode}
                </p>
              </div>
              <Badge variant="outline" className="font-mono text-[11px] shrink-0">
                {branch.orderingMode}
              </Badge>
            </div>

            {/* Live Queue Status Breakdown */}
            <div className="grid grid-cols-3 gap-2 rounded-2xl bg-muted/40 p-3 text-center">
              <div>
                <span className="text-xs text-muted-foreground block">Waiting</span>
                <strong className="text-lg font-mono">{branch.waitingCount}</strong>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Preparing</span>
                <strong className="text-lg font-mono text-[#6236FF]">{branch.preparingCount}</strong>
              </div>
              <div className="rounded-xl bg-[#C8FF42]/25 py-0.5">
                <span className="text-xs text-foreground font-semibold block">Ready</span>
                <strong className="text-lg font-mono">{branch.readyCount}</strong>
              </div>
            </div>

            {/* Financial & Operational Metrics */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-xl border p-2.5">
                <span className="text-muted-foreground block">Settled Revenue</span>
                <strong className="font-mono text-sm">
                  {branch.revenue} {branch.currency}
                </strong>
                <span className="text-muted-foreground block mt-0.5">{branch.totalOrders} orders</span>
              </div>
              <div className="rounded-xl border p-2.5">
                <span className="text-muted-foreground block">Avg Prep SLA</span>
                <strong className="font-mono text-sm">{branch.avgPrepMins}m</strong>
                <span className="text-muted-foreground block mt-0.5">Peak {branch.peakHour}</span>
              </div>
              <div className="rounded-xl border p-2.5">
                <span className="text-muted-foreground block">Curbside &amp; Floor</span>
                <strong className="font-mono text-sm">
                  {branch.arrivedBaysCount} Bay · {branch.waitlistWaitingCount} Wait
                </strong>
              </div>
              <div className="rounded-xl border p-2.5">
                <span className="text-muted-foreground block">Menu Stock</span>
                <strong className="font-mono text-sm">
                  {branch.visibleMenuItems} Live
                  {branch.soldOutItems > 0 ? ` · ${branch.soldOutItems} 86'd` : ''}
                </strong>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                disabled={switchBranchMutation.isPending}
                onClick={() =>
                  branch.isCurrentBranch
                    ? navigate('/admin')
                    : switchBranchMutation.mutate({ restaurantId: branch.id, targetPath: '/admin' })
                }
                data-testid={`button-enter-branch-${branch.id}`}
                className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-1.5"
              >
                <span>Branch Console</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={switchBranchMutation.isPending}
                onClick={() =>
                  branch.isCurrentBranch
                    ? navigate('/admin/pagers')
                    : switchBranchMutation.mutate({ restaurantId: branch.id, targetPath: '/admin/pagers' })
                }
                className="min-h-11 rounded-xl font-semibold cursor-pointer gap-1.5"
              >
                <BellRing className="w-4 h-4" />
                <span>Live Queue</span>
              </Button>
            </div>

            <div className="pt-1 border-t flex items-center justify-between text-xs text-muted-foreground">
              <span>{branch.qrScans} QR scans · {branch.nfcTaps} NFC taps</span>
              <a
                href={branch.slug ? `/v/${branch.slug}` : `/menu/${branch.id}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#4B1FE0] dark:text-[#C8FF42] font-semibold hover:underline"
              >
                <span>Guest Menu</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </article>
        ))}
      </section>

      {/* Self-Serve Multi-Branch Launch Dialog */}
      <Dialog open={newBranchOpen} onOpenChange={setNewBranchOpen}>
        <DialogContent className="max-w-lg rounded-3xl">
          <DialogHeader>
            <DialogTitle>{branchLaunched ? `${branchLaunched.name} is Live!` : 'Launch New Branch'}</DialogTitle>
            <DialogDescription>
              {branchLaunched
                ? 'Your new branch, starter menu, floor tables, and conflict-free tablet PINs are active.'
                : `Provision a new branch under ${groupName} (${branches.length} of ${maxBranches} branches used).`}
            </DialogDescription>
          </DialogHeader>

          {branchLaunched ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#17132E] text-white p-4 space-y-1.5 text-xs font-mono">
                <div className="flex items-center gap-1.5 font-sans font-bold text-[#C8FF42]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Venue Code: {branchLaunched.slug}</span>
                </div>
                <p>Guest Menu: /v/{branchLaunched.slug}</p>
                {branchLaunched.deskPin && <p>Front Desk Tablet PIN: {branchLaunched.deskPin}</p>}
                {branchLaunched.prepPin && <p>Kitchen Prep Tablet PIN: {branchLaunched.prepPin}</p>}
                <p className="text-white/70 font-sans pt-1">
                  {branchLaunched.menuItemsCreated} dishes · {branchLaunched.tablesCreated} tables ·{' '}
                  {branchLaunched.smartTagsCreated} QR/NFC tags
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void printWelcomeHandoffSheet({
                      cafeName: branchLaunched.name,
                      slug: branchLaunched.slug,
                      tenantName: groupName,
                      orderingMode: branchMode,
                      ownerEmail: user?.email || '',
                      deskStaff: branchLaunched.deskPin
                        ? { email: `desk.${branchLaunched.slug}@dingzi.staff`, pin: branchLaunched.deskPin }
                        : undefined,
                      prepStaff: branchLaunched.prepPin
                        ? { email: `prep.${branchLaunched.slug}@dingzi.staff`, pin: branchLaunched.prepPin }
                        : undefined,
                      counts: {
                        menuItems: branchLaunched.menuItemsCreated,
                        tables: branchLaunched.tablesCreated,
                        bays: 0,
                        smartTags: branchLaunched.smartTagsCreated,
                      },
                    })
                  }
                  className="min-h-11 rounded-xl cursor-pointer gap-1.5"
                >
                  <Printer className="w-4 h-4 text-[#6236FF]" />
                  <span>Print Setup Sheet</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setNewBranchOpen(false);
                    switchBranchMutation.mutate({ restaurantId: branchLaunched.id, targetPath: '/admin' });
                  }}
                  data-testid="button-open-launched-branch"
                  className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-1.5"
                >
                  <span>Open Branch Console</span>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={e => {
                e.preventDefault();
                if (branchName.trim()) launchBranchMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="new-branch-name">Branch Name (English) *</Label>
                  <Input
                    id="new-branch-name"
                    required
                    value={branchName}
                    onChange={e => setBranchName(e.target.value)}
                    placeholder="e.g. Urban Café · The Pearl"
                    data-testid="input-portfolio-branch-name"
                    className="min-h-11"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-branch-ar">Arabic Name (optional)</Label>
                  <Input
                    id="new-branch-ar"
                    dir="rtl"
                    value={branchNameAr}
                    onChange={e => setBranchNameAr(e.target.value)}
                    placeholder="أوربان كافيه · اللؤلؤة"
                    className="min-h-11"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="new-branch-slug">Short Guest Link (/v/…)</Label>
                  <Input
                    id="new-branch-slug"
                    value={branchSlug}
                    onChange={e =>
                      setBranchSlug(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '-')
                          .replace(/^-+|-+$/g, ''),
                      )
                    }
                    placeholder="Auto-generated from name"
                    className="min-h-11 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-branch-address">District / Address</Label>
                  <Input
                    id="new-branch-address"
                    value={branchAddress}
                    onChange={e => setBranchAddress(e.target.value)}
                    placeholder="Porto Arabia, Doha"
                    className="min-h-11"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Ordering Mode</Label>
                  <select
                    value={branchMode}
                    onChange={e => setBranchMode(e.target.value as OrderingMode)}
                    className="manager-select w-full min-h-11 text-xs"
                  >
                    <option value="cart_pay_at_venue">Order &amp; Pay at Venue</option>
                    <option value="browse_and_pager">Browse + Counter Pager</option>
                    <option value="full_online_checkout">Online Card Checkout</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Starter Menu</Label>
                  <select
                    value={branchMenu}
                    onChange={e => setBranchMenu(e.target.value as StarterMenuTemplateId)}
                    className="manager-select w-full min-h-11 text-xs"
                  >
                    <option value="specialty_cafe">Specialty Café (6 EN/AR)</option>
                    <option value="casual_dining">Casual Dining (6 EN/AR)</option>
                    <option value="artisan_dessert">Dessert Lounge (4 EN/AR)</option>
                    <option value="traditional_majlis">Karak &amp; Majlis (4 EN/AR)</option>
                    <option value="empty">Blank Menu</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setNewBranchOpen(false)}
                  className="min-h-11 rounded-xl cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={launchBranchMutation.isPending || !branchName.trim()}
                  data-testid="button-confirm-launch-branch"
                  className="min-h-11 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{launchBranchMutation.isPending ? 'Launching…' : 'Launch Branch Now'}</span>
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
