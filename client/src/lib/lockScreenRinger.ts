// Universal Cross-Phone Lock-Screen Audio Sprite + MediaSession + Haptic Alarm Engine.
// Built to ring loudly on Apple iPhone (Safari, Chrome iOS, Camera WebView, Home-Screen PWA)
// AND every Android phone (Chrome, Samsung Internet, Xiaomi, Huawei, Oppo, Vivo, Firefox) — EVEN WHEN LOCKED.
//
// Engineering invariants that make iOS + Android locked-screen ringing work reliably:
// 1. SINGLE-TRACK AUDIO SPRITE (22050 Hz PCM16 WAV, 14.0s):
//    - 0.0s .. 9.6s  : Quiet Keep-Alive Zone (22 Hz infrasonic carrier @ -50 dBFS — physically inaudible on
//                      phone micro-speakers which roll off below 150 Hz, yet above iOS CoreAudio silence gates
//                      so AVAudioSessionCategoryPlayback stays active when locked and IGNORES iPhone Silent Switch!).
//    - 10.0s .. 13.8s: High-Projection Phone-Speaker Alarm Zone (acoustic energy peaked at 1.1 kHz - 3.2 kHz
//                      with soft-clipped loudness -0.4 dBFS so it cuts through loud cafés and pockets).
// 2. ZERO `.src` SWAP OR NEW `.play()` REQUIRED WHILE LOCKED:
//    - Because `masterSpriteEl` is already playing inside the active OS media session, switching to loud alarm
//      while the iPhone/Android screen is locked only sets `masterSpriteEl.currentTime = ALARM_START_SEC`!
// 3. DOM-ATTACHED `<audio>` ELEMENT (`playsinline`, `webkit-playsinline`, `x-webkit-airplay="deny"`):
//    - iOS Safari and Android WebView give higher background playback priority to DOM-attached audio elements.
// 4. MULTI-LAYER FAILSAFES:
//    - Backup `alarmFallbackEl` + WebAudio API harmonic chime + Android Vibration cadence + ServiceWorker Notification.

import {
  playPagerReadyAlert,
  primeAudioContextSync,
  startBackgroundAudioKeepAliveOsc,
  stopBackgroundAudioKeepAliveOsc,
} from './pagerAudio';

const AUTO_SILENCE_MS = 90_000;
const SPRITE_SAMPLE_RATE = 22050;
const SPRITE_DURATION_SEC = 14.0;
const KEEPALIVE_LOOP_END_SEC = 9.0;
const ALARM_START_SEC = 10.0;
const ALARM_END_SEC = 13.7;

let masterSpriteWavUrl: string | null = null;
let backupAlarmWavUrl: string | null = null;
let masterSpriteEl: HTMLAudioElement | null = null;
let backupAlarmEl: HTMLAudioElement | null = null;

let isAudioKeepAliveArmed = false;
let isAudioInterrupted = false;
let isRingingNow = false;
let lastRingStartedAt = 0;
let lastRingTicketCode = '';

let spriteLoopTimer: number | null = null;
let vibrateInterval: number | null = null;
let synthFallbackInterval: number | null = null;
let autoSilenceTimer: number | null = null;
let wakeLockSentinel: any = null;
let activeMeta: { cafeName: string; ticketCode: string } | null = null;
let activeAckHandler: (() => void) | null = null;

const ringingListeners = new Set<(ringing: boolean) => void>();
const armedListeners = new Set<(armed: boolean) => void>();
const interruptedListeners = new Set<(interrupted: boolean) => void>();

function notifyRingingListeners() {
  ringingListeners.forEach(fn => fn(isRingingNow));
}

function setArmedState(next: boolean) {
  if (isAudioKeepAliveArmed === next) return;
  isAudioKeepAliveArmed = next;
  armedListeners.forEach(fn => fn(isAudioKeepAliveArmed));
}

