export interface ImageOptimizeOptions {
  maxDimension?: number;
  quality?: number;
  skipBelowBytes?: number;
}

/**
 * Browser-native client-side WebP resizer & compressor.
 * Shrinks raw 3–5 MB phone photos to crisp ~80–180 KB WebP before uploading to /objects/:id,
 * preserving animated GIFs and MP4 videos untouched.
 */
export async function optimizeImageBeforeUpload(
  file: File,
  opts: ImageOptimizeOptions = {},
): Promise<File> {
  const maxDimension = opts.maxDimension ?? 1600;
  const quality = opts.quality ?? 0.82;
  const skipBelowBytes = opts.skipBelowBytes ?? 160 * 1024;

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
