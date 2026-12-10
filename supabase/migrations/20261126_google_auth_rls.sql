-- ==============================================================================
-- Migration: Google Customer OAuth Identity & Strict Per-Customer RLS Policies
-- Preserves all existing customer records, profiles, and orders.
-- ==============================================================================

-- 1. Ensure customer_profiles and customers track login timestamps and nullable initial DOB
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());

ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS profile_completed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS registration_date TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());

ALTER TABLE public.customer_profiles
  ALTER COLUMN date_of_birth DROP NOT NULL,
  ALTER COLUMN phone_number DROP NOT NULL;

UPDATE public.customer_profiles
SET
  profile_completed = CASE
    WHEN phone_number ~ '^[0-9]{10}$' AND date_of_birth IS NOT NULL THEN TRUE
    ELSE COALESCE(profile_completed, FALSE)
  END,
  registration_date = COALESCE(registration_date, created_at, timezone('utc'::text, now())),
  last_login = COALESCE(last_login, last_login_at, updated_at, created_at, timezone('utc'::text, now()));

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- 2. Enable RLS
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

-- 2b. Prevent authenticated clients from altering their email, customer/user IDs, or registration timestamps
CREATE OR REPLACE FUNCTION public.protect_customer_identity()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Customer ID cannot be modified';
    END IF;
    IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
      RAISE EXCEPTION 'Authenticated Gmail address cannot be modified';
    END IF;
    IF OLD.created_at IS NOT NULL AND NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Registration created_at timestamp cannot be modified';
    END IF;
    IF TG_TABLE_NAME = 'customer_profiles' THEN
      IF OLD.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'Authenticated user_id cannot be modified';
      END IF;
      IF OLD.registration_date IS NOT NULL AND NEW.registration_date IS DISTINCT FROM OLD.registration_date THEN
        RAISE EXCEPTION 'Registration date and time cannot be modified';
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'customers' AND OLD.auth_user_id IS NOT NULL AND NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
      RAISE EXCEPTION 'Authenticated auth_user_id cannot be modified';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_protect_customer_profiles_identity ON public.customer_profiles;
CREATE TRIGGER trg_protect_customer_profiles_identity
BEFORE UPDATE ON public.customer_profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_customer_identity();

DROP TRIGGER IF EXISTS trg_protect_customers_identity ON public.customers;
CREATE TRIGGER trg_protect_customers_identity
BEFORE UPDATE ON public.customers
FOR EACH ROW
EXECUTE FUNCTION public.protect_customer_identity();

-- 3. Drop legacy overly-permissive policies safely before creating strict auth.uid() policies
DROP POLICY IF EXISTS "Public can register customer profile" ON public.customers;
DROP POLICY IF EXISTS "Customers and admin can view profiles" ON public.customers;
DROP POLICY IF EXISTS "Customers and admin can update profiles" ON public.customers;
DROP POLICY IF EXISTS "Customers can insert own record" ON public.customers;
DROP POLICY IF EXISTS "Customers can view own record" ON public.customers;
DROP POLICY IF EXISTS "Customers can update own record" ON public.customers;

CREATE POLICY "Customers can insert own record"
ON public.customers FOR INSERT
WITH CHECK (auth.uid() = auth_user_id);

CREATE POLICY "Customers can view own record"
ON public.customers FOR SELECT
USING (auth.uid() = auth_user_id);

CREATE POLICY "Customers can update own record"
ON public.customers FOR UPDATE
USING (auth.uid() = auth_user_id)
WITH CHECK (auth.uid() = auth_user_id);

DROP POLICY IF EXISTS "Customers can insert own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "Customers can view own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "Customers can update own profile" ON public.customer_profiles;

CREATE POLICY "Customers can insert own profile"
ON public.customer_profiles FOR INSERT
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Customers can view own profile"
ON public.customer_profiles FOR SELECT
USING (auth.uid() = user_id);

CREATE POLICY "Customers can update own profile"
ON public.customer_profiles FOR UPDATE
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Anyone can create orders" ON public.orders;
DROP POLICY IF EXISTS "Orders select policy" ON public.orders;
DROP POLICY IF EXISTS "Owner can update orders" ON public.orders;
DROP POLICY IF EXISTS "Customers can create own orders" ON public.orders;
DROP POLICY IF EXISTS "Customers can view own orders" ON public.orders;
DROP POLICY IF EXISTS "Customers or owner can update own orders" ON public.orders;

CREATE POLICY "Customers can create own orders"
ON public.orders FOR INSERT
WITH CHECK (auth.uid() = user_id OR user_id IS NULL);

CREATE POLICY "Customers can view own orders"
ON public.orders FOR SELECT
USING (auth.uid() = user_id);

CREATE POLICY "Customers or owner can update own orders"
ON public.orders FOR UPDATE
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Anyone can create order items" ON public.order_items;
DROP POLICY IF EXISTS "Anyone can view order items" ON public.order_items;
DROP POLICY IF EXISTS "Customers can create own order items" ON public.order_items;
DROP POLICY IF EXISTS "Customers can view own order items" ON public.order_items;

CREATE POLICY "Customers can create own order items"
ON public.order_items FOR INSERT
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = order_items.order_id
      AND (o.user_id = auth.uid() OR o.user_id IS NULL)
  )
);

CREATE POLICY "Customers can view own order items"
ON public.order_items FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = order_items.order_id
      AND o.user_id = auth.uid()
  )
);
