/**
 * Zero-dependency GCC / ZATCA Phase-1 Simplified Tax Invoice TLV QR Encoder & Decoder.
 * Implements the 5 mandatory UTF-8 Tag-Length-Value fields encoded as Base64:
 *   Tag 1: Seller Name
 *   Tag 2: VAT / Tax Registration Number
 *   Tag 3: Invoice Timestamp (ISO 8601 UTC)
 *   Tag 4: Invoice Total (including VAT, 2 decimal places)
 *   Tag 5: VAT Amount (2 decimal places)
 */

export interface ZatcaTlvInput {
  sellerName: string;
  vatNumber: string;
  timestamp: string | Date;
  totalWithVat: string | number;
  vatAmount: string | number;
}

export interface ZatcaTlvDecoded {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  totalWithVat: string;
  vatAmount: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeBase64(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function truncateUtf8(str: string, maxBytes: number): Uint8Array {
  const encoded = textEncoder.encode(str);
  if (encoded.length <= maxBytes) return encoded;
  let end = maxBytes;
  while (end > 0 && (encoded[end] & 0b1100_0000) === 0b1000_0000) {
    end--;
  }
  return encoded.slice(0, end);
}

function encodeTlvField(tag: number, value: string): Uint8Array {
  const valBytes = truncateUtf8(value, 255);
  const out = new Uint8Array(2 + valBytes.length);
  out[0] = tag & 0xff;
  out[1] = valBytes.length & 0xff;
  out.set(valBytes, 2);
  return out;
}

function formatIsoTimestamp(ts: string | Date): string {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function formatMoney2(v: string | number): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return '0.00';
  return n.toFixed(2);
}

export function encodeZatcaTlvQr(input: ZatcaTlvInput): string {
  const seller = (input.sellerName || '').trim();
  const vat = (input.vatNumber || '').trim();
  if (!seller || !vat) return '';

  const fields = [
    encodeTlvField(1, seller),
    encodeTlvField(2, vat),
    encodeTlvField(3, formatIsoTimestamp(input.timestamp)),
    encodeTlvField(4, formatMoney2(input.totalWithVat)),
    encodeTlvField(5, formatMoney2(input.vatAmount)),
  ];

  const totalLen = fields.reduce((sum, f) => sum + f.length, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const field of fields) {
    combined.set(field, offset);
    offset += field.length;
  }
  return encodeBase64(combined);
}

export function decodeZatcaTlvQr(base64: string): ZatcaTlvDecoded | null {
  try {
    const bytes = decodeBase64(base64.trim());
    const map = new Map<number, string>();
    let idx = 0;
    while (idx + 2 <= bytes.length) {
      const tag = bytes[idx];
      const len = bytes[idx + 1];
      idx += 2;
      if (idx + len > bytes.length) return null;
      const val = textDecoder.decode(bytes.slice(idx, idx + len));
      map.set(tag, val);
      idx += len;
    }
    if (!map.has(1) || !map.has(2) || !map.has(3) || !map.has(4) || !map.has(5)) {
      return null;
    }
    return {
      sellerName: map.get(1)!,
      vatNumber: map.get(2)!,
      timestamp: map.get(3)!,
      totalWithVat: map.get(4)!,
      vatAmount: map.get(5)!,
    };
  } catch {
    return null;
  }
}
