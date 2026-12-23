// Easy-to-edit restaurant location & delivery pricing configuration
// Resolved from Sri Sathya Sai Mess, Alair, Saigudem, Telangana 508101:
// https://maps.app.goo.gl/AChFmMX3kSAQvrVX6?g_st=aw

export const RESTAURANT_LAT = 17.6529488;
export const RESTAURANT_LNG = 79.072832;
export const RESTAURANT_GOOGLE_MAPS_LINK = 'https://maps.app.goo.gl/AChFmMX3kSAQvrVX6?g_st=aw';
export const RESTAURANT_NAME = 'Sri Sathya Sai Mess';
export const RESTAURANT_DISPLAY_LOCATION = 'Alair, Saigudem, Telangana';

// Per-km delivery rate (₹7 per km from customer location to restaurant)
export const DELIVERY_RATE_PER_KM = 7;

// Flat delivery charge disabled (pricing is strictly ₹7 per km)
export const DELIVERY_CHARGE = 0;

// Maximum delivery radius disabled (0 = unlimited distance)
export const MAX_DELIVERY_KM = 0;
export const UNLIMITED_DELIVERY_ENABLED = true;

/**
 * Returns the distance-based delivery charge at ₹7 per km (no distance limit).
 * Returns 0 if distance is invalid or 0.
 */
export function getDeliveryCharge(
  distanceKm: number,
  ratePerKm: number = DELIVERY_RATE_PER_KM,
  _maxDeliveryKm?: number
): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 0;
  const effectiveRate =
    Number.isFinite(ratePerKm) && ratePerKm > 0 ? ratePerKm : DELIVERY_RATE_PER_KM;
  return Math.max(1, Math.round(distanceKm * effectiveRate));
}

/**
 * Formats delivery distance consistently to 1 decimal place (e.g. "4.2").
 */
export function formatDistanceOneDecimal(distanceKm: number | null | undefined): string {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm)) return '0.0';
  return distanceKm.toFixed(1);
}
