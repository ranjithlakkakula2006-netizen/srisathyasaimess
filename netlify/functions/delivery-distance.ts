import { createClient } from '@supabase/supabase-js';

interface NetlifyEvent {
  httpMethod?: string;
  body?: string | null;
}

const DEFAULT_ORIGIN = {
  id: 'sri-sathya-sai-mess',
  name: 'Sri Sathya Sai Mess (Veg & Non-Veg)',
  address: 'Alair, Saigudem, Telangana 508101, India',
  latitude: 17.6529488,
  longitude: 79.072832,
  rate_per_km: 7,
};

const DEFAULT_TIERS = [
  { id: 'tier-1', label: '0 - 2 KM', min_km: 0, max_km: 2, fee: 15, is_free: false },
  { id: 'tier-2', label: '2 - 5 KM', min_km: 2, max_km: 5, fee: 25, is_free: false },
  { id: 'tier-3', label: '5 - 8 KM', min_km: 5, max_km: 8, fee: 40, is_free: false },
  { id: 'tier-4', label: '8 - 10 KM', min_km: 8, max_km: 10, fee: 55, is_free: false },
];

function jsonResponse(statusCode: number, body: Record<string, unknown>) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export const handler = async (event: NetlifyEvent) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method Not Allowed' });
  }

  let body: any = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return jsonResponse(400, { error: 'Invalid JSON request body.' });
  }

  const mapsKey = process.env.GOOGLE_MAPS_API_KEY || '';
  const action = String(body.action || 'calculate-distance');

  // 1. Address Autocomplete
  if (action === 'autocomplete') {
    const input = String(body.input || '').trim();
    if (input.length < 3) return jsonResponse(200, { suggestions: [] });

    if (mapsKey) {
      try {
        const res = await fetch(
          `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(input)}&components=country:in&key=${encodeURIComponent(mapsKey)}`
        );
        if (res.ok) {
          const text = await res.text();
          const data = text ? JSON.parse(text) : {};
          if (data.status === 'OVER_QUERY_LIMIT') {
            return jsonResponse(429, { suggestions: [], quota_exceeded: true });
          }
          const suggestions = (data.predictions || []).map((p: any) => ({
            place_id: p.place_id,
            description: p.description,
            main_text: p.structured_formatting?.main_text || p.description,
            secondary_text: p.structured_formatting?.secondary_text || '',
          }));
          return jsonResponse(200, { suggestions });
        }
      } catch {
        // Fallback to Nominatim below
      }
    }

    try {
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(input)}`,
        { headers: { 'User-Agent': 'SriSathyaSaiMess/1.0' } }
      );
      if (nomRes.ok) {
        const text = await nomRes.text();
        const rows = text ? JSON.parse(text) : [];
        const suggestions = Array.isArray(rows)
          ? rows.map((r: any, idx: number) => ({
              place_id: `osm_${r.place_id || idx}`,
              description: String(r.display_name || ''),
              main_text: String(r.name || r.display_name || '').split(',')[0],
              secondary_text: String(r.display_name || '').split(',').slice(1).join(',').trim(),
            }))
          : [];
        return jsonResponse(200, { suggestions });
      }
    } catch {
      return jsonResponse(200, { suggestions: [] });
    }
    return jsonResponse(200, { suggestions: [] });
  }

  // 2. Reverse Geocode
  if (action === 'reverse-geocode') {
    const lat = Number(body.latitude);
    const lng = Number(body.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return jsonResponse(400, { error: 'Valid latitude and longitude are required.' });
    }

    if (mapsKey) {
      try {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(mapsKey)}`
        );
        if (gRes.ok) {
          const text = await gRes.text();
          const gData = text ? JSON.parse(text) : {};
          const first = gData.results?.[0];
          if (first) {
            const comps = first.address_components || [];
            const city =
              comps.find((c: any) => c.types?.includes('locality'))?.long_name ||
              comps.find((c: any) => c.types?.includes('administrative_area_level_2'))?.long_name ||
              '';
            const pincode = comps.find((c: any) => c.types?.includes('postal_code'))?.long_name || '';
            return jsonResponse(200, {
              address: first.formatted_address,
              city,
              pincode,
            });
          }
        }
      } catch {
        // Fallback to Nominatim
      }
    }

    try {
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
        { headers: { 'User-Agent': 'SriSathyaSaiMess/1.0' } }
      );
      if (nomRes.ok) {
        const text = await nomRes.text();
        const data = text ? JSON.parse(text) : {};
        return jsonResponse(200, {
          address: data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          city: data.address?.city || data.address?.town || data.address?.village || '',
          pincode: data.address?.postcode || '',
        });
      }
    } catch {
      // ignore
    }

    return jsonResponse(200, {
      address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      city: '',
      pincode: '',
    });
  }

  // 3. Calculate Delivery Distance & Fee
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const supabaseAdmin =
    supabaseUrl && serviceRoleKey
      ? createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
      : null;

  let origin: any = DEFAULT_ORIGIN;
  let ratePerKm = Number(DEFAULT_ORIGIN.rate_per_km || 7);
  const maxRadiusKm = 0;
  const radiusRestrictionEnabled = false;

  if (supabaseAdmin) {
    const [{ data: restRow }, { data: pricingRow }] = await Promise.all([
      supabaseAdmin
        .from('restaurants')
        .select('id, name, address, maps_url, latitude, longitude, rate_per_km, is_active')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from('delivery_pricing_config')
        .select('id, above_10km_per_km_rate')
        .eq('id', 'default')
        .maybeSingle(),
    ]);
    if (restRow && typeof restRow.latitude === 'number' && typeof restRow.longitude === 'number') {
      origin = restRow;
      if (Number.isFinite(Number(restRow.rate_per_km))) {
        ratePerKm = Number(restRow.rate_per_km);
      }
    }
    if (pricingRow && Number.isFinite(Number(pricingRow.above_10km_per_km_rate))) {
      ratePerKm = Number(pricingRow.above_10km_per_km_rate);
    }
  }

  let destLat = Number(body.customer_latitude);
  let destLng = Number(body.customer_longitude);
  let confirmedAddress = String(body.delivery_address || body.address || '').trim();

  if ((!Number.isFinite(destLat) || !Number.isFinite(destLng)) && confirmedAddress) {
    if (mapsKey) {
      try {
        const geoUrl = body.place_id
          ? `https://maps.googleapis.com/maps/api/geocode/json?place_id=${encodeURIComponent(body.place_id)}&key=${encodeURIComponent(mapsKey)}`
          : `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(confirmedAddress)}&components=country:IN&key=${encodeURIComponent(mapsKey)}`;
        const gRes = await fetch(geoUrl);
        if (gRes.ok) {
          const text = await gRes.text();
          const gData = text ? JSON.parse(text) : {};
          const loc = gData.results?.[0]?.geometry?.location;
          if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
            destLat = loc.lat;
            destLng = loc.lng;
            confirmedAddress = gData.results[0].formatted_address || confirmedAddress;
          }
        }
      } catch {
        // fallback below
      }
    }

    if (!Number.isFinite(destLat) || !Number.isFinite(destLng)) {
      try {
        const nomRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(confirmedAddress)}`,
          { headers: { 'User-Agent': 'SriSathyaSaiMess/1.0' } }
        );
        if (nomRes.ok) {
          const text = await nomRes.text();
          const rows = text ? JSON.parse(text) : [];
          if (Array.isArray(rows) && rows[0]) {
            destLat = Number(rows[0].lat);
            destLng = Number(rows[0].lon);
            confirmedAddress = rows[0].display_name || confirmedAddress;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  if (!Number.isFinite(destLat) || !Number.isFinite(destLng)) {
    return jsonResponse(400, {
      ok: false,
      error: 'Unable to resolve delivery coordinates. Please refine your address or enable GPS.',
    });
  }

  const haversineDistanceKm = haversineKm(origin.latitude, origin.longitude, destLat, destLng);
  let distanceKm = haversineDistanceKm;
  let durationText = `${Math.max(5, Math.round(distanceKm * 2.5))} mins`;
  let routePolyline: string | null = null;
  let distanceSource: 'road' | 'haversine' = 'haversine';

  if (mapsKey) {
    try {
      const dirRes = await fetch(
        `https://maps.googleapis.com/maps/api/directions/json?origin=${origin.latitude},${origin.longitude}&destination=${destLat},${destLng}&mode=driving&key=${encodeURIComponent(mapsKey)}`
      );
      if (dirRes.ok) {
        const text = await dirRes.text();
        const dirData = text ? JSON.parse(text) : {};
        const leg = dirData.routes?.[0]?.legs?.[0];
        if (leg?.distance?.value) {
          distanceKm = Math.round((leg.distance.value / 1000) * 100) / 100;
          durationText = leg.duration?.text || durationText;
          routePolyline = dirData.routes?.[0]?.overview_polyline?.points || null;
          distanceSource = 'road';
        }
      }
    } catch {
      // Fallback to OSRM / Haversine
    }
  } else {
    try {
      const osrmRes = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${origin.longitude},${origin.latitude};${destLng},${destLat}?overview=false`
      );
      if (osrmRes.ok) {
        const text = await osrmRes.text();
        const osrmData = text ? JSON.parse(text) : {};
        const route = osrmData.routes?.[0];
        if (route?.distance) {
          distanceKm = Math.round((route.distance / 1000) * 100) / 100;
          durationText = `${Math.max(5, Math.round((route.duration || 300) / 60))} mins`;
          distanceSource = 'road';
        }
      }
    } catch {
      // Keep Haversine
    }
  }

  const eligible = true;
  ratePerKm = 7;
  const deliveryFee = distanceKm > 0 ? Math.max(1, Math.round(distanceKm * ratePerKm)) : 0;
  const tierLabel = `${distanceKm.toFixed(1)} km × ₹${ratePerKm}/km`;

  return jsonResponse(200, {
    ok: true,
    eligible,
    delivery_available: eligible,
    radius_restriction_enabled: radiusRestrictionEnabled,
    max_radius_km: maxRadiusKm,
    distance_source: distanceSource,
    haversine_km: haversineDistanceKm,
    distance_km: distanceKm,
    distance_miles: Math.round(distanceKm * 0.621371 * 100) / 100,
    billable_km: distanceKm,
    duration_text: durationText,
    delivery_charge: deliveryFee,
    delivery_fee: deliveryFee,
    rate_per_km: ratePerKm,
    delivery_tier_label: tierLabel,
    pricing_tier_label: tierLabel,
    availability_message: `Deliverable (${distanceKm.toFixed(1)} KM away • Unlimited Distance)`,
    route_polyline: routePolyline,
    customer_latitude: destLat,
    customer_longitude: destLng,
    confirmed_address: confirmedAddress,
    restaurant_origin: origin,
  });
};
