import { useMutation } from '@tanstack/react-query';
import { PauseCircle, PlayCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { updateManagerMenu } from '@/lib/managerMenu';
import { useToast } from '@/hooks/use-toast';
import { useStaffLanguage } from '@/lib/staffI18n';
import type { Restaurant } from '@shared/schema';
import { resolveVenueConfig } from '@shared/venueConfig';

const PAUSE_PRESET_MINUTES = [15, 30, 60] as const;

export function BusyPauseControl({
  cafe,
  darkSurface = false,
}: {
  cafe: Restaurant | null | undefined;
  darkSurface?: boolean;
}) {
  const { toast } = useToast();
  const { t } = useStaffLanguage();
  const cfg = resolveVenueConfig(cafe?.venueConfig);
  const pausedUntilMs = cfg.ordersPausedUntil ? Date.parse(cfg.ordersPausedUntil) : 0;
  const isTimedPaused = Number.isFinite(pausedUntilMs) && pausedUntilMs > Date.now();
  const isPaused = cfg.ordersPaused || isTimedPaused;
  const minsRemaining = isTimedPaused ? Math.max(1, Math.ceil((pausedUntilMs - Date.now()) / 60_000)) : null;

  const pauseMutation = useMutation({
    mutationFn: async (minutes: number | 'indefinite') => {
      const res = await apiRequest('POST', '/api/hospitality/ordering-pause', { minutes });
      return res.json();
    },
    onSuccess: (data, minutes) => {
      if (data?.restaurant) {
        updateManagerMenu(prev => ({ ...prev, restaurant: data.restaurant }));
      }
      void queryClient.invalidateQueries({ queryKey: ['/api/manager-menu'] });
      toast({
        title:
          minutes === 0
            ? t('Resume Orders')
            : minutes === 'indefinite'
              ? t('Orders Paused')
              : `${t('Orders Paused')} (${minutes}m)`,
      });
    },
    onError: (e: Error) => toast({ title: 'Could not update pause state', description: e.message, variant: 'destructive' }),
  });

  if (!cafe) return null;

  if (isPaused) {
    return (
      <Button
        type="button"
        size="sm"
        disabled={pauseMutation.isPending}
        onClick={() => pauseMutation.mutate(0)}
        data-testid="button-resume-orders"
        className="min-h-10 rounded-xl bg-amber-400 text-[#17132E] hover:bg-amber-300 font-bold cursor-pointer gap-1.5 text-xs"
      >
        <PlayCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>
          {t('Resume Orders')}
          {minsRemaining ? ` (${minsRemaining}m)` : ''}
        </span>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pauseMutation.isPending}
          data-testid="button-pause-orders-menu"
          className={`min-h-10 rounded-xl cursor-pointer gap-1.5 text-xs ${
            darkSurface ? 'border-white/15 bg-[#241E42] text-white hover:bg-[#312959]' : ''
          }`}
        >
          <PauseCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('Pause Orders')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="rounded-xl">
        {PAUSE_PRESET_MINUTES.map(mins => (
          <DropdownMenuItem
            key={mins}
            onClick={() => pauseMutation.mutate(mins)}
            className="min-h-10 cursor-pointer"
          >
            {t(`Pause ${mins} min`)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem
          onClick={() => pauseMutation.mutate('indefinite')}
          className="min-h-10 cursor-pointer text-destructive focus:text-destructive"
        >
          {t('Pause Until Resumed')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
