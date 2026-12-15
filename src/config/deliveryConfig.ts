// Easy-to-edit restaurant location & delivery pricing configuration
// Resolved from Sri Sathya Sai Mess, Alair, Saigudem, Telangana:
// https://maps.app.goo.gl/sTF3Pd9644NwyzRb8

export const RESTAURANT_LAT = 17.6529488;
export const RESTAURANT_LNG = 79.072832;
export const RESTAURANT_GOOGLE_MAPS_LINK = 'https://maps.app.goo.gl/sTF3Pd9644NwyzRb8';
export const RESTAURANT_NAME = 'Sri Sathya Sai Mess';
export const RESTAURANT_DISPLAY_LOCATION = 'Alair, Saigudem, Telangana';

export const DELIVERY_RATE_PER_KM = 7; // ₹7 per km
export const UNLIMITED_DELIVERY_ENABLED = true;

// 0 indicates unlimited delivery distance (no kilometer cap)
export const MAX_DELIVERY_KM = 0;

/**
 * Calculates distance-based delivery charge rounded to the nearest rupee (₹7/km default).
 */
export function getDeliveryCharge(
  distanceKm: number,
  ratePerKm: number = DELIVERY_RATE_PER_KM
): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 0;
  const effectiveRate = Number.isFinite(ratePerKm) && ratePerKm > 0 ? ratePerKm : DELIVERY_RATE_PER_KM;
  return Math.max(1, Math.round(distanceKm * effectiveRate));
}

/**
 * Formats delivery distance consistently to 1 decimal place (e.g. "4.2").
 */
export function formatDistanceOneDecimal(distanceKm: number | null | undefined): string {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm)) return '0.0';
  return distanceKm.toFixed(1);
}
