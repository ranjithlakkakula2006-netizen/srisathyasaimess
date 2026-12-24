import {
  CoinOrderFeedback,
  CoinRewardCoupon,
  CoinTransaction,
  CustomerCoinsSummary,
} from '../types/restaurant';

export const COINS_PER_ORDER = 10;
export const COINS_FOR_REWARD_COUPON = 100;
export const REWARD_COUPON_DISCOUNT = 100;
export const REWARD_COUPON_PREFIX = 'COINS100-';

const STORAGE_KEY_PREFIX = 'sai_mess_daily_coins_v2_';

export function getDateIST(dateInput?: string | Date | number): string {
  try {
    const dt = dateInput ? new Date(dateInput) : new Date();
    if (isNaN(dt.getTime())) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    }
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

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

export function getOrderDaysRemaining(balance: number): number {
  const remainingCoins = Math.max(0, COINS_FOR_REWARD_COUPON - Math.max(0, balance));
  return Math.ceil(remainingCoins / COINS_PER_ORDER);
}

export function getCoinMessages(params: {
  balance: number;
  earnedOnThisOrder?: boolean;
  earnedToday?: boolean;
}): { en: string; te: string; tone: 'ready' | 'earned' | 'today_done' | 'idle' } {
  const balance = Math.max(0, Math.floor(Number(params.balance || 0)));
  const daysLeft = getOrderDaysRemaining(balance);

  if (balance >= COINS_FOR_REWARD_COUPON) {
    return {
      tone: 'ready',
      en: `You have ${balance} coins. Use them for Rs. 100 off.`,
      te: `మీ దగ్గర ${balance} కాయిన్స్ ఉన్నాయి. రూ. 100 తగ్గింపు కోసం వాటిని ఉపయోగించండి.`,
    };
  }

  if (params.earnedOnThisOrder) {
    const dayWord = daysLeft === 1 ? 'order day' : 'order days';
    return {
      tone: 'earned',
      en: `You earned 10 coins! ${daysLeft} more ${dayWord} to get Rs. 100 off.`,
      te: `మీరు 10 కాయిన్స్ సంపాదించారు! రూ. 100 తగ్గింపు పొందడానికి మరో ${daysLeft} ఆర్డర్ రోజులు కావాలి.`,
    };
  }

  if (params.earnedToday) {
    return {
      tone: 'today_done',
      en: 'Order tomorrow to earn 10 more coins.',
      te: 'మరో 10 కాయిన్స్ సంపాదించడానికి రేపు ఆర్డర్ చేయండి.',
    };
  }

  const dayWord = daysLeft === 1 ? 'order day' : 'order days';
  return {
    tone: 'idle',
    en: `Earn 10 coins on your first order today! ${daysLeft} more ${dayWord} to get Rs. 100 off.`,
    te: `ఈరోజు మీ మొదటి ఆర్డర్‌పై 10 కాయిన్స్ సంపాదించండి! రూ. 100 తగ్గింపు కోసం మరో ${daysLeft} ఆర్డర్ రోజులు కావాలి.`,
  };
}

export function buildOrderCoinFeedback(params: {
  orderNumber: string;
  awarded: boolean;
  coinsAdded: number;
  coinsBalance: number;
  redeemedCoins?: number;
}): CoinOrderFeedback {
  const balance = Math.max(0, Math.floor(Number(params.coinsBalance || 0)));
  const daysLeft = getOrderDaysRemaining(balance);
  const status: CoinOrderFeedback['status'] =
    balance >= COINS_FOR_REWARD_COUPON
      ? 'ready_to_redeem'
      : params.awarded
      ? 'earned'
      : 'already_earned_today';

  const msg = getCoinMessages({
    balance,
    earnedOnThisOrder: params.awarded,
    earnedToday: !params.awarded,
  });

  return {
    order_number: params.orderNumber,
    status,
    coins_added: params.awarded ? params.coinsAdded : 0,
    coins_balance: balance,
    redeemed_coins: Number(params.redeemedCoins || 0),
    order_days_remaining: daysLeft,
    message_en: msg.en,
    message_te: msg.te,
  };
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
    order_days_remaining: COINS_FOR_REWARD_COUPON / COINS_PER_ORDER,
    earned_today: false,
    today_date_ist: getDateIST(),
    can_redeem_100: false,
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
 * Deterministic daily IST fallback builder from a customer's placed orders
 * (used only when the API hasn't responded yet). Awards 10 coins for the FIRST
 * non-cancelled order of each Asia/Kolkata day.
 */
export function buildCoinsSummaryFromOrders(
  customerKey: string,
  orders: Array<{ order_number?: string; order_status?: string; created_at?: string }>,
  existingCoupons: CoinRewardCoupon[] = []
): CustomerCoinsSummary {
  const validOrders = (orders || []).filter(
    (o) => o && o.order_number && String(o.order_status || '').toLowerCase() !== 'cancelled'
  );
  const sorted = validOrders
    .slice()
    .sort((a, b) => (Date.parse(a.created_at || '') || 0) - (Date.parse(b.created_at || '') || 0));

  const seenDays = new Set<string>();
  const seenOrders = new Set<string>();
  const awardedOrders: Array<{ order_number: string; dateIST: string; created_at: string }> = [];

  for (const ord of sorted) {
    const num = String(ord.order_number || '').trim().toUpperCase().replace(/^#/, '');
    if (!num || seenOrders.has(num)) continue;
    seenOrders.add(num);
    const dateIST = getDateIST(ord.created_at);
    if (seenDays.has(dateIST)) continue;
    seenDays.add(dateIST);
    awardedOrders.push({
      order_number: num,
      dateIST,
      created_at: ord.created_at || new Date().toISOString(),
    });
  }

  const todayIST = getDateIST();
  const totalEarned = awardedOrders.length * COINS_PER_ORDER;
  const currentBalance = totalEarned;
  const daysLeft = getOrderDaysRemaining(currentBalance);
  const earnedToday = seenDays.has(todayIST);

  const history: CoinTransaction[] = awardedOrders
    .slice()
    .reverse()
    .slice(0, 30)
    .map((ord) => ({
      id: `local-tx-${ord.order_number}`,
      customer_key: customerKey,
      order_number: ord.order_number,
      tx_type: 'earned',
      coins_delta: COINS_PER_ORDER,
      earned_date_ist: ord.dateIST,
      description: `Earned +${COINS_PER_ORDER} coins for Order #${ord.order_number} (${ord.dateIST})`,
      created_at: ord.created_at,
    }));

  return {
    customer_key: customerKey,
    coins_balance: currentBalance,
    total_coins_earned: totalEarned,
    total_orders_awarded: awardedOrders.length,
    coins_per_order: COINS_PER_ORDER,
    coins_target: COINS_FOR_REWARD_COUPON,
    reward_discount_amount: REWARD_COUPON_DISCOUNT,
    coins_to_next_reward: Math.max(0, COINS_FOR_REWARD_COUPON - currentBalance),
    order_days_remaining: daysLeft,
    earned_today: earnedToday,
    today_date_ist: todayIST,
    can_redeem_100: currentBalance >= COINS_FOR_REWARD_COUPON,
    active_coupons: existingCoupons.filter((c) => c.status === 'active'),
    redeemed_coupons: existingCoupons.filter((c) => c.status === 'redeemed'),
    history,
  };
}