function setInterruptedState(next: boolean) {
  if (isAudioInterrupted === next) return;
  isAudioInterrupted = next;
  interruptedListeners.forEach(fn => fn(isAudioInterrupted));
}

export function subscribeRingingState(cb: (ringing: boolean) => void): () => void {
  ringingListeners.add(cb);
  cb(isRingingNow);
  return () => {
    ringingListeners.delete(cb);
  };
}

export function subscribeLockScreenArmedState(cb: (armed: boolean) => void): () => void {
  armedListeners.add(cb);
  cb(isAudioKeepAliveArmed);
  return () => {
    armedListeners.delete(cb);
  };
}

export function subscribeAudioInterruptedState(cb: (interrupted: boolean) => void): () => void {
  interruptedListeners.add(cb);
  cb(isAudioInterrupted);
  return () => {
    interruptedListeners.delete(cb);
  };
}

export function isLockScreenAudioArmed(): boolean {
  return isAudioKeepAliveArmed;
}

export function setLockScreenAckHandler(handler: (() => void) | null) {
  activeAckHandler = handler;
}

function encodePcm16MonoWav(samples: Int16Array, sampleRate: number): string {
  const byteLength = 44 + samples.length * 2;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, byteLength - 8, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

function writeHighProjectionAlarmPhrase(
  samples: Int16Array,
  sampleRate: number,
  offsetSec: number,
  maxDurationSec: number,
) {
  // High-projection 4-note rising bell chime + bright pager chirp (peaked in 1.1 kHz - 3.1 kHz phone speaker sweet spot)
  const notes = [
    { freq: 783.99, start: 0.0, dur: 0.16 }, // G5
    { freq: 1174.66, start: 0.13, dur: 0.18 }, // D6
    { freq: 1567.98, start: 0.27, dur: 0.28 }, // G6
    { freq: 2349.32, start: 0.41, dur: 0.36 }, // D7 crystal shimmer
    // Second urgent double-chime phrase inside the 3.7s loop
    { freq: 1174.66, start: 1.25, dur: 0.14 },
    { freq: 1567.98, start: 1.38, dur: 0.16 },
    { freq: 2349.32, start: 1.52, dur: 0.28 },
    { freq: 1567.98, start: 2.35, dur: 0.16 },
    { freq: 2349.32, start: 2.50, dur: 0.38 },
  ];

  const baseIdx = Math.floor(offsetSec * sampleRate);
  const limitIdx = Math.min(samples.length, Math.floor((offsetSec + maxDurationSec) * sampleRate));

  for (const n of notes) {
    const startIdx = baseIdx + Math.floor(n.start * sampleRate);
    const len = Math.floor(n.dur * sampleRate);
    for (let j = 0; j < len && startIdx + j < limitIdx; j++) {
      const t = j / sampleRate;
      const attack = Math.min(1, j / (0.005 * sampleRate));
      const decay = Math.exp(-2.8 * (t / n.dur));
      const env = attack * decay;
      // Blend fundamental + 2nd + 3rd harmonic for clear projection even on tiny phone speakers or inside a pocket
      const f2 = Math.min(sampleRate * 0.42, n.freq * 2);
      const f3 = Math.min(sampleRate * 0.44, n.freq * 3);
      const wave =
        0.58 * Math.sin(2 * Math.PI * n.freq * t) +
        0.28 * Math.sin(2 * Math.PI * f2 * t) +
        0.14 * Math.sin(2 * Math.PI * f3 * t);
      const current = samples[startIdx + j] / 32767;
      // Soft-clip saturation for maximum perceived loudness without harsh distortion
      const mixed = Math.tanh((current + wave * env * 1.15) * 1.18);
      samples[startIdx + j] = Math.round(Math.max(-0.98, Math.min(0.98, mixed)) * 32767);
    }
  }
}

function getMasterSpriteWavUrl(): string {
  if (masterSpriteWavUrl) return masterSpriteWavUrl;
  const totalSamples = Math.floor(SPRITE_SAMPLE_RATE * SPRITE_DURATION_SEC);
  const samples = new Int16Array(totalSamples);

  // Zone A (0.0s .. 9.8s): 22 Hz infrasonic carrier @ amplitude 98 (~ -50 dBFS)
  // Below phone speaker physical response (~150 Hz) -> completely inaudible, yet keeps iOS AVAudioSession & Android AudioTrack alive!
  const keepAliveEndIdx = Math.floor(9.8 * SPRITE_SAMPLE_RATE);
  const omega = (2 * Math.PI * 22) / SPRITE_SAMPLE_RATE;
  for (let i = 0; i < keepAliveEndIdx; i++) {
    samples[i] = Math.round(98 * Math.sin(omega * i));
  }

  // Zone B (10.0s .. 13.8s): High-projection dingzi phone-speaker alarm phrase
  writeHighProjectionAlarmPhrase(samples, SPRITE_SAMPLE_RATE, ALARM_START_SEC, 3.8);

  masterSpriteWavUrl = encodePcm16MonoWav(samples, SPRITE_SAMPLE_RATE);
  return masterSpriteWavUrl;
}

function getBackupAlarmWavUrl(): string {
  if (backupAlarmWavUrl) return backupAlarmWavUrl;
  const totalSamples = Math.floor(SPRITE_SAMPLE_RATE * 3.8);
  const samples = new Int16Array(totalSamples);
  writeHighProjectionAlarmPhrase(samples, SPRITE_SAMPLE_RATE, 0, 3.8);
  backupAlarmWavUrl = encodePcm16MonoWav(samples, SPRITE_SAMPLE_RATE);
  return backupAlarmWavUrl;
}

function mountHiddenAudioElement(id: string, src: string, loop: boolean): HTMLAudioElement {
  const existing = document.getElementById(id) as HTMLAudioElement | null;
  if (existing) return existing;
  const el = document.createElement('audio');
  el.id = id;
  el.src = src;
  el.loop = loop;
  el.preload = 'auto';
  el.setAttribute('playsinline', 'true');
  el.setAttribute('webkit-playsinline', 'true');
  el.setAttribute('x-webkit-airplay', 'deny');
  el.style.position = 'fixed';
  el.style.width = '0px';
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.pointerEvents = 'none';
  document.body.appendChild(el);
  return el;
}

function syncSpriteWindow() {
  if (!masterSpriteEl || masterSpriteEl.paused) return;
  try {
    const t = masterSpriteEl.currentTime;
    if (isRingingNow) {
      if (t < ALARM_START_SEC - 0.15 || t >= ALARM_END_SEC) {
        masterSpriteEl.currentTime = ALARM_START_SEC;
      }
    } else if (isAudioKeepAliveArmed) {
      if (t >= KEEPALIVE_LOOP_END_SEC) {
        masterSpriteEl.currentTime = 0.08;
      }
    }
  } catch {}
}

function ensureSpriteLoopTimer() {
  if (spriteLoopTimer !== null) return;
  spriteLoopTimer = window.setInterval(syncSpriteWindow, 220);
}

function ensureMasterSpriteElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (!masterSpriteEl) {
    masterSpriteEl = mountHiddenAudioElement('dingzi-lockscreen-sprite-audio', getMasterSpriteWavUrl(), true);
    masterSpriteEl.addEventListener('timeupdate', syncSpriteWindow);
    masterSpriteEl.addEventListener('ended', () => {
      if (!masterSpriteEl) return;
      try {
        masterSpriteEl.currentTime = isRingingNow ? ALARM_START_SEC : 0.08;
        void masterSpriteEl.play().catch(() => {});
      } catch {}
    });
    masterSpriteEl.addEventListener('play', () => {
      setInterruptedState(false);
    });
    masterSpriteEl.addEventListener('pause', () => {
      // Detect OS interruption (phone call, Siri, external audio app) while pager is armed
      if (isAudioKeepAliveArmed || isRingingNow) {
        setInterruptedState(true);
      }
    });
    ensureSpriteLoopTimer();
  }
  return masterSpriteEl;
}

function ensureBackupAlarmElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (!backupAlarmEl) {
    backupAlarmEl = mountHiddenAudioElement('dingzi-lockscreen-backup-alarm', getBackupAlarmWavUrl(), true);
  }
  return backupAlarmEl;
}

function handleMediaSessionAck() {
  stopContinuousRinger(activeMeta || undefined);
  if (activeAckHandler) {
    try {
      activeAckHandler();
    } catch {}
  }
}

function updateMediaSession(title: string, artist: string, playbackState: 'playing' | 'paused' = 'playing') {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist,
      album: 'dingzi Live Pager',
      artwork: [
        { src: '/brand/dingzi-favicon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/brand/dingzi-app-icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
    navigator.mediaSession.playbackState = playbackState;
    navigator.mediaSession.setActionHandler('pause', () => handleMediaSessionAck());
    navigator.mediaSession.setActionHandler('stop', () => handleMediaSessionAck());
    navigator.mediaSession.setActionHandler('play', () => {
      // Allow tapping Play on lock screen to re-arm audio if OS interrupted it
      if (masterSpriteEl && masterSpriteEl.paused) {
        void masterSpriteEl.play().catch(() => {});
      }
    });
  } catch {}
}

async function acquireWakeLock() {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock) return;
  try {
    if (!wakeLockSentinel || wakeLockSentinel.released) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
    }
  } catch {}
}

