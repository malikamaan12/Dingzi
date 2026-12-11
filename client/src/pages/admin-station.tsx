import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  BellRing,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Flame,
  Printer,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Usb,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { DingziMark } from '@/components/staff-brand';
import { GuestPhoneStatusBadge } from '@/components/hospitality/GuestPhoneStatusBadge';
import { LiveTableServiceBanner } from '@/components/hospitality/LiveTableServiceBanner';
import { BusyPauseControl } from '@/components/hospitality/BusyPauseControl';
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
import { useToast } from '@/hooks/use-toast';
import { useManagerMenu, updateManagerMenu } from '@/lib/managerMenu';
import { playStaffArrivalChime } from '@/lib/pagerAudio';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { flushOfflineQueue, resilientApiRequest } from '@/lib/offlineQueue';
import { useStaffLanguage } from '@/lib/staffI18n';
import {
  buildChitFromTicketAndOrder,
  connectWebSerialPrinter,
  detectPrinterBridgeWarning,
  disconnectWebSerialPrinter,
  hasAutoPrintedTicket,
  isWebSerialConnected,
  isWebSerialSupported,
  loadLocalPrinterSettings,
  markTicketAutoPrinted,
  printKitchenChit,
  reconnectKnownWebSerialPrinter,
  saveLocalPrinterSettings,
  subscribeSerialConnection,
  type LocalPrinterSettings,
} from '@/lib/silentKitchenPrinter';
import { useAuth } from '@/hooks/useAuth';
import { smartPollInterval, useRealtimeStream } from '@/lib/useRealtimeStream';
import type { GuestOrder, PagerTicket, ServiceBay } from '@shared/schema';
import { resolveVenueConfig, type KitchenPrinterMode } from '@shared/venueConfig';
import { humanizeEnum } from '@/lib/formatOps';

