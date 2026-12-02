import { useEffect, useState, type RefObject } from 'react';

let gsapModulePromise: Promise<typeof import('gsap')> | null = null;
function loadGsap() {
  if (!gsapModulePromise) {
    gsapModulePromise = import('gsap');
  }
  return gsapModulePromise;
}

export function useMenuMotionPreference() {
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem('cafe-menu-motion-paused') === '1'; } catch { return false; }
  });
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setReduced(preference.matches);
    const visibilityChanged = () => setPageVisible(!document.hidden);
    preference.addEventListener('change', changed);
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => { preference.removeEventListener('change', changed); document.removeEventListener('visibilitychange', visibilityChanged); };
  }, []);
  useEffect(() => {
    try { localStorage.setItem('cafe-menu-motion-paused', paused ? '1' : '0'); } catch { /* The toggle also works without storage. */ }
  }, [paused]);
  return { enabled: !paused && !reduced, pageVisible, paused, reduced, toggle: () => setPaused(value => !value) };
}

export function useMenuAnimation(scope: RefObject<HTMLDivElement>, detail: HTMLDivElement | null, enabled: boolean, cafeId: string | undefined, menuKey: string, detailKey: string | null) {
  useEffect(() => {
    if (!enabled || !scope.current || !cafeId) return;
    let cancelled = false;
    let ctx: { revert: () => void } | null = null;
    void loadGsap().then(({ gsap }) => {
      if (cancelled || !scope.current) return;
      ctx = gsap.context(() => {
        gsap.from('.guest-top, .guest-welcome, .guest-search, .guest-categories', {
          y: 12,
          opacity: 0.85,
          duration: 0.45,
          stagger: 0.06,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      }, scope);
    });
    return () => {
      cancelled = true;
      ctx?.revert();
    };
  }, [enabled, cafeId, scope]);

  useEffect(() => {
    if (!enabled || !scope.current) return;
    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    let ctx: { add: (fn: () => void) => void; revert: () => void } | null = null;
    void loadGsap().then(({ gsap }) => {
      if (cancelled || !scope.current) return;
      const cards = Array.from(scope.current.querySelectorAll<HTMLElement>('.guest-item'));
      if (!cards.length) return;
      ctx = gsap.context(() => {}, scope);
      observer = new IntersectionObserver(
        entries => {
          entries.forEach((entry, index) => {
            if (!entry.isIntersecting) return;
            observer?.unobserve(entry.target);
            ctx?.add(() => {
              gsap.from(entry.target.querySelectorAll('.guest-item-body, .guest-image-open'), {
                y: 12,
                duration: 0.45,
                delay: Math.min(index * 0.04, 0.16),
                stagger: 0.05,
                ease: 'power2.out',
                clearProps: 'transform',
              });
            });
          });
        },
        { threshold: 0.08 },
      );
      cards.forEach(card => observer?.observe(card));
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      ctx?.revert();
    };
  }, [enabled, menuKey, cafeId, scope]);

  useEffect(() => {
    if (!enabled || !detailKey || !detail) return;
    let cancelled = false;
    let ctx: { revert: () => void } | null = null;
    void loadGsap().then(({ gsap }) => {
      if (cancelled || !detail) return;
      ctx = gsap.context(() => {
        gsap.from(
          '.guest-detail-image .guest-art-plate, .guest-detail-image > img, .guest-detail-description, .guest-detail-tags, .guest-detail-note, .guest-customization-note',
          { y: 10, opacity: 0, duration: 0.35, stagger: 0.03, ease: 'power2.out', clearProps: 'transform,opacity' },
        );
      }, detail);
    });
    return () => {
      cancelled = true;
      ctx?.revert();
    };
  }, [enabled, detailKey, detail]);
}
