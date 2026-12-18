import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DEFAULT_RESTAURANT_LAT = 17.6529488;
const DEFAULT_RESTAURANT_LNG = 79.072832;
const DEFAULT_RESTAURANT_NAME = 'Sri Sathya Sai Mess – Veg & Non-Veg';
const DEFAULT_RESTAURANT_MAPS_URL = 'https://maps.app.goo.gl/sTF3Pd9644NwyzRb8';
const RATE_PER_KM_INR = 7;
const DEFAULT_MAX_DELIVERY_KM = 0;
const GMP_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function parseFiniteCoord(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function isValidLatLng(lat: number | null, lng: number | null): boolean {
  if (lat === null || lng === null) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function calculateHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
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

function formatDurationFromSeconds(secondsRaw: number | null): {
  durationSeconds: number | null;
  durationText: string | null;
} {
  if (secondsRaw === null || !Number.isFinite(secondsRaw) || secondsRaw <= 0) {
    return { durationSeconds: null, durationText: null };
  }
  const seconds = Math.round(secondsRaw);
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return {
      durationSeconds: seconds,
      durationText: remMins > 0 ? `${hrs} hr ${remMins} min` : `${hrs} hr`,
    };
  }
  return { durationSeconds: seconds, durationText: `${mins} min` };
}

async function computeOsrmDrivingDistance(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): Promise<{ distanceMeters: number; durationSeconds: number | null } | null> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const url = `https://router.project-osrm.org/route/v1/driving/${originLng},${originLat};${destLng},${destLat}?overview=false`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const route = Array.isArray(data?.routes) ? data.routes[0] : null;
    if (route && typeof route.distance === 'number' && Number.isFinite(route.distance)) {
      return {
        distanceMeters: Math.max(0, Math.round(route.distance)),
        durationSeconds:
          typeof route.duration === 'number' && Number.isFinite(route.duration)
            ? Math.round(route.duration)
            : null,
      };
    }
  } catch {
    // Fallback to Haversine below
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      {
        success: false,
        code: 'METHOD_NOT_ALLOWED',
        error: 'Method not allowed. Use POST with customer_latitude and customer_longitude.',
      },
      405
    );
  }

  try {
    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== 'object') {
      return jsonResponse(
        {
          success: false,
          code: 'INVALID_PAYLOAD',
          error: 'Request body must be valid JSON containing customer_latitude and customer_longitude.',
        },
        400
      );
    }

    const customerLat = parseFiniteCoord(
      payload.customer_latitude ?? payload.customerLatitude ?? payload.latitude
    );
    const customerLng = parseFiniteCoord(
      payload.customer_longitude ?? payload.customerLongitude ?? payload.longitude
    );

    if (customerLat === null || customerLng === null || !isValidLatLng(customerLat, customerLng)) {
      return jsonResponse(
        {
          success: false,
          eligible: false,
          code: 'INVALID_COORDS',
          error: 'Valid customer GPS coordinates (customer_latitude and customer_longitude) are required.',
        },
        400
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim();
    const supabaseServiceKey =
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || Deno.env.get('SUPABASE_ANON_KEY')?.trim();
    const googleMapsApiKey = Deno.env.get('GOOGLE_MAPS_API_KEY')?.trim();

    let restaurantLat = DEFAULT_RESTAURANT_LAT;
    let restaurantLng = DEFAULT_RESTAURANT_LNG;
    let restaurantId: string | null = null;
    let restaurantName = DEFAULT_RESTAURANT_NAME;
    let restaurantAddress: string | null = 'Alair, Saigudem, Telangana – 508101, India.';
    let restaurantMapsUrl = DEFAULT_RESTAURANT_MAPS_URL;

    if (supabaseUrl && supabaseServiceKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const tableName = Deno.env.get('SUPABASE_RESTAURANT_TABLE')?.trim() || 'restaurants';
        const requestedRestaurantId =
          typeof payload.restaurant_id === 'string' && payload.restaurant_id.trim()
            ? payload.restaurant_id.trim()
            : Deno.env.get('SUPABASE_RESTAURANT_ID')?.trim() || '';

        const restaurantCols =
          tableName === 'restaurants'
            ? 'id, name, address, maps_url, latitude, longitude, is_active'
            : 'id, name, address, maps_url, latitude, longitude, lat, lng, lon, restaurant_latitude, restaurant_longitude, is_active';
        let query = supabase.from(tableName).select(restaurantCols);
        if (requestedRestaurantId) {
          query = query.eq('id', requestedRestaurantId);
        }
        const { data: restaurantRows } = await query.limit(5);
        const activeRow =
          (Array.isArray(restaurantRows)
            ? restaurantRows.find((r) => r?.is_active !== false) || restaurantRows[0]
            : null) || null;

        if (activeRow) {
          const dbLat = parseFiniteCoord(
            activeRow.latitude ?? activeRow.lat ?? activeRow.restaurant_latitude
          );
          const dbLng = parseFiniteCoord(
            activeRow.longitude ?? activeRow.lng ?? activeRow.lon ?? activeRow.restaurant_longitude
          );
          if (dbLat !== null && dbLng !== null && isValidLatLng(dbLat, dbLng)) {
            restaurantLat = dbLat;
            restaurantLng = dbLng;
          }
          restaurantId = activeRow.id ?? null;
          restaurantName = activeRow.name ?? restaurantName;
          restaurantAddress = activeRow.address ?? restaurantAddress;
          restaurantMapsUrl = activeRow.maps_url ?? restaurantMapsUrl;
        }
      } catch {
        // Keep config defaults
      }
    }

    let distanceMeters: number | null = null;
    let durationSeconds: number | null = null;
    let durationRaw: string | null = null;
    let distanceSource: 'road' | 'haversine' = 'haversine';

    // 1. Primary: Google Maps Routes API (when secret configured)
    if (googleMapsApiKey) {
      try {
        const routesRes = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleMapsApiKey,
            'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
            'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
          },
          body: JSON.stringify({
            origin: {
              location: {
                latLng: { latitude: restaurantLat, longitude: restaurantLng },
              },
            },
            destination: {
              location: {
                latLng: { latitude: customerLat, longitude: customerLng },
              },
            },
            travelMode: 'DRIVE',
          }),
        });
        if (routesRes.ok) {
          const routesData = await routesRes.json().catch(() => ({}));
          const firstRoute = Array.isArray(routesData?.routes) ? routesData.routes[0] : null;
          if (
            firstRoute &&
            typeof firstRoute.distanceMeters === 'number' &&
            Number.isFinite(firstRoute.distanceMeters)
          ) {
            distanceMeters = Math.max(0, Math.round(firstRoute.distanceMeters));
            durationRaw = firstRoute.duration ?? null;
            const parsedSec = durationRaw ? parseInt(String(durationRaw).replace(/s$/i, ''), 10) : NaN;
            durationSeconds = Number.isFinite(parsedSec) ? parsedSec : null;
            distanceSource = 'road';
          }
        }
      } catch {
        // Fall through to OSRM
      }
    }

    // 2. Secondary road distance: OSRM public driving API
    if (distanceMeters === null) {
      const osrm = await computeOsrmDrivingDistance(
        restaurantLat,
        restaurantLng,
        customerLat,
        customerLng
      );
      if (osrm) {
        distanceMeters = osrm.distanceMeters;
        durationSeconds = osrm.durationSeconds;
        durationRaw = osrm.durationSeconds ? `${osrm.durationSeconds}s` : null;
        distanceSource = 'road';
      }
    }

    // 3. Final fallback: Haversine straight-line distance
    const haversineKm = calculateHaversineKm(restaurantLat, restaurantLng, customerLat, customerLng);
    if (distanceMeters === null) {
      distanceMeters = Math.max(0, Math.round(haversineKm * 1000));
      distanceSource = 'haversine';
    }

    const distanceKm = Number((distanceMeters / 1000).toFixed(2));
    const maxRadiusKm = DEFAULT_MAX_DELIVERY_KM;

    const eligible = true;
    const deliveryCharge = distanceKm > 0 ? Math.max(1, Math.round(distanceKm * RATE_PER_KM_INR)) : 0;
    const { durationText } = formatDurationFromSeconds(durationSeconds);

    const eligibilityMessage = `Great! We deliver to your location (${distanceKm.toFixed(1)} km • Unlimited Distance).`;

    return jsonResponse({
      success: true,
      eligible,
      delivery_available: eligible,
      radius_restriction_enabled: false,
      distance_source: distanceSource,
      haversine_km: haversineKm,
      max_radius_km: maxRadiusKm,
      distance_meters: distanceMeters,
      distance_km: distanceKm,
      billable_km: distanceKm,
      rate_per_km: RATE_PER_KM_INR,
      delivery_charge: deliveryCharge,
      delivery_fee: deliveryCharge,
      pricing_tier_label: `${distanceKm.toFixed(1)} km × ₹${RATE_PER_KM_INR}/km`,
      duration: durationRaw,
      duration_seconds: durationSeconds,
      duration_text: durationText,
      eligibility_message: eligibilityMessage,
      restaurant: {
        id: restaurantId,
        name: restaurantName,
        address: restaurantAddress,
        latitude: restaurantLat,
        longitude: restaurantLng,
        maps_url: restaurantMapsUrl,
      },
      customer: {
        latitude: customerLat,
        longitude: customerLng,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected delivery calculation error.';
    return jsonResponse(
      {
        success: false,
        eligible: false,
        code: 'EDGE_FUNCTION_ERROR',
        error: message,
      },
      500
    );
  }
});
