import { useEffect, useState } from 'react';
import { useRoute, Link } from 'wouter';
import { useQuery, useMutation } from '@tanstack/react-query';
import { BellOff, BellRing, Check, Users, UtensilsCrossed, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { cafeThemeStyle } from '@/lib/cafeTheme';
import { localizedEntityText, MenuLanguageProvider, MenuLanguageSwitch, useMenuLanguage } from '@/lib/menuLanguage';
import { resolveVenueConfig } from '@shared/venueConfig';
import {
  armLockScreenAudioKeepAlive,
  preArmAudioOnUserGesture,
  setLockScreenAckHandler,
  startContinuousRinger,
  stopContinuousRinger,
  subscribeAudioInterruptedState,
  subscribeLockScreenArmedState,
  subscribeRingingState,
} from '@/lib/lockScreenRinger';
import { PhoneRingerReadinessCard } from '@/components/mobile/PhoneRingerReadinessCard';
import {
  autoSyncLockScreenPushIfPermitted,
  isScopePushPreviouslyArmed,
  reportGuestAudioKeepAliveArmed,
  subscribeGuestLockScreenPush,
} from '@/lib/mobileBridge';
import { dismissGuestPass, saveGuestPass } from '@/lib/guestSession';
import { PwaInstallBanner } from '@/components/mobile/PwaInstallBanner';
import { DingziMark } from '@/components/staff-brand';
import { smartPollInterval, useRealtimeStream } from '@/lib/useRealtimeStream';

export default function GuestWaitlistPage() {
  return (
    <MenuLanguageProvider>
      <GuestWaitlistContent />
    </MenuLanguageProvider>
  );
}

function GuestWaitlistContent() {
  const [, params] = useRoute('/waitlist/:token');
  const token = params?.token || '';
  const { language, dir, t, label } = useMenuLanguage();
  const [audioArmed, setAudioArmed] = useState(false);
  const [audioInterrupted, setAudioInterrupted] = useState(false);
  const [claimedOnce, setClaimedOnce] = useState(false);
  const [pushNote, setPushNote] = useState('');
  const [pushArmedLocal, setPushArmedLocal] = useState(() =>
    token ? isScopePushPreviouslyArmed(`waitlist:${token}`) : false,
  );
  const [isRinging, setIsRinging] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [seenKey, setSeenKey] = useState('');

  useEffect(() => subscribeRingingState(setIsRinging), []);
  useEffect(() => subscribeLockScreenArmedState(setAudioArmed), []);
  useEffect(() => subscribeAudioInterruptedState(setAudioInterrupted), []);

  const [streamStopped, setStreamStopped] = useState(false);
  const { connected: streamConnected } = useRealtimeStream(
    token && !streamStopped ? `/api/public/stream/waitlist/${token}` : null,
    ev => {
      void queryClient.invalidateQueries({ queryKey: ['/api/public/waitlist-ticket', token] });
      if (ev.type === 'waitlist.buzzed' || ev.data?.entry?.status === 'ready') {
        startContinuousRinger({
          cafeName: restaurant?.name || 'Host Stand',
          ticketCode: entry?.ticketCode || 'TABLE',
          subtitle: readyBannerText,
        });
      }
    },
  );

  const query = useQuery<any>({
    enabled: Boolean(token),
    queryKey: ['/api/public/waitlist-ticket', token],
    queryFn: async () => {
      const shouldClaim = !claimedOnce;
      const claimQuery = shouldClaim ? '?claim=1' : '';
      const res = await fetch(`/api/public/waitlist-ticket/${token}${claimQuery}`);
      if (!res.ok) throw new Error('Waitlist entry not found');
      if (shouldClaim) setClaimedOnce(true);
      return res.json();
    },
    refetchInterval: q => {
      const st = q.state.data?.entry?.status;
      if (st && ['seated', 'released', 'expired', 'cancelled'].includes(st)) return false;
      return smartPollInterval(streamConnected, 6_000, { connectedMs: 15_000 });
    },
    refetchIntervalInBackground: !streamStopped,
  });

  const data = query.data;
  const entry = data?.entry;
  const restaurant = data?.restaurant;
  const venueCfg = resolveVenueConfig(restaurant?.venueConfig);
  const readyBannerText = (
    language === 'ar' ? venueCfg.waitlistReadySubtitleAr : venueCfg.waitlistReadySubtitle
  ).replace('{mins}', String(venueCfg.waitlistHoldMins));

  const statusKey = `${entry?.status || ''}:${entry?.buzzCount || 0}`;
  useEffect(() => {
    if (!entry) return;
    if (!seenKey) {
      if (entry.status === 'ready' && entry.guestResponse !== 'on_my_way') {
        startContinuousRinger({
          cafeName: restaurant?.name || 'Host Stand',
          ticketCode: entry.ticketCode || 'TABLE',
          subtitle: readyBannerText,
        });
      }
      setSeenKey(statusKey);
      return;
    }
    if (seenKey !== statusKey) {
      if (entry.status === 'ready') {
        startContinuousRinger({
          cafeName: restaurant?.name || 'Host Stand',
          ticketCode: entry.ticketCode || 'TABLE',
          subtitle: readyBannerText,
          forceRestart: true,
        });
      } else if (['seated', 'released', 'expired'].includes(entry.status)) {
        stopContinuousRinger();
      }
    }
    setSeenKey(statusKey);
  }, [statusKey, seenKey, entry, restaurant?.name, readyBannerText]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void autoSyncLockScreenPushIfPermitted(`waitlist:${token}`).then(res => {
      if (active && res.ok) setPushArmedLocal(true);
    });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!token || !entry || !restaurant || audioArmed || !['waiting', 'ready'].includes(entry.status)) return;
    let armedLocally = false;
    const onTrustedGesture = () => {
      if (armedLocally) return;
      void armLockScreenAudioKeepAlive({ cafeName: restaurant.name, ticketCode: entry.ticketCode }).then(ok => {
        if (ok) {
          armedLocally = true;
          void reportGuestAudioKeepAliveArmed(`waitlist:${token}`);
          cleanup();
        }
      });
    };
    const cleanup = () => {
      window.removeEventListener('touchend', onTrustedGesture);
      window.removeEventListener('click', onTrustedGesture);
      window.removeEventListener('keydown', onTrustedGesture);
    };
    window.addEventListener('touchend', onTrustedGesture, { passive: true });
    window.addEventListener('click', onTrustedGesture, { passive: true });
    window.addEventListener('keydown', onTrustedGesture);
    return cleanup;
  }, [token, entry?.ticketCode, entry?.status, restaurant?.name, audioArmed]);

  useEffect(() => {
    if (!entry || !restaurant) return;
    if (['waiting', 'ready'].includes(entry.status)) {
      saveGuestPass({
        kind: 'waitlist',
        trackingToken: token,
        code: entry.ticketCode,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
      });
    } else {
      dismissGuestPass('waitlist', token);
    }
  }, [entry, restaurant, token]);

  useEffect(() => {
    if (!entry?.status) return;
    setStreamStopped(['seated', 'released', 'expired', 'cancelled'].includes(entry.status));
  }, [entry?.status]);

  const respondMutation = useMutation({
    mutationFn: async (action: 'on_my_way' | 'release_spot') => {
      stopContinuousRinger(
        action === 'on_my_way' && restaurant && entry
          ? { cafeName: restaurant.name, ticketCode: entry.ticketCode }
          : undefined,
      );
      const res = await apiRequest('POST', `/api/public/waitlist-ticket/${token}/respond`, { action });
      return res.json();
    },
    onSuccess: () => {
      setConfirmRelease(false);
      void queryClient.invalidateQueries({ queryKey: ['/api/public/waitlist-ticket', token] });
    },
  });

  useEffect(() => {
    if (!token) return;
    setLockScreenAckHandler(() => {
      respondMutation.mutate('on_my_way');
    });
    return () => setLockScreenAckHandler(null);
  }, [token]);

  if (query.isLoading) {
    return (
      <div dir={dir} lang={language} className="min-h-screen grid place-items-center bg-[#F6F5FC] text-[#17132E] p-6" role="status">
        {t('Loading waitlist pass…')}
      </div>
    );
  }
  if (!entry || !restaurant) {
    return (
      <div dir={dir} lang={language} className="min-h-screen grid place-items-center bg-[#F6F5FC] text-[#17132E] p-6">
        {t('Waitlist pass not found.')}
      </div>
    );
  }

  const isReady = entry.status === 'ready';
  const venueDisplayName = localizedEntityText(language, restaurant.name, restaurant.nameAr, label);
  const waitlistStatusLabel =
    entry.status === 'ready'
      ? t('Ready')
      : entry.status === 'waiting'
        ? t('Waiting')
        : entry.status === 'seated'
          ? t('Seated')
          : entry.status.replace(/_/g, ' ');

  return (
    <div
      dir={dir}
      lang={language}
      style={{
        ...cafeThemeStyle(restaurant.theme, restaurant.brandAccentHex),
        paddingTop: 'max(1rem, env(safe-area-inset-top, 0px))',
        paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom, 0px))',
      }}
      className="min-h-dvh bg-[#F6F5FC] text-[#17132E] px-4"
    >
      <div className="max-w-md mx-auto py-3 space-y-4">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <DingziMark size={38} />
            <div className="min-w-0">
              <h1 className="font-bold text-lg truncate leading-tight">{venueDisplayName}</h1>
              <p className="text-xs text-[#57507A] font-medium">
                <span className="lowercase font-display font-extrabold text-[#6236FF]" dir="ltr" lang="en">
                  dingzi
                </span>{' '}
                · {t('Walk-In Waitlist')}
              </p>
            </div>
          </div>
          <MenuLanguageSwitch />
        </header>

        {isRinging && (
          <div
            role="alert"
            className="rounded-3xl bg-[#C8FF42] text-[#17132E] border-2 border-[#17132E] p-5 shadow-xl space-y-3"
          >
            <div className="flex items-center gap-2.5">
              <BellRing className="w-6 h-6 motion-safe:animate-pulse text-[#17132E]" aria-hidden="true" />
              <strong className="text-base font-extrabold">
                {t('Table Ready!')} (<span dir="ltr">{entry.ticketCode}</span>)
              </strong>
            </div>
            <Button
              type="button"
              onClick={() => respondMutation.mutate('on_my_way')}
              className="w-full min-h-12 rounded-2xl font-bold bg-[#17132E] text-white hover:bg-[#241E42] cursor-pointer gap-2"
            >
              <BellOff className="w-4 h-4" aria-hidden="true" />
              <span>{t('Stop Ringing · On My Way')}</span>
            </Button>
          </div>
        )}

        <section
          className={`rounded-3xl border-2 p-6 text-center space-y-3.5 shadow-lg ${
            isReady ? 'border-[#C8FF42] bg-[#17132E] text-white' : 'border-[#E5E2F2] bg-white'
          }`}
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
              isReady ? 'bg-[#C8FF42] text-[#17132E]' : 'bg-[#EFEAFF] text-[#4B1FE0]'
            }`}
          >
            {isReady ? (
              <BellRing className="w-4 h-4 motion-safe:animate-pulse" aria-hidden="true" />
            ) : (
              <Users className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{waitlistStatusLabel}</span>
          </span>

          <div className={`text-6xl font-black font-mono ${isReady ? 'text-[#C8FF42]' : 'text-[#17132E]'}`} dir="ltr">
            {entry.ticketCode}
          </div>

          <p className={`text-sm font-semibold ${isReady ? 'text-white/85' : 'text-[#57507A]'}`}>
            {entry.guestName} · {t('Party of {count}', { count: entry.partySize })}
            {data.zone ? ` · ${language === 'ar' && data.zone.nameAr ? data.zone.nameAr : data.zone.name}` : ''}
          </p>

          {entry.status === 'waiting' && (
            <div className="space-y-2.5 pt-1">
              <p className="text-xs font-semibold text-[#57507A]">
                {t('Skip the crowd. Your table will ding you.')}
              </p>
              <div className="inline-flex items-center gap-2 rounded-2xl bg-[#F6F5FC] border border-[#E5E2F2] py-2 px-4 text-xs font-mono">
                <span className="font-sans text-[#57507A]">{t('Parties ahead of you')}:</span>
                <strong className="text-sm text-[#17132E]">
                  {data.partiesAhead === 0 ? t('Next in line') : data.partiesAhead}
                </strong>
              </div>
            </div>
          )}

          {isReady && (
            <div className="p-3.5 rounded-2xl bg-[#C8FF42] text-[#17132E] text-sm font-extrabold">
              {readyBannerText}
            </div>
          )}

          {entry.guestResponse === 'on_my_way' && (
            <p className={`text-xs font-semibold ${isReady ? 'text-[#C8FF42]' : 'text-[#4B1FE0]'}`}>
              {t('Host notified that you are on your way!')}
            </p>
          )}

          {(entry.status === 'waiting' || isReady) && (
            <div className="pt-3 border-t border-current/10 space-y-2.5">
              {isReady ? (
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    className="min-h-12 rounded-2xl cursor-pointer gap-1.5 font-extrabold bg-[#C8FF42] text-[#17132E] hover:bg-[#b8f22d]"
                    disabled={respondMutation.isPending || entry.guestResponse === 'on_my_way'}
                    onClick={() => respondMutation.mutate('on_my_way')}
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>{t('On My Way')}</span>
                  </Button>

                  {!confirmRelease ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-12 rounded-2xl cursor-pointer gap-1.5 border-white/20 bg-[#241E42] text-white hover:bg-[#312959]"
                      onClick={() => setConfirmRelease(true)}
                    >
                      <XCircle className="w-4 h-4 text-rose-300" aria-hidden="true" />
                      <span>{t('Release Spot')}</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="destructive"
                      className="min-h-12 rounded-2xl cursor-pointer text-xs"
                      disabled={respondMutation.isPending}
                      onClick={() => respondMutation.mutate('release_spot')}
                    >
                      {t('Confirm Release')}
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <PhoneRingerReadinessCard
                    cafeName={restaurant.name}
                    ticketCode={entry.ticketCode}
                    audioArmed={audioArmed}
                    audioInterrupted={audioInterrupted}
                    pushActive={pushArmedLocal || Boolean(entry.pushArmed)}
                    pushNote={pushNote}
                    isReadySurface={false}
                    language={language}
                    onEnableAlerts={async () => {
                      const audioPromise = preArmAudioOnUserGesture({
                        cafeName: restaurant.name,
                        ticketCode: entry.ticketCode,
                      });
                      const subRes = await subscribeGuestLockScreenPush(`waitlist:${token}`);
                      await audioPromise;
                      if (subRes.ok) setPushArmedLocal(true);
                      if (subRes.reason) setPushNote(subRes.reason);
                      void queryClient.invalidateQueries({ queryKey: ['/api/public/waitlist-ticket', token] });
                    }}
                  />

                  <div className="grid grid-cols-2 gap-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 rounded-xl cursor-pointer gap-1.5 font-semibold border-[#E5E2F2] bg-white text-[#17132E] hover:bg-[#EFEAFF]"
                      disabled={respondMutation.isPending || entry.guestResponse === 'on_my_way'}
                      onClick={() => respondMutation.mutate('on_my_way')}
                    >
                      <Check className="w-4 h-4 text-[#6236FF]" aria-hidden="true" />
                      <span>{t('On My Way')}</span>
                    </Button>

                    {!confirmRelease ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11 rounded-xl cursor-pointer gap-1.5 text-destructive hover:text-destructive bg-white border-[#E5E2F2]"
                        onClick={() => setConfirmRelease(true)}
                      >
                        <XCircle className="w-4 h-4" aria-hidden="true" />
                        <span>{t('Release Spot')}</span>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="destructive"
                        className="min-h-11 rounded-xl cursor-pointer text-xs"
                        disabled={respondMutation.isPending}
                        onClick={() => respondMutation.mutate('release_spot')}
                      >
                        {t('Confirm Release')}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        <Link href={`/menu/${restaurant.id}`}>
          <Button
            variant="outline"
            className="w-full min-h-12 rounded-2xl bg-white border-[#E5E2F2] text-[#17132E] hover:bg-[#EFEAFF] font-semibold cursor-pointer gap-2"
          >
            <UtensilsCrossed className="w-4 h-4 text-[#6236FF]" />
            <span>{t('Browse Menu While You Wait')}</span>
          </Button>
        </Link>

        <PwaInstallBanner compact />
      </div>
    </div>
  );
}