/**
 * Synchronously starts AudioContext + DOM-attached Single-Track Audio Sprite inside the user's exact gesture tick.
 * Call BEFORE awaiting Notification.requestPermission() or network fetches so iOS Safari never drops user activation.
 */
export function preArmAudioOnUserGesture(meta?: { cafeName: string; ticketCode: string }): Promise<boolean> {
  if (meta) activeMeta = meta;
  primeAudioContextSync();
  startBackgroundAudioKeepAliveOsc();

  const sprite = ensureMasterSpriteElement();
  ensureBackupAlarmElement();

  if (!sprite) return Promise.resolve(false);
  sprite.muted = false;
  sprite.volume = 1.0;

  if (!isRingingNow && sprite.currentTime >= KEEPALIVE_LOOP_END_SEC) {
    try {
      sprite.currentTime = 0.08;
    } catch {}
  }

  const playPromise = sprite
    .play()
    .then(() => {
      setArmedState(true);
      setInterruptedState(false);
      return true;
    })
    .catch(() => false);

  if (meta && !isRingingNow) {
    updateMediaSession(`Pager ${meta.ticketCode} · Lock-Screen Armed`, `${meta.cafeName} — Ready to ring`);
  }
  void acquireWakeLock();
  return playPromise;
}

export async function armLockScreenAudioKeepAlive(meta: { cafeName: string; ticketCode: string }): Promise<boolean> {
  const ok = await preArmAudioOnUserGesture(meta);
  if (ok && !isRingingNow) {
    updateMediaSession(`Pager ${meta.ticketCode} · Lock-Screen Armed`, `${meta.cafeName} — Ready to ring`);
  }
  return ok;
}

/**
 * Plays a short 2.4s live volume check so the guest immediately confirms their phone speaker works
 * (and simultaneously arms the lock-screen audio sprite!).
 */
export async function playGuestTestChime(meta: { cafeName: string; ticketCode: string }): Promise<boolean> {
  const ok = await preArmAudioOnUserGesture(meta);
  playPagerReadyAlert(`${meta.cafeName} · ${meta.ticketCode}`, 'Speaker test chime — your phone is ready!', false);
  const sprite = ensureMasterSpriteElement();
  if (sprite && ok && !isRingingNow) {
    try {
      sprite.currentTime = ALARM_START_SEC;
      window.setTimeout(() => {
        if (!isRingingNow && sprite && !sprite.paused) {
          try {
            sprite.currentTime = 0.08;
          } catch {}
        }
      }, 2100);
    } catch {}
  }
  return ok;
}

