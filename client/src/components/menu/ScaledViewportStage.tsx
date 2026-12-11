import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Renders any fixed-proportion surface (1920x1080 TV, 1080x1920 Portrait Totem,
 * 2560x1080 Ultrawide, 1280x800 Laptop, 390x844 Mobile, or A4/A5 Print Sheet)
 * at its exact logical resolution and scales it proportionally via CSS transform
 * so zero elements ever clip or squish on desktop or mobile containers.
 */
export function ScaledViewportStage({
  logicalWidth,
  logicalHeight,
  maxHeightPx,
  className = '',
  interactive = true,
  children,
}: {
  logicalWidth: number;
  logicalHeight: number;
  maxHeightPx?: number;
  className?: string;
  interactive?: boolean;
  children: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [availWidth, setAvailWidth] = useState(640);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setAvailWidth(w);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const safeW = Math.max(200, logicalWidth);
  const safeH = Math.max(200, logicalHeight);
  const widthScale = availWidth / safeW;
  const heightScale = maxHeightPx ? maxHeightPx / safeH : widthScale;
  const scale = Math.max(0.12, Math.min(1, widthScale, heightScale));

  const renderedW = Math.round(safeW * scale);
  const renderedH = Math.round(safeH * scale);

  return (
    <div ref={hostRef} className={`w-full flex justify-center ${className}`}>
      <div
        style={{
          width: `${renderedW}px`,
          height: `${renderedH}px`,
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${safeW}px`,
            height: `${safeH}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            pointerEvents: interactive ? 'auto' : 'none',
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
