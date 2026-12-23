import {
  RESTAURANT_LAT,
  RESTAURANT_LNG,
  RESTAURANT_GOOGLE_MAPS_LINK,
  DELIVERY_RATE_PER_KM,
  getDeliveryCharge,
} from '../config/deliveryConfig';
import { supabase } from '../supabaseClient';
import { loadRestaurantAndPricingConfig } from './supabaseService';
import { calculateHaversineDistanceKm } from '../utils/haversine';
import { safeFetchJson } from '../utils/safeFetch';

export interface DeliveryCalculationApiResult {
  ok: boolean;
  status: number;
  data: any;
  source: 'express_api' | 'netlify_function' | 'supabase_edge_function' | 'supabase_rpc' | 'osrm_haversine';
  networkFailed?: boolean;
}

let netlifyDistanceSupported: boolean | null = null;
const deliveryDistanceCache = new Map<string, { result: DeliveryCalculationApiResult; expiresAt: number }>();
const inFlightDistanceRequests = new Map<string, Promise<DeliveryCalculationApiResult>>();

let cachedOriginAndRate: {
  value: {
    latitude: number;
    longitude: number;
    ratePerKm: number;
    restaurant: any;
    pricingConfig: any;
  };
  expiresAt: number;
} | null = null;
let inFlightOriginPromise: Promise<{
  latitude: number;
  longitude: number;
  ratePerKm: number;
  restaurant: any;
  pricingConfig: any;
}> | null = null;

export function invalidateDeliveryDistanceCache(): void {
  cachedOriginAndRate = null;
  deliveryDistanceCache.clear();
}

async function fetchOriginAndConfigFromSupabase(): Promise<{
  latitude: number;
  longitude: number;
  ratePerKm: number;
  restaurant: any;
  pricingConfig: any;
}> {
  if (cachedOriginAndRate && cachedOriginAndRate.expiresAt > Date.now()) {
    return cachedOriginAndRate.value;
  }
  if (inFlightOriginPromise) {
    return inFlightOriginPromise;
  }

  inFlightOriginPromise = (async () => {
    const fallbackRestaurant = {
      id: 'sri-sathya-sai-mess',
      name: 'Sri Sathya Sai Mess – Veg & Non-Veg',
      address: 'Alair, Saigudem, Telangana – 508101, India.',
      latitude: RESTAURANT_LAT,
      longitude: RESTAURANT_LNG,
      maps_url: RESTAURANT_GOOGLE_MAPS_LINK,
      delivery_charge: 0,
      max_delivery_km: 0,
      rate_per_km: DELIVERY_RATE_PER_KM,
    };

    let restaurant = fallbackRestaurant;
    let pricingConfig: any = null;
    let ratePerKm = DELIVERY_RATE_PER_KM;

    try {
      const { restaurant: restData, pricingConfig: priceData } = await loadRestaurantAndPricingConfig();

      if (restData) {
        const rLat = Number(restData.latitude);
        const rLng = Number(restData.longitude);
        restaurant = {
          ...fallbackRestaurant,
          ...restData,
          latitude: Number.isFinite(rLat) ? rLat : RESTAURANT_LAT,
          longitude: Number.isFinite(rLng) ? rLng : RESTAURANT_LNG,
        };
        if (Number.isFinite(Number(restData.rate_per_km)) && Number(restData.rate_per_km) > 0) {
          ratePerKm = Number(restData.rate_per_km);
        }
      }

      if (priceData) {
        pricingConfig = priceData;
        if (
          Number.isFinite(Number(priceData.above_10km_per_km_rate)) &&
          Number(priceData.above_10km_per_km_rate) > 0
        ) {
          ratePerKm = Number(priceData.above_10km_per_km_rate);
        } else if (Number.isFinite(Number(priceData.rate_per_km)) && Number(priceData.rate_per_km) > 0) {
          ratePerKm = Number(priceData.rate_per_km);
        }
      }
    } catch {
      // Use config defaults cleanly (₹7/km, no distance limit)
    }

    const resolved = {
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
      ratePerKm,
      restaurant: { ...restaurant, rate_per_km: ratePerKm, max_delivery_km: 0 },
      pricingConfig,
    };
    cachedOriginAndRate = { value: resolved, expiresAt: Date.now() + 2 * 60 * 1000 };
    return resolved;
  })().finally(() => {
    inFlightOriginPromise = null;
  });

  return inFlightOriginPromise;
}

