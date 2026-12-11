export type ImageOptimizePreset = 'menu_item' | 'logo' | 'cover';

const IMAGE_PRESET_PROFILES: Readonly<Record<ImageOptimizePreset, { maxDimension: number; quality: number }>> = {
  menu_item: { maxDimension: 1200, quality: 0.8 },
  logo: { maxDimension: 512, quality: 0.86 },
  cover: { maxDimension: 1600, quality: 0.82 },
};

export interface ImageOptimizeOptions {
  preset?: ImageOptimizePreset;
  maxDimension?: number;
  quality?: number;
  skipBelowBytes?: number;
}

/**
 * Quota-safe localStorage setter that evicts oldest dingzi cache entries cleanly
 * instead of throwing QuotaExceededError on iOS Safari private/tight storage.
 */
export function safeLocalStorageSet(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    try {
      for (const candidate of ['dingzi_printed_chits_v1', 'dingzi_guest_passes_v1']) {
        if (candidate !== key) window.localStorage.removeItem(candidate);
      }
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Browser-native client-side WebP resizer & compressor.
 * Shrinks raw 3–5 MB phone photos to crisp ~60–160 KB WebP before uploading to /objects/:id,
 * preserving animated GIFs and MP4 videos untouched.
 */
export async function optimizeImageBeforeUpload(
  file: File,
  opts: ImageOptimizeOptions = {},
): Promise<File> {
  const profile = opts.preset ? IMAGE_PRESET_PROFILES[opts.preset] : IMAGE_PRESET_PROFILES.cover;
  const maxDimension = opts.maxDimension ?? profile.maxDimension;
  const quality = opts.quality ?? profile.quality;
  const skipBelowBytes = opts.skipBelowBytes ?? 140 * 1024;

  if (typeof window === 'undefined' || typeof document === 'undefined') return file;
  if (!file.type.startsWith('image/')) return file;
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  if (file.type === 'image/webp' && file.size <= skipBelowBytes) return file;

  try {
    let sourceWidth = 0;
    let sourceHeight = 0;
    let drawable: CanvasImageSource;
    let cleanup: (() => void) | undefined;

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      drawable = bitmap;
      cleanup = () => bitmap.close();
    } else {
      const objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      sourceWidth = img.naturalWidth || img.width;
      sourceHeight = img.naturalHeight || img.height;
      drawable = img;
      cleanup = () => URL.revokeObjectURL(objectUrl);
    }

    try {
      if (!sourceWidth || !sourceHeight) return file;
      const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
      const targetW = Math.max(1, Math.round(sourceWidth * scale));
      const targetH = Math.max(1, Math.round(sourceHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(drawable, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(resolve, 'image/webp', quality),
      );
      if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) {
        return file;
      }

      const nextName = file.name.replace(/\.[^.]+$/, '') + '.webp';
      return new File([blob], nextName, { type: 'image/webp', lastModified: Date.now() });
    } finally {
      cleanup?.();
    }
  } catch {
    return file;
  }
}
