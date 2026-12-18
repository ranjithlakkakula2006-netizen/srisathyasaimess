import Razorpay from 'razorpay';
import { createClient } from '@supabase/supabase-js';

interface NetlifyEvent {
  httpMethod?: string;
  body?: string | null;
  headers?: Record<string, string | undefined>;
}

const DEFAULT_ORIGIN = {
  id: 'sri-sathya-sai-mess',
  name: 'Sri Sathya Sai Mess (Veg & Non-Veg)',
  address: 'Alair, Saigudem, Telangana 508101, India',
  latitude: 17.6529488,
  longitude: 79.072832,
  rate_per_km: 7,
  max_delivery_meters: 0,
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Customer-Token, X-Supabase-Token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(statusCode: number, body: Record<string, unknown>) {
  return {
    statusCode,
    headers: {
      ...CORS_HEADERS,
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

export function calculateDeliveryFee(
  distanceKm: number,
  ratePerKm = 7
): { fee: number; tierLabel: string; ratePerKm: number } {
  const safeDist = Math.max(0, Number(distanceKm) || 0);
  const safeRate = 7;
  const fee = safeDist > 0 ? Math.max(1, Math.round(safeDist * safeRate)) : 0;

  return {
    fee,
    tierLabel: `${safeDist.toFixed(1)} km × ₹${safeRate}/km`,
    ratePerKm: safeRate,
  };
}

export const handler = async (event: NetlifyEvent) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' }, body: '' };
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

  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) {
    return jsonResponse(400, { error: 'Cart is empty.' });
  }

  for (const item of items) {
    const qty = Number(item?.quantity);
    const price = Number(item?.unit_price);
    if (!Number.isFinite(qty) || qty < 1 || qty > 100 || !Number.isFinite(price) || price < 0) {
      return jsonResponse(400, { error: 'Invalid item quantity or unit price.' });
    }
  }

  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret) {
    return jsonResponse(503, {
      error:
        'Online Razorpay payment is not configured yet. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Netlify Environment variables or select Cash on Delivery.',
    });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  const supabaseAdmin =
    supabaseUrl && supabaseKey
      ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } })
      : null;

  // 1. Authoritative item prices from DB when available
  const itemIds = items
    .map((i: any) => String(i.food_item_id || '').trim())
    .filter(Boolean);

  const dbPriceMap = new Map<string, number>();
  if (supabaseAdmin && itemIds.length > 0) {
    const [{ data: foodRows }, { data: menuRows }] = await Promise.all([
      supabaseAdmin.from('food_items').select('id, price, is_available').in('id', itemIds),
      supabaseAdmin.from('menu_items').select('id, price, available').in('id', itemIds),
    ]);
    for (const r of foodRows || []) {
      if (r.is_available === false) {
        return jsonResponse(400, { error: 'One or more selected items are currently sold out.' });
      }
      dbPriceMap.set(String(r.id), Number(r.price));
    }
    for (const r of menuRows || []) {
      if (r.available === false && !dbPriceMap.has(String(r.id))) {
        return jsonResponse(400, { error: 'One or more selected items are currently sold out.' });
      }
      if (!dbPriceMap.has(String(r.id))) {
        dbPriceMap.set(String(r.id), Number(r.price));
      }
    }
  }

  let subtotal = 0;
  for (const item of items) {
    const fid = String(item.food_item_id || '').trim();
    const authoritativePrice = dbPriceMap.has(fid) ? dbPriceMap.get(fid)! : Number(item.unit_price);
    subtotal += authoritativePrice * Number(item.quantity);
  }
  subtotal = Math.round(subtotal * 100) / 100;

  // 2. Delivery distance & proportional ₹7/km fee (unlimited kilometers allowed)
  let origin = DEFAULT_ORIGIN;
  let ratePerKm = 7;
  let pricingMode = 'per_km_round';
  let tiers: any[] | undefined;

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
        .select('id, tiers, above_10km_mode, above_10km_flat_fee, above_10km_per_km_rate')
        .eq('id', 'default')
        .maybeSingle(),
    ]);
    if (restRow && typeof restRow.latitude === 'number' && typeof restRow.longitude === 'number') {
      origin = { ...DEFAULT_ORIGIN, ...restRow };
      if (Number.isFinite(Number(restRow.rate_per_km))) {
        ratePerKm = Number(restRow.rate_per_km);
      }
    }
    if (pricingRow) {
      if (pricingRow.above_10km_mode) pricingMode = String(pricingRow.above_10km_mode);
      if (Array.isArray(pricingRow.tiers) && pricingRow.tiers.length > 0) tiers = pricingRow.tiers;
      if (Number.isFinite(Number(pricingRow.above_10km_per_km_rate))) {
        ratePerKm = Number(pricingRow.above_10km_per_km_rate);
      }
    }
  }

  let custLat = Number(body.customer_latitude);
  let custLng = Number(body.customer_longitude);
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY;
  const rawAddress = String(body.delivery_address || '').trim();

  if ((!Number.isFinite(custLat) || !Number.isFinite(custLng) || (custLat === 0 && custLng === 0)) && rawAddress) {
    if (mapsKey) {
      try {
        const geoRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(rawAddress)}&components=country:IN&key=${encodeURIComponent(mapsKey)}`
        );
        if (geoRes.ok) {
          const geoText = await geoRes.text();
          const geoData = geoText ? JSON.parse(geoText) : {};
          const loc = geoData?.results?.[0]?.geometry?.location;
          if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
            custLat = Number(loc.lat);
            custLng = Number(loc.lng);
          }
        }
      } catch {
        // Fallback to Nominatim
      }
    }
    if (!Number.isFinite(custLat) || !Number.isFinite(custLng) || (custLat === 0 && custLng === 0)) {
      try {
        const nomRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(rawAddress)}`,
          { headers: { 'User-Agent': 'SriSathyaSaiMess/1.0' } }
        );
        if (nomRes.ok) {
          const nomText = await nomRes.text();
          const rows = nomText ? JSON.parse(nomText) : [];
          if (Array.isArray(rows) && rows[0]) {
            custLat = Number(rows[0].lat);
            custLng = Number(rows[0].lon);
          }
        }
      } catch {
        // Ignore geocode failure
      }
    }
  }

  let distanceKm = 0;
  if (Number.isFinite(custLat) && Number.isFinite(custLng) && !(custLat === 0 && custLng === 0)) {
    let rawKm = haversineKm(origin.latitude, origin.longitude, custLat, custLng);
    if (mapsKey) {
      try {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${origin.latitude},${origin.longitude}&destinations=${custLat},${custLng}&mode=driving&key=${encodeURIComponent(mapsKey)}`
        );
        if (gRes.ok) {
          const gText = await gRes.text();
          if (gText) {
            const gData = JSON.parse(gText);
            const meters = gData?.rows?.[0]?.elements?.[0]?.distance?.value;
            if (typeof meters === 'number' && meters > 0) {
              rawKm = Math.round((meters / 1000) * 100) / 100;
            }
          }
        }
      } catch {
        // Fallback to OSRM / Haversine
      }
    } else {
      try {
        const osrmRes = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${origin.longitude},${origin.latitude};${custLng},${custLat}?overview=false`
        );
        if (osrmRes.ok) {
          const osrmText = await osrmRes.text();
          const osrmData = osrmText ? JSON.parse(osrmText) : {};
          const meters = osrmData?.routes?.[0]?.distance;
          if (typeof meters === 'number' && meters > 0) {
            rawKm = Math.round((meters / 1000) * 100) / 100;
          }
        }
      } catch {
        // Keep Haversine
      }
    }
    distanceKm = rawKm;
  }

  const feeCalc = calculateDeliveryFee(distanceKm, 7);

  // 3. Optional Birthday Coupon Discount Validation
  let discountAmount = 0;
  const couponCode = String(body.coupon_code || '').trim().toUpperCase();
  if (couponCode && supabaseAdmin) {
    const { data: coupon } = await supabaseAdmin
      .from('birthday_coupons')
      .select('id, code, status, offer_type, discount_value, min_order_amount, min_order_value, max_discount_amount, max_discount_cap, valid_until')
      .eq('code', couponCode)
      .maybeSingle();

    if (coupon) {
      const minOrder = Number(coupon.min_order_amount ?? coupon.min_order_value ?? 0);
      if (
        coupon.status === 'active' &&
        (!coupon.valid_until || new Date(coupon.valid_until).getTime() >= Date.now()) &&
        subtotal >= minOrder
      ) {
        const val = Number(coupon.discount_value || 0);
        const maxCap = Number(coupon.max_discount_amount ?? coupon.max_discount_cap ?? 0);
        if (coupon.offer_type === 'flat_discount' || coupon.offer_type === 'flat' || coupon.offer_type === 'fixed') {
          discountAmount = Math.min(subtotal, Math.max(0, val));
        } else if (coupon.offer_type === 'percentage_discount' || coupon.offer_type === 'percentage') {
          discountAmount = Math.round((subtotal * Math.max(0, val)) / 100);
          if (maxCap > 0) discountAmount = Math.min(discountAmount, maxCap);
          discountAmount = Math.min(subtotal, discountAmount);
        }
      }
    }
  }

  const calculatedTotal = Math.max(0, subtotal - discountAmount) + feeCalc.fee;
  const amountPaise = Math.round(calculatedTotal * 100);
  if (amountPaise <= 0) {
    return jsonResponse(400, { error: 'Payable total must be greater than zero.' });
  }

  try {
    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const rzpOrder = await razorpay.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: String(body.receipt || `rcpt_${Date.now()}`).slice(0, 40),
      notes: {
        restaurant: 'Sri Sathya Sai Mess',
        distance_km: String(distanceKm),
      },
    });

    return jsonResponse(200, {
      order_id: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency || 'INR',
      key_id: keyId,
      calculated_total: calculatedTotal,
      subtotal,
      discount_amount: discountAmount,
      distance_km: distanceKm,
      delivery_fee: feeCalc.fee,
      rate_per_km: feeCalc.ratePerKm,
      pricing_tier_label: feeCalc.tierLabel,
      max_radius_km: 0,
      eligible: true,
    });
  } catch (err: any) {
    return jsonResponse(502, {
      error: err?.error?.description || err?.message || 'Razorpay order creation failed.',
    });
  }
};
