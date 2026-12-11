// Zero-dependency Web Audio API synthesizer + Vibration + Notification helper
// Engineered for smartphone micro-speakers (1.2 kHz - 3.1 kHz acoustic peak) across iOS Safari, Android Chrome, Samsung, Xiaomi, and Huawei.

let sharedAudioCtx: AudioContext | null = null;
let bgKeepAliveOsc: OscillatorNode | null = null;
let bgKeepAliveGain: GainNode | null = null;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
    sharedAudioCtx.addEventListener?.('statechange', () => {
      // iOS WebKit sets state to 'interrupted' after Siri/phone calls; resume automatically when available
      if (sharedAudioCtx && (sharedAudioCtx.state === 'suspended' || (sharedAudioCtx.state as string) === 'interrupted')) {
        void sharedAudioCtx.resume().catch(() => {});
      }
    });
  }
  const st = sharedAudioCtx.state as string;
  if (st === 'suspended' || st === 'interrupted') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Keeps a continuous sub-audible 22 Hz oscillator connected inside AudioContext
 * so iOS Safari and Android Chrome keep the WebAudio render thread warm while locked.
 */
export function startBackgroundAudioKeepAliveOsc(): boolean {
  const ctx = ensureAudioContext();
  if (!ctx) return false;
  try {
    if (!bgKeepAliveOsc) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 22;
      gain.gain.value = 0.0003;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      bgKeepAliveOsc = osc;
      bgKeepAliveGain = gain;
    }
    return true;
  } catch {
    return false;
  }
}

export function stopBackgroundAudioKeepAliveOsc() {
  try {
    bgKeepAliveOsc?.stop();
    bgKeepAliveOsc?.disconnect();
    bgKeepAliveGain?.disconnect();
  } catch {}
  bgKeepAliveOsc = null;
  bgKeepAliveGain = null;
}

/**
 * Synchronously creates/resumes AudioContext and schedules an inaudible 15ms unlock pulse
 * within the exact synchronous user-gesture call stack.
 */
export function primeAudioContextSync(): AudioContext | null {
  const ctx = ensureAudioContext();
  if (ctx) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.0005;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.015);
    } catch {}
  }
  return ctx;
}

export async function unlockGuestAlerts(): Promise<{
  audioUnlocked: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  wakeLockActive: boolean;
}> {
  const ctx = primeAudioContextSync();

  let notificationPermission: NotificationPermission | 'unsupported' = 'unsupported';
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'default') {
      try {
        notificationPermission = await Notification.requestPermission();
      } catch {
        notificationPermission = Notification.permission;
      }
    } else {
      notificationPermission = Notification.permission;
    }
  }

  let wakeLockActive = false;
  if ('wakeLock' in navigator && navigator.wakeLock) {
    try {
      await navigator.wakeLock.request('screen');
      wakeLockActive = true;
    } catch {
      wakeLockActive = false;
    }
  }

  return {
    audioUnlocked: Boolean(ctx),
    notificationPermission,
    wakeLockActive,
  };
}

export function playPagerReadyAlert(
  title = 'Ding! Your food is ready.',
  body = 'Please head to the pickup counter.',
  emitBrowserNotification = true,
) {
  const ctx = ensureAudioContext();
  if (ctx) {
    try {
      // Official dingzi Sonic Signature tuned for phone micro-speakers:
      // Rising marimba-bell (G5 -> D6 -> G6 -> D7 bell shimmer) with rich 2x/3x upper harmonics
      const phrase: Array<{ freq: number; offsetSec: number; durationSec: number }> = [
        { freq: 783.99, offsetSec: 0, durationSec: 0.14 },
        { freq: 1174.66, offsetSec: 0.13, durationSec: 0.18 },
        { freq: 1567.98, offsetSec: 0.27, durationSec: 0.28 },
        { freq: 2349.32, offsetSec: 0.42, durationSec: 0.34 },
      ];
      phrase.forEach(({ freq, offsetSec, durationSec }) => {
        const start = ctx.currentTime + offsetSec;
        const fund = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const gain = ctx.createGain();
        const overtoneGain = ctx.createGain();

        fund.type = 'triangle';
        fund.frequency.setValueAtTime(freq, start);
        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(Math.min(4800, freq * 2), start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.55, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec + 0.14);

        overtoneGain.gain.setValueAtTime(0.0001, start);
        overtoneGain.gain.exponentialRampToValueAtTime(0.24, start + 0.008);
        overtoneGain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

        fund.connect(gain);
        overtone.connect(overtoneGain);
        gain.connect(ctx.destination);
        overtoneGain.connect(ctx.destination);

        fund.start(start);
        overtone.start(start);
        fund.stop(start + durationSec + 0.16);
        overtone.stop(start + durationSec + 0.02);
      });
    } catch {}
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([280, 100, 280, 100, 480]);
    } catch {}
  }

  if (
    emitBrowserNotification &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted' &&
    document.hidden
  ) {
    const uniqueTag = `dingzi-locked-pager-${Date.now().toString(36).slice(-4)}`;
    const notifOptions: NotificationOptions & { vibrate?: number[]; renotify?: boolean; timestamp?: number } = {
      body,
      icon: '/brand/dingzi-favicon-192.png',
      badge: '/brand/dingzi-favicon-192.png',
      tag: uniqueTag,
      timestamp: Date.now(),
      renotify: true,
      requireInteraction: true,
      silent: false,
      vibrate: [320, 110, 320, 110, 520, 150, 620],
    };
    // Android Chrome, Samsung Internet & iOS PWA require ServiceWorkerRegistration.showNotification()
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then(reg =>
          reg.showNotification(title, notifOptions).catch(() =>
            reg.showNotification(title, {
              body,
              icon: '/brand/dingzi-favicon-192.png',
              tag: uniqueTag,
              silent: false,
            }),
          ),
        )
        .catch(() => {
          try {
            new Notification(title, notifOptions);
          } catch {}
        });
    } else {
      try {
        new Notification(title, notifOptions);
      } catch {}
    }
  }
}

export function playStaffArrivalChime() {
  const ctx = ensureAudioContext();
  if (!ctx) return;
  try {
    [880, 1318.5, 1760].forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.1;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.28, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  } catch {}
}
