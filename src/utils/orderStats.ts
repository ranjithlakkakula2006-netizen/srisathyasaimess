import { Order } from '../types/restaurant';

export function formatISTDateYYYYMMDD(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(d);
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  return `${year}-${month}-${day}`;
}

export interface AdminOrderStats {
  total_orders: number;
  new_orders: number;
  pending_orders: number;
  confirmed_orders: number;
  preparing_orders: number;
  out_for_delivery_orders: number;
  completed_orders: number;
  cancelled_orders: number;
  total_sales: number;
  today_orders_count: number;
  today_sales: number;
  online_orders_count: number;
  online_sales: number;
  cod_orders_count: number;
  cod_sales: number;
  paid_orders_count: number;
  pending_payment_orders_count: number;
}

export function isOrderCountableInRevenue(order: Pick<Order, 'order_status' | 'payment_status' | 'payment_method'>): boolean {
  const isCancelled = order.order_status === 'cancelled';
  const isFailedOrRefunded = order.payment_status === 'failed' || order.payment_status === 'refunded';
  if (isCancelled || isFailedOrRefunded) return false;
  const isOnline = order.payment_method === 'razorpay_online' || order.payment_method === 'upi';
  if (isOnline && order.payment_status !== 'paid') return false;
  return true;
}

export function computeAdminOrderStats(ordersList: Order[], referenceTodayIst?: string): AdminOrderStats {
  const todayIst = referenceTodayIst || formatISTDateYYYYMMDD(new Date().toISOString());
  const nextStats: AdminOrderStats = {
    total_orders: ordersList.length,
    new_orders: 0,
    pending_orders: 0,
    confirmed_orders: 0,
    preparing_orders: 0,
    out_for_delivery_orders: 0,
    completed_orders: 0,
    cancelled_orders: 0,
    total_sales: 0,
    today_orders_count: 0,
    today_sales: 0,
    online_orders_count: 0,
    online_sales: 0,
    cod_orders_count: 0,
    cod_sales: 0,
    paid_orders_count: 0,
    pending_payment_orders_count: 0,
  };

  for (const o of ordersList) {
    const total = Number(o.final_total || 0);
    const st = o.order_status;
    const ps = o.payment_status;
    const isCancelled = st === 'cancelled';
    const isFailedOrRefunded = ps === 'failed' || ps === 'refunded';
    const isOnline = o.payment_method === 'razorpay_online' || o.payment_method === 'upi';
    const isPaid = ps === 'paid';
    const countableRevenue = isOrderCountableInRevenue(o);

    if (st === 'new' || st === 'order_placed') nextStats.new_orders++;
    else if (st === 'confirmed' || st === 'order_confirmed') nextStats.confirmed_orders++;
    else if (st === 'preparing' || st === 'ready_for_delivery') nextStats.preparing_orders++;
    else if (st === 'out_for_delivery') nextStats.out_for_delivery_orders++;
    else if (st === 'delivered') nextStats.completed_orders++;
    else if (isCancelled) nextStats.cancelled_orders++;

    if (st !== 'delivered' && !isCancelled) {
      nextStats.pending_orders++;
    }

    if (countableRevenue) {
      nextStats.total_sales += total;
      if (formatISTDateYYYYMMDD(o.created_at) === todayIst) {
        nextStats.today_orders_count++;
        nextStats.today_sales += total;
      }
    } else if (!isCancelled && !isFailedOrRefunded && formatISTDateYYYYMMDD(o.created_at) === todayIst) {
      nextStats.today_orders_count++;
    }

    if (isOnline) {
      nextStats.online_orders_count++;
      if (!isCancelled && isPaid) nextStats.online_sales += total;
    } else {
      nextStats.cod_orders_count++;
      if (!isCancelled && !isFailedOrRefunded) nextStats.cod_sales += total;
    }

    if (isPaid && !isCancelled) {
      nextStats.paid_orders_count++;
    } else if (ps === 'pending' && !isCancelled) {
      nextStats.pending_payment_orders_count++;
    }
  }

  return nextStats;
}
