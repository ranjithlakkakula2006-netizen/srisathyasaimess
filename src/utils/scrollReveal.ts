type RevealCallback = () => void;

const callbacks = new WeakMap<Element, RevealCallback>();
let sharedObserver: IntersectionObserver | null = null;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getSharedObserver(): IntersectionObserver | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return null;
  }
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.intersectionRatio > 0) {
            const cb = callbacks.get(entry.target);
            if (cb) {
              callbacks.delete(entry.target);
              sharedObserver?.unobserve(entry.target);
              cb();
            }
          }
        }
      },
      {
        root: null,
        rootMargin: '0px 0px 36px 0px',
        threshold: 0.02,
      }
    );
  }
  return sharedObserver;
}

export function observeElementOnce(el: Element, onReveal: RevealCallback): () => void {
  if (prefersReducedMotion()) {
    onReveal();
    return () => {};
  }

  const rect = el.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
  // Already visible inside or above viewport on mount/filter update
  if (rect.top <= viewportHeight * 0.99) {
    const rafId = requestAnimationFrame(onReveal);
    return () => cancelAnimationFrame(rafId);
  }

  const observer = getSharedObserver();
  if (!observer) {
    onReveal();
    return () => {};
  }

  callbacks.set(el, onReveal);
  observer.observe(el);

  return () => {
    callbacks.delete(el);
    observer.unobserve(el);
  };
}
