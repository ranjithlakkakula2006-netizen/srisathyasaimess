import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Sri Sathya Sai Mess, Alair, Telangana fallback coordinates
const ALAIR_RESTAURANT_LAT = 17.6529488;
const ALAIR_RESTAURANT_LNG = 79.072832;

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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      {
        success: false,
        eligible: false,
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
          eligible: false,
          code: 'INVALID_PAYLOAD',
          error: 'Valid JSON payload with customer_latitude and customer_longitude is required.',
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
          error: 'Valid customer GPS coordinates are required.',
        },
        400
      );
    }

    const maxRadiusKm = 0;

    let restaurantLat = ALAIR_RESTAURANT_LAT;
    let restaurantLng = ALAIR_RESTAURANT_LNG;
    let restaurantName = 'Sri Sathya Sai Mess, Alair';

    const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim();
    const supabaseServiceKey =
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || Deno.env.get('SUPABASE_ANON_KEY')?.trim();

    if (supabaseUrl && supabaseServiceKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const tableName = Deno.env.get('SUPABASE_RESTAURANT_TABLE')?.trim() || 'restaurants';
        const restaurantCols =
          tableName === 'restaurants'
            ? 'id, name, latitude, longitude, is_active'
            : 'id, name, latitude, longitude, lat, lng, lon, is_active';
        const { data: rows } = await supabase.from(tableName).select(restaurantCols).limit(5);
        const activeRow =
          (Array.isArray(rows) ? rows.find((r) => r?.is_active !== false) || rows[0] : null) || null;
        if (activeRow) {
          const rLat = parseFiniteCoord(activeRow.latitude ?? activeRow.lat);
          const rLng = parseFiniteCoord(activeRow.longitude ?? activeRow.lng ?? activeRow.lon);
          if (isValidLatLng(rLat, rLng)) {
            restaurantLat = rLat!;
            restaurantLng = rLng!;
          }
          if (typeof activeRow.name === 'string' && activeRow.name.trim()) {
            restaurantName = activeRow.name.trim();
          }
        }
      } catch {
        // Fallback silently to verified Alair restaurant coordinates
      }
    }

    const haversineKm = calculateHaversineKm(restaurantLat, restaurantLng, customerLat, customerLng);
    const eligible = true;

    return jsonResponse(
      {
        success: true,
        eligible,
        delivery_available: eligible,
        radius_restriction_enabled: false,
        haversine_km: haversineKm,
        max_radius_km: maxRadiusKm,
        message: 'Great! We deliver to any distance.',
        restaurant: {
          name: restaurantName,
          latitude: restaurantLat,
          longitude: restaurantLng,
        },
        customer: {
          latitude: customerLat,
          longitude: customerLng,
        },
      },
      200
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to validate delivery radius.';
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
