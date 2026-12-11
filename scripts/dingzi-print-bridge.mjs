#!/usr/bin/env node
/**
 * dingzi Local Silent Thermal Printer Bridge (Zero Dependencies)
 *
 * Why this exists:
 *   Modern browsers block HTTPS web apps (https://dingzi-staff...) from POSTing directly to
 *   unencrypted LAN printer IPs (http://192.168.x.x) due to Mixed Content, Private Network
 *   Access, and missing printer CORS headers.
 *   Browsers DO allow HTTPS -> http://127.0.0.1 (Potentially Trustworthy Origin).
 *
 * Usage on any café counter PC, Mac, or Raspberry Pi:
 *   node scripts/dingzi-print-bridge.mjs --printer 192.168.1.50:9100 --port 9191
 *
 * Then in dingzi Prep Station -> Printer Bridge -> LAN / ePOS URL, set:
 *   http://127.0.0.1:9191/print
 */
import http from 'node:http';
import net from 'node:net';

function parseArgs(argv) {
  const out = { printer: process.env.PRINTER_ADDR || '192.168.1.50:9100', port: Number(process.env.BRIDGE_PORT || 9191), host: '127.0.0.1' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--printer' && argv[i + 1]) out.printer = argv[++i];
    else if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i]);
    else if (a === '--host' && argv[i + 1]) out.host = argv[++i];
  }
  return out;
}

const cfg = parseArgs(process.argv.slice(2));
const [printerHost, rawPrinterPort] = cfg.printer.split(':');
const printerPort = Number(rawPrinterPort || 9100);

function sendRawTcp(host, port, buffer) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Timed out connecting to LAN thermal printer ${host}:${port}`));
    }, 6000);

    socket.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    socket.once('connect', () => {
      socket.write(buffer, err => {
        if (err) {
          clearTimeout(timer);
          socket.destroy();
          return reject(err);
        }
        socket.end(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    });
  });
}

function xmlTextToEscPos(xmlText) {
  const lines = [];
  const regex = /<text[^>]*>([\s\S]*?)<\/text>/gi;
  let m;
  while ((m = regex.exec(xmlText)) !== null) {
    const decoded = m[1]
      .replace(/&#10;/g, '\n')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"');
    lines.push(decoded);
  }
  const init = Buffer.from([0x1b, 0x40]); // ESC @
  const body = Buffer.from(lines.join('') + '\n\n\n', 'utf8');
  const cut = Buffer.from([0x1d, 0x56, 0x42, 0x00]); // GS V B 0 partial cut
  return Buffer.concat([init, body, cut]);
}

function setCors(res, req) {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Dingzi-Printer');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

const server = http.createServer(async (req, res) => {
  setCors(res, req);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, bridge: 'dingzi-print-bridge', printer: `${printerHost}:${printerPort}` }));
    return;
  }

  if (req.method === 'POST' && (req.url === '/print' || req.url === '/')) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 256 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'Chit payload too large' }));
        return;
      }
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks);
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const escPosBytes = ct.includes('octet-stream') ? raw : xmlTextToEscPos(raw.toString('utf8'));

    try {
      await sendRawTcp(printerHost, printerPort, escPosBytes);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: escPosBytes.length, printer: `${printerHost}:${printerPort}` }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, message: err?.message || 'Printer unreachable' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, message: 'Use POST /print or GET /health' }));
});

server.listen(cfg.port, cfg.host, () => {
  console.log(`dingzi Print Bridge listening on http://${cfg.host}:${cfg.port}/print -> LAN printer ${printerHost}:${printerPort}`);
});
