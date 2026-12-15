import React, { useEffect, useRef, useState } from 'react';
import {
  FLY_TO_CART_EVENT,
  FlyToCartEventDetail,
  triggerCartTargetPulse,
} from '../utils/flyToCart';
import { PLACEHOLDER_IMAGE } from '../utils/imageUrl';

interface ActiveFlight extends FlyToCartEventDetail {
  startedAt: number;
  duration: number;
  pulseTriggered: boolean;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export const FlyToCartOverlay: React.FC = () => {
  const [flights, setFlights] = useState<ActiveFlight[]>([]);
  const flightsRef = useRef<ActiveFlight[]>([]);
  const nodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const step = (now: number) => {
      const currentFlights = flightsRef.current;
      if (currentFlights.length === 0) {
        rafRef.current = null;
        return;
      }

      const remaining: ActiveFlight[] = [];
      let changed = false;

      for (const flight of currentFlights) {
        const elapsed = now - flight.startedAt;
        const rawProgress = Math.min(1, Math.max(0, elapsed / flight.duration));
        const eased = easeInOutCubic(rawProgress);

        const startCenterX = flight.startRect.left + flight.startRect.width / 2;
        const startCenterY = flight.startRect.top + flight.startRect.height / 2;
        const endCenterX = flight.endRect.left + flight.endRect.width / 2;
        const endCenterY = flight.endRect.top + flight.endRect.height / 2;

        // Curved upward arc control point so the dish glides smoothly up into top-right Add button
        const horizontalShift = (endCenterX - startCenterX) * 0.35;
        const arcLift = Math.min(130, Math.max(52, Math.abs(startCenterY - endCenterY) * 0.28));
        const controlX = startCenterX + horizontalShift;
        const controlY = Math.min(startCenterY, endCenterY) - arcLift;

        const oneMinusT = 1 - eased;
        const x =
          oneMinusT * oneMinusT * startCenterX +
          2 * oneMinusT * eased * controlX +
          eased * eased * endCenterX;
        const y =
          oneMinusT * oneMinusT * startCenterY +
          2 * oneMinusT * eased * controlY +
          eased * eased * endCenterY;

        // Gentle initial lift-up scale, then smooth shrink as it enters the header Add button
        let scale = 1;
        if (rawProgress < 0.16) {
          scale = 0.96 + (rawProgress / 0.16) * 0.1;
        } else {
          const shrinkProgress = (rawProgress - 0.16) / 0.84;
          scale = 1.06 - easeInOutCubic(shrinkProgress) * 0.78;
        }

        const opacity =
          rawProgress < 0.78
            ? 1
            : Math.max(0, 1 - (rawProgress - 0.78) / 0.22);

        const rotation = Math.sin(rawProgress * Math.PI) * -4;

        const el = nodeMapRef.current.get(flight.id);
        if (el) {
          el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${scale.toFixed(
            3
          )}) rotate(${rotation.toFixed(2)}deg)`;
          el.style.opacity = opacity.toFixed(3);
        }

        if (!flight.pulseTriggered && rawProgress >= 0.82) {
          flight.pulseTriggered = true;
          triggerCartTargetPulse();
        }

        if (rawProgress < 1) {
          remaining.push(flight);
        } else {
          changed = true;
          nodeMapRef.current.delete(flight.id);
        }
      }

      if (changed) {
        flightsRef.current = remaining;
        setFlights(remaining);
      }

      if (remaining.length > 0) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    const handleFlyEvent = (event: Event) => {
      const customEvent = event as CustomEvent<FlyToCartEventDetail>;
      const detail = customEvent.detail;
      if (!detail) return;

      const distance = Math.hypot(
        detail.endRect.left - detail.startRect.left,
        detail.endRect.top - detail.startRect.top
      );
      const duration = Math.min(720, Math.max(540, 480 + distance * 0.24));

      const newFlight: ActiveFlight = {
        ...detail,
        startedAt: performance.now(),
        duration,
        pulseTriggered: false,
      };

      const next = [...flightsRef.current, newFlight];
      flightsRef.current = next;
      setFlights(next);

      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(step);
      }
    };

    window.addEventListener(FLY_TO_CART_EVENT, handleFlyEvent);
    return () => {
      window.removeEventListener(FLY_TO_CART_EVENT, handleFlyEvent);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  if (flights.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[120] overflow-hidden"
    >
      {flights.map((flight) => {
        const thumbWidth = Math.min(96, Math.max(66, Math.round(flight.startRect.width * 0.56)));
        const thumbHeight = Math.round(thumbWidth * 0.72);
        const startCenterX = flight.startRect.left + flight.startRect.width / 2;
        const startCenterY = flight.startRect.top + flight.startRect.height / 2;

        return (
          <div
            key={flight.id}
            ref={(el) => {
              if (el) {
                nodeMapRef.current.set(flight.id, el);
              } else {
                nodeMapRef.current.delete(flight.id);
              }
            }}
            style={{
              width: `${thumbWidth}px`,
              height: `${thumbHeight}px`,
              transform: `translate3d(${startCenterX}px, ${startCenterY}px, 0) translate(-50%, -50%) scale(0.96)`,
              willChange: 'transform, opacity',
            }}
            className="fixed top-0 left-0 rounded-xl overflow-hidden border-2 border-[#F4D9A0] bg-white shadow-[0_14px_30px_rgba(42,31,21,0.38)]"
          >
            <img
              src={flight.imageUrl || PLACEHOLDER_IMAGE}
              alt={flight.itemName}
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = PLACEHOLDER_IMAGE;
              }}
              className="w-full h-full object-cover"
            />
          </div>
        );
      })}
    </div>
  );
};
