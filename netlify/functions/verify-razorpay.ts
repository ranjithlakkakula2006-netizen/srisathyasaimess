import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

interface NetlifyEvent {
  httpMethod?: string;
  body?: string | null;
  headers?: Record<string, string | undefined>;
}

const DEFAULT_ORIGIN = {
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
  _ratePerKm = 7
): { fee: number; tierLabel: string } {
  const safeDist = Math.max(0, Number(distanceKm) || 0);
  const safeRate = 7;
  const fee = safeDist > 0 ? Math.max(1, Math.round(safeDist * safeRate)) : 0;

  return {
    fee,
    tierLabel: `${safeDist.toFixed(1)} km × ₹${safeRate}/km`,
  };
}

function getOwnerWhatsAppDigits(): string {
  const raw = process.env.RESTAURANT_OWNER_WHATSAPP || process.env.VITE_OWNER_WHATSAPP || '919390876804';
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits || '919390876804';
}

function buildOwnerWhatsAppMessage(order: Record<string, any>, items: any[]): string {
  const itemSummary = items
    .map((i) => `• ${i.item_name} × ${i.quantity} @ ₹${i.unit_price} = ₹${i.total_price}`)
    .join('\n');

  const mapsLinkLine =
    order.location_share_consent === false
      ? 'Customer opted out of GPS coordinate sharing'
      : order.google_maps_url || 'Not captured';

  const orderTimeFormatted = new Date(order.created_at || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const distKmNum =
    order.distance_km !== undefined &&
    order.distance_km !== null &&
    Number.isFinite(Number(order.distance_km))
      ? Number(order.distance_km)
      : null;

  const cleanNotes = String(order.notes || '')
    .replace(/\s*\|\s*Distance:\s*[\d.]+\s*KM(?:\s*\([^)]*\))?/gi, '')
    .replace(/^Distance:\s*[\d.]+\s*KM(?:\s*\([^)]*\))?\s*\|?\s*/i, '')
    .trim();

  const noteParts: string[] = [];
  if (distKmNum !== null && distKmNum > 0) {
    noteParts.push(`Distance: ${distKmNum.toFixed(2)} KM`);
  }
  if (cleanNotes) {
    noteParts.push(cleanNotes);
  }
  const notesLine = noteParts.length > 0 ? `*Order Notes:* ${noteParts.join(' | ')}\n` : '';

  return `🍽️ *Sri Sathya Sai Mess – New Order*
----------------------------------------
*Order ID:* #${order.order_number}
*Customer Name:* ${order.customer_name}
*Customer Mobile:* ${order.customer_phone}
*Delivery Address:* ${order.delivery_address}
*Google Maps Location Link:* ${mapsLinkLine}
----------------------------------------
*Ordered Items & Quantities:*
${itemSummary}
----------------------------------------
*Food Subtotal:* ₹${order.subtotal}
*Delivery Charges:* ₹${Number(order.delivery_fee || 0)} (₹7/km)
${order.discount_amount ? `*Discount:* -₹${order.discount_amount}\n` : ''}*Final Order Total:* ₹${order.final_total}
*Payment Method:* ONLINE PAYMENT (RAZORPAY / UPI)
${order.razorpay_payment_id ? `*Payment ID:* ${order.razorpay_payment_id}\n` : ''}*Order Date & Time:* ${orderTimeFormatted}
${notesLine}----------------------------------------`;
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

  const razorpayOrderId = String(body.razorpay_order_id || '').trim();
  const razorpayPaymentId = String(body.razorpay_payment_id || '').trim();
  const razorpaySignature = String(body.razorpay_signature || '').trim();
  const payload = body.order_payload;

  if (!razorpayOrderId || !razorpayPaymentId || !payload) {
    return jsonResponse(400, { error: 'Missing required payment verification details.' });
  }

  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keySecret) {
    return jsonResponse(503, {
      error: 'RAZORPAY_KEY_SECRET is not configured in Netlify environment variables.',
    });
  }

  if (!razorpaySignature) {
    return jsonResponse(400, { error: 'Missing Razorpay signature.' });
  }

  const expectedHex = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const actualBuf = Buffer.from(razorpaySignature, 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return jsonResponse(400, { error: 'Invalid Razorpay payment signature.' });
  }

  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    return jsonResponse(400, { error: 'Order items cannot be empty.' });
  }

  const cleanPhone = String(payload.customer_phone || '').replace(/\D/g, '').slice(-10);
  if (!String(payload.customer_name || '').trim() || cleanPhone.length !== 10 || !String(payload.delivery_address || '').trim()) {
    return jsonResponse(400, { error: 'Invalid customer name, 10-digit phone, or delivery address.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const authHeader = event.headers?.authorization || event.headers?.Authorization || '';
  const supaJwtHeader = event.headers?.['x-supabase-token'] || event.headers?.['X-Supabase-Token'] || '';
  const bearerJwt =
    supaJwtHeader && supaJwtHeader.includes('.')
      ? supaJwtHeader.trim()
      : authHeader.startsWith('Bearer ') && authHeader.slice(7).includes('.')
      ? authHeader.slice(7).trim()
      : '';

  if (!supabaseUrl || (!serviceRoleKey && !anonKey)) {
    return jsonResponse(503, {
      error: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) must be set in Netlify environment variables.',
    });
  }

  const supabaseAdmin = createClient(
    supabaseUrl,
    serviceRoleKey || anonKey,
    serviceRoleKey || !bearerJwt
      ? { auth: { persistSession: false } }
      : {
          global: { headers: { Authorization: `Bearer ${bearerJwt}` } },
          auth: { persistSession: false },
        }
  );

  // Idempotency & duplicate payment replay protection
  const orderSelectCols =
    'id, order_number, customer_id, customer_name, customer_phone, customer_email, delivery_address, subtotal, delivery_fee, discount_amount, coupon_code, final_total, payment_method, payment_status, order_status, razorpay_order_id, razorpay_payment_id, idempotency_key, notes, created_at, updated_at, items:order_items(id, order_id, food_item_id, item_name, category_name, quantity, unit_price, total_price)';

  const idempotencyKey = String(payload.idempotency_key || '').trim() || null;
  if (idempotencyKey) {
    const { data: existingByIdemp } = await supabaseAdmin
      .from('orders')
      .select(orderSelectCols)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (existingByIdemp) {
      return jsonResponse(200, {
        success: true,
        order: existingByIdemp,
        deduplicated: true,
      });
    }
  }

  const { data: existingByPayment } = await supabaseAdmin
    .from('orders')
    .select(orderSelectCols)
    .eq('razorpay_payment_id', razorpayPaymentId)
    .maybeSingle();
  if (existingByPayment) {
    if (existingByPayment.razorpay_order_id === razorpayOrderId) {
      return jsonResponse(200, {
        success: true,
        order: existingByPayment,
        deduplicated: true,
      });
    }
    return jsonResponse(409, {
      error: 'Duplicate Razorpay payment ID already recorded for another order.',
    });
  }

  // Authoritatively recompute prices & delivery fee
  const itemIds = items.map((i: any) => String(i.food_item_id || '').trim()).filter(Boolean);
  const dbPriceMap = new Map<string, number>();
  if (itemIds.length > 0) {
    const [{ data: foodRows }, { data: menuRows }] = await Promise.all([
      supabaseAdmin.from('food_items').select('id, price').in('id', itemIds),
      supabaseAdmin.from('menu_items').select('id, price').in('id', itemIds),
    ]);
    for (const r of foodRows || []) dbPriceMap.set(String(r.id), Number(r.price));
    for (const r of menuRows || []) {
      if (!dbPriceMap.has(String(r.id))) dbPriceMap.set(String(r.id), Number(r.price));
    }
  }

  let subtotal = 0;
  const sanitizedItems = items.map((item: any) => {
    const fid = String(item.food_item_id || '').trim();
    const qty = Math.max(1, Math.min(100, Math.round(Number(item.quantity) || 1)));
    const unitPrice = dbPriceMap.has(fid) ? dbPriceMap.get(fid)! : Math.max(0, Number(item.unit_price) || 0);
    const totalPrice = Math.round(unitPrice * qty * 100) / 100;
    subtotal += totalPrice;
    return {
      food_item_id: fid,
      item_name: String(item.item_name || 'Dish').slice(0, 120),
      category_name: String(item.category_name || 'Main Menu').slice(0, 80),
      quantity: qty,
      unit_price: unitPrice,
      total_price: totalPrice,
    };
  });
  subtotal = Math.round(subtotal * 100) / 100;

  let origin = DEFAULT_ORIGIN;
  let ratePerKm = 7;
  let pricingMode = 'per_km_round';
  let tiers: any[] | undefined;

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

  let custLat = Number(payload.customer_latitude);
  let custLng = Number(payload.customer_longitude);
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY;
  const rawAddress = String(payload.delivery_address || '').trim();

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
    distanceKm = haversineKm(origin.latitude, origin.longitude, custLat, custLng);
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
              distanceKm = Math.round((meters / 1000) * 100) / 100;
            }
          }
        }
      } catch {
        // Fallback to Haversine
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
            distanceKm = Math.round((meters / 1000) * 100) / 100;
          }
        }
      } catch {
        // Keep Haversine
      }
    }
  }

  const feeCalc = calculateDeliveryFee(distanceKm, 7);

  let discountAmount = 0;
  let validCouponId: string | null = null;
  const couponCode = String(payload.coupon_code || '').trim().toUpperCase();
  if (couponCode) {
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
        validCouponId = coupon.id;
      }
    }
  }

  const finalTotal = Math.max(0, subtotal - discountAmount) + feeCalc.fee;
  const now = new Date().toISOString();
  const orderId = crypto.randomUUID();
  const orderNumber = `SSM-${Math.floor(1000 + Math.random() * 9000)}`;

  const paymentNote = `Razorpay Payment ID: ${razorpayPaymentId}${couponCode ? ` | Coupon: ${couponCode}` : ''}`;
  const combinedNotes = payload.notes ? `${String(payload.notes).trim()} | ${paymentNote}` : paymentNote;

  const orderRow: Record<string, any> = {
    id: orderId,
    order_number: orderNumber,
    customer_id: payload.customer_id || null,
    customer_name: String(payload.customer_name).trim(),
    customer_phone: cleanPhone,
    customer_email: payload.customer_email ? String(payload.customer_email).trim() : null,
    delivery_address: String(payload.delivery_address).trim(),
    location_id: payload.location_id || null,
    customer_latitude: Number.isFinite(custLat) ? custLat : null,
    customer_longitude: Number.isFinite(custLng) ? custLng : null,
    gps_accuracy: Number.isFinite(Number(payload.gps_accuracy)) ? Number(payload.gps_accuracy) : null,
    google_maps_url:
      Number.isFinite(custLat) && Number.isFinite(custLng)
        ? `https://www.google.com/maps?q=${custLat},${custLng}`
        : null,
    distance_km: distanceKm,
    delivery_tier_label: feeCalc.tierLabel,
    location_share_consent: payload.location_share_consent !== false,
    subtotal,
    delivery_fee: feeCalc.fee,
    discount_amount: discountAmount,
    coupon_code: couponCode || null,
    final_total: finalTotal,
    payment_method: 'razorpay_online',
    payment_status: 'paid',
    order_status: 'new',
    razorpay_order_id: razorpayOrderId,
    razorpay_payment_id: razorpayPaymentId,
    razorpay_signature: razorpaySignature,
    payment_verified_at: now,
    idempotency_key: idempotencyKey,
    notes: combinedNotes,
    created_at: now,
    updated_at: now,
  };

  const insertPayload = { ...orderRow };
  let orderErr: any = null;
  for (let attempt = 0; attempt < 15; attempt++) {
    const res = await supabaseAdmin.from('orders').insert([insertPayload]);
    orderErr = res.error;
    if (!orderErr) break;
    const msg = String(orderErr.message || '');
    const colMatch = msg.match(/Could not find the '([^']+)' column/i) || msg.match(/column "([^"]+)"/i);
    if (colMatch?.[1] && colMatch[1] in insertPayload) {
      delete insertPayload[colMatch[1]];
      continue;
    }
    break;
  }

  if (orderErr) {
    return jsonResponse(500, { error: orderErr.message || 'Failed to save verified order.' });
  }

  if (validCouponId) {
    await supabaseAdmin
      .from('birthday_coupons')
      .update({ status: 'redeemed', redeemed_at: now })
      .eq('id', validCouponId);
  }

  const itemRows = sanitizedItems.map((item: any) => ({
    id: crypto.randomUUID(),
    order_id: orderId,
    ...item,
    created_at: now,
  }));
  let itemsPayload = itemRows.map((r: any) => ({ ...r }));
  for (let attempt = 0; attempt < 4; attempt++) {
    const { error: itemsErr } = await supabaseAdmin.from('order_items').insert(itemsPayload);
    if (!itemsErr) break;
    const msg = String(itemsErr.message || '');
    const colMatch = msg.match(/Could not find the '([^']+)' column/i) || msg.match(/column "([^"]+)"/i);
    if (colMatch?.[1] && colMatch[1] in itemsPayload[0]) {
      const col = colMatch[1];
      itemsPayload = itemsPayload.map((r: any) => {
        const copy = { ...r };
        delete copy[col];
        return copy;
      });
      continue;
    }
    break;
  }

  const ownerDigits = getOwnerWhatsAppDigits();
  const waMessage = buildOwnerWhatsAppMessage(orderRow, itemRows);
  const whatsappManualUrl = `https://wa.me/${ownerDigits}?text=${encodeURIComponent(waMessage)}`;
  let whatsappStatus: 'pending' | 'sent' | 'failed' | 'skipped_no_consent' =
    orderRow.location_share_consent === false ? 'skipped_no_consent' : 'pending';

  const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const waToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  if (waPhoneId && waToken && whatsappStatus !== 'skipped_no_consent') {
    try {
      const waResp = await fetch(`https://graph.facebook.com/v19.0/${waPhoneId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${waToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: ownerDigits,
          type: 'text',
          text: { preview_url: true, body: waMessage },
        }),
      });
      whatsappStatus = waResp.ok ? 'sent' : 'failed';
      if (waResp.ok) {
        await supabaseAdmin
          .from('orders')
          .update({ whatsapp_status: 'sent', whatsapp_sent_at: now, updated_at: now })
          .eq('id', orderId);
      }
    } catch {
      whatsappStatus = 'failed';
    }
  }

  return jsonResponse(200, {
    success: true,
    order: {
      ...orderRow,
      order_status: insertPayload.order_status,
      whatsapp_status: whatsappStatus,
      whatsapp_manual_url: whatsappManualUrl,
      items: itemRows,
    },
  });
};
