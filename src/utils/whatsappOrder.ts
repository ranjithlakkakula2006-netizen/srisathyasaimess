import { Order } from '../types/restaurant';

const DEFAULT_OWNER_WHATSAPP = '919701576804';

function normalizeWhatsAppDigits(raw?: string | null): string {
  const digits = String(raw || DEFAULT_OWNER_WHATSAPP).replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits || DEFAULT_OWNER_WHATSAPP;
}

export function buildOwnerWhatsAppOrderUrl(
  order: Order,
  fallbackCoords?: { latitude: number; longitude: number; accuracy?: number | null } | null,
  ownerPhone?: string | null
): string {
  if (order.whatsapp_manual_url && order.whatsapp_manual_url.startsWith('https://')) {
    return order.whatsapp_manual_url;
  }

  const lat = order.customer_latitude ?? fallbackCoords?.latitude;
  const lng = order.customer_longitude ?? fallbackCoords?.longitude;
  const accuracy = order.gps_accuracy ?? fallbackCoords?.accuracy;
  const hasCoords =
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng);

  const mapsLink =
    order.google_maps_url ||
    (hasCoords ? `https://www.google.com/maps?q=${lat},${lng}` : '');

  const locationSummaryParts = [order.city, order.pincode].filter(Boolean);
  const customerLocationSummary = locationSummaryParts.length > 0
    ? locationSummaryParts.join(' - ')
    : hasCoords
    ? `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`
    : 'Address Provided';

  const locationBlock =
    order.location_share_consent === false
      ? `*Customer Location:* ${customerLocationSummary}\n*Google Maps Location Link:* Customer opted out of GPS sharing`
      : hasCoords
      ? `*Customer Location:* ${customerLocationSummary} (${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}${
          accuracy ? `, ±${Math.round(accuracy)}m` : ''
        })\n*Google Maps Location Link:* ${mapsLink}`
      : `*Customer Location:* ${customerLocationSummary}\n*Google Maps Location Link:* Not captured`;

  const itemsText = (order.items || [])
    .map((item) => `• ${item.item_name} × ${item.quantity} @ ₹${item.unit_price} = ₹${item.total_price}`)
    .join('\n');

  const distKmNum = order.distance_km !== undefined && order.distance_km !== null ? Number(order.distance_km) : null;
  const distMilesNum =
    order.distance_miles !== undefined && order.distance_miles !== null
      ? Number(order.distance_miles)
      : distKmNum !== null
      ? Number((distKmNum * 0.621371).toFixed(2))
      : null;
  const rateNum = order.delivery_rate_per_km ?? 7;

  const distanceText =
    distKmNum !== null
      ? `*Driving Distance:* ${distKmNum.toFixed(2)} km / ${distMilesNum?.toFixed(2) ?? (distKmNum * 0.621371).toFixed(2)} miles\n*Delivery Rate:* ₹${rateNum}/km\n`
      : '';

  const paymentMethodLabel =
    order.payment_method === 'razorpay_online'
      ? 'ONLINE PAYMENT (RAZORPAY / UPI)'
      : 'CASH ON DELIVERY';

  const orderTimeFormatted = new Date(order.created_at || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const messageText = `🍽️ *Sri Sathya Sai Mess – New Order*
----------------------------------------
*Order ID:* #${order.order_number}
*Customer Name:* ${order.customer_name}
*Customer Mobile:* ${order.customer_phone}
*Delivery Address:* ${order.delivery_address}
${locationBlock}
----------------------------------------
*Ordered Items & Quantities:*
${itemsText}
----------------------------------------
*Food Subtotal:* ₹${order.subtotal}
${distanceText}*Delivery Charges:* ₹${order.delivery_fee}
${order.discount_amount ? `*Discount:* -₹${order.discount_amount}\n` : ''}*Final Order Total:* ₹${order.final_total}
*Payment Method:* ${paymentMethodLabel}
*Payment Status:* ${String(order.payment_status || 'pending').toUpperCase()}
${order.razorpay_payment_id ? `*Payment ID:* ${order.razorpay_payment_id}\n` : ''}*Order Date & Time:* ${orderTimeFormatted}
${order.notes ? `*Order Notes:* ${order.notes}\n` : ''}----------------------------------------
_Sri Sathya Sai Mess – Veg & Non-Veg • Alair, Saigudem_`;

  return `https://wa.me/${normalizeWhatsAppDigits(ownerPhone)}?text=${encodeURIComponent(messageText)}`;
}

/**
 * Opens WhatsApp directly to the restaurant owner's WhatsApp number with all
 * order details and the customer's live GPS Google Maps link, using a DOM
 * anchor click (without calling window.open or window.alert).
 */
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
