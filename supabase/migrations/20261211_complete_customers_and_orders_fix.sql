-- ==============================================================================
-- SRI SATHYA SAI MESS - COMPLETE CONSOLIDATED SUPABASE MIGRATION
-- Run this single file in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- What this safely does (idempotent & non-destructive):
--   1. Fixes public.customers table, missing columns (account_status, etc.),
--      RLS policies, and signup/login RPCs (no age block).
--   2. Ensures public.restaurants & public.delivery_pricing_config exist with
--      ₹7/km backend rate and no kilometer limit.
--   3. Normalizes existing public.orders rows and locks orders.order_status to:
--      ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')
--      with DEFAULT 'new'.
--   4. Adds backend PostgreSQL delivery charge calculation RPC
--      (distance × ₹7, minimum ₹1 for any positive distance, never ₹0)
--      plus BEFORE INSERT trigger on public.orders so all orders calculate
--      delivery_fee = distance × ₹7 on the backend.
--   5. Reloads PostgREST API schema cache immediately.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================================================
-- 1. ADMIN CONFIG & HELPER FUNCTION
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.admin_config (
    id TEXT PRIMARY KEY DEFAULT 'singleton',
    admin_email TEXT NOT NULL UNIQUE,
    auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.admin_config ENABLE ROW LEVEL SECURITY;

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

DROP POLICY IF EXISTS "Authenticated admin can read admin config" ON public.admin_config;
DROP POLICY IF EXISTS "Admin can insert own admin config" ON public.admin_config;
CREATE POLICY "Authenticated admin can read admin config"
ON public.admin_config FOR SELECT
USING (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Admin can insert own admin config"
ON public.admin_config FOR ALL
USING (auth.uid() = auth_user_id OR public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (auth.uid() = auth_user_id OR public.is_admin_user() OR auth.role() = 'service_role');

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

-- ==============================================================================
-- 2. UNIFIED public.customers TABLE, RLS & RPCs
-- ==============================================================================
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
    last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS date_of_birth DATE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS profile_completed BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS registration_date TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());

UPDATE public.customers
SET
  full_name = coalesce(full_name, first_name, 'Customer'),
  first_name = coalesce(first_name, full_name, 'Customer'),
  whatsapp_number = coalesce(whatsapp_number, phone, ''),
  phone = coalesce(phone, whatsapp_number, ''),
  account_status = coalesce(account_status, 'active'),
  profile_completed = coalesce(profile_completed, TRUE),
  registration_date = coalesce(registration_date, created_at, timezone('utc'::text, now())),
  updated_at = coalesce(updated_at, timezone('utc'::text, now()))
WHERE full_name IS NULL
   OR whatsapp_number IS NULL
   OR account_status IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_auth_user_id_unique
  ON public.customers (auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_email_lower
  ON public.customers (lower(email));
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'customers' AND indexdef ILIKE '%UNIQUE%(email)%'
  ) THEN
    BEGIN
      CREATE UNIQUE INDEX idx_customers_email_unique ON public.customers (email);
    EXCEPTION WHEN others THEN NULL;
    END;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_customer_identity()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() = 'authenticated' AND NOT public.is_admin_user() THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Customer ID cannot be modified';
    END IF;
    IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
      RAISE EXCEPTION 'Customer email cannot be modified';
    END IF;
    IF OLD.created_at IS NOT NULL AND NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Registration created_at timestamp cannot be modified';
    END IF;
    IF OLD.auth_user_id IS NOT NULL AND NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
      RAISE EXCEPTION 'Authenticated auth_user_id cannot be modified';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_customers_identity ON public.customers;
CREATE TRIGGER trg_protect_customers_identity
BEFORE UPDATE ON public.customers
FOR EACH ROW
EXECUTE FUNCTION public.protect_customer_identity();

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can register customer profile" ON public.customers;
DROP POLICY IF EXISTS "Customers and admin can view profiles" ON public.customers;
DROP POLICY IF EXISTS "Customers and admin can update profiles" ON public.customers;
DROP POLICY IF EXISTS "Customers can insert own record" ON public.customers;
DROP POLICY IF EXISTS "Customers can view own record" ON public.customers;
DROP POLICY IF EXISTS "Customers can update own record" ON public.customers;
DROP POLICY IF EXISTS "Admin can manage all customers" ON public.customers;

CREATE POLICY "Customers can insert own record"
ON public.customers FOR INSERT
WITH CHECK (
  public.is_admin_user()
  OR auth.role() = 'service_role'
  OR (
    auth.uid() IS NOT NULL
    AND (
      auth.uid() = auth_user_id
      OR (auth_user_id IS NULL AND lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
    )
  )
);

CREATE POLICY "Customers can view own record"
ON public.customers FOR SELECT
USING (
  (
    auth.uid() IS NOT NULL
    AND (
      auth.uid() = auth_user_id
      OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Customers can update own record"
ON public.customers FOR UPDATE
USING (
  (
    auth.uid() IS NOT NULL
    AND (
      auth.uid() = auth_user_id
      OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
)
WITH CHECK (
  (
    auth.uid() IS NOT NULL
    AND (
      auth.uid() = auth_user_id
      OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Admin can manage all customers"
ON public.customers FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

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
  v_id_type TEXT;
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

  SELECT id::text INTO v_existing_id FROM public.customers WHERE lower(email) = v_email LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.customers
    SET
      auth_user_id = coalesce(public.customers.auth_user_id, auth.uid()),
      first_name = v_first_name,
      full_name = v_full_name,
      date_of_birth = p_date_of_birth,
      phone = v_phone,
      whatsapp_number = v_phone,
      avatar_url = coalesce(p_avatar_url, public.customers.avatar_url),
      profile_completed = TRUE,
      account_status = coalesce(public.customers.account_status, 'active'),
      last_login = v_now,
      last_login_at = v_now,
      updated_at = v_now
    WHERE id::text = v_existing_id;
  ELSE
    SELECT data_type INTO v_id_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'id'
    LIMIT 1;

    IF v_id_type = 'uuid' THEN
      INSERT INTO public.customers (
        id, auth_user_id, first_name, full_name, email, date_of_birth, phone, whatsapp_number,
        avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at
      )
      VALUES (
        coalesce(auth.uid(), gen_random_uuid()), auth.uid(), v_first_name, v_full_name, v_email, p_date_of_birth, v_phone, v_phone,
        p_avatar_url, TRUE, 'active', v_now, v_now, v_now, v_now, v_now
      );
    ELSIF v_id_type IN ('bigint', 'integer', 'smallint') THEN
      INSERT INTO public.customers (
        auth_user_id, first_name, full_name, email, date_of_birth, phone, whatsapp_number,
        avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at
      )
      VALUES (
        auth.uid(), v_first_name, v_full_name, v_email, p_date_of_birth, v_phone, v_phone,
        p_avatar_url, TRUE, 'active', v_now, v_now, v_now, v_now, v_now
      );
    ELSE
      INSERT INTO public.customers (
        id, auth_user_id, first_name, full_name, email, date_of_birth, phone, whatsapp_number,
        avatar_url, profile_completed, account_status, registration_date, last_login, last_login_at, created_at, updated_at
      )
      VALUES (
        'cust_' || gen_random_uuid()::text, auth.uid(), v_first_name, v_full_name, v_email, p_date_of_birth, v_phone, v_phone,
        p_avatar_url, TRUE, 'active', v_now, v_now, v_now, v_now, v_now
      );
    END IF;
  END IF;

  RETURN QUERY SELECT * FROM public.customers WHERE lower(email) = v_email LIMIT 1;
END;
$$;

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

-- ==============================================================================
-- 3. RESTAURANTS & DELIVERY PRICING CONFIGURATION (₹7/KM, NO KM LIMIT)
-- ==============================================================================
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

ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS max_delivery_meters INTEGER DEFAULT NULL;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS rate_per_km NUMERIC(10, 2) NOT NULL DEFAULT 7;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS is_closed_today BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS closed_date TEXT;
ALTER TABLE public.restaurants ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP WITH TIME ZONE;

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

UPDATE public.restaurants
SET rate_per_km = 7,
    max_delivery_meters = NULL,
    updated_at = timezone('utc'::text, now())
WHERE is_active = TRUE;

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
    '[]'::jsonb,
    'per_km',
    70.00,
    7.00
)
ON CONFLICT (id) DO UPDATE SET
    above_10km_mode = 'per_km',
    above_10km_per_km_rate = 7.00,
    updated_at = timezone('utc'::text, now());

ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_pricing_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view restaurants" ON public.restaurants;
DROP POLICY IF EXISTS "Admin can manage restaurants" ON public.restaurants;
CREATE POLICY "Anyone can view restaurants"
ON public.restaurants FOR SELECT
USING (TRUE);

CREATE POLICY "Admin can manage restaurants"
ON public.restaurants FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.set_restaurant_closed_today(p_is_closed BOOLEAN)
RETURNS TABLE (
  id TEXT,
  is_closed_today BOOLEAN,
  closed_date TEXT,
  closed_at TIMESTAMP WITH TIME ZONE,
  updated_at TIMESTAMP WITH TIME ZONE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_now TIMESTAMP WITH TIME ZONE := timezone('utc'::text, now());
  v_today_ist TEXT := to_char(v_now AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD');
  v_has_admin BOOLEAN := FALSE;
  v_target_id TEXT;
BEGIN
  IF auth.role() <> 'service_role' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Owner authentication required.';
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.admin_config) INTO v_has_admin;
    IF v_has_admin THEN
      IF NOT public.is_admin_user() THEN
        RAISE EXCEPTION 'Only the registered owner account can change restaurant status.';
      END IF;
    ELSE
      IF v_email <> '' AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE lower(c.email) = v_email AND c.auth_user_id = v_uid
      ) THEN
        RAISE EXCEPTION 'Customer accounts cannot change restaurant status.';
      END IF;
      IF v_email <> '' THEN
        INSERT INTO public.admin_config (id, admin_email, auth_user_id)
        VALUES ('singleton', v_email, v_uid)
        ON CONFLICT (id) DO NOTHING;
      END IF;
    END IF;
  END IF;

  SELECT r.id INTO v_target_id FROM public.restaurants r LIMIT 1;
  IF v_target_id IS NULL THEN
    INSERT INTO public.restaurants (
      id, name, latitude, longitude, rate_per_km, is_active,
      is_closed_today, closed_date, closed_at, updated_at
    ) VALUES (
      'sri-sathya-sai-mess',
      'Sri Sathya Sai Mess (Veg & Non-Veg)',
      17.6529488,
      79.07283199999999,
      7,
      TRUE,
      p_is_closed,
      CASE WHEN p_is_closed THEN v_today_ist ELSE NULL END,
      CASE WHEN p_is_closed THEN v_now ELSE NULL END,
      v_now
    )
    RETURNING public.restaurants.id INTO v_target_id;
  ELSE
    UPDATE public.restaurants
    SET
      is_closed_today = p_is_closed,
      closed_date = CASE WHEN p_is_closed THEN v_today_ist ELSE NULL END,
      closed_at = CASE WHEN p_is_closed THEN v_now ELSE NULL END,
      updated_at = v_now
    WHERE public.restaurants.id = v_target_id;
  END IF;

  RETURN QUERY
  SELECT r.id, r.is_closed_today, r.closed_date, r.closed_at, r.updated_at
  FROM public.restaurants r
  WHERE r.id = v_target_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_admin_slot_status() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_single_admin_slot(TEXT, UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_restaurant_closed_today(BOOLEAN) TO authenticated;

DROP POLICY IF EXISTS "Anyone can read delivery pricing" ON public.delivery_pricing_config;
DROP POLICY IF EXISTS "Admin can manage delivery pricing" ON public.delivery_pricing_config;
CREATE POLICY "Anyone can read delivery pricing"
ON public.delivery_pricing_config FOR SELECT
USING (TRUE);

CREATE POLICY "Admin can manage delivery pricing"
ON public.delivery_pricing_config FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

-- ==============================================================================
-- 4. ORDERS & ORDER ITEMS SCHEMA, STRICT STATUS CONSTRAINT & BACKEND TRIGGER
-- ==============================================================================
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
    order_status TEXT NOT NULL DEFAULT 'new',
    order_status_history JSONB DEFAULT '[]'::jsonb,
    whatsapp_status TEXT DEFAULT 'pending',
    whatsapp_error TEXT,
    whatsapp_sent_at TIMESTAMP WITH TIME ZONE,
    whatsapp_message_id TEXT,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS location_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_latitude NUMERIC(10, 7);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_longitude NUMERIC(10, 7);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS restaurant_latitude NUMERIC(10, 7);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS restaurant_longitude NUMERIC(10, 7);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS gps_accuracy NUMERIC(10, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS google_maps_url TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS distance_km NUMERIC(10, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS billable_km INTEGER;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_rate_per_km NUMERIC(10, 2) NOT NULL DEFAULT 7;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_tier_label TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS location_share_consent BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS razorpay_signature TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_status_history JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_status TEXT DEFAULT 'pending';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_error TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_sent_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_razorpay_payment_id_unique ON public.orders (razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key_unique ON public.orders (idempotency_key) WHERE idempotency_key IS NOT NULL;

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

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS item_name TEXT;

-- Drop any existing order_status CHECK constraints dynamically before normalizing rows
DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%order_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

-- Normalize any legacy order_status rows safely to the 6 allowed values
UPDATE public.orders
SET order_status = CASE
  WHEN order_status IS NULL OR trim(order_status) = '' OR order_status = 'order_placed' THEN 'new'
  WHEN order_status = 'order_confirmed' THEN 'confirmed'
  WHEN order_status = 'ready_for_delivery' THEN 'preparing'
  WHEN order_status IN ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled') THEN order_status
  ELSE 'new'
END
WHERE order_status IS NULL
   OR order_status NOT IN ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled');

ALTER TABLE public.orders ALTER COLUMN order_status SET DEFAULT 'new';
ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_status_check
  CHECK (order_status IN ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'));

-- ==============================================================================
-- 5. BACKEND DELIVERY CALCULATION RPC & BEFORE INSERT TRIGGER (DISTANCE × ₹7)
-- ==============================================================================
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
  -- 1. Enforce canonical order_status values; all new orders start as 'new'
  NEW.order_status := CASE
    WHEN NEW.order_status IS NULL OR trim(NEW.order_status) = '' OR NEW.order_status = 'order_placed' THEN 'new'
    WHEN NEW.order_status = 'order_confirmed' THEN 'confirmed'
    WHEN NEW.order_status = 'ready_for_delivery' THEN 'preparing'
    WHEN NEW.order_status IN ('new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled') THEN NEW.order_status
    ELSE 'new'
  END;

  -- 2. Resolve restaurant origin coordinates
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

  -- 3. Calculate distance_km & delivery_fee = distance × ₹7 on the database backend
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

-- ==============================================================================
-- 6. ORDERS & ORDER ITEMS RLS POLICIES + GRANTS + REALTIME + SCHEMA RELOAD
-- ==============================================================================
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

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

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO authenticated, service_role;
GRANT SELECT, INSERT ON public.orders TO anon, authenticated;
GRANT UPDATE, DELETE ON public.orders TO authenticated, service_role;
GRANT SELECT, INSERT ON public.order_items TO anon, authenticated;
GRANT SELECT ON public.restaurants TO anon, authenticated;
GRANT SELECT ON public.delivery_pricing_config TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.is_admin_user() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_customer_account(TEXT, TEXT, DATE, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quick_signin_customer(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_orders_by_query(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_haversine_distance_km(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_delivery_charge_backend(DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC) TO anon, authenticated;

CREATE TABLE IF NOT EXISTS public.reviews (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    order_id TEXT,
    order_number TEXT,
    customer_name TEXT NOT NULL,
    rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    food_taste_rating INT,
    delivery_rating INT,
    comment TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'pending', 'rejected')),
    owner_reply TEXT,
    owner_replied_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.reviews ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE public.reviews ALTER COLUMN order_number DROP NOT NULL;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read published reviews" ON public.reviews;
DROP POLICY IF EXISTS "Anyone can submit reviews" ON public.reviews;
DROP POLICY IF EXISTS "Admin can manage reviews" ON public.reviews;

CREATE POLICY "Anyone can read published reviews"
ON public.reviews FOR SELECT
USING (status = 'published' OR public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Anyone can submit reviews"
ON public.reviews FOR INSERT
WITH CHECK (TRUE);

CREATE POLICY "Admin can manage reviews"
ON public.reviews FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

GRANT SELECT, INSERT ON public.reviews TO anon, authenticated;
GRANT UPDATE, DELETE ON public.reviews TO authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.customers; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.orders; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.restaurants; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.reviews; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

-- Immediately Refresh Supabase PostgREST API Schema Cache
NOTIFY pgrst, 'reload schema';
