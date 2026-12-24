import { CoinRewardCoupon, CoinTransaction, CustomerCoinsSummary } from '../types/restaurant';

export const COINS_PER_ORDER = 10;
export const COINS_FOR_REWARD_COUPON = 100;
export const REWARD_COUPON_DISCOUNT = 100;
export const REWARD_COUPON_PREFIX = 'COINS100-';

const STORAGE_KEY_PREFIX = 'sai_mess_coins_summary_v1_';

export function buildCustomerCoinKey(input: {
  id?: string | null;
  email?: string | null;
  phone?: string | null;
}): string {
  const email = String(input.email || '').trim().toLowerCase();
  if (email && !email.endsWith('@phone.local') && !email.endsWith('@saisaimess.local')) {
    return `email:${email}`;
  }
  const phone = String(input.phone || '').replace(/\D/g, '').slice(-10);
  if (phone.length === 10) {
    return `phone:${phone}`;
  }
  const id = String(input.id || '').trim();
  if (id) {
    return `id:${id}`;
  }
  return 'guest';
}

export function createEmptyCoinsSummary(customerKey = 'guest'): CustomerCoinsSummary {
  return {
    customer_key: customerKey,
    coins_balance: 0,
    total_coins_earned: 0,
    total_orders_awarded: 0,
    coins_per_order: COINS_PER_ORDER,
    coins_target: COINS_FOR_REWARD_COUPON,
    reward_discount_amount: REWARD_COUPON_DISCOUNT,
    coins_to_next_reward: COINS_FOR_REWARD_COUPON,
    active_coupons: [],
    redeemed_coupons: [],
    history: [],
  };
}

export function saveCoinsSummaryCache(summary: CustomerCoinsSummary): void {
  try {
    if (!summary?.customer_key || summary.customer_key === 'guest') return;
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${summary.customer_key}`, JSON.stringify(summary));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCoinsSummaryCache(customerKey: string): CustomerCoinsSummary | null {
  try {
    if (!customerKey || customerKey === 'guest') return null;
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${customerKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as CustomerCoinsSummary;
  } catch {
    return null;
  }
}

/**
 * Deterministic client-side summary builder from a customer's placed orders
 * (used purely as a fallback if /api/customer/coins is temporarily unreachable).
 */
export function buildCoinsSummaryFromOrders(
  customerKey: string,
  orders: Array<{ order_number?: string; order_status?: string; created_at?: string }>,
  existingCoupons: CoinRewardCoupon[] = []
): CustomerCoinsSummary {
  const validOrders = (orders || []).filter(
    (o) => o && o.order_number && String(o.order_status || '').toLowerCase() !== 'cancelled'
  );
  const uniqueByNumber = new Map<string, { order_number: string; created_at: string }>();
  for (const ord of validOrders) {
    const num = String(ord.order_number || '').trim().toUpperCase();
    if (!num) continue;
    if (!uniqueByNumber.has(num)) {
      uniqueByNumber.set(num, {
        order_number: num,
        created_at: ord.created_at || new Date().toISOString(),
      });
    }
  }

  const orderedList = Array.from(uniqueByNumber.values()).sort(
    (a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0)
  );

  const totalEarned = orderedList.length * COINS_PER_ORDER;
  const couponsCount = Math.floor(totalEarned / COINS_FOR_REWARD_COUPON);
  const currentBalance = totalEarned % COINS_FOR_REWARD_COUPON;

  const activeCoupons: CoinRewardCoupon[] = [];
  const redeemedCoupons: CoinRewardCoupon[] = [];
  for (const c of existingCoupons) {
    if (c.status === 'active') activeCoupons.push(c);
    else if (c.status === 'redeemed') redeemedCoupons.push(c);
  }

  const history: CoinTransaction[] = orderedList
    .slice()
    .reverse()
    .slice(0, 20)
    .map((ord) => ({
      id: `local-tx-${ord.order_number}`,
      customer_key: customerKey,
      order_number: ord.order_number,
      tx_type: 'order_earned',
      coins_delta: COINS_PER_ORDER,
      description: `Earned +${COINS_PER_ORDER} coins for Order #${ord.order_number}`,
      created_at: ord.created_at,
    }));

  // Note: If server coupons haven't synced yet, we surface accurate counts without inventing fake redeemable codes.
  void couponsCount;

  return {
    customer_key: customerKey,
    coins_balance: currentBalance,
    total_coins_earned: totalEarned,
    total_orders_awarded: orderedList.length,
    coins_per_order: COINS_PER_ORDER,
    coins_target: COINS_FOR_REWARD_COUPON,
    reward_discount_amount: REWARD_COUPON_DISCOUNT,
    coins_to_next_reward: COINS_FOR_REWARD_COUPON - currentBalance,
    active_coupons: activeCoupons,
    redeemed_coupons: redeemedCoupons,
    history,
  };
}
