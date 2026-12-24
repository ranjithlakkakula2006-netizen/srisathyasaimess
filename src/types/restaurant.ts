export type OrderStatus =
  | 'new'
  | 'confirmed'
  | 'preparing'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type PaymentMethod = 'cash_on_delivery' | 'razorpay_online' | 'upi';

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export interface FoodCategory {
  id: string;
  name: string;
  description?: string;
  display_order: number;
  is_active: boolean;
}

export interface FoodItem {
  id: string;
  category_id: string;
  category_name: string;
  name: string;
  description: string;
  price: number;
  image_url: string;
  is_available: boolean;
  is_veg: boolean;
  display_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface CartItem {
  food_item: FoodItem;
  quantity: number;
}

export interface CustomerLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
  google_maps_url: string;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
}

export interface CustomerLocationRecord {
  id: string;
  customer_id?: string | null;
  device_id?: string | null;
  customer_name?: string | null;
  mobile_number?: string | null;
  latitude: number;
  longitude: number;
  delivery_address?: string | null;
  city?: string | null;
  pincode?: string | null;
  state?: string | null;
  gps_accuracy?: number | null;
  location_permission_status?: string | null;
  location_updated_at: string;
  google_maps_url?: string;
  source?: 'gps' | 'address' | 'manual';
}

export interface RestaurantOriginConfig {
  id?: string | null;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  place_id?: string | null;
  maps_url: string;
  rate_per_km?: number;
  delivery_charge?: number;
  max_delivery_km?: number;
  max_delivery_radius_km?: number;
  radius_restriction_enabled?: boolean;
}

export interface DeliveryPricingTier {
  id: string;
  label: string;
  min_km: number;
  max_km: number;
  charge: number;
}

export interface DeliveryPricingConfig {
  pricing_mode?: 'flat' | 'per_km_round' | 'per_km_ceil' | 'slabs';
  delivery_charge?: number;
  flat_delivery_charge?: number;
  rate_per_km?: number;
  max_delivery_km?: number;
  max_delivery_radius_km?: number;
  radius_restriction_enabled?: boolean;
  tiers: DeliveryPricingTier[];
  above_10km_mode: 'check_availability' | 'flat' | 'per_km';
  above_10km_flat_fee: number;
  above_10km_per_km_rate: number;
  above_10km_message: string;
  updated_at: string;
}

export type WhatsAppNotificationStatus =
  | 'pending'
  | 'sent'
  | 'failed'
  | 'skipped_no_consent';