export function startContinuousRinger(meta: {
  cafeName: string;
  ticketCode: string;
  subtitle?: string;
  forceRestart?: boolean;
}) {
  const now = Date.now();
  // Prevent audio stutter when WebSocket + Service Worker Push fire within milliseconds of each other
  if (
    isRingingNow &&
    !meta.forceRestart &&
    lastRingTicketCode === meta.ticketCode &&
    now - lastRingStartedAt < 2000
  ) {
    return;
  }

  activeMeta = { cafeName: meta.cafeName, ticketCode: meta.ticketCode };
  lastRingStartedAt = now;
  lastRingTicketCode = meta.ticketCode;
  isRingingNow = true;
  notifyRingingListeners();

  // LAYER 1 (PRIMARY LOCKED-IPHONE & ANDROID WORKHORSE):
  // Jump already-playing single-track sprite directly to 10.0s loud alarm zone (ZERO .src swap / ZERO new .play() needed!)
  const sprite = ensureMasterSpriteElement();
  let spriteRunning = false;
  if (sprite) {
    sprite.muted = false;
    sprite.volume = 1.0;
    try {
      sprite.currentTime = ALARM_START_SEC;
    } catch {}
    if (!sprite.paused) {
      spriteRunning = true;
      setArmedState(true);
      setInterruptedState(false);
    } else {
      void sprite
        .play()
        .then(() => {
          setArmedState(true);
          setInterruptedState(false);
        })
        .catch(() => {
          // LAYER 2: Backup standalone alarm element if sprite was never armed or got suspended
          const backup = ensureBackupAlarmElement();
          if (backup && isRingingNow) {
            backup.muted = false;
            backup.volume = 1.0;
            try {
              backup.currentTime = 0;
            } catch {}
            void backup.play().catch(() => {});
          }
        });
    }
  }

  // If sprite wasn't actively playing yet, also trigger backup alarm element right away for zero-latency ring
  if (!spriteRunning) {
    const backup = ensureBackupAlarmElement();
    if (backup) {
      backup.muted = false;
      backup.volume = 1.0;
      try {
        backup.currentTime = 0;
      } catch {}
      void backup.play().catch(() => {});
    }
  }

  // LAYER 3 + LAYER 5: WebAudio harmonic bell synthesizer + ServiceWorker Notification (when hidden/locked)
  playPagerReadyAlert(
    `${meta.cafeName} · ${meta.ticketCode} READY!`,
    meta.subtitle || 'Please head to the pickup counter.',
    true,
  );

  // Native Capacitor LocalNotifications when running inside native iOS/Android shell
  const capPlugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, any> } }).Capacitor?.Plugins;
  if (capPlugins?.LocalNotifications) {
    void capPlugins.LocalNotifications.schedule({
      notifications: [
        {
          id: Math.floor(Date.now() % 100000),
          title: `${meta.cafeName} · ${meta.ticketCode} Ready!`,
          body: meta.subtitle || 'Head to the pickup counter now.',
          channelId: 'pager_critical_alarm',
          extra: { ticketCode: meta.ticketCode },
        },
      ],
    }).catch(() => {});
  }

  // LAYER 4: Continuous Android Vibration Cadence
  if (vibrateInterval) window.clearInterval(vibrateInterval);
  vibrateInterval = window.setInterval(() => {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([280, 100, 280, 100, 480]);
      } catch {}
    }
  }, 2100);

  // Continuous WebAudio backup loop (in case speaker HTMLAudio was interrupted on desktop/Android)
  if (synthFallbackInterval) window.clearInterval(synthFallbackInterval);
  synthFallbackInterval = window.setInterval(() => {
    if (!isRingingNow) return;
    // Only synthesize WebAudio if the HTMLAudio sprite is paused (avoids double-echo overlap)
    if (!masterSpriteEl || masterSpriteEl.paused) {
      playPagerReadyAlert(`${meta.cafeName} · ${meta.ticketCode}`, meta.subtitle || 'Order ready!', false);
    }
  }, 2500);

  if (autoSilenceTimer) window.clearTimeout(autoSilenceTimer);
  autoSilenceTimer = window.setTimeout(() => {
    stopContinuousRinger(activeMeta || undefined);
  }, AUTO_SILENCE_MS);

  updateMediaSession(
    `READY! Show Code ${meta.ticketCode}`,
    `${meta.cafeName} — Tap Pause to Silence`,
    'playing',
  );
}

