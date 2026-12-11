import { lazy, Suspense } from 'react';
import { Switch, Route, useLocation } from 'wouter';
import { QueryClientProvider } from '@tanstack/react-query';
import AppErrorBoundary from '@/components/app-error-boundary';
import { DingziMark } from '@/components/staff-brand';
import { Toaster } from '@/components/ui/toaster';
import { queryClient } from './lib/queryClient';
import { PUBLIC_MENU_ORIGIN, isPublicMenuOrigin } from '@shared/menuIdentity';

const Home = lazy(() => import('@/pages/home'));
const PartnerApply = lazy(() => import('@/pages/partner-apply'));
const CustomerMenu = lazy(() => import('@/pages/customer-menu'));
const VirtualPagerPage = lazy(() => import('@/pages/virtual-pager'));
const GuestWaitlistPage = lazy(() => import('@/pages/guest-waitlist'));
const GuestBookingPage = lazy(() => import('@/pages/guest-booking'));
const ClearQrScreenPage = lazy(() => import('@/pages/clear-qr-screen'));
const TvMenuBoardPage = lazy(() => import('@/pages/tv-menu-board'));
const VenueBySlugEntry = lazy(() =>
  import('@/pages/venue-slug-entry').then(m => ({ default: m.VenueBySlugEntry })),
);
const BayQrEntry = lazy(() =>
  import('@/pages/venue-slug-entry').then(m => ({ default: m.BayQrEntry })),
);
const TableQrEntry = lazy(() =>
  import('@/pages/venue-slug-entry').then(m => ({ default: m.TableQrEntry })),
);
const SmartTagEntry = lazy(() =>
  import('@/pages/venue-slug-entry').then(m => ({ default: m.SmartTagEntry })),
);
const NotFound = lazy(() => import('@/pages/not-found'));
const StaffAppShell = lazy(() => import('@/components/StaffAppShell'));

function Router() {
  const [location] = useLocation();
  const isGuestSurface =
    isPublicMenuOrigin(window.location.origin) ||
    window.location.origin === PUBLIC_MENU_ORIGIN ||
    location.startsWith('/menu/') ||
    location.startsWith('/v/') ||
    location.startsWith('/screen/') ||
    location.startsWith('/tv/') ||
    location.startsWith('/pager/') ||
    location.startsWith('/waitlist/') ||
    location.startsWith('/booking/') ||
    location.startsWith('/bay/') ||
    location.startsWith('/table/') ||
    location.startsWith('/tag/');

  // Lean guest-only tree: zero staff CSS, sidebar, tooltip, or auth JS downloaded on 3G/4G QR scans.
  if (isGuestSurface) {
    return (
      <div className="w-full flex-1 min-w-0 max-w-full overflow-x-clip">
        <Switch>
          <Route path="/menu/:id" component={CustomerMenu} />
          <Route path="/v/:slug" component={VenueBySlugEntry} />
          <Route path="/screen/:slugOrId" component={ClearQrScreenPage} />
          <Route path="/tv/:slugOrId" component={TvMenuBoardPage} />
          <Route path="/pager/:token" component={VirtualPagerPage} />
          <Route path="/waitlist/:token" component={GuestWaitlistPage} />
          <Route path="/booking/:token" component={GuestBookingPage} />
          <Route path="/bay/:token" component={BayQrEntry} />
          <Route path="/table/:token" component={TableQrEntry} />
          <Route path="/tag/:token" component={SmartTagEntry} />
          <Route path="/apply" component={PartnerApply} />
          <Route path="/" component={Home} />
          <Route component={NotFound} />
        </Switch>
      </div>
    );
  }

  return <StaffAppShell />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppErrorBoundary>
        <Suspense
          fallback={
            <div
              className="w-full flex-1 min-w-0 min-h-dvh grid place-items-center bg-[#F6F5FC] text-[#17132E] p-6"
              role="status"
            >
              <div className="flex flex-col items-center gap-3">
                <DingziMark size={44} />
                <span className="text-xs font-semibold text-[#57507A]">Loading experience…</span>
              </div>
            </div>
          }
        >
          <Router />
        </Suspense>
      </AppErrorBoundary>
      <Toaster />
    </QueryClientProvider>
  );
}
