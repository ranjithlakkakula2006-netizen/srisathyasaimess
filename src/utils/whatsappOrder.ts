import { CartItem, Order } from '../types/restaurant';

const DEFAULT_OWNER_WHATSAPP = '919390876804';

function normalizeWhatsAppDigits(raw?: string | null): string {
  const digits = String(raw || DEFAULT_OWNER_WHATSAPP).replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits || DEFAULT_OWNER_WHATSAPP;
}

export function getOwnerTelHref(ownerPhone?: string | null): string {
  const envOwner =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_OWNER_WHATSAPP
      ? String((import.meta as any).env.VITE_OWNER_WHATSAPP)
      : null;
  const digits = normalizeWhatsAppDigits(ownerPhone || envOwner || DEFAULT_OWNER_WHATSAPP);
  return `tel:+${digits}`;
}

function extractOwnerDigitsFromUrl(manualUrl?: string | null): string | null {
  if (!manualUrl) return null;
  const waMeMatch = manualUrl.match(/wa\.me\/(\d{10,15})/);
  if (waMeMatch?.[1]) return waMeMatch[1];
  const phoneMatch = manualUrl.match(/[?&]phone=(\d{10,15})/);
  if (phoneMatch?.[1]) return phoneMatch[1];
  return null;
}

export function buildOwnerWhatsAppMessage(
  order: Order,
  fallbackCoords?: { latitude: number; longitude: number; accuracy?: number | null } | null
): string {
  const lat = order.customer_latitude ?? fallbackCoords?.latitude;
  const lng = order.customer_longitude ?? fallbackCoords?.longitude;
  const hasCoords =
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0);

  const mapsLink =
    order.google_maps_url ||
    (hasCoords ? `https://www.google.com/maps?q=${lat},${lng}` : '');

  const accuracyNum =
    typeof order.gps_accuracy === 'number' && Number.isFinite(order.gps_accuracy)
      ? Math.round(order.gps_accuracy)
      : typeof fallbackCoords?.accuracy === 'number' && Number.isFinite(fallbackCoords.accuracy)
      ? Math.round(fallbackCoords.accuracy)
      : null;

  const mapsLinkLine =
    order.location_share_consent === false
      ? 'Customer opted out of GPS sharing'
      : mapsLink
      ? `${mapsLink}${accuracyNum ? ` (±${accuracyNum}m accuracy)` : ''}`
      : 'Not captured';

  const itemsText = (order.items || [])
    .map((item) => `• ${item.item_name} × ${item.quantity} @ ₹${item.unit_price} = ₹${item.total_price}`)
    .join('\n');

  const distKmNum =
    order.distance_km !== undefined &&
    order.distance_km !== null &&
    Number.isFinite(Number(order.distance_km))
      ? Number(order.distance_km)
      : null;

  const paymentMethodLabel =
    order.payment_method === 'razorpay_online'
      ? 'ONLINE PAYMENT (RAZORPAY / UPI)'
      : 'CASH ON DELIVERY';

  const paymentStatusLabel =
    order.payment_status === 'paid' ? 'PAID (Verified)' : 'PENDING (Pay on Delivery)';

  const orderTimeFormatted = new Date(order.created_at || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const cleanNotes = String(order.notes || '')
    .replace(/\s*\|\s*Distance:\s*[\d.]+\s*KM(?:\s*\([^)]*\))?/gi, '')
    .replace(/^Distance:\s*[\d.]+\s*KM(?:\s*\([^)]*\))?\s*\|?\s*/i, '')
    .trim();

  const noteParts: string[] = [];
  if (distKmNum !== null && distKmNum > 0) {
    noteParts.push(`Distance: ${distKmNum.toFixed(1)} km`);
  }
  if (cleanNotes) {
    noteParts.push(cleanNotes);
  }
  const notesLine = noteParts.length > 0 ? `*Order Notes:* ${noteParts.join(' | ')}\n` : '';

  const cityPinParts = [order.city, order.pincode ? `PIN ${order.pincode}` : ''].filter(Boolean);
  const fullAddressLine =
    cityPinParts.length > 0
      ? `${order.delivery_address} (${cityPinParts.join(', ')})`
      : order.delivery_address;

  const emailClean = String(order.customer_email || '').trim();
  const showEmail =
    emailClean && !emailClean.endsWith('@phone.local') && !emailClean.endsWith('@saisaimess.local');
  const emailLine = showEmail ? `*Customer Email:* ${emailClean}\n` : '';

  const deliveryFeeNum = Number(order.delivery_charge ?? order.delivery_fee ?? 0);
  const grandTotalNum = Number(order.total_amount ?? order.final_total ?? 0);
  const distanceLine =
    distKmNum !== null && distKmNum > 0
      ? `*Delivery Distance:* ${distKmNum.toFixed(1)} km (₹7/km)\n`
      : '';
  const deliveryLine = `*Delivery charge:* ₹${deliveryFeeNum}`;
  const discountLine = order.discount_amount
    ? `*Discount${order.coupon_code ? ` (${order.coupon_code})` : ''}:* -₹${order.discount_amount}\n`
    : '';
  const coordsLine = hasCoords ? `*GPS Coordinates:* ${lat.toFixed(6)}, ${lng.toFixed(6)}\n` : '';

  return `🍽️ *Sri Sathya Sai Mess – New Order*
----------------------------------------
*Order ID:* #${order.order_number}
*Customer Name:* ${order.customer_name}
*Customer Mobile:* ${order.customer_phone}
${emailLine}*Delivery Address:* ${fullAddressLine}
${coordsLine}*Google Maps Location Link:* ${mapsLinkLine}
${distanceLine}----------------------------------------
*Ordered Items & Quantities:*
${itemsText}
----------------------------------------
*Item total (subtotal):* ₹${order.subtotal}
${deliveryLine}
${discountLine}*Grand total:* ₹${grandTotalNum}
*Payment Method:* ${paymentMethodLabel}
*Payment Status:* ${paymentStatusLabel}
${order.razorpay_payment_id ? `*Payment ID:* ${order.razorpay_payment_id}\n` : ''}*Order Date & Time:* ${orderTimeFormatted}
${notesLine}----------------------------------------`;
}

