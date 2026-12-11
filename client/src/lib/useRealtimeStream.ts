import { useEffect, useRef, useState } from 'react';

export interface IncomingRealtimeEvent {
  type: string;
  branchId: string;
  at: string;
  data: any;
}

type EventListener = (event: IncomingRealtimeEvent) => void;
type StatusListener = (connected: boolean) => void;

interface SharedRealtimeChannel {
  url: string;
  listeners: Set<EventListener>;
  statusListeners: Set<StatusListener>;
  connected: boolean;
  hadConnectedOnce: boolean;
  es: EventSource | null;
  ws: WebSocket | null;
  wsEndpointPath: string | null;
  pingTimer: number | null;
  reconnectTimer: number | null;
  closeTimer: number | null;
  reconnectAttempt: number;
  disposed: boolean;
  cleanupDomListeners: (() => void) | null;
}

/**
 * Returns a gentle safety-sync polling interval when WebSocket/SSE is connected,
 * fast fallback polling when disconnected, or `false` once a ticket/session is terminal.
 */
export function smartPollInterval(
  connected: boolean,
  fallbackMs: number,
  options?: { connectedMs?: number | false; stopped?: boolean },
): number | false {
  if (options?.stopped) return false;
  if (connected) return options?.connectedMs !== undefined ? options.connectedMs : 60_000;
  return fallbackMs;
}

let cachedWorkersWsMode = false;
const channelRegistry = new Map<string, SharedRealtimeChannel>();

function setChannelConnected(ch: SharedRealtimeChannel, connected: boolean) {
  if (ch.connected === connected) return;
  ch.connected = connected;
  ch.statusListeners.forEach(fn => {
    try {
      fn(connected);
    } catch {}
  });
}

function broadcastToChannel(ch: SharedRealtimeChannel, event: IncomingRealtimeEvent) {
  ch.listeners.forEach(fn => {
    try {
      fn(event);
    } catch {}
  });
}

function destroyChannel(ch: SharedRealtimeChannel) {
  ch.disposed = true;
  if (ch.reconnectTimer !== null) {
    window.clearTimeout(ch.reconnectTimer);
    ch.reconnectTimer = null;
  }
  if (ch.pingTimer !== null) {
    window.clearInterval(ch.pingTimer);
    ch.pingTimer = null;
  }
  if (ch.closeTimer !== null) {
    window.clearTimeout(ch.closeTimer);
    ch.closeTimer = null;
  }
  ch.cleanupDomListeners?.();
  ch.cleanupDomListeners = null;
  ch.es?.close();
  ch.es = null;
  try {
    ch.ws?.close();
  } catch {}
  ch.ws = null;
  setChannelConnected(ch, false);
  if (channelRegistry.get(ch.url) === ch) {
    channelRegistry.delete(ch.url);
  }
}

