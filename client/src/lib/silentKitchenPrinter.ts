import type { GuestOrder, OrderLineItem, PagerTicket } from '@shared/schema';
import type { KitchenPrinterMode } from '@shared/venueConfig';

export interface KitchenChitPayload {
  venueName: string;
  ticketCode: string;
  orderNumber?: string | null;
  channel: string;
  customerName?: string | null;
  tableCode?: string | null;
  vehicleSummary?: string | null;
  notes?: string | null;
  queuedAt?: string | Date | null;
  lines: OrderLineItem[];
}

export interface LocalPrinterSettings {
  autoPrint: boolean;
  mode: KitchenPrinterMode;
  printerUrl: string;
  baudRate: number;
}

const STORAGE_KEY_SETTINGS = 'dingzi-kitchen-printer-settings-v1';
const STORAGE_KEY_PRINTED = 'dingzi-auto-printed-tickets-v1';

let activeSerialPort: any = null;
const serialStatusListeners = new Set<(connected: boolean) => void>();
let disconnectListenerAttached = false;

function notifySerialStatus() {
  const ready = isWebSerialConnected();
  serialStatusListeners.forEach(fn => {
    try {
      fn(ready);
    } catch {}
  });
}

function attachSerialDisconnectListener() {
  if (disconnectListenerAttached || !isWebSerialSupported()) return;
  disconnectListenerAttached = true;
  const nav = navigator as any;
  nav.serial?.addEventListener?.('disconnect', (event: any) => {
    if (!activeSerialPort || event?.target === activeSerialPort) {
      activeSerialPort = null;
      notifySerialStatus();
    }
  });
}

export function subscribeSerialConnection(listener: (connected: boolean) => void): () => void {
  attachSerialDisconnectListener();
  serialStatusListeners.add(listener);
  listener(isWebSerialConnected());
  return () => {
    serialStatusListeners.delete(listener);
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function isWebSerialConnected(): boolean {
  return Boolean(activeSerialPort && activeSerialPort.writable);
}

export function loadLocalPrinterSettings(defaults?: {
  autoPrint?: boolean;
  mode?: KitchenPrinterMode;
  printerUrl?: string;
}): LocalPrinterSettings {
  const base: LocalPrinterSettings = {
    autoPrint: defaults?.autoPrint ?? false,
    mode: defaults?.mode ?? 'browser_slip',
    printerUrl: defaults?.printerUrl ?? '',
    baudRate: 9600,
  };
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    return {
      autoPrint: typeof parsed.autoPrint === 'boolean' ? parsed.autoPrint : base.autoPrint,
      mode: ['browser_slip', 'web_serial', 'http_epos'].includes(parsed.mode) ? parsed.mode : base.mode,
      printerUrl: typeof parsed.printerUrl === 'string' ? parsed.printerUrl : base.printerUrl,
      baudRate: Number(parsed.baudRate) || 9600,
    };
  } catch {
    return base;
  }
}

export function saveLocalPrinterSettings(next: LocalPrinterSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

const PRINTED_TTL_MS = 24 * 60 * 60 * 1000;
const inMemoryPrintedIds = new Set<string>();
let printBroadcastChannel: BroadcastChannel | null = null;

function ensurePrintChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!printBroadcastChannel) {
    printBroadcastChannel = new BroadcastChannel('dingzi_print_lock_v1');
    printBroadcastChannel.onmessage = event => {
      if (event.data?.type === 'printed' && typeof event.data.ticketId === 'string') {
        inMemoryPrintedIds.add(event.data.ticketId);
      }
    };
  }
  return printBroadcastChannel;
}

function readPrintedMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY_PRINTED) || '{}');
    if (Array.isArray(raw)) {
      const now = Date.now();
      return Object.fromEntries(raw.map((id: string) => [id, now]));
    }
    if (raw && typeof raw === 'object') {
      const cutoff = Date.now() - PRINTED_TTL_MS;
      const clean: Record<string, number> = {};
      for (const [k, ts] of Object.entries(raw)) {
        if (typeof ts === 'number' && ts > cutoff) clean[k] = ts;
      }
      return clean;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

export function hasAutoPrintedTicket(ticketId: string): boolean {
  if (typeof window === 'undefined') return false;
  ensurePrintChannel();
  if (inMemoryPrintedIds.has(ticketId)) return true;
  const map = readPrintedMap();
  return Boolean(map[ticketId]);
}

export function markTicketAutoPrinted(ticketId: string): void {
  if (typeof window === 'undefined') return;
  inMemoryPrintedIds.add(ticketId);
  try {
    ensurePrintChannel()?.postMessage({ type: 'printed', ticketId });
  } catch {
    // ignore BroadcastChannel errors
  }
  try {
    const map = readPrintedMap();
    map[ticketId] = Date.now();
    const entries = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 400);
    window.localStorage.setItem(STORAGE_KEY_PRINTED, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}

export function detectPrinterBridgeWarning(mode: KitchenPrinterMode, printerUrl: string): string | null {
  if (typeof window === 'undefined') return null;
  if (mode === 'web_serial' && !isWebSerialSupported()) {
    return 'WebSerial USB printing is unavailable on iOS/iPadOS Safari and Android Chrome. Use Desktop Chrome/Edge or run the local dingzi Print Bridge (http://127.0.0.1:9191/print).';
  }
  if (mode === 'http_epos') {
    const trimmed = printerUrl.trim();
    if (!trimmed) {
      return 'Enter http://127.0.0.1:9191/print (local Print Bridge) or an HTTPS printer gateway URL.';
    }
    try {
      const parsed = new URL(trimmed);
      const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname.toLowerCase());
      if (window.location.protocol === 'https:' && parsed.protocol === 'http:' && !isLoopback) {
        return `Browsers block HTTPS -> HTTP LAN requests (${parsed.origin}) due to Mixed Content and CORS. Run "node scripts/dingzi-print-bridge.mjs --printer ${parsed.hostname}:9100" on a counter PC and point this URL to http://127.0.0.1:9191/print instead.`;
      }
    } catch {
      return 'Enter a valid http://127.0.0.1:9191/print or https:// printer endpoint URL.';
    }
  }
  if (mode === 'browser_slip') {
    return 'Browser print opens the OS print dialog unless Chrome is started with --kiosk-printing on a counter PC.';
  }
  return null;
}

export async function reconnectKnownWebSerialPrinter(baudRate = 9600): Promise<boolean> {
  if (!isWebSerialSupported()) return false;
  attachSerialDisconnectListener();
  if (isWebSerialConnected()) return true;
  try {
    const nav = navigator as any;
    const ports: any[] = await nav.serial.getPorts();
    const port = ports?.[0];
    if (!port) return false;
    if (!port.writable) {
      await port.open({ baudRate: baudRate || 9600 });
    }
    activeSerialPort = port;
    notifySerialStatus();
    return true;
  } catch {
    return false;
  }
}

export async function connectWebSerialPrinter(baudRate = 9600): Promise<boolean> {
  if (!isWebSerialSupported()) {
    throw new Error('WebSerial is supported in Chrome or Edge on desktop/Android USB OTG.');
  }
  attachSerialDisconnectListener();
  const nav = navigator as any;
  const port = await nav.serial.requestPort();
  if (!port.writable) {
    await port.open({ baudRate: baudRate || 9600 });
  }
  activeSerialPort = port;
  notifySerialStatus();
  return true;
}

export async function disconnectWebSerialPrinter(): Promise<void> {
  if (!activeSerialPort) return;
  try {
    await activeSerialPort.close();
  } catch {
    // ignore close error
  } finally {
    activeSerialPort = null;
    notifySerialStatus();
  }
}

function hasNonAsciiText(chit: KitchenChitPayload): boolean {
  const parts: string[] = [
    chit.venueName,
    chit.ticketCode,
    chit.customerName || '',
    chit.tableCode || '',
    chit.vehicleSummary || '',
    chit.notes || '',
    ...chit.lines.flatMap(l => [
      l.name,
      l.variantLabel || '',
      l.notes || '',
      ...(l.modifiers || []).map(m => m.label),
    ]),
  ];
  return /[^\x00-\x7F]/.test(parts.join(' '));
}

function asciiClean(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/×/g, 'x')
    .replace(/[^\x20-\x7E\n]/g, '?');
}

