-- ==============================================================================
-- Sri Sathya Sai Mess — Vercel Serverless + Complete Supabase Persistence & RLS Migration
-- Run this single file in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- Safe, idempotent, and non-destructive:
--   1. Ensures public.is_admin_user() helper exists (matches existing migrations).
--   2. Creates public.promo_coupons with strict owner-only write RLS & public read
--      of active coupons + atomic increment_promo_coupon_usage() RPC.
--   3. Creates public.admin_sessions (stores SHA-256 token hashes ONLY) with
--      RLS locked exclusively to service_role (zero browser/anon access).
--   4. Creates public.app_settings for restaurant closure, delivery pricing,
--      restaurant origin, and birthday settings across serverless invocations.
--   5. Ensures RLS is enabled on food_categories, food_items, orders,
--      order_items, customers, reviews, restaurants, and delivery_pricing_config.
--   6. Ensures public 'food-images' storage bucket & owner-only write policies.
--   7. Reloads PostgREST schema cache immediately.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------------------------
-- 1. OWNER ADMIN HELPER (Idempotent; matches 20261211_complete_customers_and_orders_fix.sql)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_config (
  id TEXT PRIMARY KEY DEFAULT 'singleton',
  admin_email TEXT NOT NULL UNIQUE,
  auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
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

-- ------------------------------------------------------------------------------
-- 2. PROMO COUPONS TABLE + RLS + ATOMIC USAGE RPC
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.promo_coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  offer_type TEXT NOT NULL DEFAULT 'percentage' CHECK (offer_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10, 2) NOT NULL CHECK (discount_value > 0),
  min_order_value NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
  max_discount_cap NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (max_discount_cap >= 0),
  valid_days INTEGER NOT NULL DEFAULT 7 CHECK (valid_days >= 1 AND valid_days <= 3650),
  valid_from DATE NOT NULL,
  valid_until DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'expired')),
  usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_promo_coupons_code_upper
  ON public.promo_coupons (UPPER(code));
CREATE INDEX IF NOT EXISTS idx_promo_coupons_status_valid_until
  ON public.promo_coupons (status, valid_until);
CREATE INDEX IF NOT EXISTS idx_promo_coupons_created_at
  ON public.promo_coupons (created_at DESC);

ALTER TABLE public.promo_coupons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read active promo coupons" ON public.promo_coupons;
DROP POLICY IF EXISTS "Owner can view all promo coupons" ON public.promo_coupons;
DROP POLICY IF EXISTS "Owner can insert promo coupons" ON public.promo_coupons;
DROP POLICY IF EXISTS "Owner can update promo coupons" ON public.promo_coupons;
DROP POLICY IF EXISTS "Owner can delete promo coupons" ON public.promo_coupons;

