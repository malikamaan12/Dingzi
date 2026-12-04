/**
 * Strict URL scheme guard shared across API validation (Zod) and React href/window.open links.
 * Rejects javascript:, data:, vbscript:, file:, and malformed URLs.
 */
export function isSafeHttpUrl(raw?: string | null, opts?: { requireHttps?: boolean }): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (opts?.requireHttps) {
      return parsed.protocol === 'https:';
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function safeExternalHttpUrl(raw?: string | null, opts?: { requireHttps?: boolean }): string | null {
  if (!isSafeHttpUrl(raw, opts)) return null;
  return new URL(raw!.trim()).toString();
}
