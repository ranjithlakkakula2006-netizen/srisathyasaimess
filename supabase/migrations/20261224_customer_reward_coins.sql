-- ==============================================================================
-- Sri Sathya Sai Mess — Customer Reward Coins & ₹100 Auto-Coupon Migration
-- Run this file in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- Rules:
--   • Every food order awards 10 coins to the customer profile (idempotent per order).
--   • When a customer reaches 100 coins, 100 coins are converted into an active
--     single-use ₹100 OFF coupon (code format: COINS100-XXXXXX).
--   • Coupons can be applied once during checkout and marked as redeemed.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Optional coin balance columns on customers (safe & idempotent)
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS reward_coins INTEGER NOT NULL DEFAULT 0 CHECK (reward_coins >= 0),
  ADD COLUMN IF NOT EXISTS total_coins_earned INTEGER NOT NULL DEFAULT 0 CHECK (total_coins_earned >= 0);

-- 2. Coin transaction ledger (prevents duplicate awards per order)
CREATE TABLE IF NOT EXISTS public.customer_coin_transactions (
  id TEXT PRIMARY KEY,
  customer_key TEXT NOT NULL,
  customer_id TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  order_number TEXT,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('order_earned', 'coupon_converted')),
  coins_delta INTEGER NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_unique_order_award
  ON public.customer_coin_transactions (order_number, tx_type)
  WHERE order_number IS NOT NULL AND tx_type = 'order_earned';

CREATE INDEX IF NOT EXISTS idx_coin_tx_customer_key
  ON public.customer_coin_transactions (customer_key, created_at DESC);

ALTER TABLE public.customer_coin_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers can read own coin transactions" ON public.customer_coin_transactions;
DROP POLICY IF EXISTS "Service role manages coin transactions" ON public.customer_coin_transactions;

CREATE POLICY "Customers can read own coin transactions"
ON public.customer_coin_transactions FOR SELECT
USING (
  auth.role() = 'service_role'
  OR public.is_admin_user()
  OR (
    auth.uid() IS NOT NULL AND (
      customer_id = auth.uid()::text
      OR lower(coalesce(customer_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
);

CREATE POLICY "Service role manages coin transactions"
ON public.customer_coin_transactions FOR ALL
USING (auth.role() = 'service_role' OR public.is_admin_user())
WITH CHECK (auth.role() = 'service_role' OR public.is_admin_user());

-- 3. Auto-generated ₹100 OFF coin reward coupons
CREATE TABLE IF NOT EXISTS public.customer_coin_coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  customer_key TEXT NOT NULL,
  customer_id TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 100 CHECK (discount_amount > 0),
  min_order_value NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'redeemed', 'expired')),
  description TEXT NOT NULL DEFAULT '₹100 OFF Loyalty Coin Reward (100 Coins)',
  issued_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  redeemed_at TIMESTAMPTZ,
  redeemed_order_number TEXT
);

CREATE INDEX IF NOT EXISTS idx_coin_coupons_customer_key
  ON public.customer_coin_coupons (customer_key, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_coin_coupons_code_upper
  ON public.customer_coin_coupons (UPPER(code));

ALTER TABLE public.customer_coin_coupons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers can read own coin coupons" ON public.customer_coin_coupons;
DROP POLICY IF EXISTS "Service role manages coin coupons" ON public.customer_coin_coupons;

CREATE POLICY "Customers can read own coin coupons"
ON public.customer_coin_coupons FOR SELECT
USING (
  auth.role() = 'service_role'
  OR public.is_admin_user()
  OR (
    auth.uid() IS NOT NULL AND (
      customer_id = auth.uid()::text
      OR lower(coalesce(customer_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
);

CREATE POLICY "Service role manages coin coupons"
ON public.customer_coin_coupons FOR ALL
USING (auth.role() = 'service_role' OR public.is_admin_user())
WITH CHECK (auth.role() = 'service_role' OR public.is_admin_user());

-- 4. Atomic helper: mark a coin coupon as redeemed safely (single-use)
CREATE OR REPLACE FUNCTION public.redeem_coin_coupon(
  p_code TEXT,
  p_order_number TEXT DEFAULT NULL
)
RETURNS TABLE (
  id TEXT,
  code TEXT,
  status TEXT,
  discount_amount NUMERIC
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.customer_coin_coupons c
  SET status = 'redeemed',
      redeemed_at = timezone('utc'::text, now()),
      redeemed_order_number = COALESCE(NULLIF(trim(p_order_number), ''), c.redeemed_order_number)
  WHERE UPPER(c.code) = UPPER(trim(p_code))
    AND c.status = 'active'
  RETURNING c.id, c.code, c.status, c.discount_amount;
END;
$$;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
