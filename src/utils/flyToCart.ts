export interface FlyToCartRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlyToCartEventDetail {
  id: string;
  imageUrl: string;
  itemName: string;
  startRect: FlyToCartRect;
  endRect: FlyToCartRect;
}

export const FLY_TO_CART_EVENT = 'sai_mess_fly_to_cart';
export const CART_TARGET_PULSE_EVENT = 'sai_mess_cart_target_pulse';

let flyIdCounter = 0;

export function findVisibleCartTargetElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = document.querySelectorAll<HTMLElement>('[data-add-cart-target="true"]');
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

export function triggerCartTargetPulse(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CART_TARGET_PULSE_EVENT));
}

export function triggerFlyToCartAnimation(params: {
  sourceEl: HTMLElement | null;
  imageUrl: string;
  itemName: string;
}): void {
  if (typeof window === 'undefined') return;

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReducedMotion) {
    triggerCartTargetPulse();
    return;
  }

  const targetEl = findVisibleCartTargetElement();
  if (!params.sourceEl || !targetEl) {
    triggerCartTargetPulse();
    return;
  }

  const sourceRect = params.sourceEl.getBoundingClientRect();
  const targetRect = targetEl.getBoundingClientRect();

  if (sourceRect.width <= 0 || sourceRect.height <= 0 || targetRect.width <= 0 || targetRect.height <= 0) {
    triggerCartTargetPulse();
    return;
  }

  flyIdCounter += 1;
  const detail: FlyToCartEventDetail = {
    id: `fly-${Date.now()}-${flyIdCounter}`,
    imageUrl: params.imageUrl,
    itemName: params.itemName,
    startRect: {
      left: sourceRect.left,
      top: sourceRect.top,
      width: sourceRect.width,
      height: sourceRect.height,
    },
    endRect: {
      left: targetRect.left,
      top: targetRect.top,
      width: targetRect.width,
      height: targetRect.height,
    },
  };

  window.dispatchEvent(new CustomEvent<FlyToCartEventDetail>(FLY_TO_CART_EVENT, { detail }));
}