export function stopContinuousRinger(keepMonitoringMeta?: { cafeName: string; ticketCode: string }) {
  isRingingNow = false;
  notifyRingingListeners();

  if (vibrateInterval) {
    window.clearInterval(vibrateInterval);
    vibrateInterval = null;
  }
  if (synthFallbackInterval) {
    window.clearInterval(synthFallbackInterval);
    synthFallbackInterval = null;
  }
  if (autoSilenceTimer) {
    window.clearTimeout(autoSilenceTimer);
    autoSilenceTimer = null;
  }
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(0);
    } catch {}
  }

  if (backupAlarmEl) {
    backupAlarmEl.pause();
    try {
      backupAlarmEl.currentTime = 0;
    } catch {}
  }

  if (keepMonitoringMeta) {
    activeMeta = keepMonitoringMeta;
    const sprite = ensureMasterSpriteElement();
    if (sprite) {
      try {
        sprite.currentTime = 0.08;
      } catch {}
      if (sprite.paused && isAudioKeepAliveArmed) {
        void sprite
          .play()
          .then(() => {
            setArmedState(true);
            setInterruptedState(false);
          })
          .catch(() => {});
      }
    }
    updateMediaSession(`Pager ${keepMonitoringMeta.ticketCode} · On My Way`, keepMonitoringMeta.cafeName, 'playing');
  } else {
    stopBackgroundAudioKeepAliveOsc();
    setArmedState(false);
    setInterruptedState(false);
    if (masterSpriteEl) {
      masterSpriteEl.pause();
      try {
        masterSpriteEl.currentTime = 0;
      } catch {}
    }
  }
}

// Listen for Service Worker push messages + Wake Lock / Sprite recovery on foregrounding
if (typeof window !== 'undefined') {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', event => {
      const msg = event.data;
      if (msg?.type === 'PUSH_ALARM_RECEIVED') {
        startContinuousRinger({
          cafeName: msg.payload?.title || 'Pager Alert',
          ticketCode: msg.payload?.ticketCode || 'READY',
          subtitle: msg.payload?.body,
          forceRestart: Boolean(msg.forceRestart),
        });
      } else if (msg?.type === 'PUSH_ALARM_ACKNOWLEDGED') {
        stopContinuousRinger(activeMeta || undefined);
        if (activeAckHandler) {
          try {
            activeAckHandler();
          } catch {}
        }
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (isAudioKeepAliveArmed) {
        void acquireWakeLock();
        if (masterSpriteEl && masterSpriteEl.paused) {
          void masterSpriteEl
            .play()
            .then(() => setInterruptedState(false))
            .catch(() => {});
        }
      }
      if (isRingingNow && masterSpriteEl) {
        try {
          if (masterSpriteEl.currentTime < ALARM_START_SEC) {
            masterSpriteEl.currentTime = ALARM_START_SEC;
          }
        } catch {}
        if (masterSpriteEl.paused) {
          void masterSpriteEl.play().catch(() => {});
        }
      }
    }
  });
}

export { wakeLockSentinel };