/**
 * Renders bilingual English + Arabic kitchen chits to a crisp 576px (80mm @ 203 DPI) monochrome canvas
 * and encodes standard ESC/POS GS v 0 raster bitmap bytes so Arabic text prints cleanly without codepage gibberish.
 */
function buildEscPosRasterBitmapBytes(chit: KitchenChitPayload): Uint8Array | null {
  if (typeof document === 'undefined') return null;
  const width = 576; // 80mm thermal paper @ 203 DPI (divisible by 8)
  const ts = chit.queuedAt ? new Date(chit.queuedAt) : new Date();
  const linesToDraw: { text: string; font: string; align: CanvasTextAlign; gap: number; divider?: boolean }[] = [
    { text: chit.venueName, font: '700 24px "IBM Plex Sans Arabic", Inter, sans-serif', align: 'center', gap: 34 },
    { text: `#${chit.ticketCode}`, font: '900 54px "JetBrains Mono", monospace', align: 'center', gap: 62 },
    {
      text: `${chit.channel.replace(/_/g, ' ').toUpperCase()} · ${ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      font: '700 20px Inter, sans-serif',
      align: 'center',
      gap: 30,
    },
  ];
  if (chit.tableCode) linesToDraw.push({ text: `TABLE ${chit.tableCode}`, font: '800 24px Inter, sans-serif', align: 'center', gap: 32 });
  if (chit.vehicleSummary) linesToDraw.push({ text: `CAR: ${chit.vehicleSummary}`, font: '700 20px "IBM Plex Sans Arabic", Inter, sans-serif', align: 'center', gap: 28 });
  if (chit.customerName) linesToDraw.push({ text: `Guest: ${chit.customerName}`, font: '700 22px "IBM Plex Sans Arabic", Inter, sans-serif', align: 'center', gap: 30 });
  if (chit.orderNumber) linesToDraw.push({ text: `REF: ${chit.orderNumber}`, font: '600 18px monospace', align: 'center', gap: 26 });
  linesToDraw.push({ text: '', font: '20px sans-serif', align: 'left', gap: 18, divider: true });

  if (chit.lines.length === 0) {
    linesToDraw.push({ text: '1x COUNTER PAGER TICKET', font: '800 24px Inter, sans-serif', align: 'left', gap: 34 });
  } else {
    for (const item of chit.lines) {
      const title = `${item.quantity}x ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ''}`;
      linesToDraw.push({ text: title, font: '800 26px "IBM Plex Sans Arabic", Inter, sans-serif', align: 'left', gap: 36 });
      if (item.modifiers?.length) {
        linesToDraw.push({
          text: `  + ${item.modifiers.map(m => m.label).join(', ')}`,
          font: '600 20px "IBM Plex Sans Arabic", Inter, sans-serif',
          align: 'left',
          gap: 28,
        });
      }
      if (item.notes) {
        linesToDraw.push({
          text: `  NOTE: ${item.notes}`,
          font: '700 20px "IBM Plex Sans Arabic", Inter, sans-serif',
          align: 'left',
          gap: 28,
        });
      }
    }
  }
  if (chit.notes) {
    linesToDraw.push({ text: '', font: '20px sans-serif', align: 'left', gap: 16, divider: true });
    linesToDraw.push({ text: `NOTE: ${chit.notes}`, font: '800 22px "IBM Plex Sans Arabic", Inter, sans-serif', align: 'left', gap: 32 });
  }
  linesToDraw.push({ text: '', font: '20px sans-serif', align: 'left', gap: 16, divider: true });
  linesToDraw.push({ text: 'dingzi silent kitchen bridge', font: '600 16px Inter, sans-serif', align: 'center', gap: 36 });

  const totalHeight = Math.min(2200, Math.max(120, linesToDraw.reduce((s, l) => s + l.gap, 36)));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, totalHeight);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2;

  let y = 24;
  for (const row of linesToDraw) {
    if (row.divider) {
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(12, y);
      ctx.lineTo(width - 12, y);
      ctx.stroke();
      ctx.setLineDash([]);
      y += row.gap;
      continue;
    }
    ctx.font = row.font;
    ctx.textAlign = row.align;
    ctx.textBaseline = 'top';
    const x = row.align === 'center' ? width / 2 : 14;
    ctx.fillText(row.text, x, y, width - 28);
    y += row.gap;
  }

  const imgData = ctx.getImageData(0, 0, width, totalHeight).data;
  const bytesPerRow = width / 8;
  const header = [
    0x1b, 0x40, // ESC @
    0x1d, 0x76, 0x30, 0x00, // GS v 0 m=0
    bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff,
    totalHeight & 0xff, (totalHeight >> 8) & 0xff,
  ];
  const footer = [0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00]; // feed + partial cut
  const out = new Uint8Array(header.length + bytesPerRow * totalHeight + footer.length);
  out.set(header, 0);
  let offset = header.length;
  for (let py = 0; py < totalHeight; py++) {
    for (let bx = 0; bx < bytesPerRow; bx++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const px = bx * 8 + bit;
        const idx = (py * width + px) * 4;
        const lum = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
        if (lum < 160) {
          byte |= 0x80 >> bit;
        }
      }
      out[offset++] = byte;
    }
  }
  out.set(footer, offset);
  return out;
}

export function buildEscPosKitchenChitBytes(chit: KitchenChitPayload): Uint8Array {
  if (hasNonAsciiText(chit)) {
    const raster = buildEscPosRasterBitmapBytes(chit);
    if (raster) return raster;
  }

  const encoder = new TextEncoder();
  const chunks: number[] = [];
  const pushBytes = (...bytes: number[]) => chunks.push(...bytes);
  const pushLine = (line = '') => {
    const bytes = encoder.encode(`${asciiClean(line)}\n`);
    for (let i = 0; i < bytes.length; i++) chunks.push(bytes[i]);
  };

  pushBytes(0x1b, 0x40);
  pushBytes(0x1b, 0x61, 0x01);
  pushBytes(0x1b, 0x45, 0x01);
  pushLine(chit.venueName.toUpperCase());
  pushBytes(0x1d, 0x21, 0x11);
  pushLine(`#${chit.ticketCode}`);
  pushBytes(0x1d, 0x21, 0x00);
  pushBytes(0x1b, 0x45, 0x00);

  const ts = chit.queuedAt ? new Date(chit.queuedAt) : new Date();
  pushLine(`${chit.channel.replace(/_/g, ' ').toUpperCase()} | ${ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  if (chit.tableCode) pushLine(`TABLE: ${chit.tableCode}`);
  if (chit.vehicleSummary) pushLine(`CAR: ${chit.vehicleSummary}`);
  if (chit.customerName) pushLine(`GUEST: ${chit.customerName}`);
  if (chit.orderNumber) pushLine(`REF: ${chit.orderNumber}`);

  pushBytes(0x1b, 0x61, 0x00);
  pushLine('------------------------------------------');

  if (chit.lines.length === 0) {
    pushBytes(0x1b, 0x45, 0x01);
    pushLine('1x COUNTER PAGER TICKET');
    pushBytes(0x1b, 0x45, 0x00);
  } else {
    for (const line of chit.lines) {
      pushBytes(0x1b, 0x45, 0x01);
      pushLine(`${line.quantity}x ${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ''}`);
      pushBytes(0x1b, 0x45, 0x00);
      if (line.modifiers && line.modifiers.length > 0) {
        pushLine(`   + ${line.modifiers.map(m => m.label).join(', ')}`);
      }
      if (line.notes) {
        pushLine(`   NOTE: ${line.notes}`);
      }
    }
  }

  if (chit.notes) {
    pushLine('------------------------------------------');
    pushBytes(0x1b, 0x45, 0x01);
    pushLine(`ORDER NOTE: ${chit.notes}`);
    pushBytes(0x1b, 0x45, 0x00);
  }

  pushLine('------------------------------------------');
  pushLine('');
  pushLine('');
  pushLine('');
  pushBytes(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(chunks);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEpsonEposXml(chit: KitchenChitPayload): string {
  const ts = chit.queuedAt ? new Date(chit.queuedAt) : new Date();
  const itemXml =
    chit.lines.length === 0
      ? '<text em="true">1x COUNTER PAGER TICKET&#10;</text>'
      : chit.lines
          .map(l => {
            const mods =
              l.modifiers && l.modifiers.length > 0
                ? `<text>   + ${escapeXml(l.modifiers.map(m => m.label).join(', '))}&#10;</text>`
                : '';
            const note = l.notes ? `<text>   NOTE: ${escapeXml(l.notes)}&#10;</text>` : '';
            return `<text em="true">${l.quantity}x ${escapeXml(l.name)}${
              l.variantLabel ? ` (${escapeXml(l.variantLabel)})` : ''
            }&#10;</text>${mods}${note}`;
          })
          .join('');

  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">
      <text align="center" em="true">${escapeXml(chit.venueName)}&#10;</text>
      <text align="center" width="2" height="2" em="true">#${escapeXml(chit.ticketCode)}&#10;</text>
      <text align="center" width="1" height="1" em="false">${escapeXml(
        chit.channel.replace(/_/g, ' ').toUpperCase(),
      )} | ${escapeXml(ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}&#10;</text>
      ${chit.tableCode ? `<text align="center" em="true">TABLE ${escapeXml(chit.tableCode)}&#10;</text>` : ''}
      ${chit.customerName ? `<text align="center">GUEST: ${escapeXml(chit.customerName)}&#10;</text>` : ''}
      <text align="left">------------------------------------------&#10;</text>
      ${itemXml}
      ${chit.notes ? `<text em="true">NOTE: ${escapeXml(chit.notes)}&#10;</text>` : ''}
      <feed line="3"/>
      <cut type="feed"/>
    </epos-print>
  </s:Body>
</s:Envelope>`;
}

function printHtmlKitchenSlip(chit: KitchenChitPayload): void {
  if (typeof document === 'undefined') return;
  const ts = chit.queuedAt ? new Date(chit.queuedAt) : new Date();
  const esc = escapeXml;
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Kitchen Chit #${esc(chit.ticketCode)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  body { font-family: 'IBM Plex Sans Arabic', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; width: 72mm; margin: 0 auto; color: #17132E; background: #fff; font-size: 12px; line-height: 1.4; }
  .center { text-align: center; }
  .ticket { font-size: 28px; font-weight: 900; letter-spacing: 0.02em; margin: 4px 0; }
  .meta { font-size: 11px; font-weight: 700; text-transform: uppercase; }
  hr { border: 0; border-top: 1.5px dashed #17132E; margin: 8px 0; }
  .item { font-size: 14px; font-weight: 800; margin-top: 6px; }
  .sub { font-size: 11px; padding-inline-start: 12px; }
</style></head>
<body>
  <div class="center">
    <div class="meta">${esc(chit.venueName)} · KITCHEN PREP</div>
    <div class="ticket">#${esc(chit.ticketCode)}</div>
    <div class="meta">${esc(chit.channel.replace(/_/g, ' '))} · ${esc(
      ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    )}</div>
    ${chit.tableCode ? `<div class="meta">TABLE ${esc(chit.tableCode)}</div>` : ''}
    ${chit.vehicleSummary ? `<div class="meta">CAR ${esc(chit.vehicleSummary)}</div>` : ''}
    ${chit.customerName ? `<div>Guest: ${esc(chit.customerName)}</div>` : ''}
  </div>
  <hr />
  ${
    chit.lines.length === 0
      ? '<div class="item">1x Counter Pager Ticket</div>'
      : chit.lines
          .map(
            l => `<div class="item">${l.quantity}x ${esc(l.name)}${
              l.variantLabel ? ` (${esc(l.variantLabel)})` : ''
            }</div>
            ${
              l.modifiers?.length
                ? `<div class="sub">+ ${esc(l.modifiers.map(m => m.label).join(', '))}</div>`
                : ''
            }
            ${l.notes ? `<div class="sub">NOTE: ${esc(l.notes)}</div>` : ''}`,
          )
          .join('')
  }
  ${chit.notes ? `<hr /><div class="item">ORDER NOTE: ${esc(chit.notes)}</div>` : ''}
  <hr />
  <div class="center" style="font-size:10px;">dingzi silent kitchen bridge</div>
</body></html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    iframe.remove();
  };
  const cw = iframe.contentWindow;
  const doc = cw?.document;
  if (doc && cw) {
    doc.open();
    doc.write(html);
    doc.close();
    cw.addEventListener('afterprint', cleanup, { once: true });
    window.setTimeout(cleanup, 60_000);
    window.setTimeout(() => {
      try {
        cw.focus();
        cw.print();
      } catch {
        cleanup();
      }
    }, 150);
  } else {
    cleanup();
  }
}

export function buildChitFromTicketAndOrder(
  venueName: string,
  ticket: PagerTicket,
  order?: GuestOrder | null,
): KitchenChitPayload {
  const vehicleParts = [ticket.vehicleColor, ticket.vehicleType, ticket.licensePlate].filter(Boolean);
  return {
    venueName,
    ticketCode: ticket.ticketCode,
    orderNumber: order?.orderNumber || null,
    channel: order?.channel || ticket.source || 'counter_pickup',
    customerName: ticket.customerName || order?.customerName || null,
    tableCode: order?.tableCode || null,
    vehicleSummary: vehicleParts.length > 0 ? vehicleParts.join(' · ') : null,
    notes: order?.notes || ticket.notes || null,
    queuedAt: ticket.queuedAt,
    lines: order?.lineItems || [],
  };
}

export async function printKitchenChit(
  chit: KitchenChitPayload,
  settings: LocalPrinterSettings,
): Promise<{ transport: KitchenPrinterMode; fallbackUsed: boolean }> {
  if (settings.mode === 'web_serial') {
    if (activeSerialPort && activeSerialPort.writable) {
      const writer = activeSerialPort.writable.getWriter();
      try {
        await writer.write(buildEscPosKitchenChitBytes(chit));
      } finally {
        writer.releaseLock();
      }
      return { transport: 'web_serial', fallbackUsed: false };
    }
    printHtmlKitchenSlip(chit);
    return { transport: 'browser_slip', fallbackUsed: true };
  }

  if (settings.mode === 'http_epos' && settings.printerUrl.trim()) {
    const endpoint = settings.printerUrl.trim();
    const parsedUrl = new URL(endpoint);
    const isLoopbackBridge = ['127.0.0.1', 'localhost', '[::1]'].includes(parsedUrl.hostname.toLowerCase());
    const isEpsonDirect = /epos\/service\.cgi/i.test(endpoint);
    const bytes = buildEscPosKitchenChitBytes(chit);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': isLoopbackBridge
          ? 'application/octet-stream'
          : isEpsonDirect
            ? 'text/xml; charset=utf-8'
            : 'application/json',
        ...(isEpsonDirect ? { SOAPAction: '""' } : {}),
      },
      body: isLoopbackBridge
        ? (bytes as unknown as BodyInit)
        : isEpsonDirect
          ? buildEpsonEposXml(chit)
          : JSON.stringify({
              ...chit,
              escPosBase64: uint8ToBase64(bytes),
            }),
    });
    if (!res.ok) {
      throw new Error(`LAN printer endpoint responded HTTP ${res.status}`);
    }
    return { transport: 'http_epos', fallbackUsed: false };
  }

  printHtmlKitchenSlip(chit);
  return { transport: 'browser_slip', fallbackUsed: false };
}