export default function AdminStationPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { t } = useStaffLanguage();
  const menuQuery = useManagerMenu();
  const cafe = menuQuery.data?.restaurant;
  const menuItems = menuQuery.data?.items || [];
  const menuCategories = menuQuery.data?.categories || [];
  const canSaveBranchSettings = user?.role === 'super_admin' || user?.staffRole === 'tenant_owner' || user?.staffRole === 'branch_manager';

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [stockSearch, setStockSearch] = useState('');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [lastBumped, setLastBumped] = useState<{ id: string; code: string; expiresAt: number } | null>(null);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [serialReady, setSerialReady] = useState(() => isWebSerialConnected());
  const [printerSettings, setPrinterSettings] = useState<LocalPrinterSettings>(() =>
    loadLocalPrinterSettings(),
  );

  useEffect(() => {
    if (!cafe) return;
    const cfg = resolveVenueConfig(cafe.venueConfig);
    setPrinterSettings(prev => {
      const hydrated = loadLocalPrinterSettings({
        autoPrint: cfg.kitchenAutoPrintEnabled,
        mode: cfg.kitchenPrinterMode,
        printerUrl: cfg.kitchenPrinterUrl,
      });
      return prev.printerUrl || prev.autoPrint ? prev : hydrated;
    });
  }, [cafe]);

  const updatePrinterSettings = (patch: Partial<LocalPrinterSettings>) => {
    setPrinterSettings(prev => {
      const next = { ...prev, ...patch };
      saveLocalPrinterSettings(next);
      return next;
    });
  };

  useEffect(() => {
    const unsub = subscribeSerialConnection(setSerialReady);
    void reconnectKnownWebSerialPrinter(printerSettings.baudRate);
    return unsub;
  }, [printerSettings.baudRate]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const { connected: streamConnected } = useRealtimeStream('/api/hospitality/stream', ev => {
    const t = ev.type || '';
    if (t === 'stream.reconnected') {
      void flushOfflineQueue();
    }
    if (
      t === 'stream.reconnected' ||
      t.startsWith('pager.') ||
      t.startsWith('order.') ||
      t.startsWith('curbside.') ||
      t.startsWith('coaster.')
    ) {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
    }
    if (t === 'stream.reconnected' || t.startsWith('order.') || t === 'table.tab_settled') {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
    }
    if (
      soundEnabled &&
      (ev.type === 'pager.created' ||
        ev.type === 'order.created' ||
        (ev.type === 'order.paid' && Boolean(ev.data?.pager)) ||
        ev.type === 'curbside.arrived')
    ) {
      playStaffArrivalChime();
    }
    if (
      printerSettings.autoPrint &&
      (ev.type === 'pager.created' ||
        ev.type === 'order.created' ||
        (ev.type === 'order.paid' && Boolean(ev.data?.pager)))
    ) {
      const incomingTicket: PagerTicket | undefined = ev.data?.pager || ev.data?.ticket;
      const incomingOrder: GuestOrder | undefined = ev.data?.order;
      if (incomingTicket && !hasAutoPrintedTicket(incomingTicket.id)) {
        const chit = buildChitFromTicketAndOrder(cafe?.name || 'dingzi Venue', incomingTicket, incomingOrder);
        void printKitchenChit(chit, printerSettings)
          .then(() => {
            markTicketAutoPrinted(incomingTicket.id);
          })
          .catch((err: Error) => {
            toast({
              title: `Kitchen print warning (${incomingTicket.ticketCode})`,
              description: err.message,
              variant: 'destructive',
            });
          });
      }
    }
  });

  const pagersQuery = useQuery<{ tickets: PagerTicket[]; orders?: GuestOrder[]; bays: ServiceBay[] }>({
    queryKey: ['/api/hospitality/pagers'],
    refetchInterval: smartPollInterval(streamConnected, 8_000, { connectedMs: 60_000 }),
  });

  const ordersQuery = useQuery<{ orders: GuestOrder[] }>({
    queryKey: ['/api/hospitality/orders'],
    refetchInterval: smartPollInterval(streamConnected, 10_000, { connectedMs: 60_000 }),
  });

  const ordersById = useMemo(() => {
    const merged = new Map<string, GuestOrder>();
    for (const o of pagersQuery.data?.orders || []) merged.set(o.id, o);
    for (const o of ordersQuery.data?.orders || []) merged.set(o.id, o);
    return merged;
  }, [ordersQuery.data?.orders, pagersQuery.data?.orders]);
  const baysById = useMemo(
    () => new Map((pagersQuery.data?.bays || []).map(b => [b.id, b])),
    [pagersQuery.data?.bays],
  );

  const transitionMutation = useMutation({
    mutationFn: async ({
      id,
      action,
      code,
    }: {
      id: string;
      action: 'preparing' | 'ready' | 'collected' | 'recall';
      code: string;
    }) => {
      const outcome = await resilientApiRequest(
        'POST',
        `/api/hospitality/pagers/${id}/transition`,
        { action },
        { label: `Ticket ${code} → ${action}`, invalidateKeys: ['/api/hospitality/pagers', '/api/hospitality/orders'] },
      );
      return { outcome, action, id, code };
    },
    onSuccess: ({ outcome, action, id, code }) => {
      if (outcome.queuedOffline) {
        toast({
          title: `Saved offline: ${code} → ${action}`,
          description: 'Will sync automatically as soon as Wi-Fi reconnects.',
        });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
      if (action === 'collected') {
        setLastBumped({ id, code, expiresAt: Date.now() + 30_000 });
      } else if (action === 'recall') {
        setLastBumped(null);
        toast({ title: `Recalled Ticket ${code}` });
      } else if (action === 'ready') {
        toast({ title: `Ding! Buzzed ${code} Ready` });
      }
    },
    onError: (e: Error) => toast({ title: 'Could not update ticket', description: e.message, variant: 'destructive' }),
  });

  const toggleLineMutation = useMutation({
    mutationFn: async ({ ticketId, lineIndex }: { ticketId: string; lineIndex: number }) => {
      return resilientApiRequest(
        'POST',
        `/api/hospitality/pagers/${ticketId}/line-items/${lineIndex}/toggle`,
        {},
        { label: `Toggle item #${lineIndex + 1}`, invalidateKeys: ['/api/hospitality/orders', '/api/hospitality/pagers'] },
      );
    },
    onSuccess: outcome => {
      if (outcome.queuedOffline) {
        toast({ title: 'Item check saved offline', description: 'Queued for sync when reconnected.' });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
    },
  });

  const snoozeItemMutation = useMutation({
    mutationFn: async ({ id, isAvailable }: { id: string; isAvailable: boolean }) => {
      return resilientApiRequest(
        'POST',
        `/api/hospitality/items/${id}/snooze`,
        { isAvailable },
        { label: isAvailable ? 'Restore item in stock' : '86 item sold out', invalidateKeys: ['/api/manager-menu'] },
      );
    },
    onSuccess: (outcome, vars) => {
      if (outcome.queuedOffline) {
        toast({ title: '86 stock change saved offline', description: 'Will update menu automatically on reconnect.' });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/manager-menu'] });
      toast({ title: vars.isAvailable ? 'Item restored In Stock' : "Item marked 86'd Sold Out" });
    },
  });

  const setDailyStockMutation = useMutation({
    mutationFn: async ({ id, dailyStock }: { id: string; dailyStock: number | null }) => {
      return resilientApiRequest(
        'PUT',
        `/api/hospitality/items/${id}/stock`,
        { dailyStock },
        { label: `Batch stock → ${dailyStock ?? 'unlimited'}`, invalidateKeys: ['/api/manager-menu'] },
      );
    },
    onSuccess: (outcome, vars) => {
      if (outcome.queuedOffline) {
        toast({ title: 'Batch stock saved offline', description: 'Queued for sync when Wi-Fi returns.' });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/manager-menu'] });
      toast({
        title:
          vars.dailyStock === null
            ? 'Daily batch limit cleared'
            : vars.dailyStock === 0
              ? "Item marked 86'd (0 left)"
              : `Daily batch stock set to ${vars.dailyStock}`,
      });
    },
    onError: (e: Error) => toast({ title: 'Could not update batch stock', description: e.message, variant: 'destructive' }),
  });

  const clearStaleMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/hospitality/pagers/clear-stale', { staleHours: 12 });
      return res.json();
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/pagers'] });
      void queryClient.invalidateQueries({ queryKey: ['/api/hospitality/orders'] });
      const closed = data?.summary?.closedStaleTickets ?? 0;
      const coasters = data?.summary?.releasedCoasters ?? 0;
      toast({
        title: closed > 0 ? `Cleared ${closed} stale ticket(s)` : 'No stale tickets (>12h)',
        description: coasters > 0 ? `Released ${coasters} reusable coaster(s).` : undefined,
      });
    },
    onError: (e: Error) => toast({ title: 'Could not clear stale tickets', description: e.message, variant: 'destructive' }),
  });

  const itemStationMap = useMemo(() => {
    const cfg = resolveVenueConfig(cafe?.venueConfig);
    const catById = new Map(menuCategories.map(c => [c.id, c]));
    const map = new Map<string, string>();
    for (const item of menuItems) {
      const cat = catById.get(item.categoryId);
      const explicit = cfg.categoryStations[item.categoryId];
      if (explicit) {
        map.set(item.id, explicit);
        continue;
      }
      const grp = (cat?.menuGroup || 'auto').toLowerCase();
      if (grp === 'drinks') map.set(item.id, 'Bar / Drinks');
      else if (grp === 'sweets') map.set(item.id, 'Bakery & Sweets');
      else if (grp === 'food' || grp === 'snacks') map.set(item.id, 'Hot Kitchen');
      else map.set(item.id, 'General Prep');
    }
    return map;
  }, [cafe?.venueConfig, menuCategories, menuItems]);

  const availableStations = useMemo(() => {
    const set = new Set<string>();
    itemStationMap.forEach(st => set.add(st));
    return ['all', ...Array.from(set)];
  }, [itemStationMap]);

  const tickets = pagersQuery.data?.tickets || [];
  const staleTicketCount = useMemo(
    () =>
      tickets.filter(
        t =>
          ['waiting', 'preparing', 'ready'].includes(t.status) &&
          nowMs - new Date(t.queuedAt).getTime() >= 12 * 60 * 60 * 1000,
      ).length,
    [tickets, nowMs],
  );

  const ticketMatchesStation = (ticket: PagerTicket) => {
    if (stationFilter === 'all') return true;
    const ord = ticket.orderId ? ordersById.get(ticket.orderId) : undefined;
    const lines = Array.isArray(ord?.lineItems) ? ord.lineItems : [];
    if (lines.length === 0) return stationFilter === 'General Prep';
    return lines.some(line => (itemStationMap.get(line.menuItemId) || 'General Prep') === stationFilter);
  };

  const prepTickets = tickets.filter(
    t => (t.status === 'waiting' || t.status === 'preparing') && ticketMatchesStation(t),
  );
  const readyTickets = tickets.filter(t => t.status === 'ready' && ticketMatchesStation(t));
  const arrivedCars = tickets.filter(
    t => ['waiting', 'preparing', 'ready'].includes(t.status) && t.etaStatus === 'arrived',
  );
  const soldOutItems = menuItems.filter(i => !i.isAvailable);

  const filteredStockItems = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    if (!q) return soldOutItems.slice(0, 8);
    return menuItems.filter(i => i.name.toLowerCase().includes(q)).slice(0, 10);
  }, [menuItems, soldOutItems, stockSearch]);

  const showUndo = lastBumped && lastBumped.expiresAt > nowMs;
  const formatPrepElapsed = (mins: number) => {
    if (mins >= 1440) return '>24h';
    if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return m > 0 ? `${h}h ${m}m` : `${h}h`;
    }
    return `${mins}m`;
  };

  return (
    <div
      data-surface="prep-dark"
      data-testid="page-prep-station"
      className="rounded-2xl bg-[#17132E] text-white border border-[#2C2452] p-4 sm:p-6 space-y-5 max-w-[1600px]"
    >
      {/* Station Top Bar */}
      <header className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5 pb-4 border-b border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <DingziMark size={36} />
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight leading-tight">
              {t('Active Prep Board')} ({prepTickets.length}) · {t('On Pass')} ({readyTickets.length})
            </h1>
            <p className="text-xs text-white/65 mt-0.5 truncate flex items-center gap-2">
              <span>{cafe?.name ? `${cafe.name} · ` : ''}{t('Barista prep & runner station')}</span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  streamConnected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {streamConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                <span>{streamConnected ? t('Live') : t('Reconnecting')}</span>
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <BusyPauseControl cafe={cafe} darkSurface />
          {staleTicketCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={clearStaleMutation.isPending}
              onClick={() => clearStaleMutation.mutate()}
              data-testid="button-clear-stale-tickets"
              className="min-h-10 rounded-xl border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 font-semibold cursor-pointer gap-1.5 text-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('Clear Overdue')} ({staleTicketCount})</span>
            </Button>
          )}
          {showUndo && (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                transitionMutation.mutate({ id: lastBumped.id, action: 'recall', code: lastBumped.code })
              }
              className="min-h-10 rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-bold cursor-pointer gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Undo Bump ({lastBumped.code})</span>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => updatePrinterSettings({ autoPrint: !printerSettings.autoPrint })}
            data-testid="button-toggle-auto-print"
            className={`min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs ${
              printerSettings.autoPrint
                ? 'border-[#C8FF42]/60 bg-[#C8FF42]/15 text-[#C8FF42] hover:bg-[#C8FF42]/25'
                : 'border-white/15 bg-[#241E42] text-white hover:bg-[#312959]'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{printerSettings.autoPrint ? 'Auto-Print On' : 'Auto-Print Off'}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setPrinterModalOpen(true)}
            data-testid="button-open-printer-bridge"
            className="min-h-10 rounded-xl border-white/15 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5 text-xs"
          >
            <Settings2 className="w-3.5 h-3.5 text-[#C8FF42]" />
            <span>Printer Bridge</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setSoundEnabled(s => !s)}
            className="min-h-10 rounded-xl border-white/15 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer gap-1.5 text-xs"
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#C8FF42]" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{soundEnabled ? 'Chime On' : 'Muted'}</span>
          </Button>
          <Button
            asChild
            size="sm"
            variant="outline"
            className="min-h-10 rounded-xl border-white/15 bg-[#241E42] text-white hover:bg-[#312959] cursor-pointer text-xs"
          >
            <Link href="/admin/pagers">Full Queue</Link>
          </Button>
        </div>
      </header>

      {!streamConnected && (
        <div
          role="status"
          className="rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-100 flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 font-medium">
            <WifiOff className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
            <span>Live branch stream disconnected — auto-polling every 8s and re-syncing automatically when Wi-Fi restores.</span>
          </span>
        </div>
      )}

      {availableStations.length > 2 && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Kitchen prep station filter">
          {availableStations.map(st => {
            const active = stationFilter === st;
            return (
              <button
                key={st}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStationFilter(st)}
                className={`min-h-10 px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#6236FF] text-white'
                    : 'bg-[#241E42] text-white/75 hover:bg-[#312959] hover:text-white border border-white/10'
                }`}
              >
                {st === 'all' ? 'All Stations' : st}
              </button>
            );
          })}
        </div>
      )}

      <LiveTableServiceBanner darkSurface />

      {/* Arrived Curbside Runner Alert Banner — Disciplined Midnight Indigo + Volt Lime */}
      {arrivedCars.length > 0 && (
        <section
          role="alert"
          className="rounded-2xl bg-[#1E183C] text-white border border-[#C8FF42]/45 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#C8FF42] text-[#17132E] text-xs font-extrabold">
                <Car className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{arrivedCars.length} Arrived</span>
              </span>
              <span>Curbside Runner Dispatch</span>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {arrivedCars.map(car => {
              const bay = baysById.get(car.bayId || '');
              return (
                <div
                  key={car.id}
                  className="rounded-xl bg-[#17132E] border border-white/10 text-white p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 text-xs">
                    <strong className="font-mono text-sm text-[#C8FF42] block whitespace-nowrap">
                      {bay?.code || 'BAY'} · {car.ticketCode}
                    </strong>
                    <span className="text-white/75 truncate block mt-0.5">
                      {car.vehicleColor || 'Car'} {car.vehicleType || ''} {car.licensePlate ? `· ${car.licensePlate}` : ''}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      transitionMutation.mutate({
                        id: car.id,
                        action: car.status === 'ready' ? 'collected' : 'ready',
                        code: car.ticketCode,
                      })
                    }
                    className="min-h-10 rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f230] font-bold cursor-pointer shrink-0 text-xs"
                  >
                    {car.status === 'ready' ? 'Delivered' : 'Buzz Ready'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Active Order Prep Cards */}
      <section className="space-y-3">
        {prepTickets.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#241E42] p-10 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-[#C8FF42] mx-auto" />
            <h2 className="text-lg font-display font-bold">Prep Rail Clear</h2>
            <p className="text-xs text-white/70">New counter, table, and curbside orders appear here instantaneously with a chime.</p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {prepTickets.map(ticket => {
              const order = ticket.orderId ? ordersById.get(ticket.orderId) : undefined;
              const lines = order?.lineItems || [];
              const elapsedMins = Math.max(0, Math.floor((nowMs - new Date(ticket.queuedAt).getTime()) / 60_000));
              const isOverdue = elapsedMins > (ticket.estimatedPrepMins || 10);
              const doneLines = lines.filter(l => Boolean(l.prepared)).length;

              return (
                <article
                  key={ticket.id}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 bg-[#241E42] ${
                    isOverdue ? 'border-[#FF4D6D]' : 'border-white/15'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <strong className="text-xl sm:text-2xl font-mono font-bold text-white whitespace-nowrap shrink-0">
                          {ticket.ticketCode}
                        </strong>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase whitespace-nowrap shrink-0 ${
                            ticket.status === 'preparing'
                              ? 'bg-[#6236FF] text-white'
                              : 'bg-white/10 text-white/80'
                          }`}
                        >
                          {ticket.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Print kitchen chit for ${ticket.ticketCode}`}
                          onClick={() => {
                            const chit = buildChitFromTicketAndOrder(
                              cafe?.name || 'dingzi Venue',
                              ticket,
                              order,
                            );
                            void printKitchenChit(chit, printerSettings)
                              .then(res =>
                                toast({
                                  title: `Printed #${ticket.ticketCode}`,
                                  description: res.fallbackUsed
                                    ? 'USB port disconnected — printed via browser slip.'
                                    : `Dispatched via ${res.transport.replace('_', ' ')}.`,
                                }),
                              )
                              .catch((err: Error) =>
                                toast({
                                  title: 'Printer error',
                                  description: err.message,
                                  variant: 'destructive',
                                }),
                              );
                          }}
                          className="min-w-10 min-h-10 rounded-xl bg-[#17132E] hover:bg-[#312959] border border-white/15 grid place-items-center text-white/85 cursor-pointer transition-colors"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-mono font-semibold whitespace-nowrap ${
                            isOverdue ? 'bg-[#FF4D6D]/20 text-[#FF8DA1] border border-[#FF4D6D]/40' : 'bg-[#17132E] text-white/85 border border-white/10'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>{formatPrepElapsed(elapsedMins)}</span>
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-white/75 flex flex-wrap items-center gap-2">
                      <span>{ticket.customerName || 'Walk-In Guest'}</span>
                      <span>·</span>
                      <span className="font-medium text-white/85">{humanizeEnum(order?.channel || ticket.source || 'counter_pickup')}</span>
                      <GuestPhoneStatusBadge ticket={ticket} darkSurface />
                      {lines.length > 0 && (
                        <span className="ms-auto font-mono text-[#C8FF42] font-bold">
                          {doneLines}/{lines.length} prepped
                        </span>
                      )}
                    </div>

                    {lines.length > 0 ? (
                      <ul className="space-y-1.5 pt-2 border-t border-white/10">
                        {lines.map((line, idx) => (
                          <li key={idx}>
                            <button
                              type="button"
                              onClick={() => toggleLineMutation.mutate({ ticketId: ticket.id, lineIndex: idx })}
                              className={`w-full min-h-11 px-3 py-2 rounded-xl text-left text-sm flex items-start gap-2.5 transition-colors cursor-pointer ${
                                line.prepared
                                  ? 'bg-[#17132E]/70 text-white/55 line-through'
                                  : 'bg-[#17132E] text-white hover:bg-[#312959]'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 mt-0.5 rounded-md border grid place-items-center shrink-0 ${
                                  line.prepared
                                    ? 'bg-[#C8FF42] border-[#C8FF42] text-[#17132E]'
                                    : 'border-white/35'
                                }`}
                              >
                                {line.prepared && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                              </span>
                              <span className="flex-1 min-w-0">
                                <strong>{line.quantity}× {line.name}</strong>
                                {line.variantLabel ? ` (${line.variantLabel})` : ''}
                                {line.modifiers?.length ? (
                                  <span className="block text-xs text-[#C8FF42]/90">
                                    + {line.modifiers.map(m => m.label).join(', ')}
                                  </span>
                                ) : null}
                                {line.notes ? (
                                  <span className="block text-xs text-white/75 italic">“{line.notes}”</span>
                                ) : null}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      ticket.notes && <p className="text-xs text-white/80 bg-[#17132E] rounded-xl p-2.5">{ticket.notes}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {ticket.status === 'waiting' ? (
                      <Button
                        type="button"
                        disabled={transitionMutation.isPending}
                        onClick={() =>
                          transitionMutation.mutate({
                            id: ticket.id,
                            action: 'preparing',
                            code: ticket.ticketCode,
                          })
                        }
                        className="min-h-12 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-bold cursor-pointer gap-1.5"
                      >
                        <Flame className="w-4 h-4" />
                        <span>Start Prep</span>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={transitionMutation.isPending}
                        onClick={() =>
                          transitionMutation.mutate({
                            id: ticket.id,
                            action: 'recall',
                            code: ticket.ticketCode,
                          })
                        }
                        className="min-h-12 rounded-xl border-white/20 bg-[#17132E] text-white hover:bg-[#312959] cursor-pointer"
                      >
                        Step Back
                      </Button>
                    )}
                    <Button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() =>
                        transitionMutation.mutate({
                          id: ticket.id,
                          action: 'ready',
                          code: ticket.ticketCode,
                        })
                      }
                      className="min-h-12 rounded-xl bg-[#C8FF42] text-[#17132E] hover:bg-[#C8FF42]/90 font-extrabold cursor-pointer gap-1.5"
                    >
                      <BellRing className="w-4 h-4" />
                      <span>Ding Ready!</span>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Ready on Pass Strip + Quick 86'd Item Snooze */}
      <div className="grid lg:grid-cols-12 gap-4 pt-2 border-t border-white/10">
        <section className="lg:col-span-6 rounded-2xl bg-[#241E42] border border-white/10 p-4 space-y-3">
          <h2 className="text-sm font-display font-bold uppercase tracking-wide text-[#C8FF42]">
            Ready on Pass ({readyTickets.length})
          </h2>
          {readyTickets.length === 0 ? (
            <p className="text-xs text-white/65">Tickets buzzed ready wait here until collected.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {readyTickets.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    transitionMutation.mutate({ id: t.id, action: 'collected', code: t.ticketCode })
                  }
                  className="min-h-11 px-3.5 rounded-xl bg-[#17132E] border border-[#C8FF42] text-white font-mono text-sm font-bold inline-flex items-center gap-2 hover:bg-[#C8FF42] hover:text-[#17132E] transition-colors cursor-pointer"
                >
                  <span>{t.ticketCode}</span>
                  {t.acknowledgedAt && <span className="text-[11px] font-sans font-extrabold">· On My Way</span>}
                  <CheckCircle2 className="w-4 h-4" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-6 rounded-2xl bg-[#241E42] border border-white/10 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-display font-bold">
              1-Tap Stock Snooze ({soldOutItems.length} 86&apos;d)
            </h2>
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-white/60 absolute top-3.5 start-3 pointer-events-none" />
              <Input
                value={stockSearch}
                onChange={e => setStockSearch(e.target.value)}
                placeholder="Search item to 86 or restore…"
                className="min-h-11 ps-8 text-xs bg-[#17132E] border-white/15 text-white placeholder:text-white/50"
              />
            </div>
          </div>

          {filteredStockItems.length === 0 ? (
            <p className="text-xs text-white/65">
              All menu items are currently in stock. Type an item name above to 86 it in one tap.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {filteredStockItems.map(item => {
                const batchRemaining = resolveVenueConfig(cafe?.venueConfig).itemDailyStock[item.id];
                return (
                  <div
                    key={item.id}
                    className={`inline-flex items-center gap-1 rounded-xl border p-1 ${
                      item.isAvailable
                        ? 'bg-[#17132E] text-white border-white/20'
                        : 'bg-[#FF4D6D]/20 text-white border-[#FF4D6D]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        snoozeItemMutation.mutate({ id: item.id, isAvailable: !item.isAvailable })
                      }
                      className="min-h-10 px-2.5 rounded-lg text-xs font-semibold hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      {item.name}
                      {batchRemaining !== undefined ? ` (${batchRemaining} left)` : ''} ·{' '}
                      {item.isAvailable ? 'Mark 86' : 'Restore'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const raw = window.prompt(
                          `Set remaining daily batch stock for "${item.name}" (leave empty to remove limit):`,
                          batchRemaining !== undefined ? String(batchRemaining) : '15',
                        );
                        if (raw === null) return;
                        const trimmed = raw.trim();
                        if (!trimmed) {
                          setDailyStockMutation.mutate({ id: item.id, dailyStock: null });
                          return;
                        }
                        const parsed = Number(trimmed);
                        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 9999) {
                          toast({ title: 'Enter a whole number between 0 and 9999', variant: 'destructive' });
                          return;
                        }
                        setDailyStockMutation.mutate({ id: item.id, dailyStock: parsed });
                      }}
                      className="min-h-10 px-2 rounded-lg text-[11px] font-mono text-[#C8FF42] hover:bg-white/10 cursor-pointer"
                      title="Set daily batch stock counter"
                    >
                      Qty
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Silent Kitchen Printer Bridge Modal */}
      <Dialog open={printerModalOpen} onOpenChange={setPrinterModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display">
              <Printer className="w-5 h-5 text-[#6236FF]" />
              Silent Kitchen Thermal Printer Bridge
            </DialogTitle>
            <DialogDescription>
              Automatically print 80mm kitchen prep chits whenever QR, Counter POS, or inbound Foodics/Square POS orders arrive on this station.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-sm">
            <div className="grid sm:grid-cols-3 gap-2">
              {[
                {
                  id: 'web_serial',
                  title: 'USB ESC/POS',
                  desc: 'Direct WebSerial thermal cut (zero dialog)',
                },
                {
                  id: 'http_epos',
                  title: 'LAN / ePOS URL',
                  desc: 'Epson ePOS XML or local HTTP relay',
                },
                {
                  id: 'browser_slip',
                  title: 'Browser 80mm',
                  desc: 'Standard OS print queue (kiosk --kiosk-printing)',
                },
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updatePrinterSettings({ mode: opt.id as KitchenPrinterMode })}
                  className={`p-3 rounded-xl border-2 text-start transition-colors cursor-pointer min-h-11 ${
                    printerSettings.mode === opt.id
                      ? 'border-[#6236FF] bg-[#EFEAFF]/60 text-[#17132E] dark:bg-[#312959] dark:text-white'
                      : 'border-border bg-card hover:bg-muted/50'
                  }`}
                >
                  <strong className="block text-xs">{opt.title}</strong>
                  <span className="block text-[11px] text-muted-foreground mt-0.5">{opt.desc}</span>
                </button>
              ))}
            </div>

            {printerSettings.mode === 'web_serial' && (
              <div className="rounded-xl border bg-muted/40 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-xs block">USB Thermal Port Status</strong>
                    <span className="text-xs text-muted-foreground" role="status">
                      {!isWebSerialSupported()
                        ? 'Requires Chrome or Edge desktop / Android OTG'
                        : serialReady
                          ? 'Connected — ESC/POS binary ready'
                          : 'Not paired yet in this tab'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {serialReady ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 cursor-pointer"
                        onClick={async () => {
                          await disconnectWebSerialPrinter();
                          setSerialReady(false);
                        }}
                      >
                        Disconnect
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={!isWebSerialSupported()}
                        className="min-h-11 bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer gap-1.5"
                        onClick={async () => {
                          try {
                            await connectWebSerialPrinter(printerSettings.baudRate);
                            setSerialReady(true);
                            toast({ title: 'USB ESC/POS thermal printer paired' });
                          } catch (err: any) {
                            toast({
                              title: 'Could not pair USB printer',
                              description: err.message,
                              variant: 'destructive',
                            });
                          }
                        }}
                      >
                        <Usb className="w-4 h-4" />
                        <span>Pair USB Printer</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {printerSettings.mode === 'http_epos' && (
              <div className="space-y-1.5">
                <Label className="text-xs">LAN Printer / Local Print Bridge URL</Label>
                <Input
                  value={printerSettings.printerUrl}
                  onChange={e => updatePrinterSettings({ printerUrl: e.target.value })}
                  placeholder="http://127.0.0.1:9191/print"
                  className="min-h-11 font-mono text-xs"
                />
                <p className="text-[11px] text-muted-foreground">
                  Run <code className="font-mono">node scripts/dingzi-print-bridge.mjs --printer 192.168.1.50:9100</code> on a counter PC and point here to <code className="font-mono">http://127.0.0.1:9191/print</code> for silent ESC/POS printing over HTTPS with zero Mixed Content blocks.
                </p>
              </div>
            )}

            {(() => {
              const warning = detectPrinterBridgeWarning(printerSettings.mode, printerSettings.printerUrl);
              return warning ? (
                <div
                  role="status"
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 leading-relaxed"
                >
                  {warning}
                </div>
              ) : null;
            })()}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 cursor-pointer gap-1.5"
                onClick={async () => {
                  try {
                    const res = await printKitchenChit(
                      {
                        venueName: cafe?.name || 'dingzi Venue',
                        ticketCode: 'TEST-01',
                        orderNumber: 'POS-TEST-01',
                        channel: 'counter_pickup',
                        customerName: 'Station Printer Check',
                        notes: 'Thermal alignment & partial cut verification',
                        lines: [
                          {
                            menuItemId: 'test',
                            name: 'Spanish Latte (Iced)',
                            quantity: 2,
                            modifiers: [{ id: 'oat', label: 'Oat Milk', price: '3.00' }],
                            unitTotal: '27.00',
                            lineTotal: '54.00',
                          },
                        ],
                      },
                      printerSettings,
                    );
                    toast({
                      title: 'Test chit dispatched',
                      description: `Sent via ${res.transport.replace('_', ' ')}.`,
                    });
                  } catch (err: any) {
                    toast({ title: 'Test print failed', description: err.message, variant: 'destructive' });
                  }
                }}
              >
                <Printer className="w-4 h-4" />
                <span>Print Test Chit</span>
              </Button>

              {cafe && canSaveBranchSettings ? (
                <Button
                  type="button"
                  className="min-h-11 bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer"
                  onClick={async () => {
                    try {
                      const nextVenueConfig = {
                        ...(cafe.venueConfig || {}),
                        kitchenAutoPrintEnabled: printerSettings.autoPrint,
                        kitchenPrinterMode: printerSettings.mode,
                        kitchenPrinterUrl: printerSettings.printerUrl.trim(),
                      };
                      const res = await apiRequest('POST', '/api/restaurant', {
                        name: cafe.name,
                        venueConfig: nextVenueConfig,
                      });
                      const updated = await res.json();
                      updateManagerMenu(d => ({ ...d, restaurant: updated }));
                      setPrinterModalOpen(false);
                      toast({ title: 'Branch default printer settings saved' });
                    } catch (err: any) {
                      toast({
                        title: 'Could not save branch default',
                        description: err?.message || 'Settings remain saved locally on this tablet.',
                        variant: 'destructive',
                      });
                    }
                  }}
                >
                  Save Branch Default &amp; Close
                </Button>
              ) : (
                <Button
                  type="button"
                  className="min-h-11 bg-[#6236FF] hover:bg-[#4B1FE0] text-white cursor-pointer"
                  onClick={() => {
                    setPrinterModalOpen(false);
                    toast({ title: 'Tablet printer settings saved locally' });
                  }}
                >
                  Done (This Tablet)
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
