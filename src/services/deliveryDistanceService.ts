import { supabase } from '../supabaseClient';
import {
  RESTAURANT_LAT,
  RESTAURANT_LNG,
  RESTAURANT_GOOGLE_MAPS_LINK,
  DELIVERY_RATE_PER_KM,
  MAX_DELIVERY_KM,
  getDeliveryCharge,
} from '../config/deliveryConfig';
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
    maxRadiusKm: number;
    restaurant: any;
    pricingConfig: any;
  };
  expiresAt: number;
} | null = null;
let inFlightOriginPromise: Promise<{
  latitude: number;
  longitude: number;
  ratePerKm: number;
  maxRadiusKm: number;
  restaurant: any;
  pricingConfig: any;
}> | null = null;

async function fetchOriginAndRateFromSupabase(): Promise<{
  latitude: number;
  longitude: number;
  ratePerKm: number;
  maxRadiusKm: number;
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
    rate_per_km: DELIVERY_RATE_PER_KM,
  };

  if (!supabase) {
    return {
      latitude: RESTAURANT_LAT,
      longitude: RESTAURANT_LNG,
      ratePerKm: DELIVERY_RATE_PER_KM,
      maxRadiusKm: MAX_DELIVERY_KM,
      restaurant: fallbackRestaurant,
      pricingConfig: null,
    };
  }

  let restaurant = fallbackRestaurant;
  let pricingConfig: any = null;
  let ratePerKm = DELIVERY_RATE_PER_KM;
  let maxRadiusKm = MAX_DELIVERY_KM;

  try {
    const [{ data: restData }, { data: priceData }] = await Promise.all([
      supabase.from('restaurants').select('*').limit(1).maybeSingle(),
      supabase.from('delivery_pricing_config').select('*').eq('id', 'default').maybeSingle(),
    ]);

    if (restData) {
      const rLat = Number(restData.latitude);
      const rLng = Number(restData.longitude);
      restaurant = {
        ...fallbackRestaurant,
        ...restData,
        latitude: Number.isFinite(rLat) ? rLat : RESTAURANT_LAT,
        longitude: Number.isFinite(rLng) ? rLng : RESTAURANT_LNG,
      };
      if (Number.isFinite(Number(restData.rate_per_km))) {
        ratePerKm = Number(restData.rate_per_km);
      }
      if (Number.isFinite(Number(restData.max_delivery_meters)) && Number(restData.max_delivery_meters) > 0) {
        maxRadiusKm = Number(restData.max_delivery_meters) / 1000;
      }
    }

    if (priceData) {
      pricingConfig = priceData;
      if (Number.isFinite(Number(priceData.above_10km_per_km_rate))) {
        ratePerKm = Number(priceData.above_10km_per_km_rate);
      }
    }
  } catch {
    // Use defaults cleanly
  }

  const resolved = {
    latitude: restaurant.latitude,
    longitude: restaurant.longitude,
    ratePerKm,
    maxRadiusKm,
    restaurant,
    pricingConfig,
  };
  cachedOriginAndRate = { value: resolved, expiresAt: Date.now() + 60000 };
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

async function queryOsrmDrivingRoute(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): Promise<{ distanceMeters: number; durationSeconds: number; polyline: string | null } | null> {
  const url = `https://router.project-osrm.org/route/v1/driving/${originLng},${originLat};${destLng},${destLat}?overview=simplified&geometries=polyline`;
  const res = await safeFetchJson<any>(url);
  if (!res.ok || res.data?.code !== 'Ok' || !Array.isArray(res.data?.routes) || res.data.routes.length === 0) {
    return null;
  }
  const route = res.data.routes[0];
  if (typeof route.distance !== 'number') return null;
  return {
    distanceMeters: route.distance,
    durationSeconds: Number(route.duration || 0),
    polyline: typeof route.geometry === 'string' ? route.geometry : null,
  };
}

