import {
  RESTAURANT_LAT,
  RESTAURANT_LNG,
  RESTAURANT_GOOGLE_MAPS_LINK,
  DELIVERY_CHARGE,
  DELIVERY_RATE_PER_KM,
  MAX_DELIVERY_KM,
  UNLIMITED_DELIVERY_ENABLED,
  getDeliveryCharge,
  formatDistanceOneDecimal,
} from '../config/deliveryConfig';

export {
  RESTAURANT_LAT,
  RESTAURANT_LNG,
  RESTAURANT_GOOGLE_MAPS_LINK,
  DELIVERY_CHARGE,
  DELIVERY_RATE_PER_KM,
  MAX_DELIVERY_KM,
  UNLIMITED_DELIVERY_ENABLED,
  getDeliveryCharge,
  formatDistanceOneDecimal,
};

// Restaurant origin: Sri Sathya Sai Mess, Alair, Telangana
export const RESTAURANT_ALAIR_COORDS = {
  latitude: RESTAURANT_LAT,
  longitude: RESTAURANT_LNG,
  name: 'Sri Sathya Sai Mess, Alair, Telangana',
  mapsUrl: RESTAURANT_GOOGLE_MAPS_LINK,
};

export const DEFAULT_MAX_DELIVERY_RADIUS_KM = MAX_DELIVERY_KM;

export function isValidCoordinatePair(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes straight-line distance in kilometers between two GPS points
 * using the Haversine formula.
 */
export function calculateHaversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const EARTH_RADIUS_KM = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(2));
}