CREATE POLICY "Public can read active promo coupons"
ON public.promo_coupons FOR SELECT
USING (
  (
    status = 'active'
    AND valid_from <= (timezone('Asia/Kolkata', now()))::date
    AND valid_until >= (timezone('Asia/Kolkata', now()))::date
  )
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Owner can insert promo coupons"
ON public.promo_coupons FOR INSERT
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can update promo coupons"
ON public.promo_coupons FOR UPDATE
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

CREATE POLICY "Owner can delete promo coupons"
ON public.promo_coupons FOR DELETE
USING (public.is_admin_user() OR auth.role() = 'service_role');

-- Atomic coupon usage counter (called server-side or via RPC after a verified order)
CREATE OR REPLACE FUNCTION public.increment_promo_coupon_usage(p_code TEXT)
RETURNS TABLE (
  id TEXT,
  code TEXT,
  usage_count INTEGER,
  status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT := UPPER(btrim(COALESCE(p_code, '')));
  v_today DATE := (timezone('Asia/Kolkata', now()))::date;
BEGIN
  IF v_clean = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.promo_coupons pc
  SET
    usage_count = COALESCE(pc.usage_count, 0) + 1,
    status = CASE
      WHEN pc.valid_until < v_today THEN 'expired'
      WHEN pc.max_uses IS NOT NULL AND pc.max_uses > 0 AND (COALESCE(pc.usage_count, 0) + 1) >= pc.max_uses THEN 'expired'
      ELSE pc.status
    END,
    updated_at = timezone('utc'::text, now())
  WHERE UPPER(pc.code) = v_clean
  RETURNING pc.id, pc.code, pc.usage_count, pc.status;
END;
$$;

GRANT SELECT ON public.promo_coupons TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.promo_coupons TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_promo_coupon_usage(TEXT) TO service_role;

-- ------------------------------------------------------------------------------
-- 3. ADMIN SESSIONS TABLE (SHA-256 HASHED TOKENS ONLY, SERVICE_ROLE ONLY)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_email TEXT,
  admin_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at
  ON public.admin_sessions (expires_at);

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manages admin sessions" ON public.admin_sessions;
CREATE POLICY "Service role manages admin sessions"
ON public.admin_sessions FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');

REVOKE ALL ON public.admin_sessions FROM anon, authenticated;
GRANT ALL ON public.admin_sessions TO service_role;

-- ------------------------------------------------------------------------------
-- 4. APP SETTINGS TABLE (CLOSURE, DELIVERY PRICING, ORIGIN, BIRTHDAY CONFIG)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read safe app settings" ON public.app_settings;
DROP POLICY IF EXISTS "Owner can manage app settings" ON public.app_settings;

CREATE POLICY "Public can read safe app settings"
ON public.app_settings FOR SELECT
USING (
  key IN ('restaurant_closure', 'delivery_pricing', 'restaurant_origin', 'birthday_offer_config')
  OR public.is_admin_user()
  OR auth.role() = 'service_role'
);

CREATE POLICY "Owner can manage app settings"
ON public.app_settings FOR ALL
USING (public.is_admin_user() OR auth.role() = 'service_role')
WITH CHECK (public.is_admin_user() OR auth.role() = 'service_role');

GRANT SELECT ON public.app_settings TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.app_settings TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. ENSURE RLS IS ENABLED ON CORE MENU TABLES (NON-DESTRUCTIVE)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'food_categories') THEN
    EXECUTE 'ALTER TABLE public.food_categories ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Public can read food categories" ON public.food_categories';
    EXECUTE 'DROP POLICY IF EXISTS "Owner can manage food categories" ON public.food_categories';
    EXECUTE 'CREATE POLICY "Public can read food categories" ON public.food_categories FOR SELECT USING (TRUE)';
    EXECUTE 'CREATE POLICY "Owner can manage food categories" ON public.food_categories FOR ALL USING (public.is_admin_user() OR auth.role() = ''service_role'') WITH CHECK (public.is_admin_user() OR auth.role() = ''service_role'')';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'food_items') THEN
    EXECUTE 'ALTER TABLE public.food_items ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Public can read food items" ON public.food_items';
    EXECUTE 'DROP POLICY IF EXISTS "Owner can manage food items" ON public.food_items';
    EXECUTE 'CREATE POLICY "Public can read food items" ON public.food_items FOR SELECT USING (TRUE)';
    EXECUTE 'CREATE POLICY "Owner can manage food items" ON public.food_items FOR ALL USING (public.is_admin_user() OR auth.role() = ''service_role'') WITH CHECK (public.is_admin_user() OR auth.role() = ''service_role'')';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'orders') THEN
    EXECUTE 'ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'order_items') THEN
    EXECUTE 'ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'customers') THEN
    EXECUTE 'ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'reviews') THEN
    EXECUTE 'ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'restaurants') THEN
    EXECUTE 'ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'delivery_pricing_config') THEN
    EXECUTE 'ALTER TABLE public.delivery_pricing_config ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 6. SUPABASE STORAGE BUCKET FOR FOOD IMAGES (PUBLIC READ, OWNER-ONLY WRITE)
-- ------------------------------------------------------------------------------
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

DROP POLICY IF EXISTS "Public Access to Food Images" ON storage.objects;
CREATE POLICY "Public Access to Food Images"
ON storage.objects FOR SELECT
USING (bucket_id = 'food-images');

DROP POLICY IF EXISTS "Owner can upload food images" ON storage.objects;
CREATE POLICY "Owner can upload food images"
ON storage.objects FOR INSERT
WITH CHECK (
  bucket_id = 'food-images'
  AND (public.is_admin_user() OR auth.role() = 'service_role')
);

DROP POLICY IF EXISTS "Owner can update food images" ON storage.objects;
CREATE POLICY "Owner can update food images"
ON storage.objects FOR UPDATE
USING (
  bucket_id = 'food-images'
  AND (public.is_admin_user() OR auth.role() = 'service_role')
)
WITH CHECK (
  bucket_id = 'food-images'
  AND (public.is_admin_user() OR auth.role() = 'service_role')
);

DROP POLICY IF EXISTS "Owner can delete food images" ON storage.objects;
CREATE POLICY "Owner can delete food images"
ON storage.objects FOR DELETE
USING (
  bucket_id = 'food-images'
  AND (public.is_admin_user() OR auth.role() = 'service_role')
);

-- ------------------------------------------------------------------------------
-- 7. ENABLE REALTIME & RELOAD POSTGREST SCHEMA CACHE
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.promo_coupons; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_settings; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
