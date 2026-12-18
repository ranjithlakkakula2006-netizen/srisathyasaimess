-- ==============================================================================
-- SRI SATHYA SAI MESS - SUPABASE DATABASE SCHEMA, RLS POLICIES & RPC FUNCTIONS
-- Run this entire script in your Supabase SQL Editor:
-- (Supabase Dashboard -> Project -> SQL Editor -> New Query -> Paste & Run)
-- Safe & idempotent: can be re-run safely on an existing Supabase project.
-- ==============================================================================

-- 1. Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. Food Categories Table
CREATE TABLE IF NOT EXISTS public.food_categories (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Food Items Table
CREATE TABLE IF NOT EXISTS public.food_items (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    category_id TEXT REFERENCES public.food_categories(id) ON DELETE SET NULL,
    category_name TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
    image_url TEXT,
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    is_veg BOOLEAN NOT NULL DEFAULT FALSE,
    display_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3b. Menu Items Table (Direct menu table compatibility)
CREATE TABLE IF NOT EXISTS public.menu_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
    image_url TEXT,
    category TEXT NOT NULL DEFAULT 'Special Dishes',
    available BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Customers Table (Account Registration, Google OAuth + Birthday Reminders)
CREATE TABLE IF NOT EXISTS public.customers (
    id TEXT PRIMARY KEY,
    auth_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    first_name TEXT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    date_of_birth DATE NOT NULL,
    phone TEXT,
    whatsapp_number TEXT NOT NULL,
    avatar_url TEXT,
    profile_completed BOOLEAN NOT NULL DEFAULT TRUE,
    account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'inactive')),
    registration_date TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_login TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 4b. Birthday Reminders Table
CREATE TABLE IF NOT EXISTS public.birthday_reminders (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    whatsapp_number TEXT NOT NULL,
    date_of_birth DATE NOT NULL,
    birthday_date DATE NOT NULL,
    birthday_year INT NOT NULL,
    reminder_type TEXT NOT NULL DEFAULT '3_days_before' CHECK (reminder_type IN ('3_days_before', 'today')),
    reminder_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dismissed')),
    sent_at TIMESTAMP WITH TIME ZONE,
    whatsapp_link TEXT,
    whatsapp_message TEXT,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (customer_id, birthday_year, reminder_type)
);

-- 4c. Customer Profiles Table (Synced Mirror for Google Sign-In & Profiles)
CREATE TABLE IF NOT EXISTS public.customer_profiles (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    google_user_id TEXT,
    avatar_url TEXT,
    profile_picture TEXT,
    phone_number TEXT,
    date_of_birth DATE,
    profile_completed BOOLEAN NOT NULL DEFAULT FALSE,
    account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'inactive')),
    registration_date TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_login TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    last_delivery_address TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 4d. Admin Configuration Table (Single Admin Slot Lock)