async function geocodeAddressNominatim(
  address: string
): Promise<{
  latitude: number;
  longitude: number;
  formatted_address: string;
  city: string | null;
  pincode: string | null;
  state: string | null;
} | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=in&q=${encodeURIComponent(address)}`;
  const res = await safeFetchJson<any[]>(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;
  const hit = res.data[0];
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const addr = hit.address || {};
  return {
    latitude: lat,
    longitude: lng,
    formatted_address: hit.display_name || address,
    city: addr.city || addr.town || addr.village || addr.county || null,
    pincode: addr.postcode || null,
    state: addr.state || null,
  };
}

async function reverseGeocodeNominatim(
  lat: number,
  lng: number
): Promise<{
  formatted_address: string | null;
  city: string | null;
  pincode: string | null;
  state: string | null;
}> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
  const res = await safeFetchJson<any>(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok || !res.data) {
    return { formatted_address: null, city: null, pincode: null, state: null };
  }
  const addr = res.data.address || {};
  return {
    formatted_address: res.data.display_name || null,
    city: addr.city || addr.town || addr.village || addr.county || null,
    pincode: addr.postcode || null,
    state: addr.state || null,
  };
}

/**
 * Calculates Haversine delivery distance from customer location to restaurant
 * with NO maximum distance limit, charging ₹7 per km.
 */
export async function invokeDeliveryDistanceCalculation(params: {
  customerLatitude?: number;
  customerLongitude?: number;
  deliveryAddress?: string;
  destinationPlaceId?: string;
  locationSource: 'gps' | 'address';
}): Promise<DeliveryCalculationApiResult> {
  const hasValidCoords =
    typeof params.customerLatitude === 'number' &&
    Number.isFinite(params.customerLatitude) &&
    typeof params.customerLongitude === 'number' &&
    Number.isFinite(params.customerLongitude) &&
    !(params.customerLatitude === 0 && params.customerLongitude === 0);

  const cacheKey =
    params.locationSource === 'address'
      ? `addr:${(params.destinationPlaceId || params.deliveryAddress || '').trim().toLowerCase()}`
      : hasValidCoords
      ? `gps:${params.customerLatitude!.toFixed(4)},${params.customerLongitude!.toFixed(4)}`
      : '';

  if (cacheKey) {
    const cached = deliveryDistanceCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
    const existing = inFlightDistanceRequests.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const runPromise = computeDeliveryDistanceUncached(params, hasValidCoords)
    .then((result) => {
      if (cacheKey && result.ok) {
        if (deliveryDistanceCache.size > 50) {
          const oldest = deliveryDistanceCache.keys().next().value;
          if (oldest) deliveryDistanceCache.delete(oldest);
        }
        deliveryDistanceCache.set(cacheKey, {
          result,
          expiresAt: Date.now() + 2 * 60 * 1000,
        });
      }
      return result;
    })
    .finally(() => {
      if (cacheKey) inFlightDistanceRequests.delete(cacheKey);
    });

  if (cacheKey) {
    inFlightDistanceRequests.set(cacheKey, runPromise);
  }
  return runPromise;
}

async function computeDeliveryDistanceUncached(
  params: {
    customerLatitude?: number;
    customerLongitude?: number;
    deliveryAddress?: string;
    destinationPlaceId?: string;
    locationSource: 'gps' | 'address';
  },
  hasValidCoords: boolean
): Promise<DeliveryCalculationApiResult> {
  const requestPayload =
    params.locationSource === 'address'
      ? {
          action: 'calculate-distance',
          delivery_address: params.deliveryAddress,
          destination_place_id: params.destinationPlaceId || undefined,
          location_source: 'address',
        }
      : {
          action: 'calculate-distance',
          customer_latitude: params.customerLatitude,
          customer_longitude: params.customerLongitude,
          location_source: 'gps',
        };

  // 1. Express API (server.ts — authoritative ₹7/km, unlimited distance)
  const expressRes = await safeFetchJson('/api/delivery/calculate-distance', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestPayload),
  });

  if (expressRes.ok && expressRes.data && typeof expressRes.data.distance_km === 'number') {
    const distKm = Number((expressRes.data.haversine_km ?? expressRes.data.distance_km).toFixed(2));
    const ratePerKm =
      Number.isFinite(Number(expressRes.data.rate_per_km)) && Number(expressRes.data.rate_per_km) > 0
        ? Number(expressRes.data.rate_per_km)
        : DELIVERY_RATE_PER_KM;
    const fee = getDeliveryCharge(distKm, ratePerKm);

    return {
      ok: true,
      status: expressRes.status,
      data: {
        ...expressRes.data,
        eligible: true,
        delivery_available: true,
        radius_restriction_enabled: false,
        max_radius_km: 0,
        max_delivery_km: 0,
        distance_km: distKm,
        haversine_km: distKm,
        billable_km: distKm,
        rate_per_km: ratePerKm,
        delivery_charge: fee,
        delivery_fee: fee,
        pricing_tier_label: `${distKm.toFixed(1)} km × ₹${ratePerKm}/km`,
        availability_message: `Great! We deliver to your location (${distKm.toFixed(1)} km away · ₹${fee} delivery)`,
      },
      source: 'express_api',
    };
  }

  // 2. Netlify Function fallback (skip after 404/HTML host detection)
  if (netlifyDistanceSupported !== false) {
    const netlifyRes = await safeFetchJson('/.netlify/functions/delivery-distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestPayload),
    });

    if (netlifyRes.ok && netlifyRes.data && typeof netlifyRes.data.distance_km === 'number') {
      netlifyDistanceSupported = true;
      const origin = await fetchOriginAndConfigFromSupabase();
      const distKm = Number((netlifyRes.data.haversine_km ?? netlifyRes.data.distance_km).toFixed(2));
      const ratePerKm = origin.ratePerKm;
      const fee = getDeliveryCharge(distKm, ratePerKm);
      return {
        ok: true,
        status: netlifyRes.status,
        data: {
          ...netlifyRes.data,
          eligible: true,
          delivery_available: true,
          radius_restriction_enabled: false,
          max_radius_km: 0,
          max_delivery_km: 0,
          distance_km: distKm,
          haversine_km: distKm,
          billable_km: distKm,
          rate_per_km: ratePerKm,
          delivery_charge: fee,
          delivery_fee: fee,
          pricing_tier_label: `${distKm.toFixed(1)} km × ₹${ratePerKm}/km`,
          availability_message: `Great! We deliver to your location (${distKm.toFixed(1)} km away · ₹${fee} delivery)`,
        },
        source: 'netlify_function',
      };
    }

    if (netlifyRes.status === 404 || netlifyRes.status === 405 || netlifyRes.rawText.trim().startsWith('<')) {
      netlifyDistanceSupported = false;
    }
  }

  // 3. Supabase origin + Haversine + Nominatim fallback (₹7/km, no distance limit)
  const origin = await fetchOriginAndConfigFromSupabase();

  let destLat = hasValidCoords ? (params.customerLatitude as number) : NaN;
  let destLng = hasValidCoords ? (params.customerLongitude as number) : NaN;
  let formattedAddress: string | null = params.deliveryAddress?.trim() || null;
  let city: string | null = null;
  let pincode: string | null = null;
  let state: string | null = null;

  if (params.locationSource === 'address' && params.deliveryAddress?.trim()) {
    const geocoded = await geocodeAddressNominatim(params.deliveryAddress.trim());
    if (geocoded) {
      destLat = geocoded.latitude;
      destLng = geocoded.longitude;
      formattedAddress = geocoded.formatted_address;
      city = geocoded.city;
      pincode = geocoded.pincode;
      state = geocoded.state;
    } else if (!hasValidCoords) {
      return {
        ok: false,
        status: 400,
        source: 'osrm_haversine',
        data: {
          error:
            'Could not locate this address on the map. Please include area/town/pincode (e.g. Alair, Yadadri, 508101) or enable Live GPS.',
        },
      };
    }
  } else if (hasValidCoords) {
    const rev = await reverseGeocodeNominatim(destLat, destLng);
    formattedAddress = rev.formatted_address || `${destLat.toFixed(5)}, ${destLng.toFixed(5)}`;
    city = rev.city;
    pincode = rev.pincode;
    state = rev.state;
  } else {
    return {
      ok: false,
      status: 400,
      source: 'osrm_haversine',
      data: {
        error: 'Valid GPS coordinates or delivery address are required.',
      },
    };
  }

  let distKm = calculateHaversineDistanceKm(origin.latitude, origin.longitude, destLat, destLng);
  let ratePerKm = origin.ratePerKm;
  let deliveryCharge = getDeliveryCharge(distKm, ratePerKm);
  let resolvedSource: DeliveryCalculationApiResult['source'] = 'osrm_haversine';

  if (supabase) {
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('calculate_delivery_charge_backend', {
        p_customer_latitude: destLat,
        p_customer_longitude: destLng,
        p_distance_km: distKm,
      });
      if (!rpcErr && rpcData) {
        const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        if (row && typeof row.distance_km === 'number' && Number.isFinite(row.distance_km)) {
          distKm = Number(Number(row.distance_km).toFixed(2));
          if (typeof row.rate_per_km === 'number' && row.rate_per_km > 0) {
            ratePerKm = Number(row.rate_per_km);
          }
          deliveryCharge = getDeliveryCharge(distKm, ratePerKm);
          resolvedSource = 'supabase_rpc';
        }
      }
    } catch {
      // Keep Haversine ₹7/km calculation cleanly
    }
  }

  const distMiles = Number((distKm * 0.621371).toFixed(2));
  const estMins = Math.max(10, Math.round(distKm * 3.5));

  return {
    ok: true,
    status: 200,
    source: resolvedSource,
    data: {
      success: true,
      eligible: true,
      delivery_available: true,
      radius_restriction_enabled: false,
      distance_source: 'haversine',
      distance_meters: Math.round(distKm * 1000),
      distance_km: distKm,
      haversine_km: distKm,
      distance_miles: distMiles,
      billable_km: distKm,
      rate_per_km: ratePerKm,
      delivery_charge: deliveryCharge,
      delivery_fee: deliveryCharge,
      max_radius_km: 0,
      max_delivery_km: 0,
      duration_text: `${estMins} mins`,
      polyline: null,
      pricing_tier_label: `${distKm.toFixed(1)} km × ₹${ratePerKm}/km`,
      availability_message: `Great! We deliver to your location (${distKm.toFixed(1)} km away · ₹${deliveryCharge} delivery)`,
      restaurant: origin.restaurant,
      pricing_config: origin.pricingConfig,
      customer_location: {
        latitude: destLat,
        longitude: destLng,
        formatted_address: formattedAddress,
        city,
        pincode,
        state,
      },
    },
  };
}