/**
 * Calculates driving distance and ₹7/km delivery charge using:
 * 1) Netlify Function `/.netlify/functions/delivery-distance` (if deployed with Functions)
 * 2) Express backend `/api/delivery/calculate-distance` (if running full-stack server.ts)
 * 3) Supabase Edge Function `calculate-delivery-distance` (if deployed)
 * 4) Direct client-side OSRM driving route + Nominatim + Supabase backend RPC (`calculate_delivery_charge_backend`) / Haversine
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
      ? `gps:${params.customerLatitude!.toFixed(3)},${params.customerLongitude!.toFixed(3)}`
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
          expiresAt: Date.now() + 5 * 60 * 1000,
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

  // 1. Netlify Function (skip on subsequent calls once 404/HTML host is detected)
  if (netlifyDistanceSupported !== false) {
    const netlifyRes = await safeFetchJson('/.netlify/functions/delivery-distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestPayload),
    });

    if (netlifyRes.ok && netlifyRes.data && typeof netlifyRes.data.distance_km === 'number') {
      netlifyDistanceSupported = true;
      const distKm = Number(netlifyRes.data.distance_km);
      const rate = DELIVERY_RATE_PER_KM;
      const rawFee =
        typeof netlifyRes.data.delivery_charge === 'number'
          ? netlifyRes.data.delivery_charge
          : typeof netlifyRes.data.delivery_fee === 'number'
          ? netlifyRes.data.delivery_fee
          : getDeliveryCharge(distKm, rate);
      const normalizedFee = distKm > 0 && rawFee <= 0 ? getDeliveryCharge(distKm, rate) : rawFee;
      return {
        ok: true,
        status: netlifyRes.status,
        data: {
          ...netlifyRes.data,
          rate_per_km: rate,
          delivery_charge: normalizedFee,
          delivery_fee: normalizedFee,
        },
        source: 'netlify_function',
      };
    }

    if (netlifyRes.status === 404 || netlifyRes.status === 405 || netlifyRes.rawText.trim().startsWith('<')) {
      netlifyDistanceSupported = false;
    }
  }

  // 2. Express API (when running server.ts)
  const expressRes = await safeFetchJson('/api/delivery/calculate-distance', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestPayload),
  });

  if (expressRes.ok && expressRes.data && typeof expressRes.data.distance_km === 'number') {
    const distKm = Number(expressRes.data.distance_km);
    const rate = DELIVERY_RATE_PER_KM;
    const rawFee =
      typeof expressRes.data.delivery_charge === 'number'
        ? expressRes.data.delivery_charge
        : typeof expressRes.data.delivery_fee === 'number'
        ? expressRes.data.delivery_fee
        : getDeliveryCharge(distKm, rate);
    const normalizedFee = distKm > 0 && rawFee <= 0 ? getDeliveryCharge(distKm, rate) : rawFee;
    return {
      ok: true,
      status: expressRes.status,
      data: {
        ...expressRes.data,
        rate_per_km: rate,
        delivery_charge: normalizedFee,
        delivery_fee: normalizedFee,
      },
      source: 'express_api',
    };
  }

  // 3. Supabase Edge Function (if deployed)
  if (supabase && params.locationSource === 'gps' && hasValidCoords) {
    try {
      const { data: edgeData, error: edgeErr } = await supabase.functions.invoke(
        'calculate-delivery-distance',
        {
          body: {
            customer_latitude: params.customerLatitude,
            customer_longitude: params.customerLongitude,
          },
        }
      );

      if (!edgeErr && edgeData && typeof edgeData.distance_meters === 'number') {
        const distKm = Number((edgeData.distance_meters / 1000).toFixed(2));
        const distMiles = Number((distKm * 0.621371).toFixed(2));
        const rate = DELIVERY_RATE_PER_KM;
        const fee = getDeliveryCharge(distKm, rate);
        return {
          ok: true,
          status: 200,
          source: 'supabase_edge_function',
          data: {
            ...edgeData,
            success: true,
            eligible: true,
            delivery_available: true,
            radius_restriction_enabled: false,
            max_radius_km: 0,
            distance_km: distKm,
            distance_miles: distMiles,
            rate_per_km: rate,
            delivery_charge: fee,
            delivery_fee: fee,
            pricing_tier_label: `${distKm.toFixed(1)} km × ₹${rate}/km`,
            availability_message: `Deliverable (${distKm.toFixed(1)} KM away • Unlimited Distance)`,
          },
        };
      }
    } catch {
      // Continue to OSRM + Supabase backend RPC fallback
    }
  }

  // 4. Static-hosting friendly OSRM + Nominatim + Supabase origin + Supabase Backend RPC
  const origin = await fetchOriginAndRateFromSupabase();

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
            'Could not locate this address on the map. Please include area/town/pincode (e.g. Alair, Yadadri, 508101) or use Live GPS.',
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

  const haversineKm = calculateHaversineDistanceKm(
    origin.latitude,
    origin.longitude,
    destLat,
    destLng
  );
  const osrmRoute = await queryOsrmDrivingRoute(
    origin.latitude,
    origin.longitude,
    destLat,
    destLng
  );

  const distMeters = osrmRoute ? Math.round(osrmRoute.distanceMeters) : Math.round(haversineKm * 1000);
  let distKm = Number((distMeters / 1000).toFixed(2));
  const distMiles = Number((distKm * 0.621371).toFixed(2));
  const durationMins = osrmRoute ? Math.max(1, Math.round(osrmRoute.durationSeconds / 60)) : Math.max(5, Math.round(distKm * 2.5));
  let ratePerKm = DELIVERY_RATE_PER_KM;
  let deliveryCharge = getDeliveryCharge(distKm, ratePerKm);
  let resolvedSource: DeliveryCalculationApiResult['source'] = 'osrm_haversine';

  // Confirm fee via Supabase PostgreSQL backend RPC when available
  if (supabase) {
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('calculate_delivery_charge_backend', {
        p_customer_latitude: destLat,
        p_customer_longitude: destLng,
        p_distance_km: distKm > 0 ? distKm : null,
      });
      if (!rpcErr && rpcData) {
        const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        if (row && typeof row.delivery_fee === 'number') {
          if (typeof row.distance_km === 'number' && row.distance_km > 0) {
            distKm = Number(Number(row.distance_km).toFixed(2));
          }
          if (typeof row.rate_per_km === 'number' && row.rate_per_km > 0) {
            ratePerKm = Number(row.rate_per_km);
          }
          deliveryCharge = Number(row.delivery_fee);
          resolvedSource = 'supabase_rpc';
        }
      }
    } catch {
      // Keep local ₹7/km calculation if RPC hasn't been migrated yet
    }
  }

  return {
    ok: true,
    status: 200,
    source: resolvedSource,
    data: {
      success: true,
      eligible: true,
      delivery_available: true,
      radius_restriction_enabled: false,
      distance_source: osrmRoute ? 'road' : 'haversine',
      distance_meters: distMeters,
      distance_km: distKm,
      haversine_km: haversineKm,
      distance_miles: distMiles,
      billable_km: distKm,
      rate_per_km: ratePerKm,
      delivery_charge: deliveryCharge,
      delivery_fee: deliveryCharge,
      max_radius_km: 0,
      duration_text: `${durationMins} mins`,
      polyline: osrmRoute?.polyline || null,
      pricing_tier_label: `${distKm.toFixed(1)} km × ₹${ratePerKm}/km`,
      availability_message: `Deliverable (${distKm.toFixed(1)} KM away • Unlimited Distance)`,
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