function getOrCreateChannel(sseUrl: string): SharedRealtimeChannel {
  const existing = channelRegistry.get(sseUrl);
  if (existing && !existing.disposed) {
    if (existing.closeTimer !== null) {
      window.clearTimeout(existing.closeTimer);
      existing.closeTimer = null;
    }
    return existing;
  }

  const ch: SharedRealtimeChannel = {
    url: sseUrl,
    listeners: new Set(),
    statusListeners: new Set(),
    connected: false,
    hadConnectedOnce: false,
    es: null,
    ws: null,
    wsEndpointPath: null,
    pingTimer: null,
    reconnectTimer: null,
    closeTimer: null,
    reconnectAttempt: 0,
    disposed: false,
    cleanupDomListeners: null,
  };
  channelRegistry.set(sseUrl, ch);

  const clearReconnectTimer = () => {
    if (ch.reconnectTimer !== null) {
      window.clearTimeout(ch.reconnectTimer);
      ch.reconnectTimer = null;
    }
  };

  const scheduleWsReconnect = (immediate = false) => {
    if (ch.disposed || !ch.wsEndpointPath) return;
    clearReconnectTimer();
    const delay = immediate ? 50 : Math.min(8000, 1000 * Math.pow(1.6, ch.reconnectAttempt));
    ch.reconnectAttempt = Math.min(ch.reconnectAttempt + 1, 6);
    ch.reconnectTimer = window.setTimeout(() => {
      ch.reconnectTimer = null;
      if (!ch.disposed && ch.wsEndpointPath) {
        connectWebSocket(ch.wsEndpointPath);
      }
    }, delay);
  };

  const connectWebSocket = (wsPath: string) => {
    if (ch.disposed || typeof WebSocket === 'undefined') return;
    ch.wsEndpointPath = wsPath;
    if (ch.ws && (ch.ws.readyState === WebSocket.OPEN || ch.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const fullWsUrl = wsPath.startsWith('ws') ? wsPath : `${proto}//${window.location.host}${wsPath}`;
      const socket = new WebSocket(fullWsUrl);
      ch.ws = socket;

      socket.onopen = () => {
        const wasReconnect = ch.hadConnectedOnce;
        ch.hadConnectedOnce = true;
        ch.reconnectAttempt = 0;
        setChannelConnected(ch, true);
        if (wasReconnect) {
          broadcastToChannel(ch, {
            type: 'stream.reconnected',
            branchId: '',
            at: new Date().toISOString(),
            data: null,
          });
        }
      };

      socket.onmessage = event => {
        try {
          const parsed = JSON.parse(String(event.data));
          if (parsed && parsed.type && parsed.type !== 'connected' && parsed.type !== 'pong') {
            broadcastToChannel(ch, parsed as IncomingRealtimeEvent);
          }
        } catch {}
      };

      socket.onclose = () => {
        if (ch.ws === socket) ch.ws = null;
        setChannelConnected(ch, false);
        if (!ch.disposed) {
          scheduleWsReconnect(false);
        }
      };

      socket.onerror = () => {
        try {
          socket.close();
        } catch {}
      };

      if (ch.pingTimer !== null) window.clearInterval(ch.pingTimer);
      ch.pingTimer = window.setInterval(() => {
        if (ch.ws?.readyState === WebSocket.OPEN) {
          try {
            ch.ws.send('ping');
          } catch {}
        } else if (!ch.disposed && ch.wsEndpointPath) {
          scheduleWsReconnect(true);
        }
      }, 22_000);
    } catch {
      ch.ws = null;
      setChannelConnected(ch, false);
      scheduleWsReconnect(false);
    }
  };

  const discoverStreamEndpoint = () => {
    if (ch.disposed) return;
    void fetch(sseUrl, {
      credentials: sseUrl.startsWith('/api/hospitality/') ? 'include' : 'same-origin',
    })
      .then(async r => {
        if (!r.ok) return null;
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('application/json')) return null;
        return r.json();
      })
      .then(info => {
        if (!ch.disposed && info?.mode === 'poll_or_ws' && typeof info.wsUrl === 'string') {
          cachedWorkersWsMode = true;
          connectWebSocket(info.wsUrl);
        }
      })
      .catch(() => {
        if (!ch.disposed) {
          ch.reconnectTimer = window.setTimeout(discoverStreamEndpoint, 4000);
        }
      });
  };

  const isWorkersHost =
    cachedWorkersWsMode ||
    /\.workers\.dev$/i.test(window.location.hostname) ||
    !['localhost', '127.0.0.1'].includes(window.location.hostname);

  if (isWorkersHost || typeof EventSource === 'undefined') {
    discoverStreamEndpoint();
  } else {
    try {
      ch.es = new EventSource(sseUrl, { withCredentials: sseUrl.startsWith('/api/hospitality/') });
      ch.es.onopen = () => {
        const wasReconnect = ch.hadConnectedOnce;
        ch.hadConnectedOnce = true;
        setChannelConnected(ch, true);
        if (wasReconnect) {
          broadcastToChannel(ch, {
            type: 'stream.reconnected',
            branchId: '',
            at: new Date().toISOString(),
            data: null,
          });
        }
      };
      ch.es.onmessage = event => {
        try {
          const parsed = JSON.parse(event.data) as IncomingRealtimeEvent;
          broadcastToChannel(ch, parsed);
        } catch {}
      };
      ch.es.onerror = () => {
        setChannelConnected(ch, false);
        ch.es?.close();
        ch.es = null;
        discoverStreamEndpoint();
      };
    } catch {
      ch.es = null;
      discoverStreamEndpoint();
    }
  }

  const onWakeOrOnline = () => {
    if (ch.disposed) return;
    if (ch.wsEndpointPath && (!ch.ws || ch.ws.readyState === WebSocket.CLOSED || ch.ws.readyState === WebSocket.CLOSING)) {
      scheduleWsReconnect(true);
    } else if (ch.ws?.readyState === WebSocket.OPEN) {
      try {
        ch.ws.send('ping');
      } catch {}
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') onWakeOrOnline();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onWakeOrOnline);
  ch.cleanupDomListeners = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onWakeOrOnline);
  };

  return ch;
}

/**
 * Shared, reference-counted realtime channel hook:
 * deduplicates Durable Object WebSockets / SSE streams across components on the same URL,
 * supports exponential-backoff reconnection, lock-screen wakeup recovery, and returns `{ connected }`.
 */
export function useRealtimeStream(
  sseUrl: string | null,
  onEvent: (event: IncomingRealtimeEvent) => void,
): { connected: boolean } {
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!sseUrl || typeof window === 'undefined') {
      setConnected(false);
      return;
    }

    const ch = getOrCreateChannel(sseUrl);
    const handler: EventListener = ev => callbackRef.current(ev);
    const statusHandler: StatusListener = next => setConnected(next);
    ch.listeners.add(handler);
    ch.statusListeners.add(statusHandler);
    setConnected(ch.connected);

    return () => {
      ch.listeners.delete(handler);
      ch.statusListeners.delete(statusHandler);
      if (ch.listeners.size === 0 && ch.statusListeners.size === 0) {
        ch.closeTimer = window.setTimeout(() => {
          if (ch.listeners.size === 0 && ch.statusListeners.size === 0) {
            destroyChannel(ch);
          }
        }, 500);
      }
    };
  }, [sseUrl]);

  return { connected };
}
