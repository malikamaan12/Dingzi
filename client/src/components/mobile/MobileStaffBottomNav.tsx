import { Link, useLocation } from 'wouter';
import {
  BellRing,
  Building2,
  CalendarDays,
  Car,
  Flame,
  LayoutDashboard,
  LibraryBig,
  Monitor,
  Network,
  Plus,
  Receipt,
  SlidersHorizontal,
  Store,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useStaffLanguage } from '@/lib/staffI18n';
import type { EffectiveStaffRole } from '@shared/schema';

export function MobileStaffBottomNav() {
  const [location] = useLocation();
  const { user } = useAuth();
  const { t } = useStaffLanguage();
  const isPlatformSuperAdmin = user?.role === 'super_admin' && !user?.cafeContext;
  const role: EffectiveStaffRole =
    user?.staffRole || (user?.role === 'super_admin' ? 'super_admin' : 'branch_manager');

  const hasMultiBranchPortfolio =
    role === 'tenant_owner' && (user?.accessibleBranches?.length || 0) > 1;

  const mobileTabs = isPlatformSuperAdmin
    ? [
        { label: 'Venues', url: '/super-admin', icon: Building2 },
        { label: 'Onboard', url: '/super-admin/restaurants/new', icon: Plus },
        { label: 'Accounts', url: '/super-admin/accounts', icon: Users },
        { label: 'Library', url: '/admin/library', icon: LibraryBig },
        { label: 'CMS', url: '/super-admin/settings', icon: SlidersHorizontal },
      ]
    : role === 'prep_barista'
      ? [
          { label: 'Kitchen', url: '/admin/station', icon: Flame },
          { label: 'Queue', url: '/admin/pagers', icon: BellRing },
          { label: 'Curbside', url: '/admin/drive-thru', icon: Car },
          { label: 'Orders', url: '/admin/orders', icon: Receipt },
        ]
      : role === 'host_cashier'
        ? [
            { label: 'Desk', url: '/admin/front-desk', icon: Store },
            ...(user?.capabilities?.canSettlePos !== false
              ? [{ label: 'Orders', url: '/admin/orders', icon: Receipt }]
              : []),
            ...(user?.capabilities?.canManageTables !== false
              ? [{ label: 'Tables', url: '/admin/tables', icon: CalendarDays }]
              : []),
            { label: 'Curbside', url: '/admin/drive-thru', icon: Car },
            { label: 'QR Screen', url: '/admin/counter-display', icon: Monitor },
          ]
        : hasMultiBranchPortfolio
          ? [
              { label: 'Portfolio', url: '/admin/portfolio', icon: Network },
              { label: 'Branch', url: '/admin', icon: LayoutDashboard },
              { label: 'Pagers', url: '/admin/pagers', icon: BellRing },
              { label: 'Orders', url: '/admin/orders', icon: Receipt },
              { label: 'Menu', url: '/admin/menu', icon: UtensilsCrossed },
            ]
          : [
              { label: 'Overview', url: '/admin', icon: LayoutDashboard },
              { label: 'Pagers', url: '/admin/pagers', icon: BellRing },
              { label: 'Orders', url: '/admin/orders', icon: Receipt },
              { label: 'Tables', url: '/admin/tables', icon: CalendarDays },
              { label: 'Menu', url: '/admin/menu', icon: UtensilsCrossed },
            ];

  return (
    <nav
      aria-label="Mobile staff navigation"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border bg-card/95 backdrop-blur-md shadow-[0_-4px_16px_rgba(23,19,46,0.06)]"
    >
      <div
        className="grid h-16 px-1.5 gap-1 items-center"
        style={{ gridTemplateColumns: `repeat(${mobileTabs.length}, minmax(0, 1fr))` }}
      >
        {mobileTabs.map(tab => {
          const active = location === tab.url;
          const Icon = tab.icon;
          return (
            <Link
              key={tab.url}
              href={tab.url}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-12 rounded-xl px-1 text-[11px] font-medium transition-colors duration-150 cursor-pointer ${
                active
                  ? 'bg-accent text-accent-foreground dark:bg-[#6236FF]/20 dark:text-[#C8FF42] font-semibold'
                  : 'text-muted-foreground hover:text-foreground active:bg-muted/60'
              }`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
              <span className="truncate max-w-full">{t(tab.label)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
