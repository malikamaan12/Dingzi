import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { BellRing, Megaphone, Pin, Send, Trash2, Tv } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import type { TvLiveAnnouncement } from '@shared/menuShowcase';

export function useTvQuickCallMutation() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (payload: {
      ticketCode: string;
      customerName?: string | null;
      counterLabel?: string;
      durationSecs?: number;
    }) => {
      const res = await apiRequest('POST', '/api/hospitality/tv/broadcast', {
        kind: 'pager_call',
        ticketCode: payload.ticketCode,
        customerName: payload.customerName || undefined,
        counterLabel: payload.counterLabel || undefined,
        durationSecs: payload.durationSecs ?? 25,
      });
      return res.json() as Promise<{ ok: boolean; announcement: TvLiveAnnouncement }>;
    },
    onSuccess: data => {
      toast({
        title: `Called ${data.announcement.ticketCode || 'Order'} on TV screens`,
        description: `Live counter banner pushed to connected branch TV boards.`,
      });
    },
    onError: (e: Error) => {
      toast({ title: 'Could not push call to TV', description: e.message, variant: 'destructive' });
    },
  });
}

export function TvBroadcastComposerPanel({
  defaultCounterLabel = 'Pickup Counter',
  onBroadcastSuccess,
  onClearSuccess,
  compact = false,
}: {
  defaultCounterLabel?: string;
  onBroadcastSuccess?: (announcement: TvLiveAnnouncement) => void;
  onClearSuccess?: () => void;
  compact?: boolean;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<'pager_call' | 'custom_message'>('pager_call');
  const [ticketCode, setTicketCode] = useState('A-014');
  const [customerName, setCustomerName] = useState('');
  const [counterLabel, setCounterLabel] = useState(defaultCounterLabel);
  const [badge, setBadge] = useState('SPECIAL OFFER');
  const [message, setMessage] = useState('');
  const [messageAr, setMessageAr] = useState('');
  const [durationSecs, setDurationSecs] = useState<number>(30);
  const [pinOnScreen, setPinOnScreen] = useState(false);

  const pushMutation = useMutation({
    mutationFn: async () => {
      if (mode === 'pager_call') {
        if (!ticketCode.trim()) throw new Error('Enter an order or pager code (e.g. A-014)');
        const res = await apiRequest('POST', '/api/hospitality/tv/broadcast', {
          kind: 'pager_call',
          ticketCode: ticketCode.trim().toUpperCase(),
          customerName: customerName.trim() || undefined,
          counterLabel: counterLabel.trim() || defaultCounterLabel,
          durationSecs,
          pin: pinOnScreen,
        });
        return res.json() as Promise<{ ok: boolean; announcement: TvLiveAnnouncement }>;
      }
      if (!message.trim()) throw new Error('Enter a message to display on TV screens');
      const res = await apiRequest('POST', '/api/hospitality/tv/broadcast', {
        kind: 'custom_message',
        badge: badge.trim() || 'ANNOUNCEMENT',
        message: message.trim(),
        messageAr: messageAr.trim() || undefined,
        counterLabel: counterLabel.trim() || undefined,
        durationSecs,
        pin: pinOnScreen,
      });
      return res.json() as Promise<{ ok: boolean; announcement: TvLiveAnnouncement }>;
    },
    onSuccess: data => {
      onBroadcastSuccess?.(data.announcement);
      toast({
        title:
          data.announcement.kind === 'pager_call'
            ? `Called ${data.announcement.ticketCode} on TV`
            : 'Custom message pushed to TV screens',
        description: pinOnScreen
          ? 'Pinned on all branch TVs until cleared.'
          : `Displaying live on branch TVs for ${durationSecs} seconds.`,
      });
    },
    onError: (e: Error) => {
      toast({ title: 'TV broadcast failed', description: e.message, variant: 'destructive' });
    },
  });

  const clearMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('DELETE', '/api/hospitality/tv/broadcast');
      return res.json();
    },
    onSuccess: () => {
      onClearSuccess?.();
      toast({ title: 'Active TV banner cleared' });
    },
    onError: (e: Error) => {
      toast({ title: 'Could not clear TV banner', description: e.message, variant: 'destructive' });
    },
  });

  return (
    <div className={compact ? 'space-y-4' : 'space-y-4 rounded-2xl border bg-[#F6F5FC] dark:bg-muted/25 p-4 sm:p-5'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-background border w-full sm:w-auto">
          <button
            type="button"
            data-testid="button-tv-broadcast-mode-pager"
            onClick={() => setMode('pager_call')}
            className={`min-h-10 px-3.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              mode === 'pager_call'
                ? 'bg-[#6236FF] text-white'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>Counter / Pager Call</span>
          </button>
          <button
            type="button"
            data-testid="button-tv-broadcast-mode-custom"
            onClick={() => setMode('custom_message')}
            className={`min-h-10 px-3.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              mode === 'custom_message'
                ? 'bg-[#6236FF] text-white'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Megaphone className="w-3.5 h-3.5" />
            <span>Custom TV Message</span>
          </button>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={clearMutation.isPending}
          onClick={() => clearMutation.mutate()}
          data-testid="button-tv-broadcast-clear"
          className="min-h-10 rounded-xl cursor-pointer gap-1.5"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Active TV Banner</span>
        </Button>
      </div>

      {mode === 'pager_call' ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <Label htmlFor="tv-call-code" className="text-xs">
              Order / Pager Code *
            </Label>
            <Input
              id="tv-call-code"
              value={ticketCode}
              onChange={e => setTicketCode(e.target.value)}
              placeholder="e.g. A-014 or INV-204"
              data-testid="input-tv-call-code"
              className="h-11 mt-1 font-mono uppercase font-bold"
            />
          </div>
          <div>
            <Label htmlFor="tv-call-name" className="text-xs">
              Guest First Name (optional)
            </Label>
            <Input
              id="tv-call-name"
              value={customerName}
              onChange={e => setCustomerName(e.target.value)}
              placeholder="e.g. Sara"
              className="h-11 mt-1"
            />
          </div>
          <div>
            <Label htmlFor="tv-call-counter" className="text-xs">
              Pickup Counter Label
            </Label>
            <Input
              id="tv-call-counter"
              value={counterLabel}
              onChange={e => setCounterLabel(e.target.value)}
              placeholder="Pickup Counter / Barista Pass"
              className="h-11 mt-1"
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="tv-msg-badge" className="text-xs">
                Banner Label
              </Label>
              <Input
                id="tv-msg-badge"
                value={badge}
                onChange={e => setBadge(e.target.value)}
                placeholder="ANNOUNCEMENT / HAPPY HOUR / FRESH BATCH"
                maxLength={48}
                className="h-11 mt-1"
              />
            </div>
            <div>
              <Label htmlFor="tv-msg-sublabel" className="text-xs">
                Location / Sub-tag (optional)
              </Label>
              <Input
                id="tv-msg-sublabel"
                value={counterLabel}
                onChange={e => setCounterLabel(e.target.value)}
                placeholder="e.g. Espresso Bar · Counter 2"
                maxLength={48}
                className="h-11 mt-1"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="tv-msg-en" className="text-xs">
                Message (English) *
              </Label>
              <Input
                id="tv-msg-en"
                value={message}
                onChange={e => setMessage(e.target.value)}
                placeholder="e.g. Fresh croissants just out of the oven — 20% off until 4 PM"
                maxLength={240}
                data-testid="input-tv-custom-message"
                className="h-11 mt-1"
              />
            </div>
            <div>
              <Label htmlFor="tv-msg-ar" className="text-xs">
                Message (Arabic, optional)
              </Label>
              <Input
                id="tv-msg-ar"
                dir="rtl"
                value={messageAr}
                onChange={e => setMessageAr(e.target.value)}
                placeholder="مثال: كرواسون طازج من الفرن الآن"
                maxLength={240}
                className="h-11 mt-1"
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Display time:</span>
            {[15, 30, 60, 300].map(sec => (
              <button
                key={sec}
                type="button"
                disabled={pinOnScreen}
                onClick={() => setDurationSecs(sec)}
                className={`min-h-9 px-2.5 rounded-lg text-xs font-mono font-bold border cursor-pointer disabled:opacity-40 ${
                  !pinOnScreen && durationSecs === sec
                    ? 'bg-[#17132E] text-white border-[#17132E]'
                    : 'bg-background border-border hover:bg-muted'
                }`}
              >
                {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <Switch checked={pinOnScreen} onCheckedChange={setPinOnScreen} />
            <Pin className="w-3.5 h-3.5 text-[#6236FF]" />
            <span>Pin until cleared</span>
          </label>
        </div>

        <Button
          type="button"
          disabled={pushMutation.isPending}
          onClick={() => pushMutation.mutate()}
          data-testid="button-tv-broadcast-push"
          className="min-h-11 px-5 rounded-xl bg-[#6236FF] hover:bg-[#4B1FE0] text-white font-semibold cursor-pointer gap-2"
        >
          <Send className="w-4 h-4" />
          <span>
            {pushMutation.isPending
              ? 'Pushing to TVs…'
              : mode === 'pager_call'
                ? 'Call on TV Now'
                : 'Push Message to TVs'}
          </span>
        </Button>
      </div>
    </div>
  );
}

export function TvQuickBroadcastDialog({
  open,
  onOpenChange,
  defaultCounterLabel = 'Pickup Counter',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultCounterLabel?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl rounded-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Tv className="w-5 h-5 text-[#6236FF]" />
            <span>Push Live Callout or Message to TV Screens</span>
          </DialogTitle>
          <DialogDescription>
            Calls an order number or broadcasts a bilingual announcement instantly on every connected branch TV board.
          </DialogDescription>
        </DialogHeader>
        <TvBroadcastComposerPanel
          defaultCounterLabel={defaultCounterLabel}
          compact
          onBroadcastSuccess={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