CREATE TABLE IF NOT EXISTS public.admin_config (
    id TEXT PRIMARY KEY DEFAULT 'singleton',
    admin_email TEXT NOT NULL UNIQUE,
    auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4e. Persistent Admin Customer Notifications Table
CREATE TABLE IF NOT EXISTS public.customer_notifications (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'new_customer',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    customer_id TEXT,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    customer_dob TEXT,
    registration_date TIMESTAMP WITH TIME ZONE,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_notifications_created_at ON public.customer_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_notifications_customer_id ON public.customer_notifications (customer_id);

-- 4f. Birthday Notifications History Table
CREATE TABLE IF NOT EXISTS public.birthday_notifications (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    whatsapp_number TEXT,
    date_of_birth DATE NOT NULL,
    upcoming_birthday DATE NOT NULL,
    birthday_year INT NOT NULL,
    notification_type TEXT NOT NULL DEFAULT '3_days_before' CHECK (notification_type IN ('3_days_before', 'today')),
    notification_status TEXT NOT NULL DEFAULT 'pending' CHECK (notification_status IN ('pending', 'sent', 'dismissed')),
    sent_at TIMESTAMP WITH TIME ZONE,
    whatsapp_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (customer_id, birthday_year, notification_type)
);

-- 4g. Birthday Offer Config & Personalized Coupons Tables
CREATE TABLE IF NOT EXISTS public.birthday_offer_config (
    id TEXT PRIMARY KEY DEFAULT 'default',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    offer_type TEXT NOT NULL DEFAULT 'percentage',
    discount_percentage NUMERIC(10, 2) NOT NULL DEFAULT 20,
    fixed_discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 100,
    discount_value NUMERIC(10, 2) NOT NULL DEFAULT 20,
    free_item_name TEXT,
    free_food_item_id TEXT,
    min_order_value NUMERIC(10, 2) NOT NULL DEFAULT 199,
    min_order_amount NUMERIC(10, 2) NOT NULL DEFAULT 199,
    max_discount_cap NUMERIC(10, 2) NOT NULL DEFAULT 150,
    max_discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 150,
    validity_days_before INT NOT NULL DEFAULT 0,
    validity_days_after INT NOT NULL DEFAULT 7,
    description TEXT NOT NULL DEFAULT 'Enjoy 20% OFF on your special Birthday treat at Sri Sathya Sai Mess!',
    terms TEXT DEFAULT 'Valid once during your birthday celebration week.',
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

INSERT INTO public.birthday_offer_config (id, is_active, offer_type, discount_percentage, fixed_discount_amount, discount_value, min_order_value, min_order_amount, max_discount_cap, max_discount_amount, validity_days_before, validity_days_after, description)
VALUES (
    'default',
    TRUE,
    'percentage',
    20,
    100,
    20,
    199,
    199,
    150,
    150,
    0,
    7,
    'Enjoy 20% OFF on your special Birthday treat at Sri Sathya Sai Mess!'
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.birthday_coupons (
    id TEXT PRIMARY KEY,
    coupon_code TEXT,
    code TEXT NOT NULL UNIQUE,
    customer_id TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    customer_email TEXT,
    customer_dob TEXT,
    year INT,
    birthday_year INT,
    offer_type TEXT NOT NULL DEFAULT 'percentage',
    discount_value NUMERIC(10, 2) NOT NULL DEFAULT 20,
    free_item_name TEXT,
    min_order_value NUMERIC(10, 2) NOT NULL DEFAULT 199,
    min_order_amount NUMERIC(10, 2) NOT NULL DEFAULT 199,
    max_discount_cap NUMERIC(10, 2) NOT NULL DEFAULT 150,
    max_discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 150,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'redeemed', 'expired')),
    valid_from TIMESTAMP WITH TIME ZONE,
    valid_until TIMESTAMP WITH TIME ZONE,
    redeemed_at TIMESTAMP WITH TIME ZONE,
    redeemed_order_id TEXT,
    redeemed_order_number TEXT,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4h. Customer GPS Locations Table
CREATE TABLE IF NOT EXISTS public.customer_locations (
    id TEXT PRIMARY KEY,
    customer_id TEXT,
    customer_name TEXT,
    mobile_number TEXT,
    latitude NUMERIC(10, 7) NOT NULL,
    longitude NUMERIC(10, 7) NOT NULL,
    delivery_address TEXT,
    gps_accuracy NUMERIC(10, 2),
    location_updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_locations_customer_id ON public.customer_locations (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_locations_mobile ON public.customer_locations (mobile_number);

-- 4i. Configurable Delivery Pricing Rules Table
CREATE TABLE IF NOT EXISTS public.delivery_pricing_config (
    id TEXT PRIMARY KEY DEFAULT 'default',
    tiers JSONB NOT NULL,
    above_10km_mode TEXT NOT NULL DEFAULT 'per_km',
    above_10km_flat_fee NUMERIC(10, 2) NOT NULL DEFAULT 70.00,
    above_10km_per_km_rate NUMERIC(10, 2) NOT NULL DEFAULT 7.00,
    above_10km_message TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

INSERT INTO public.delivery_pricing_config (id, tiers, above_10km_mode, above_10km_flat_fee, above_10km_per_km_rate)
VALUES (
    'default',
    '[
      {"id":"tier-1","label":"0 - 2 KM","min_km":0,"max_km":2,"fee":15,"is_free":false},
      {"id":"tier-2","label":"2 - 5 KM","min_km":2,"max_km":5,"fee":25,"is_free":false},
      {"id":"tier-3","label":"5 - 8 KM","min_km":5,"max_km":8,"fee":40,"is_free":false},
      {"id":"tier-4","label":"8 - 10 KM","min_km":8,"max_km":10,"fee":55,"is_free":false}
    ]'::jsonb,
    'per_km',
    70.00,
    7.00
)
ON CONFLICT (id) DO NOTHING;

-- 4j. Restaurant Origin & Daily Closed Status Table
CREATE TABLE IF NOT EXISTS public.restaurants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT,
    place_id TEXT,
    maps_url TEXT,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    max_delivery_meters INTEGER DEFAULT NULL,
    rate_per_km NUMERIC(10, 2) NOT NULL DEFAULT 7,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_closed_today BOOLEAN NOT NULL DEFAULT FALSE,
    closed_date TEXT,
    closed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

INSERT INTO public.restaurants (id, name, address, place_id, maps_url, latitude, longitude, max_delivery_meters, rate_per_km, is_active)
SELECT
    'sri-sathya-sai-mess',
    'Sri Sathya Sai Mess (Veg & Non-Veg)',
    'Alair, Saigudem, Telangana 508101, India',
    'ChIJJaM8KwBfyzsRGP_ODhB1WrE',
    'https://maps.app.goo.gl/5VRULstURb9B3jZEA',
    17.6529488,
    79.07283199999999,
    NULL,
    7,
    TRUE
WHERE NOT EXISTS (SELECT 1 FROM public.restaurants);

-- 5. Orders Table
CREATE TABLE IF NOT EXISTS public.orders (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    order_number TEXT NOT NULL UNIQUE,
    customer_id TEXT,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT,
    delivery_address TEXT NOT NULL,
    location_id TEXT,
    customer_latitude NUMERIC(10, 7),
    customer_longitude NUMERIC(10, 7),
    restaurant_latitude NUMERIC(10, 7),
    restaurant_longitude NUMERIC(10, 7),
    gps_accuracy NUMERIC(10, 2),
    google_maps_url TEXT,
    distance_km NUMERIC(10, 2),
    billable_km INTEGER,
    delivery_rate_per_km NUMERIC(10, 2) NOT NULL DEFAULT 7,
    delivery_tier_label TEXT,
    location_share_consent BOOLEAN NOT NULL DEFAULT TRUE,
    subtotal NUMERIC(10, 2) NOT NULL CHECK (subtotal >= 0),
    delivery_fee NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (delivery_fee >= 0),
    discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
    coupon_code TEXT,
    final_total NUMERIC(10, 2) NOT NULL CHECK (final_total >= 0),
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash_on_delivery', 'razorpay_online', 'upi')),
    payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
    razorpay_order_id TEXT,
    razorpay_payment_id TEXT,
    razorpay_signature TEXT,
    payment_verified_at TIMESTAMP WITH TIME ZONE,
    idempotency_key TEXT,
    order_status TEXT NOT NULL DEFAULT 'new' CHECK (order_status IN ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')),
    order_status_history JSONB DEFAULT '[]'::jsonb,
    whatsapp_status TEXT DEFAULT 'pending',
    whatsapp_error TEXT,
    whatsapp_sent_at TIMESTAMP WITH TIME ZONE,
    whatsapp_message_id TEXT,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 6. Order Items Table
CREATE TABLE IF NOT EXISTS public.order_items (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    food_item_id TEXT,
    item_name TEXT NOT NULL,
    category_name TEXT NOT NULL,
    quantity INT NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
    total_price NUMERIC(10, 2) NOT NULL CHECK (total_price >= 0),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 7. Customer Reviews Table
CREATE TABLE IF NOT EXISTS public.reviews (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
    order_id TEXT,
    order_number TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
    comment TEXT NOT NULL,
    food_taste_rating INT CHECK (food_taste_rating >= 1 AND food_taste_rating <= 5),
    delivery_rating INT CHECK (delivery_rating >= 1 AND delivery_rating <= 5),
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'pending', 'rejected')),
    owner_reply TEXT,
    owner_replied_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Safe idempotent column & constraint upgrades for existing projects
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS profile_completed BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS registration_date TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());

ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS registration_date TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS profile_completed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS is_closed_today BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS closed_date TEXT;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.birthday_reminders ADD COLUMN IF NOT EXISTS whatsapp_message TEXT;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS location_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS gps_accuracy NUMERIC(10, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS distance_km NUMERIC(10, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_tier_label TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS location_share_consent BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_status TEXT DEFAULT 'pending';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_error TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_sent_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS razorpay_signature TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS item_name TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_auth_user_id_unique ON public.customers (auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_profiles_user_id_unique ON public.customer_profiles (user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_razorpay_payment_id_unique ON public.orders (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key_unique ON public.orders (idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ==============================================================================
-- HELPER FUNCTION & SECURE RPCs (SECURITY DEFINER, SET search_path = public)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_config ac
    WHERE ac.auth_user_id = auth.uid()
       OR lower(ac.admin_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- Check if the single owner admin account slot is claimed (checks admin_config + auth.users owner / Dashboard email admin)
CREATE OR REPLACE FUNCTION public.get_admin_slot_status()
RETURNS TABLE (is_claimed BOOLEAN, claimed_email TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_email TEXT;
BEGIN
  SELECT admin_email INTO v_email FROM public.admin_config LIMIT 1;
  IF v_email IS NOT NULL AND trim(v_email) <> '' THEN
    RETURN QUERY SELECT TRUE, v_email;
    RETURN;
  END IF;

  BEGIN
    SELECT u.email INTO v_email
    FROM auth.users u
    WHERE coalesce(u.raw_user_meta_data ->> 'role', '') = 'owner'
    ORDER BY u.created_at ASC
    LIMIT 1;

    IF v_email IS NULL OR trim(v_email) = '' THEN
      SELECT u.email INTO v_email
      FROM auth.users u
      WHERE coalesce(u.raw_app_meta_data ->> 'provider', '') = 'email'
        AND coalesce(u.raw_user_meta_data ->> 'date_of_birth', '') = ''
        AND coalesce(u.raw_user_meta_data ->> 'phone', '') = ''
        AND coalesce(u.raw_user_meta_data ->> 'whatsapp_number', '') = ''
        AND NOT EXISTS (
          SELECT 1 FROM public.customers c WHERE c.auth_user_id = u.id
        )
      ORDER BY u.created_at ASC
      LIMIT 1;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_email := NULL;
  END;

  IF v_email IS NOT NULL AND trim(v_email) <> '' THEN
    RETURN QUERY SELECT TRUE, v_email;
    RETURN;
  END IF;

  RETURN QUERY SELECT FALSE, NULL::TEXT;
END;
$$;

-- Atomically claim the single owner admin slot (authenticated owner or newly created owner in auth.users; rejects genuine customer auth accounts)
CREATE OR REPLACE FUNCTION public.claim_single_admin_slot(
  p_email TEXT,
  p_auth_user_id UUID DEFAULT NULL
)
RETURNS TABLE (is_claimed BOOLEAN, claimed_email TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_jwt_email TEXT := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_caller_uid UUID := auth.uid();
  v_existing RECORD;
  v_verified_unauth BOOLEAN := FALSE;
  v_first_owner_id UUID;
BEGIN
  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'Valid admin email is required.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customers c
    WHERE lower(c.email) = v_email
      AND (
        (v_caller_uid IS NOT NULL AND c.auth_user_id = v_caller_uid)
        OR EXISTS (
          SELECT 1 FROM auth.users u
          WHERE u.id = coalesce(p_auth_user_id, v_caller_uid)
            AND (
              coalesce(u.raw_app_meta_data ->> 'provider', '') <> 'email'
              OR coalesce(u.raw_user_meta_data ->> 'date_of_birth', '') <> ''
              OR coalesce(u.raw_user_meta_data ->> 'phone', '') <> ''
            )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Customer accounts cannot be registered as Admin.';
  END IF;

  IF auth.role() <> 'service_role' THEN
    IF v_caller_uid IS NOT NULL THEN
      IF p_auth_user_id IS NOT NULL AND p_auth_user_id <> v_caller_uid THEN
        RAISE EXCEPTION 'Auth user ID mismatch.';
      END IF;
      IF v_jwt_email <> '' AND v_jwt_email <> v_email THEN
        RAISE EXCEPTION 'Authenticated email does not match target admin email.';
      END IF;
    ELSE
      -- Allow initial claim immediately after supabase.auth.signUp when email confirmation keeps auth.uid() NULL
      IF NOT EXISTS (SELECT 1 FROM public.admin_config) AND p_auth_user_id IS NOT NULL THEN
        BEGIN
          SELECT u.id INTO v_first_owner_id
          FROM auth.users u
          WHERE coalesce(u.raw_user_meta_data ->> 'role', '') = 'owner'
          ORDER BY u.created_at ASC
          LIMIT 1;

          IF v_first_owner_id = p_auth_user_id AND EXISTS (
            SELECT 1
            FROM auth.users u
            WHERE u.id = p_auth_user_id
              AND lower(u.email) = v_email
              AND coalesce(u.raw_user_meta_data ->> 'role', '') = 'owner'
          ) THEN
            v_verified_unauth := TRUE;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          v_verified_unauth := FALSE;
        END;
      END IF;

      IF NOT v_verified_unauth THEN
        RAISE EXCEPTION 'Authentication required to claim or update the admin slot.';
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_existing FROM public.admin_config WHERE id = 'singleton' LIMIT 1;
  IF FOUND THEN
    IF lower(v_existing.admin_email) <> v_email AND NOT public.is_admin_user() AND auth.role() <> 'service_role' THEN
      RAISE EXCEPTION 'Admin account is already registered to another email.';
    END IF;
    UPDATE public.admin_config
    SET admin_email = v_email,
        auth_user_id = coalesce(p_auth_user_id, v_caller_uid, v_existing.auth_user_id),
        updated_at = timezone('utc'::text, now())
    WHERE id = 'singleton';
  ELSE
    INSERT INTO public.admin_config (id, admin_email, auth_user_id)
    VALUES ('singleton', v_email, coalesce(p_auth_user_id, v_caller_uid));
  END IF;

  RETURN QUERY SELECT TRUE, v_email;
END;
$$;

-- Customer Create Account / Profile Upsert RPC (validates DOB, 10-digit phone, email)
CREATE OR REPLACE FUNCTION public.upsert_customer_account(
  p_first_name TEXT,
  p_full_name TEXT,
  p_date_of_birth DATE,
  p_phone TEXT,
  p_email TEXT,
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS SETOF public.customers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_first_name TEXT := trim(coalesce(p_first_name, ''));
  v_full_name TEXT := trim(coalesce(p_full_name, p_first_name, ''));
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_phone TEXT := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_now TIMESTAMP WITH TIME ZONE := timezone('utc'::text, now());
  v_existing_id TEXT;
  v_new_id TEXT;
BEGIN
  IF char_length(v_first_name) < 2 THEN
    RAISE EXCEPTION 'First name must be at least 2 characters.';
  END IF;

  IF v_email = '' OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'Please enter a valid email address.';
  END IF;

  IF char_length(v_phone) <> 10 THEN
    RAISE EXCEPTION 'Phone number must be exactly 10 digits.';
  END IF;

  IF p_date_of_birth IS NULL OR p_date_of_birth > current_date THEN
    RAISE EXCEPTION 'Date of birth cannot be in the future.';
  END IF;

  IF p_date_of_birth < (current_date - INTERVAL '120 years')::date THEN
    RAISE EXCEPTION 'Please enter a realistic date of birth.';
  END IF;

  SELECT id INTO v_existing_id FROM public.customers WHERE lower(email) = v_email LIMIT 1;
  v_new_id := coalesce(v_existing_id, 'cust_' || gen_random_uuid()::text);

  INSERT INTO public.customers (
    id, first_name, full_name, email, date_of_birth, phone, whatsapp_number,
    avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at
  )
  VALUES (
    v_new_id, v_first_name, v_full_name, v_email, p_date_of_birth, v_phone, v_phone,
    p_avatar_url, TRUE, 'active', v_now, v_now, v_now, v_now, v_now
  )
  ON CONFLICT (email) DO UPDATE SET
    first_name = EXCLUDED.first_name,
    full_name = EXCLUDED.full_name,
    date_of_birth = EXCLUDED.date_of_birth,
    phone = EXCLUDED.phone,
    whatsapp_number = EXCLUDED.whatsapp_number,
    avatar_url = coalesce(EXCLUDED.avatar_url, public.customers.avatar_url),
    profile_completed = TRUE,
    last_login = v_now,
    last_login_at = v_now,
    updated_at = v_now;

  INSERT INTO public.customer_profiles (
    id, full_name, email, phone_number, date_of_birth, avatar_url,
    profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at
  )
  VALUES (
    v_new_id, v_full_name, v_email, v_phone, p_date_of_birth, p_avatar_url,
    TRUE, 'active', v_now, v_now, v_now, v_now, v_now
  )
  ON CONFLICT (email) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    phone_number = EXCLUDED.phone_number,
    date_of_birth = EXCLUDED.date_of_birth,
    avatar_url = coalesce(EXCLUDED.avatar_url, public.customer_profiles.avatar_url),
    profile_completed = TRUE,
    last_login = v_now,
    last_login_at = v_now,
    updated_at = v_now;

  RETURN QUERY SELECT * FROM public.customers WHERE lower(email) = v_email LIMIT 1;
END;
$$;

-- Quick Sign-In RPC using Email + 10-digit Phone
CREATE OR REPLACE FUNCTION public.quick_signin_customer(
  p_email TEXT,
  p_phone TEXT
)
RETURNS SETOF public.customers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_phone TEXT := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_now TIMESTAMP WITH TIME ZONE := timezone('utc'::text, now());
BEGIN
  IF v_email = '' OR char_length(v_phone) <> 10 THEN
    RETURN;
  END IF;

  UPDATE public.customers
  SET last_login = v_now,
      last_login_at = v_now,
      updated_at = v_now
  WHERE lower(email) = v_email
    AND account_status = 'active'
    AND (
      right(regexp_replace(coalesce(whatsapp_number, ''), '\D', '', 'g'), 10) = v_phone
      OR right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = v_phone
    );

  RETURN QUERY
  SELECT *
  FROM public.customers
  WHERE lower(email) = v_email
    AND account_status = 'active'
    AND (
      right(regexp_replace(coalesce(whatsapp_number, ''), '\D', '', 'g'), 10) = v_phone
      OR right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = v_phone
    )
  LIMIT 1;
END;
$$;

-- Quick Sign-In RPC using 10-digit Phone only
CREATE OR REPLACE FUNCTION public.quick_signin_customer_by_phone(
  p_phone TEXT
)
RETURNS SETOF public.customers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone TEXT := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_now TIMESTAMP WITH TIME ZONE := timezone('utc'::text, now());
BEGIN
  IF char_length(v_phone) <> 10 THEN
    RETURN;
  END IF;

  UPDATE public.customers
  SET last_login = v_now,
      last_login_at = v_now,
      updated_at = v_now
  WHERE account_status = 'active'
    AND (
      right(regexp_replace(coalesce(whatsapp_number, ''), '\D', '', 'g'), 10) = v_phone
      OR right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = v_phone
    );

  RETURN QUERY
  SELECT *
  FROM public.customers
  WHERE account_status = 'active'
    AND (
      right(regexp_replace(coalesce(whatsapp_number, ''), '\D', '', 'g'), 10) = v_phone
      OR right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = v_phone
    )
  ORDER BY updated_at DESC
  LIMIT 1;
END;
$$;

-- Public Order Lookup by Order Number (SSM-XXXX) or 10-digit Customer Phone
CREATE OR REPLACE FUNCTION public.lookup_orders_by_query(p_query TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw TEXT := trim(coalesce(p_query, ''));
  v_digits TEXT := right(regexp_replace(v_raw, '\D', '', 'g'), 10);
  v_result JSONB;
BEGIN
  IF v_raw = '' THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      to_jsonb(o.*) || jsonb_build_object(
        'items',
        coalesce((
          SELECT jsonb_agg(to_jsonb(oi.*))
          FROM public.order_items oi
          WHERE oi.order_id = o.id
        ), '[]'::jsonb)
      )
      ORDER BY o.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.orders o
  WHERE (
    upper(o.order_number) = upper(v_raw)
    OR (char_length(v_digits) = 10 AND right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 10) = v_digits)
  );

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.calculate_haversine_distance_km(
  p_lat1 DOUBLE PRECISION,
  p_lon1 DOUBLE PRECISION,
  p_lat2 DOUBLE PRECISION,
  p_lon2 DOUBLE PRECISION
)
RETURNS NUMERIC
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_dlat DOUBLE PRECISION;
  v_dlon DOUBLE PRECISION;
  v_a DOUBLE PRECISION;
  v_c DOUBLE PRECISION;
  v_km DOUBLE PRECISION;
BEGIN
  IF p_lat1 IS NULL OR p_lon1 IS NULL OR p_lat2 IS NULL OR p_lon2 IS NULL THEN
    RETURN 0;
  END IF;
  IF (p_lat1 = 0 AND p_lon1 = 0) OR (p_lat2 = 0 AND p_lon2 = 0) THEN
    RETURN 0;
  END IF;

  v_dlat := radians(p_lat2 - p_lat1);
  v_dlon := radians(p_lon2 - p_lon1);
  v_a := sin(v_dlat / 2) * sin(v_dlat / 2)
       + cos(radians(p_lat1)) * cos(radians(p_lat2)) * sin(v_dlon / 2) * sin(v_dlon / 2);
  v_c := 2 * atan2(sqrt(least(1.0, greatest(0.0, v_a))), sqrt(least(1.0, greatest(0.0, 1.0 - v_a))));
  v_km := 6371.0 * v_c;

  RETURN ROUND(v_km::numeric, 2);
END;
$$;

CREATE OR REPLACE FUNCTION public.calculate_delivery_charge_backend(
  p_customer_latitude DOUBLE PRECISION DEFAULT NULL,
  p_customer_longitude DOUBLE PRECISION DEFAULT NULL,
  p_distance_km NUMERIC DEFAULT NULL
)
RETURNS TABLE (
  distance_km NUMERIC,
  billable_km INTEGER,
  rate_per_km NUMERIC,
  delivery_fee NUMERIC,
  delivery_charge NUMERIC,
  tier_label TEXT,
  restaurant_latitude DOUBLE PRECISION,
  restaurant_longitude DOUBLE PRECISION
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest_lat DOUBLE PRECISION := 17.6529488;
  v_rest_lng DOUBLE PRECISION := 79.07283199999999;
  v_rate NUMERIC := 7;
  v_km NUMERIC := 0;
  v_fee NUMERIC := 0;
  v_billable INTEGER := 0;
  v_label TEXT;
BEGIN
  SELECT
    coalesce(r.latitude, 17.6529488),
    coalesce(r.longitude, 79.07283199999999)
  INTO v_rest_lat, v_rest_lng
  FROM public.restaurants r
  WHERE r.is_active = TRUE
  ORDER BY r.created_at ASC
  LIMIT 1;

  IF p_distance_km IS NOT NULL AND p_distance_km > 0 THEN
    v_km := ROUND(p_distance_km, 2);
  ELSIF p_customer_latitude IS NOT NULL AND p_customer_longitude IS NOT NULL
    AND (p_customer_latitude <> 0 OR p_customer_longitude <> 0) THEN
    v_km := public.calculate_haversine_distance_km(v_rest_lat, v_rest_lng, p_customer_latitude, p_customer_longitude);
  ELSE
    v_km := 0;
  END IF;

  IF v_km > 0 THEN
    v_fee := GREATEST(1, ROUND(v_km * v_rate));
    v_billable := GREATEST(1, CEIL(v_km)::INTEGER);
    v_label := to_char(ROUND(v_km, 1), 'FM999990.0') || ' km × ₹7/km';
  ELSE
    v_fee := 0;
    v_billable := 0;
    v_label := '0.0 km × ₹7/km';
  END IF;

  RETURN QUERY SELECT v_km, v_billable, v_rate, v_fee, v_fee, v_label, v_rest_lat, v_rest_lng;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_orders_backend_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest_lat DOUBLE PRECISION := 17.6529488;
  v_rest_lng DOUBLE PRECISION := 79.07283199999999;
  v_rate NUMERIC := 7;
  v_km NUMERIC := 0;
  v_fee NUMERIC := 0;
BEGIN
  NEW.order_status := CASE
    WHEN NEW.order_status IS NULL OR trim(NEW.order_status) = '' OR NEW.order_status = 'order_placed' THEN 'new'
    WHEN NEW.order_status = 'order_confirmed' THEN 'confirmed'
    WHEN NEW.order_status = 'ready_for_delivery' THEN 'preparing'
    WHEN NEW.order_status IN ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled') THEN NEW.order_status
    ELSE 'new'
  END;

  SELECT
    coalesce(r.latitude, 17.6529488),
    coalesce(r.longitude, 79.07283199999999)
  INTO v_rest_lat, v_rest_lng
  FROM public.restaurants r
  WHERE r.is_active = TRUE
  ORDER BY r.created_at ASC
  LIMIT 1;

  NEW.restaurant_latitude := coalesce(NEW.restaurant_latitude, v_rest_lat);
  NEW.restaurant_longitude := coalesce(NEW.restaurant_longitude, v_rest_lng);
  NEW.delivery_rate_per_km := v_rate;

  IF NEW.distance_km IS NOT NULL AND NEW.distance_km > 0 THEN
    v_km := ROUND(NEW.distance_km, 2);
  ELSIF NEW.customer_latitude IS NOT NULL AND NEW.customer_longitude IS NOT NULL
    AND (NEW.customer_latitude <> 0 OR NEW.customer_longitude <> 0) THEN
    v_km := public.calculate_haversine_distance_km(
      NEW.restaurant_latitude::double precision,
      NEW.restaurant_longitude::double precision,
      NEW.customer_latitude::double precision,
      NEW.customer_longitude::double precision
    );
  ELSE
    v_km := 0;
  END IF;

  IF v_km > 0 THEN
    v_fee := GREATEST(1, ROUND(v_km * v_rate));
    NEW.distance_km := v_km;
    NEW.billable_km := GREATEST(1, CEIL(v_km)::INTEGER);
    NEW.delivery_fee := v_fee;
    NEW.delivery_tier_label := coalesce(
      nullif(trim(NEW.delivery_tier_label), ''),
      to_char(ROUND(v_km, 1), 'FM999990.0') || ' km × ₹7/km'
    );
  ELSIF coalesce(NEW.delivery_fee, 0) > 0 THEN
    NEW.delivery_fee := ROUND(NEW.delivery_fee);
  ELSE
    NEW.delivery_fee := 0;
  END IF;

  NEW.discount_amount := greatest(0, coalesce(NEW.discount_amount, 0));
  NEW.final_total := greatest(0, coalesce(NEW.subtotal, 0) - NEW.discount_amount) + coalesce(NEW.delivery_fee, 0);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_enforce_backend_fields ON public.orders;
CREATE TRIGGER trg_orders_enforce_backend_fields
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.enforce_orders_backend_fields();

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_profiles TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_slot_status() TO anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_single_admin_slot(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_single_admin_slot(TEXT, UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_customer_account(TEXT, TEXT, DATE, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quick_signin_customer(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quick_signin_customer_by_phone(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_orders_by_query(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_haversine_distance_km(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_delivery_charge_backend(DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC) TO anon, authenticated;

-- ==============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

ALTER TABLE public.food_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.birthday_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.birthday_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.birthday_offer_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.birthday_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_pricing_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

-- Admin Notifications
DROP POLICY IF EXISTS "Admin can manage customer notifications" ON public.customer_notifications;
DROP POLICY IF EXISTS "Anyone can create registration notification" ON public.customer_notifications;
CREATE POLICY "Admin can manage customer notifications"
ON public.customer_notifications FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Anyone can create registration notification"
ON public.customer_notifications FOR INSERT
WITH CHECK (type IN ('new_customer', 'new_order', 'coupon_redeemed'));

-- Customer Locations
DROP POLICY IF EXISTS "Anyone can manage customer locations" ON public.customer_locations;
DROP POLICY IF EXISTS "Customer or admin can read locations" ON public.customer_locations;
DROP POLICY IF EXISTS "Customer or admin can insert locations" ON public.customer_locations;
DROP POLICY IF EXISTS "Customer or admin can update locations" ON public.customer_locations;
DROP POLICY IF EXISTS "Admin can delete locations" ON public.customer_locations;

CREATE POLICY "Customer or admin can read locations"
ON public.customer_locations FOR SELECT
USING (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR customer_id IS NULL
  OR (auth.uid() IS NOT NULL AND auth.uid()::text = customer_id)
);

CREATE POLICY "Customer or admin can insert locations"
ON public.customer_locations FOR INSERT
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR (id LIKE 'loc_%' AND (customer_id IS NULL OR auth.uid()::text = customer_id))
);

CREATE POLICY "Customer or admin can update locations"
ON public.customer_locations FOR UPDATE
USING (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR (id LIKE 'loc_%' AND (customer_id IS NULL OR auth.uid()::text = customer_id))
)
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR (id LIKE 'loc_%' AND (customer_id IS NULL OR auth.uid()::text = customer_id))
);

CREATE POLICY "Admin can delete locations"
ON public.customer_locations FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

-- Delivery Pricing Config
DROP POLICY IF EXISTS "Anyone can read delivery pricing" ON public.delivery_pricing_config;
DROP POLICY IF EXISTS "Admin can manage delivery pricing" ON public.delivery_pricing_config;
CREATE POLICY "Anyone can read delivery pricing"
ON public.delivery_pricing_config FOR SELECT
USING (TRUE);

CREATE POLICY "Admin can manage delivery pricing"
ON public.delivery_pricing_config FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

-- Restaurants Table (Origin & Closed Today toggle)
DROP POLICY IF EXISTS "Anyone can view restaurants" ON public.restaurants;
DROP POLICY IF EXISTS "Admin can manage restaurants" ON public.restaurants;
CREATE POLICY "Anyone can view restaurants"
ON public.restaurants FOR SELECT
USING (TRUE);

CREATE POLICY "Admin can manage restaurants"
ON public.restaurants FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

-- Admin Config
DROP POLICY IF EXISTS "Authenticated admin can read admin config" ON public.admin_config;
DROP POLICY IF EXISTS "Admin can insert own admin config" ON public.admin_config;
CREATE POLICY "Authenticated admin can read admin config"
ON public.admin_config FOR SELECT
USING (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Admin can insert own admin config"
ON public.admin_config FOR ALL
USING (auth.uid() = auth_user_id OR public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (auth.uid() = auth_user_id OR public.is_admin_user() OR auth.role() = 'service_role');

-- Customers & Customer Profiles
DROP POLICY IF EXISTS "Customers can insert own record" ON public.customers;
DROP POLICY IF EXISTS "Customers can view own record" ON public.customers;
DROP POLICY IF EXISTS "Customers can update own record" ON public.customers;
DROP POLICY IF EXISTS "Admin can manage all customers" ON public.customers;

CREATE POLICY "Customers can insert own record"
ON public.customers FOR INSERT
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR auth.uid() = auth_user_id
  OR (auth_user_id IS NULL AND lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
);

CREATE POLICY "Customers can view own record"
ON public.customers FOR SELECT
USING (
  auth.uid() = auth_user_id
  OR (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND auth.uid() IS NOT NULL)
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Customers can update own record"
ON public.customers FOR UPDATE
USING (
  auth.uid() = auth_user_id
  OR (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND auth.uid() IS NOT NULL)
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
)
WITH CHECK (
  auth.uid() = auth_user_id
  OR (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND auth.uid() IS NOT NULL)
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Admin can manage all customers"
ON public.customers FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "Customers can insert own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "Customers can view own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "Customers can update own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "Admin can delete customer profiles" ON public.customer_profiles;

CREATE POLICY "Customers can insert own profile"
ON public.customer_profiles FOR INSERT
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR auth.uid() = user_id
  OR (user_id IS NULL AND lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
);

CREATE POLICY "Customers can view own profile"
ON public.customer_profiles FOR SELECT
USING (
  auth.uid() = user_id
  OR (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND auth.uid() IS NOT NULL)
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Customers can update own profile"
ON public.customer_profiles FOR UPDATE
USING (
  auth.uid() = user_id
  OR (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND auth.uid() IS NOT NULL)
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
)
WITH CHECK (
  auth.uid() = user_id
  OR (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND auth.uid() IS NOT NULL)
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Admin can delete customer profiles"
ON public.customer_profiles FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

-- Birthday Offer Config, Coupons, Reminders & Notifications
DROP POLICY IF EXISTS "Anyone can read birthday offer config" ON public.birthday_offer_config;
DROP POLICY IF EXISTS "Admin can manage birthday offer config" ON public.birthday_offer_config;
CREATE POLICY "Anyone can read birthday offer config"
ON public.birthday_offer_config FOR SELECT
USING (TRUE);

CREATE POLICY "Admin can manage birthday offer config"
ON public.birthday_offer_config FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "Anyone can read birthday coupons" ON public.birthday_coupons;
DROP POLICY IF EXISTS "Admin or customer can manage birthday coupons" ON public.birthday_coupons;
DROP POLICY IF EXISTS "Admin or owner customer can read birthday coupons" ON public.birthday_coupons;
DROP POLICY IF EXISTS "Admin can manage birthday coupons" ON public.birthday_coupons;
DROP POLICY IF EXISTS "Customer can redeem own birthday coupon" ON public.birthday_coupons;

CREATE POLICY "Admin or owner customer can read birthday coupons"
ON public.birthday_coupons FOR SELECT
USING (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR (auth.uid() IS NOT NULL AND lower(coalesce(customer_email, '')) = lower(coalesce(auth.jwt() ->> 'email', '')))
);

CREATE POLICY "Admin can manage birthday coupons"
ON public.birthday_coupons FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Customer can redeem own birthday coupon"
ON public.birthday_coupons FOR UPDATE
USING (
  auth.uid() IS NOT NULL
  AND lower(coalesce(customer_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
  AND status = 'active'
)
WITH CHECK (status = 'redeemed');

DROP POLICY IF EXISTS "Admin can view birthday reminders" ON public.birthday_reminders;
DROP POLICY IF EXISTS "Admin can manage birthday reminders" ON public.birthday_reminders;
CREATE POLICY "Admin can view birthday reminders"
ON public.birthday_reminders FOR SELECT
USING (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Admin can manage birthday reminders"
ON public.birthday_reminders FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "Admin can manage birthday notifications" ON public.birthday_notifications;
CREATE POLICY "Admin can manage birthday notifications"
ON public.birthday_notifications FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

-- Food Categories Policies
DROP POLICY IF EXISTS "Public can view active categories" ON public.food_categories;
DROP POLICY IF EXISTS "Owner can insert categories" ON public.food_categories;
DROP POLICY IF EXISTS "Owner can update own categories" ON public.food_categories;
DROP POLICY IF EXISTS "Owner can delete own categories" ON public.food_categories;

CREATE POLICY "Public can view active categories"
ON public.food_categories FOR SELECT
USING (is_active = TRUE OR public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can insert categories"
ON public.food_categories FOR INSERT
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can update own categories"
ON public.food_categories FOR UPDATE
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can delete own categories"
ON public.food_categories FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

-- Food Items Policies
DROP POLICY IF EXISTS "Public can view food items" ON public.food_items;
DROP POLICY IF EXISTS "Owner can insert food items" ON public.food_items;
DROP POLICY IF EXISTS "Owner can update food items" ON public.food_items;
DROP POLICY IF EXISTS "Owner can delete food items" ON public.food_items;

CREATE POLICY "Public can view food items"
ON public.food_items FOR SELECT
USING (TRUE);

CREATE POLICY "Owner can insert food items"
ON public.food_items FOR INSERT
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can update food items"
ON public.food_items FOR UPDATE
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can delete food items"
ON public.food_items FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

-- Menu Items Policies
DROP POLICY IF EXISTS "Public can view menu items" ON public.menu_items;
DROP POLICY IF EXISTS "Owner can insert menu items" ON public.menu_items;
DROP POLICY IF EXISTS "Owner can update menu items" ON public.menu_items;
DROP POLICY IF EXISTS "Owner can delete menu items" ON public.menu_items;

CREATE POLICY "Public can view menu items"
ON public.menu_items FOR SELECT
USING (TRUE);

CREATE POLICY "Owner can insert menu items"
ON public.menu_items FOR INSERT
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can update menu items"
ON public.menu_items FOR UPDATE
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can delete menu items"
ON public.menu_items FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

-- Orders & Order Items Policies
-- Note: Direct client inserts are restricted to unpaid Cash on Delivery orders.
-- Online Razorpay orders are inserted strictly server-side (verify-razorpay) via service_role after HMAC verification.
DROP POLICY IF EXISTS "Customers can create own orders" ON public.orders;
DROP POLICY IF EXISTS "Customers can view own orders" ON public.orders;
DROP POLICY IF EXISTS "Customers or owner can update own orders" ON public.orders;
DROP POLICY IF EXISTS "Owner can delete orders" ON public.orders;

CREATE POLICY "Customers can create own orders"
ON public.orders FOR INSERT
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR (
    (auth.uid() = user_id OR user_id IS NULL)
    AND payment_method = 'cash_on_delivery'
    AND payment_status = 'pending'
  )
);

CREATE POLICY "Customers can view own orders"
ON public.orders FOR SELECT
USING (
  (auth.uid() IS NOT NULL AND (auth.uid() = user_id OR auth.uid() = auth_user_id))
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Customers or owner can update own orders"
ON public.orders FOR UPDATE
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can delete orders"
ON public.orders FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "Customers can create own order items" ON public.order_items;
DROP POLICY IF EXISTS "Customers can view own order items" ON public.order_items;

CREATE POLICY "Customers can create own order items"
ON public.order_items FOR INSERT
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = order_items.order_id
      AND (o.user_id = auth.uid() OR o.user_id IS NULL)
      AND o.payment_method = 'cash_on_delivery'
      AND o.payment_status = 'pending'
  )
);

CREATE POLICY "Customers can view own order items"
ON public.order_items FOR SELECT
USING (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = order_items.order_id
      AND auth.uid() IS NOT NULL
      AND (o.user_id = auth.uid() OR o.auth_user_id = auth.uid())
  )
);

-- Customer Reviews Policies
DROP POLICY IF EXISTS "Public can view reviews" ON public.reviews;
DROP POLICY IF EXISTS "Customers can create reviews" ON public.reviews;
DROP POLICY IF EXISTS "Owner can update reviews" ON public.reviews;
DROP POLICY IF EXISTS "Owner can delete reviews" ON public.reviews;

CREATE POLICY "Public can view reviews"
ON public.reviews FOR SELECT
USING (status = 'published' OR public.is_admin_user() OR auth.role() = 'service_role' OR (auth.uid() IS NOT NULL AND auth.uid() = user_id));

CREATE POLICY "Customers can create reviews"
ON public.reviews FOR INSERT
WITH CHECK (status = 'published' AND rating BETWEEN 1 AND 5);

CREATE POLICY "Owner can update reviews"
ON public.reviews FOR UPDATE
USING (public.is_admin_user() OR auth.role() = 'service_role' OR (auth.uid() IS NOT NULL AND auth.uid() = user_id))
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role' OR (auth.uid() IS NOT NULL AND auth.uid() = user_id));

CREATE POLICY "Owner can delete reviews"
ON public.reviews FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role' OR (auth.uid() IS NOT NULL AND auth.uid() = user_id));

-- ==============================================================================
-- 8. SUPABASE STORAGE BUCKET FOR FOOD IMAGES
-- ==============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'food-images',
  'food-images',
  true,
  10485760,
  ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = true,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public can view food-images bucket" ON storage.buckets;
DROP POLICY IF EXISTS "Public Access to Food Images" ON storage.objects;
DROP POLICY IF EXISTS "Owner can upload food images" ON storage.objects;
DROP POLICY IF EXISTS "Owner can update food images" ON storage.objects;
DROP POLICY IF EXISTS "Owner can delete food images" ON storage.objects;

CREATE POLICY "Public can view food-images bucket"
ON storage.buckets FOR SELECT
USING (id = 'food-images');

CREATE POLICY "Public Access to Food Images"
ON storage.objects FOR SELECT
USING (bucket_id = 'food-images');

CREATE POLICY "Owner can upload food images"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'food-images' AND (public.is_admin_user() OR auth.role() = 'service_role'));

CREATE POLICY "Owner can update food images"
ON storage.objects FOR UPDATE
USING (bucket_id = 'food-images' AND (public.is_admin_user() OR auth.role() = 'service_role'))
WITH CHECK (bucket_id = 'food-images' AND (public.is_admin_user() OR auth.role() = 'service_role'));

CREATE POLICY "Owner can delete food images"
ON storage.objects FOR DELETE
USING (bucket_id = 'food-images' AND (public.is_admin_user() OR auth.role() = 'service_role'));

-- ==============================================================================
-- 9. SEED INITIAL SRI SATHYA SAI MESS CATEGORIES & DISHES
-- ==============================================================================
INSERT INTO public.food_categories (id, name, description, display_order, is_active)
VALUES
    ('cat-meals', 'Full Meals', 'Traditional South Indian unlimited leaf service specialities', 1, TRUE),
    ('cat-chicken-curry', 'Chicken Curry', 'Country & broiler chicken simmered in stone-ground spices', 2, TRUE),
    ('cat-mutton-curry', 'Mutton Curry', 'Tender baby goat meat cooked in thick aromatic Telangana gravy', 3, TRUE),
    ('cat-boti-curry', 'Boti Curry', 'Traditional spicy lamb tripe delicacy prepared military mess style', 4, TRUE),
    ('cat-chicken-biryani', 'Chicken Biryani', 'Dum-cooked aromatic basmati rice with succulent marinated chicken', 5, TRUE),
    ('cat-mutton-biryani', 'Mutton Biryani', 'Royal dum biryani with melt-in-mouth tender goat cuts & boiled egg', 6, TRUE),
    ('cat-egg-curry', 'Egg Curry', 'Farm fresh boiled eggs tossed in onion-tomato masala gravy', 7, TRUE),
    ('cat-omelette', 'Omelette', 'Fluffy double egg masala omelette with onions, chillies and pepper', 8, TRUE),
    ('cat-quality-curries', 'Quality Curries', 'Chef special veg and non-veg homestyle gravy curries', 9, TRUE),
    ('cat-water-bottles', 'Water Bottles', 'Chilled & packaged mineral drinking water', 10, TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.food_items (id, category_id, category_name, name, description, price, image_url, is_available, is_veg, display_order)
VALUES
    ('item-meals-1', 'cat-meals', 'Full Meals', 'Special South Indian Mess Full Meals', 'Hot steamed Sona Masoori rice served with aromatic dal, traditional drumstick sambar, pepper rasam, vegetable poriyal, curd, crispy appalam papad, spicy gongura pickle and gun powder ghee.', 150.00, '/images/south-indian-meals.jpg', TRUE, TRUE, 1),
    ('item-meals-2', 'cat-meals', 'Full Meals', 'Non-Veg Meal Combo with Chicken Curry', 'Special South Indian leaf meal accompanied by a generous bowl of homestyle spicy Andhra chicken curry, rasam, and curd.', 240.00, '/images/south-indian-meals.jpg', TRUE, FALSE, 2),
    ('item-chk-1', 'cat-chicken-curry', 'Chicken Curry', 'Homestyle Andhra Chicken Curry', 'Tender chicken pieces cooked in a rich, deeply roasted gravy of onions, ginger-garlic, poppy seeds, and stone-ground garam masala with fresh curry leaves.', 180.00, '/images/chicken-biryani.jpg', TRUE, FALSE, 1),
    ('item-chk-2', 'cat-chicken-curry', 'Chicken Curry', 'Nattu Kodi Country Chicken Curry', 'Country chicken slow-simmered in fiery red chilli and black pepper broth. Known for intense rustic flavor and supreme tenderness.', 230.00, '/images/chicken-biryani.jpg', TRUE, FALSE, 2),
    ('item-mut-1', 'cat-mutton-curry', 'Mutton Curry', 'Military Mess Special Mutton Curry', 'Slow-cooked succulent tender goat pieces in traditional brass handi with stone-crushed coriander, black pepper, cloves and caramelized shallots.', 260.00, '/images/mutton-curry.jpg', TRUE, FALSE, 1),
    ('item-mut-2', 'cat-mutton-curry', 'Mutton Curry', 'Spicy Mutton Sukka Fry', 'Dry roasted tender goat meat chunks tossed with black pepper, crushed curry leaves, dry red chillies, and ghee.', 280.00, '/images/mutton-curry.jpg', TRUE, FALSE, 2),
    ('item-boti-1', 'cat-boti-curry', 'Boti Curry', 'Authentic Mess Boti Curry', 'Traditional cleaned lamb tripe simmered for hours with roasted whole spices, shallots, garlic, and freshly grounded pepper in rich thick gravy.', 210.00, '/images/boti-curry.jpg', TRUE, FALSE, 1),
    ('item-boti-2', 'cat-boti-curry', 'Boti Curry', 'Spicy Boti Fry', 'Crisp and spicy dry tossed boti with green chillies, curry leaves, ginger garlic and crushed cumin.', 220.00, '/images/boti-curry.jpg', TRUE, FALSE, 2),
    ('item-bir-chk-1', 'cat-chicken-biryani', 'Chicken Biryani', 'Hyderabadi Chicken Dum Biryani', 'Long grain aged basmati rice cooked on dum with tender spiced chicken marinated overnight, fried onions, pure ghee, and saffron milk. Served with Mirchi ka Salan & Dahi Raitha.', 220.00, '/images/chicken-biryani.jpg', TRUE, FALSE, 1),
    ('item-bir-mut-1', 'cat-mutton-biryani', 'Mutton Biryani', 'Special Pot Mutton Dum Biryani', 'Juicy bone-in mutton pieces layered with aromatic saffron rice, mint, browned onions, and whole spices. Served with boiled egg, salan, and raitha.', 310.00, '/images/chicken-biryani.jpg', TRUE, FALSE, 1),
    ('item-egg-1', 'cat-egg-curry', 'Egg Curry', 'Andhra Style Egg Masala Curry (2 Eggs)', 'Golden fried boiled farm eggs cooked in a tangy and aromatic tomato-onion gravy with mustard and curry leaves.', 110.00, '/images/egg-masala-curry.jpg', TRUE, FALSE, 1),
    ('item-ome-1', 'cat-omelette', 'Omelette', 'Double Egg Masala Omelette', 'Freshly whisked eggs fried on a hot iron tawa with finely chopped onions, fiery green chillies, coriander, and freshly crushed black pepper.', 60.00, '/images/masala-omelette.jpg', TRUE, FALSE, 1),
    ('item-ome-2', 'cat-omelette', 'Omelette', 'Chicken Keema Omelette', 'Double egg fluffy omelette stuffed with spicy minced chicken masala and coriander.', 110.00, '/images/masala-omelette.jpg', TRUE, FALSE, 2),
    ('item-qc-1', 'cat-quality-curries', 'Quality Curries', 'Tomato Cashew Curry (Veg)', 'Rich velvety gravy made from fresh farm tomatoes, whole cashews, cream, and mild aromatic spices.', 140.00, '/images/south-indian-meals.jpg', TRUE, TRUE, 1),
    ('item-qc-2', 'cat-quality-curries', 'Quality Curries', 'Liver Fry Special', 'Tender lamb liver pieces pan-fried with roasted pepper, curry leaves, and caramelized shallots.', 190.00, '/images/mutton-curry.jpg', TRUE, FALSE, 2),
    ('item-wb-1', 'cat-water-bottles', 'Water Bottles', 'Packaged Drinking Water (1 Litre)', 'Sealed purified mineral water bottle chilled or room temperature.', 20.00, '/images/mineral-water.jpg', TRUE, TRUE, 1)
ON CONFLICT (id) DO NOTHING;

-- 10. Enable Supabase Realtime on Core Tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.customer_profiles; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.customers; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.customer_notifications; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.orders; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.food_items; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.restaurants; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.reviews; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