export function buildOwnerWhatsAppOrderUrl(
  order: Order,
  fallbackCoords?: { latitude: number; longitude: number; accuracy?: number | null } | null,
  ownerPhone?: string | null
): string {
  const extractedDigits = extractOwnerDigitsFromUrl(order.whatsapp_manual_url);
  const envOwner =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_OWNER_WHATSAPP
      ? String((import.meta as any).env.VITE_OWNER_WHATSAPP)
      : null;
  const targetDigits = normalizeWhatsAppDigits(
    ownerPhone ||
      envOwner ||
      (extractedDigits && extractedDigits !== '919701576804' ? extractedDigits : DEFAULT_OWNER_WHATSAPP)
  );
  const messageText = buildOwnerWhatsAppMessage(order, fallbackCoords);
  return `https://wa.me/${targetDigits}?text=${encodeURIComponent(messageText)}`;
}

/**
 * Opens WhatsApp directly to the restaurant owner's WhatsApp number with all
 * order details and the customer's live GPS Google Maps link, using a DOM
 * anchor click (without calling window.open or window.alert).
 */
export function getOwnerWhatsAppDisplayNumber(ownerPhone?: string | null): string {
  const envOwner =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_OWNER_WHATSAPP
      ? String((import.meta as any).env.VITE_OWNER_WHATSAPP)
      : null;
  const digits = normalizeWhatsAppDigits(ownerPhone || envOwner || DEFAULT_OWNER_WHATSAPP);
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

export async function triggerOwnerWhatsAppAutoSend(
  order: Order,
  fallbackCoords?: { latitude: number; longitude: number; accuracy?: number | null } | null
): Promise<{
  sent_via_api: boolean;
  whatsapp_status: Order['whatsapp_status'];
  manual_url: string;
  owner_phone: string;
  error?: string | null;
}> {
  const fallbackManualUrl = buildOwnerWhatsAppOrderUrl(order, fallbackCoords);
  try {
    const res = await fetch('/api/notifications/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: order.id || order.order_number,
        order_number: order.order_number,
        order: {
          ...order,
          customer_latitude: order.customer_latitude ?? fallbackCoords?.latitude,
          customer_longitude: order.customer_longitude ?? fallbackCoords?.longitude,
          gps_accuracy: order.gps_accuracy ?? fallbackCoords?.accuracy ?? undefined,
        },
      }),
      keepalive: true,
    });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const data = await res.json();
      const sentViaApi = data?.status === 'sent_via_api' || data?.whatsapp_status === 'sent';
      return {
        sent_via_api: sentViaApi,
        whatsapp_status: data?.whatsapp_status || (sentViaApi ? 'sent' : 'failed'),
        manual_url: data?.manual_url || fallbackManualUrl,
        owner_phone: data?.owner_phone || DEFAULT_OWNER_WHATSAPP,
        error: data?.whatsapp_error || null,
      };
    }
  } catch {
    // Fall back to direct WhatsApp link below
  }

  return {
    sent_via_api: false,
    whatsapp_status: 'pending',
    manual_url: fallbackManualUrl,
    owner_phone: DEFAULT_OWNER_WHATSAPP,
    error: null,
  };
}

export function openOwnerWhatsAppForOrder(
  order: Order,
  fallbackCoords?: { latitude: number; longitude: number; accuracy?: number | null } | null
): string {
  const whatsappUrl = buildOwnerWhatsAppOrderUrl(order, fallbackCoords);

  if (typeof document !== 'undefined') {
    const anchor = document.createElement('a');
    anchor.href = whatsappUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  }

  return whatsappUrl;
}

export interface QuickWhatsAppOrderParams {
  cart?: CartItem[];
  subtotal?: number;
  deliveryFee?: number;
  finalTotal?: number;
  distanceKm?: number | null;
  ratePerKm?: number;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  coords?: { latitude: number; longitude: number } | null;
  ownerPhone?: string | null;
}

/**
 * Builds a 1-click WhatsApp URL with the requested quick-order message
 * directed exclusively to the restaurant owner's WhatsApp number (+91 9390876804).
 */
export function buildQuickWhatsAppOrderUrl(params: QuickWhatsAppOrderParams = {}): string {
  const envOwner =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_OWNER_WHATSAPP
      ? String((import.meta as any).env.VITE_OWNER_WHATSAPP)
      : null;
  const targetDigits = normalizeWhatsAppDigits(
    params.ownerPhone || envOwner || DEFAULT_OWNER_WHATSAPP
  );

  const shortMessage =
    'I would like to order food from Sri Sathya Sai Mess. Please share the menu and help me place my order. 🍽️';

  return `https://wa.me/${targetDigits}?text=${encodeURIComponent(shortMessage)}`;
}
