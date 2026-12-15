import { prefersReducedMotion } from './scrollReveal';

function isInsideScrollableContainer(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (
      node.getAttribute('role') === 'dialog' ||
      node.getAttribute('aria-modal') === 'true' ||
      (node.classList.contains('fixed') && node.classList.contains('inset-0')) ||
      node.tagName === 'TEXTAREA' ||
      node.tagName === 'SELECT'
    ) {
      return true;
    }

    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 2
    ) {
      return true;
    }

    node = node.parentElement;
  }
  return false;
}

/**
 * Lightweight, human-feeling inertia smoothing for desktop wheel scrolling.
 * Leaves mobile touch momentum scrolling, scrollbar dragging, keyboard navigation,
 * and scrollable modals/drawers 100% native.
 */
export function initHumanSmoothScroll(): () => void {
  if (typeof window === 'undefined' || prefersReducedMotion()) {
    return () => {};
  }

  let currentY = window.scrollY;
  let targetY = window.scrollY;
  let rafId: number | null = null;
  let isRafActive = false;

  const stop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    isRafActive = false;
    currentY = window.scrollY;
    targetY = window.scrollY;
  };

  const step = () => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      0
    );
    targetY = Math.min(Math.max(targetY, 0), maxScroll);

    const diff = targetY - currentY;
    if (Math.abs(diff) < 0.45) {
      currentY = targetY;
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      rafId = null;
      isRafActive = false;
      return;
    }

    currentY += diff * 0.145;
    window.scrollTo({ top: currentY, behavior: 'instant' as ScrollBehavior });
    rafId = requestAnimationFrame(step);
  };

  const onWheel = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (Math.abs(e.deltaY) < 0.01) return;
    if (document.body.style.overflow === 'hidden') return;
    if (isInsideScrollableContainer(e.target)) return;

    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      0
    );
    if (maxScroll <= 0) return;

    let deltaPx = e.deltaY;
    if (e.deltaMode === 1) {
      deltaPx *= 28;
    } else if (e.deltaMode === 2) {
      deltaPx *= window.innerHeight;
    }

    // Clamp extreme mouse-wheel bursts while preserving snappy responsiveness
    deltaPx = Math.max(Math.min(deltaPx, 320), -320);

    e.preventDefault();

    if (!isRafActive) {
      currentY = window.scrollY;
      targetY = window.scrollY;
    }

    targetY = Math.min(Math.max(targetY + deltaPx, 0), maxScroll);

    if (!isRafActive) {
      isRafActive = true;
      rafId = requestAnimationFrame(step);
    }
  };

  const onNativeScroll = () => {
    if (!isRafActive) {
      currentY = window.scrollY;
      targetY = window.scrollY;
    }
  };

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('scroll', onNativeScroll, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('mousedown', stop, { passive: true });
  window.addEventListener('keydown', stop, { passive: true });

  return () => {
    stop();
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('scroll', onNativeScroll);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('mousedown', stop);
    window.removeEventListener('keydown', stop);
  };
}
