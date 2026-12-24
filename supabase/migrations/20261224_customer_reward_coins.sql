-- ==============================================================================
-- Sri Sathya Sai Mess — Daily Loyalty Coins System (Asia/Kolkata) + RLS + Triggers
-- Run this file in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- RULES (all enforced server-side inside Postgres):
--   • First non-cancelled order of each IST day (Asia/Kolkata) awards +10 coins.
--   • Second or later orders on the same IST day award 0 coins.
--   • Same order can NEVER award coins twice.
--   • Cancelled orders automatically lose their earned coins (reversal entry).
--   • 1 coin = ₹1. At 100+ coins, customer can redeem 100 coins for ₹100 off;
--     extra coins remain in balance. Total can never go below 0.
--   • RLS: customers can ONLY SELECT their own coins & history (no edit access).
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Balance columns on public.customers
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS reward_coins INTEGER NOT NULL DEFAULT 0 CHECK (reward_coins >= 0),
  ADD COLUMN IF NOT EXISTS total_coins_earned INTEGER NOT NULL DEFAULT 0 CHECK (total_coins_earned >= 0);

-- 2. Coin transaction history table
CREATE TABLE IF NOT EXISTS public.customer_coin_transactions (
  id TEXT PRIMARY KEY,
  customer_key TEXT NOT NULL,
  customer_id TEXT,
  user_id UUID,
  customer_email TEXT,
  customer_phone TEXT,
  order_id TEXT,
  order_number TEXT,
  tx_type TEXT NOT NULL,
  coins_delta INTEGER NOT NULL,
  earned_date_ist DATE,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.customer_coin_transactions
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS order_id TEXT,
  ADD COLUMN IF NOT EXISTS earned_date_ist DATE;

-- Drop old strict check constraint so new tx_type values work cleanly
ALTER TABLE public.customer_coin_transactions
  DROP CONSTRAINT IF EXISTS customer_coin_transactions_tx_type_check;

ALTER TABLE public.customer_coin_transactions
  ADD CONSTRAINT customer_coin_transactions_tx_type_check
  CHECK (tx_type IN ('earned', 'redeemed', 'cancelled_reversal', 'order_earned', 'coupon_converted'));

-- Unique per order for earned coins (never award the same order twice)
DROP INDEX IF EXISTS idx_coin_tx_unique_order_award;
CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_unique_order_earned
  ON public.customer_coin_transactions (UPPER(order_number))
  WHERE order_number IS NOT NULL AND tx_type IN ('earned', 'order_earned');

-- Unique per customer per IST day for earned coins (only FIRST order of each day earns 10)
CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_unique_daily_earned
  ON public.customer_coin_transactions (customer_key, earned_date_ist)
  WHERE earned_date_ist IS NOT NULL AND tx_type IN ('earned', 'order_earned');

CREATE INDEX IF NOT EXISTS idx_coin_tx_customer_key_created
  ON public.customer_coin_transactions (customer_key, created_at DESC);

-- Prevent duplicate cancellation reversals for the same order
CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_unique_cancel_reversal
  ON public.customer_coin_transactions (UPPER(order_number))
  WHERE order_number IS NOT NULL AND tx_type = 'cancelled_reversal';

-- 3. Strict Row Level Security: customers can ONLY view their own coins (NO edits)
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
      user_id = auth.uid()
      OR customer_id = auth.uid()::text
      OR lower(coalesce(customer_email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
);

CREATE POLICY "Service role manages coin transactions"
ON public.customer_coin_transactions FOR ALL
USING (auth.role() = 'service_role' OR public.is_admin_user())
WITH CHECK (auth.role() = 'service_role' OR public.is_admin_user());

-- 4. Helper to build canonical customer_key (matches app & Express server)
CREATE OR REPLACE FUNCTION public.build_coin_customer_key(
  p_customer_id TEXT,
  p_email TEXT,
  p_phone TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_email TEXT := lower(trim(coalesce(p_email, '')));
  v_phone TEXT := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
BEGIN
  IF v_email <> '' AND v_email NOT LIKE '%@phone.local' AND v_email NOT LIKE '%@saisaimess.local' THEN
    RETURN 'email:' || v_email;
  END IF;
  IF length(v_phone) = 10 THEN
    RETURN 'phone:' || v_phone;
  END IF;
  IF trim(coalesce(p_customer_id, '')) <> '' THEN
    RETURN 'id:' || trim(p_customer_id);
  END IF;
  RETURN 'guest';
END;
$$;

-- 5. Helper to recompute and persist customer's coin balance atomically
CREATE OR REPLACE FUNCTION public.recompute_customer_coin_balance(
  p_customer_key TEXT,
  p_customer_id TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance INTEGER;
  v_total_earned INTEGER;
BEGIN
  SELECT
    GREATEST(0, COALESCE(SUM(coins_delta), 0)),
    GREATEST(0, COALESCE(SUM(CASE WHEN tx_type IN ('earned', 'order_earned') AND coins_delta > 0 THEN coins_delta ELSE 0 END), 0))
  INTO v_balance, v_total_earned
  FROM public.customer_coin_transactions
  WHERE customer_key = p_customer_key;

  IF p_customer_id IS NOT NULL AND trim(p_customer_id) <> '' THEN
    UPDATE public.customers
    SET reward_coins = v_balance,
        total_coins_earned = v_total_earned,
        updated_at = timezone('utc'::text, now())
    WHERE id::text = trim(p_customer_id);
  END IF;

  RETURN v_balance;
END;
$$;

-- 6. Server-side trigger on public.orders:
--    • On INSERT: award +10 coins ONLY for the first non-cancelled order of the IST day.
--    • On UPDATE to 'cancelled': reverse any earned coins for that order immediately.
CREATE OR REPLACE FUNCTION public.trg_fn_handle_order_loyalty_coins()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_key TEXT;
  v_order_num TEXT;
  v_ist_date DATE;
  v_already_awarded_order BOOLEAN;
  v_already_awarded_day BOOLEAN;
  v_earned_row RECORD;
BEGIN
  v_order_num := upper(regexp_replace(trim(coalesce(NEW.order_number, '')), '^#', ''));
  v_customer_key := public.build_coin_customer_key(
    coalesce(NEW.customer_id::text, NEW.user_id::text, ''),
    NEW.customer_email,
    NEW.customer_phone
  );

  IF v_order_num = '' OR v_customer_key = 'guest' THEN
    RETURN NEW;
  END IF;

  v_ist_date := (timezone('Asia/Kolkata', coalesce(NEW.created_at, now())))::date;

  -- A) Order placed (non-cancelled): award 10 coins only if first order of the IST day
  IF TG_OP = 'INSERT' AND lower(coalesce(NEW.order_status, 'new')) <> 'cancelled' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.customer_coin_transactions
      WHERE upper(order_number) = v_order_num
        AND tx_type IN ('earned', 'order_earned')
    ) INTO v_already_awarded_order;

    SELECT EXISTS (
      SELECT 1 FROM public.customer_coin_transactions
      WHERE customer_key = v_customer_key
        AND earned_date_ist = v_ist_date
        AND tx_type IN ('earned', 'order_earned')
    ) INTO v_already_awarded_day;

    IF NOT v_already_awarded_order AND NOT v_already_awarded_day THEN
      INSERT INTO public.customer_coin_transactions (
        id, customer_key, customer_id, user_id, customer_email, customer_phone,
        order_id, order_number, tx_type, coins_delta, earned_date_ist, description, created_at
      )
      VALUES (
        'ctx-ord-' || v_order_num,
        v_customer_key,
        NEW.customer_id::text,
        NEW.user_id,
        lower(nullif(trim(coalesce(NEW.customer_email, '')), '')),
        right(regexp_replace(coalesce(NEW.customer_phone, ''), '\D', '', 'g'), 10),
        NEW.id::text,
        v_order_num,
        'earned',
        10,
        v_ist_date,
        'Earned +10 coins for Order #' || v_order_num || ' (' || v_ist_date::text || ')',
        coalesce(NEW.created_at, timezone('utc'::text, now()))
      )
      ON CONFLICT DO NOTHING;

      PERFORM public.recompute_customer_coin_balance(v_customer_key, NEW.customer_id::text);
    END IF;
  END IF;

  -- B) Order cancelled: revoke earned coins for this order (never keep coins for cancelled orders)
  IF TG_OP = 'UPDATE'
     AND lower(coalesce(NEW.order_status, '')) = 'cancelled'
     AND lower(coalesce(OLD.order_status, '')) <> 'cancelled' THEN

    SELECT * INTO v_earned_row
    FROM public.customer_coin_transactions
    WHERE upper(order_number) = v_order_num
      AND tx_type IN ('earned', 'order_earned')
    LIMIT 1;

    IF FOUND THEN
      INSERT INTO public.customer_coin_transactions (
        id, customer_key, customer_id, user_id, customer_email, customer_phone,
        order_id, order_number, tx_type, coins_delta, earned_date_ist, description, created_at
      )
      VALUES (
        'ctx-rev-' || v_order_num,
        v_earned_row.customer_key,
        v_earned_row.customer_id,
        v_earned_row.user_id,
        v_earned_row.customer_email,
        v_earned_row.customer_phone,
        NEW.id::text,
        v_order_num,
        'cancelled_reversal',
        -10,
        v_earned_row.earned_date_ist,
        'Reversed -10 coins (Order #' || v_order_num || ' cancelled)',
        timezone('utc'::text, now())
      )
      ON CONFLICT DO NOTHING;

      PERFORM public.recompute_customer_coin_balance(v_earned_row.customer_key, v_earned_row.customer_id);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_handle_order_loyalty_coins ON public.orders;
CREATE TRIGGER trg_handle_order_loyalty_coins
AFTER INSERT OR UPDATE OF order_status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.trg_fn_handle_order_loyalty_coins();

-- 7. Atomic server-side RPC: Redeem 100 coins for Rs. 100 off (keeps extra coins!)
CREATE OR REPLACE FUNCTION public.redeem_loyalty_coins(
  p_customer_key TEXT,
  p_order_number TEXT,
  p_customer_id TEXT DEFAULT NULL,
  p_coins_to_redeem INTEGER DEFAULT 100
)
RETURNS TABLE (
  ok BOOLEAN,
  new_balance INTEGER,
  redeemed_amount INTEGER,
  message TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance INTEGER;
  v_order_num TEXT := upper(regexp_replace(trim(coalesce(p_order_number, '')), '^#', ''));
  v_amount INTEGER := GREATEST(100, coalesce(p_coins_to_redeem, 100));
BEGIN
  IF trim(coalesce(p_customer_key, '')) = '' OR p_customer_key = 'guest' THEN
    RETURN QUERY SELECT FALSE, 0, 0, 'Please sign in to redeem coins.'::TEXT;
    RETURN;
  END IF;

  -- Prevent double redemption on the same order
  IF EXISTS (
    SELECT 1 FROM public.customer_coin_transactions
    WHERE customer_key = p_customer_key
      AND upper(order_number) = v_order_num
      AND tx_type = 'redeemed'
  ) THEN
    SELECT GREATEST(0, COALESCE(SUM(coins_delta), 0)) INTO v_balance
    FROM public.customer_coin_transactions
    WHERE customer_key = p_customer_key;
    RETURN QUERY SELECT TRUE, v_balance, v_amount, 'Already redeemed on this order.'::TEXT;
    RETURN;
  END IF;

  SELECT GREATEST(0, COALESCE(SUM(coins_delta), 0)) INTO v_balance
  FROM public.customer_coin_transactions
  WHERE customer_key = p_customer_key;

  IF v_balance < v_amount THEN
    RETURN QUERY SELECT FALSE, v_balance, 0, 'At least 100 coins are required to redeem Rs. 100 off.'::TEXT;
    RETURN;
  END IF;

  INSERT INTO public.customer_coin_transactions (
    id, customer_key, customer_id, order_number, tx_type, coins_delta, description, created_at
  )
  VALUES (
    'ctx-rdm-' || v_order_num || '-' || substr(gen_random_uuid()::text, 1, 6),
    p_customer_key,
    p_customer_id,
    v_order_num,
    'redeemed',
    -v_amount,
    'Redeemed 100 coins for Rs. 100 off Order #' || v_order_num,
    timezone('utc'::text, now())
  );

  v_balance := public.recompute_customer_coin_balance(p_customer_key, p_customer_id);
  RETURN QUERY SELECT TRUE, v_balance, v_amount, 'Redeemed 100 coins for Rs. 100 off!'::TEXT;
END;
$$;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