export interface OrderItem {
  id?: string;
  order_id?: string;
  food_item_id: string;
  item_name: string;
  category_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

export interface OrderStatusHistoryItem {
  status: OrderStatus;
  timestamp: string;
  note?: string;
  label?: string;
}

export interface Order {
  id: string;
  order_number: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  delivery_address: string;
  location_id?: string | null;
  customer_lat?: number | null;
  customer_lng?: number | null;
  customer_latitude?: number | null;
  customer_longitude?: number | null;
  restaurant_latitude?: number | null;
  restaurant_longitude?: number | null;
  gps_accuracy?: number | null;
  google_maps_url?: string | null;
  city?: string | null;
  pincode?: string | null;
  distance_km?: number | null;
  distance_miles?: number | null;
  duration_text?: string | null;
  route_polyline?: string | null;
  billable_km?: number | null;
  delivery_rate_per_km?: number | null;
  delivery_tier_label?: string | null;
  location_share_consent?: boolean;
  whatsapp_status?: WhatsAppNotificationStatus;
  whatsapp_error?: string | null;
  whatsapp_sent_at?: string | null;
  whatsapp_message_id?: string | null;
  whatsapp_manual_url?: string | null;
  subtotal: number;
  delivery_charge?: number;
  delivery_fee: number;
  total_amount?: number;
  final_total: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  order_status: OrderStatus;
  order_status_history?: OrderStatusHistoryItem[];
  notes?: string;
  items: OrderItem[];
  created_at: string;
  updated_at: string;
  razorpay_payment_id?: string;
  razorpay_order_id?: string;
  customer_id?: string;
  auth_user_id?: string;
  user_id?: string;
  coupon_code?: string;
  discount_amount?: number;
  payment_verified_at?: string;
  idempotency_key?: string;
}

export interface CustomerProfile {
  id: string;
  auth_user_id?: string;
  full_name: string;
  email: string;
  phone?: string;
  whatsapp_number?: string;
  date_of_birth?: string; // YYYY-MM-DD
  avatar_url?: string;
  auth_provider?: 'google' | 'email';
  profile_completed?: boolean;
  account_status?: 'active' | 'inactive';
  registration_date?: string;
  last_login?: string;
  created_at: string;
  updated_at?: string;
  last_login_at?: string;
  reward_coins?: number;
  total_coins_earned?: number;
}

export interface CoinRewardCoupon {
  id: string;
  code: string;
  customer_key: string;
  customer_id?: string;
  customer_email?: string;
  customer_phone?: string;
  discount_amount: number;
  min_order_value: number;
  status: 'active' | 'redeemed' | 'expired';
  description: string;
  issued_at: string;
  redeemed_at?: string;
  redeemed_order_number?: string;
}

export interface CoinTransaction {
  id: string;
  customer_key: string;
  customer_id?: string;
  customer_email?: string;
  customer_phone?: string;
  order_id?: string;
  order_number?: string;
  tx_type: 'earned' | 'redeemed' | 'cancelled_reversal' | 'order_earned' | 'coupon_converted';
  coins_delta: number;
  earned_date_ist?: string;
  description: string;
  created_at: string;
}

export interface CustomerCoinsSummary {
  customer_key: string;
  coins_balance: number;
  total_coins_earned: number;
  total_orders_awarded: number;
  coins_per_order: number;
  coins_target: number;
  reward_discount_amount: number;
  coins_to_next_reward: number;
  order_days_remaining: number;
  earned_today: boolean;
  today_date_ist: string;
  can_redeem_100: boolean;
  active_coupons: CoinRewardCoupon[];
  redeemed_coupons: CoinRewardCoupon[];
  history: CoinTransaction[];
}

export interface CoinOrderFeedback {
  order_number: string;
  status: 'earned' | 'already_earned_today' | 'ready_to_redeem';
  coins_added: number;
  coins_balance: number;
  redeemed_coins: number;
  order_days_remaining: number;
  message_en: string;
  message_te: string;
}

export interface Customer {
  id: string;
  auth_user_id?: string;
  full_name: string;
  email: string;
  date_of_birth: string; // YYYY-MM-DD
  whatsapp_number: string;
  avatar_url?: string;
  account_status?: 'active' | 'inactive';
  created_at: string;
  updated_at?: string;
  last_login_at?: string;
}

export interface BirthdayReminder {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_email: string;
  whatsapp_number: string;
  date_of_birth: string; // YYYY-MM-DD
  birthday_date: string; // YYYY-MM-DD (e.g. 2026-11-03)
  birthday_year: number;
  reminder_type: '3_days_before' | 'today' | 'upcoming';
  reminder_date: string; // YYYY-MM-DD
  days_until_birthday: number;
  status: 'pending' | 'sent' | 'dismissed';
  sent_at?: string;
  whatsapp_message?: string;
  whatsapp_link?: string;
  notes?: string;
  created_at: string;
  updated_at?: string;
}


export interface BirthdayOfferConfig {
  id: string;
  is_active: boolean;
  is_enabled?: boolean;
  offer_type: 'percentage' | 'fixed' | 'free_item';
  discount_percentage?: number; // e.g. 20
  fixed_discount_amount?: number; // e.g. 100
  discount_value?: number;
  free_item_name?: string; // e.g. 'Military Mess Special Sweet'
  free_food_item_id?: string;
  min_order_value: number; // e.g. 300
  min_order_amount?: number;
  max_discount_cap?: number; // e.g. 150
  max_discount_amount?: number;
  validity_days?: number;
  validity_days_before: number; // e.g. 0
  validity_days_after: number; // e.g. 7
  description: string;
  custom_message?: string;
  terms?: string;
}

export interface BirthdayCoupon {
  id: string;
  code: string;
  coupon_code?: string;
  customer_id: string;
  customer_name: string;
  customer_phone?: string;
  customer_email: string;
  customer_dob?: string;
  year?: number;
  birthday_year?: number;
  offer_type: 'percentage' | 'fixed' | 'free_item';
  discount_value: number;
  free_item_name?: string;
  min_order_value?: number;
  min_order_amount?: number;
  max_discount_cap?: number;
  max_discount_amount?: number;
  status: 'active' | 'redeemed' | 'expired';
  valid_from: string;
  valid_until: string;
  redeemed_at?: string;
  redeemed_order_id?: string;
  redeemed_order_number?: string;
  created_at?: string;
}

export interface PromoCoupon {
  id: string;
  code: string;
  offer_type: 'percentage' | 'fixed';
  discount_value: number;
  min_order_value: number;
  max_discount_cap?: number;
  valid_days: number;
  valid_from: string; // YYYY-MM-DD
  valid_until: string; // YYYY-MM-DD
  status: 'active' | 'inactive' | 'expired';
  usage_count: number;
  max_uses?: number | null;
  description?: string;
  created_at: string;
  updated_at?: string;
}

export interface AdminNotification {
  id: string;
  type: 'birthday_upcoming' | 'birthday_today' | 'coupon_redeemed' | 'new_order' | 'new_customer';
  title: string;
  message: string;
  customer_id?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_dob?: string;
  registration_date?: string;
  coupon_code?: string;
  order_number?: string;
  is_read: boolean;
  created_at: string;
  delivery_channels?: {
    in_app: boolean;
    whatsapp_sent?: boolean;
    email_sent?: boolean;
  };
}

export interface OwnerProfile {
  id: string;
  email: string;
  full_name: string;
  phone_number?: string;
  role: 'owner' | 'manager';
  is_active: boolean;
}

export interface SystemConfig {
  supabase_configured: boolean;
  razorpay_configured: boolean;
  razorpay_key_id?: string;
  whatsapp_configured: boolean;
  owner_whatsapp_configured: boolean;
  restaurant_name: string;
  restaurant_phone: string;
  restaurant_address: string;
}

export interface OrderReview {
  id: string;
  order_id?: string;
  order_number?: string;
  ordered_items?: string[];
  customer_name: string;
  rating: number; // 1 to 5
  comment: string;
  food_taste_rating?: number;
  delivery_rating?: number;
  status: 'published' | 'pending' | 'rejected';
  created_at: string;
  owner_reply?: string;
  owner_replied_at?: string;
}

export interface RestaurantClosureStatus {
  is_closed_today: boolean;
  today_ist: string;
  closed_date: string | null;
  closed_at: string | null;
  updated_at?: string | null;
  announcement_title?: string;
  announcement_message?: string;
  status_updated_at?: string;
}

export type ApiProviderKey = 'razorpay' | 'whatsapp' | 'smtp' | 'supabase' | 'google_maps';

export interface MaskedApiConfig {
  provider: ApiProviderKey;
  display_name?: string;
  is_enabled: boolean;
  is_configured?: boolean;
  masked_fields?: Record<string, string>;
  source?: string;
  masked_credentials?: Record<string, string>;
  has_credentials?: Record<string, boolean>;
  updated_at?: string;
  last_tested_at?: string;
  test_status?: 'success' | 'failed' | 'untested';
  test_message?: string;
}


