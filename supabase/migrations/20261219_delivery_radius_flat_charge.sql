-- =============================================================================
-- Sri Sathya Sai Mess — 10 km Delivery Radius & Flat ₹39 Delivery Charge
-- Run this SQL in Supabase SQL Editor.
-- Preserves all existing food items, prices, orders, reviews, and accounts.
-- =============================================================================

-- 1. Add requested order columns (keeping existing columns synced for compatibility)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS customer_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS delivery_charge NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;

-- Backfill new columns on existing rows without altering prices or totals
UPDATE public.orders
SET
  customer_lat = COALESCE(customer_lat, customer_latitude::double precision),
  customer_lng = COALESCE(customer_lng, customer_longitude::double precision),
  delivery_charge = CASE
    WHEN COALESCE(delivery_charge, 0) = 0 AND COALESCE(delivery_fee, 0) > 0 THEN delivery_fee
    ELSE COALESCE(delivery_charge, 0)
  END,
  total_amount = CASE
    WHEN COALESCE(total_amount, 0) = 0 AND COALESCE(final_total, 0) > 0 THEN final_total
    ELSE COALESCE(total_amount, 0)
  END
WHERE customer_lat IS NULL
   OR customer_lng IS NULL
   OR (COALESCE(delivery_charge, 0) = 0 AND COALESCE(delivery_fee, 0) > 0)
   OR (COALESCE(total_amount, 0) = 0 AND COALESCE(final_total, 0) > 0);

-- 2. Extend delivery_pricing_config with editable flat delivery charge & max radius
ALTER TABLE public.delivery_pricing_config
  ADD COLUMN IF NOT EXISTS delivery_charge NUMERIC(10, 2) NOT NULL DEFAULT 39.00,
  ADD COLUMN IF NOT EXISTS max_delivery_km NUMERIC(10, 2) NOT NULL DEFAULT 10.00,
  ADD COLUMN IF NOT EXISTS radius_restriction_enabled BOOLEAN NOT NULL DEFAULT TRUE;

INSERT INTO public.delivery_pricing_config (
  id,
  tiers,
  above_10km_mode,
  above_10km_flat_fee,
  above_10km_per_km_rate,
  above_10km_message,
  delivery_charge,
  max_delivery_km,
  radius_restriction_enabled,
  updated_at
)
VALUES (
  'default',
  '[{"id":"flat-10km","label":"Within 10 km","min_km":0,"max_km":10,"charge":39}]'::jsonb,
  'flat',
  39.00,
  0.00,
  'Delivery available within 10 km of Alair at a flat charge of ₹39.',
  39.00,
  10.00,
  TRUE,
  timezone('utc'::text, now())
)
ON CONFLICT (id) DO UPDATE SET
  delivery_charge = EXCLUDED.delivery_charge,
  max_delivery_km = EXCLUDED.max_delivery_km,
  radius_restriction_enabled = TRUE,
  above_10km_flat_fee = EXCLUDED.above_10km_flat_fee,
  above_10km_message = EXCLUDED.above_10km_message,
  updated_at = timezone('utc'::text, now());

-- Keep restaurants table synchronized (Alair, Saigudem, Telangana — 10 km max)
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS max_delivery_km NUMERIC(10, 2) NOT NULL DEFAULT 10.00,
  ADD COLUMN IF NOT EXISTS delivery_charge NUMERIC(10, 2) NOT NULL DEFAULT 39.00;

UPDATE public.restaurants
SET
  maps_url = 'https://maps.app.goo.gl/AChFmMX3kSAQvrVX6?g_st=aw',
  max_delivery_meters = 10000,
  max_delivery_km = 10.00,
  delivery_charge = 39.00,
  updated_at = timezone('utc'::text, now())
WHERE is_active = TRUE;

-- 3. Authoritative Haversine distance function (in kilometers)
CREATE OR REPLACE FUNCTION public.calculate_haversine_km(
  p_lat1 DOUBLE PRECISION,
  p_lng1 DOUBLE PRECISION,
  p_lat2 DOUBLE PRECISION,
  p_lng2 DOUBLE PRECISION
)
RETURNS NUMERIC
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_earth_km CONSTANT DOUBLE PRECISION := 6371.0;
  v_dlat DOUBLE PRECISION;
  v_dlng DOUBLE PRECISION;
  v_a DOUBLE PRECISION;
  v_c DOUBLE PRECISION;
BEGIN
  IF p_lat1 IS NULL OR p_lng1 IS NULL OR p_lat2 IS NULL OR p_lng2 IS NULL THEN
    RETURN NULL;
  END IF;
  v_dlat := radians(p_lat2 - p_lat1);
  v_dlng := radians(p_lng2 - p_lng1);
  v_a := sin(v_dlat / 2.0) ^ 2
       + cos(radians(p_lat1)) * cos(radians(p_lat2)) * (sin(v_dlng / 2.0) ^ 2);
  v_c := 2.0 * atan2(sqrt(LEAST(1.0, v_a)), sqrt(GREATEST(0.0, 1.0 - v_a)));
  RETURN ROUND((v_earth_km * v_c)::numeric, 2);
END;
$$;

GRANT EXECUTE ON FUNCTION public.calculate_haversine_km(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated;

-- 4. Updated delivery charge calculator (flat ₹39 inside max_delivery_km, blocked outside)
CREATE OR REPLACE FUNCTION public.calculate_delivery_charge_backend(
  p_customer_latitude DOUBLE PRECISION,
  p_customer_longitude DOUBLE PRECISION,
  p_distance_km NUMERIC DEFAULT NULL
)
RETURNS TABLE (
  eligible BOOLEAN,
  distance_km NUMERIC,
  max_delivery_km NUMERIC,
  delivery_charge NUMERIC,
  delivery_fee NUMERIC,
  rate_per_km NUMERIC,
  message TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest_lat DOUBLE PRECISION := 17.6529488;
  v_rest_lng DOUBLE PRECISION := 79.072832;
  v_flat_charge NUMERIC := 39.00;
  v_max_km NUMERIC := 10.00;
  v_dist NUMERIC;
BEGIN
  SELECT r.latitude, r.longitude
    INTO v_rest_lat, v_rest_lng
  FROM public.restaurants r
  WHERE r.is_active = TRUE
  ORDER BY r.updated_at DESC
  LIMIT 1;

  v_rest_lat := COALESCE(v_rest_lat, 17.6529488);
  v_rest_lng := COALESCE(v_rest_lng, 79.072832);

  SELECT COALESCE(c.delivery_charge, 39.00), COALESCE(c.max_delivery_km, 10.00)
    INTO v_flat_charge, v_max_km
  FROM public.delivery_pricing_config c
  WHERE c.id = 'default'
  LIMIT 1;

  v_flat_charge := COALESCE(v_flat_charge, 39.00);
  v_max_km := COALESCE(v_max_km, 10.00);

  IF p_customer_latitude IS NULL OR p_customer_longitude IS NULL
     OR (p_customer_latitude = 0 AND p_customer_longitude = 0) THEN
    RETURN QUERY SELECT FALSE, NULL::NUMERIC, v_max_km, 0::NUMERIC, 0::NUMERIC, 0::NUMERIC,
      'Valid customer latitude and longitude are required.'::TEXT;
    RETURN;
  END IF;

  -- Always compute Haversine distance on server from authoritative coordinates
  v_dist := public.calculate_haversine_km(v_rest_lat, v_rest_lng, p_customer_latitude, p_customer_longitude);

  IF v_dist > v_max_km THEN
    RETURN QUERY SELECT FALSE, v_dist, v_max_km, 0::NUMERIC, 0::NUMERIC, 0::NUMERIC,
      ('Outside delivery area (max ' || TRIM(TO_CHAR(v_max_km, 'FM999990.##')) || ' km)')::TEXT;
    RETURN;
  END IF;

  RETURN QUERY SELECT TRUE, v_dist, v_max_km, v_flat_charge, v_flat_charge, 0::NUMERIC,
    ('Great! We deliver to your location (' || TRIM(TO_CHAR(v_dist, 'FM999990.0')) || ' km away)')::TEXT;
END;
$$;

GRANT EXECUTE ON FUNCTION public.calculate_delivery_charge_backend(DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC) TO anon, authenticated;

-- 5. BEFORE INSERT trigger on orders: server-side distance & total protection
CREATE OR REPLACE FUNCTION public.enforce_delivery_radius_and_totals()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest_lat DOUBLE PRECISION := 17.6529488;
  v_rest_lng DOUBLE PRECISION := 79.072832;
  v_flat_charge NUMERIC := 39.00;
  v_max_km NUMERIC := 10.00;
  v_cust_lat DOUBLE PRECISION;
  v_cust_lng DOUBLE PRECISION;
  v_dist NUMERIC;
  v_discount NUMERIC;
  v_calc_total NUMERIC;
BEGIN
  v_cust_lat := COALESCE(NEW.customer_lat, NEW.customer_latitude::double precision);
  v_cust_lng := COALESCE(NEW.customer_lng, NEW.customer_longitude::double precision);

  IF v_cust_lat IS NULL OR v_cust_lng IS NULL OR (v_cust_lat = 0 AND v_cust_lng = 0) THEN
    RAISE EXCEPTION 'Valid delivery location coordinates are required.';
  END IF;

  SELECT r.latitude, r.longitude
    INTO v_rest_lat, v_rest_lng
  FROM public.restaurants r
  WHERE r.is_active = TRUE
  ORDER BY r.updated_at DESC
  LIMIT 1;

  v_rest_lat := COALESCE(v_rest_lat, 17.6529488);
  v_rest_lng := COALESCE(v_rest_lng, 79.072832);

  SELECT COALESCE(c.delivery_charge, 39.00), COALESCE(c.max_delivery_km, 10.00)
    INTO v_flat_charge, v_max_km
  FROM public.delivery_pricing_config c
  WHERE c.id = 'default'
  LIMIT 1;

  v_flat_charge := COALESCE(v_flat_charge, 39.00);
  v_max_km := COALESCE(v_max_km, 10.00);

  v_dist := public.calculate_haversine_km(v_rest_lat, v_rest_lng, v_cust_lat, v_cust_lng);

  IF v_dist > v_max_km THEN
    RAISE EXCEPTION 'Outside delivery area (max % km)', TRIM(TO_CHAR(v_max_km, 'FM999990.##'));
  END IF;

  NEW.customer_lat := v_cust_lat;
  NEW.customer_lng := v_cust_lng;
  NEW.customer_latitude := v_cust_lat;
  NEW.customer_longitude := v_cust_lng;
  NEW.restaurant_latitude := v_rest_lat;
  NEW.restaurant_longitude := v_rest_lng;
  NEW.distance_km := v_dist;
  NEW.delivery_rate_per_km := 0;
  NEW.delivery_charge := v_flat_charge;
  NEW.delivery_fee := v_flat_charge;
  NEW.delivery_tier_label := 'Flat delivery (within ' || TRIM(TO_CHAR(v_max_km, 'FM999990.##')) || ' km)';

  v_discount := GREATEST(0, COALESCE(NEW.discount_amount, 0));
  v_calc_total := GREATEST(0, COALESCE(NEW.subtotal, 0) - v_discount) + v_flat_charge;
  NEW.total_amount := v_calc_total;
  NEW.final_total := v_calc_total;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_delivery_radius_and_totals ON public.orders;
CREATE TRIGGER trg_enforce_delivery_radius_and_totals
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_delivery_radius_and_totals();

-- 6. SECURITY DEFINER RPC: Place order with full server-side item price,
--    flat delivery charge, and 10 km Haversine validation (ignores client totals)
CREATE OR REPLACE FUNCTION public.place_verified_order(
  p_order_number TEXT,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_customer_email TEXT,
  p_delivery_address TEXT,
  p_customer_lat DOUBLE PRECISION,
  p_customer_lng DOUBLE PRECISION,
  p_items JSONB,
  p_payment_method TEXT DEFAULT 'cash_on_delivery',
  p_notes TEXT DEFAULT NULL,
  p_customer_id TEXT DEFAULT NULL,
  p_location_id TEXT DEFAULT NULL,
  p_gps_accuracy NUMERIC DEFAULT NULL,
  p_coupon_code TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id TEXT := gen_random_uuid()::text;
  v_auth_uid UUID := auth.uid();
  v_rest_lat DOUBLE PRECISION := 17.6529488;
  v_rest_lng DOUBLE PRECISION := 79.072832;
  v_flat_charge NUMERIC := 39.00;
  v_max_km NUMERIC := 10.00;
  v_dist NUMERIC;
  v_item JSONB;
  v_food_id TEXT;
  v_qty INTEGER;
  v_db_price NUMERIC;
  v_db_name TEXT;
  v_db_cat TEXT;
  v_db_avail BOOLEAN;
  v_line_total NUMERIC;
  v_subtotal NUMERIC := 0;
  v_discount NUMERIC := 0;
  v_total NUMERIC := 0;
  v_order_number TEXT;
  v_maps_url TEXT;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
  v_order_items JSONB := '[]'::jsonb;
  v_saved_order RECORD;
  v_existing RECORD;
BEGIN
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing
    FROM public.orders
    WHERE idempotency_key = btrim(p_idempotency_key)
    LIMIT 1;
    IF FOUND THEN
      RETURN to_jsonb(v_existing) || jsonb_build_object(
        'items',
        COALESCE((SELECT jsonb_agg(to_jsonb(oi)) FROM public.order_items oi WHERE oi.order_id = v_existing.id), '[]'::jsonb)
      );
    END IF;
  END IF;

  IF p_customer_lat IS NULL OR p_customer_lng IS NULL
     OR (p_customer_lat = 0 AND p_customer_lng = 0)
     OR p_customer_lat < -90 OR p_customer_lat > 90
     OR p_customer_lng < -180 OR p_customer_lng > 180 THEN
    RAISE EXCEPTION 'Valid customer latitude and longitude are required.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one food item.';
  END IF;

  SELECT r.latitude, r.longitude
    INTO v_rest_lat, v_rest_lng
  FROM public.restaurants r
  WHERE r.is_active = TRUE
  ORDER BY r.updated_at DESC
  LIMIT 1;

  v_rest_lat := COALESCE(v_rest_lat, 17.6529488);
  v_rest_lng := COALESCE(v_rest_lng, 79.072832);

  SELECT COALESCE(c.delivery_charge, 39.00), COALESCE(c.max_delivery_km, 10.00)
    INTO v_flat_charge, v_max_km
  FROM public.delivery_pricing_config c
  WHERE c.id = 'default'
  LIMIT 1;

  v_flat_charge := COALESCE(v_flat_charge, 39.00);
  v_max_km := COALESCE(v_max_km, 10.00);

  v_dist := public.calculate_haversine_km(v_rest_lat, v_rest_lng, p_customer_lat, p_customer_lng);

  IF v_dist > v_max_km THEN
    RAISE EXCEPTION 'Outside delivery area (max % km)', TRIM(TO_CHAR(v_max_km, 'FM999990.##'));
  END IF;

  -- Recalculate every line item strictly from authoritative food_items table
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_food_id := COALESCE(v_item->>'food_item_id', '');
    v_qty := GREATEST(0, COALESCE((v_item->>'quantity')::INTEGER, 0));

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity for item %', v_food_id;
    END IF;

    SELECT fi.price, fi.name, fi.category_name, fi.is_available
      INTO v_db_price, v_db_name, v_db_cat, v_db_avail
    FROM public.food_items fi
    WHERE fi.id = v_food_id
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Menu item % not found', v_food_id;
    END IF;

    IF COALESCE(v_db_avail, TRUE) = FALSE THEN
      RAISE EXCEPTION 'Item % is currently Sold Out', v_db_name;
    END IF;

    v_line_total := v_db_price * v_qty;
    v_subtotal := v_subtotal + v_line_total;

    v_order_items := v_order_items || jsonb_build_array(
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'food_item_id', v_food_id,
        'item_name', v_db_name,
        'category_name', COALESCE(v_db_cat, 'Main Menu'),
        'quantity', v_qty,
        'unit_price', v_db_price,
        'total_price', v_line_total
      )
    );
  END LOOP;

  -- Validate optional promo coupon server-side (never trust client discount amount)
  IF p_coupon_code IS NOT NULL AND btrim(p_coupon_code) <> '' THEN
    BEGIN
      DECLARE
        v_coupon RECORD;
      BEGIN
        SELECT * INTO v_coupon
        FROM public.promo_coupons
        WHERE UPPER(code) = UPPER(btrim(p_coupon_code))
          AND status = 'active'
        LIMIT 1;
        IF FOUND AND v_subtotal >= COALESCE(v_coupon.min_order_value, 0) THEN
          IF v_coupon.offer_type = 'percentage' THEN
            v_discount := ROUND((v_subtotal * COALESCE(v_coupon.discount_value, 0)) / 100.0);
            IF v_coupon.max_discount_cap IS NOT NULL AND v_coupon.max_discount_cap > 0 THEN
              v_discount := LEAST(v_discount, v_coupon.max_discount_cap);
            END IF;
          ELSE
            v_discount := COALESCE(v_coupon.discount_value, 0);
          END IF;
          v_discount := LEAST(v_subtotal, GREATEST(0, v_discount));
        END IF;
      END;
    EXCEPTION WHEN undefined_table THEN
      v_discount := 0;
    END;
  END IF;

  v_total := GREATEST(0, v_subtotal - v_discount) + v_flat_charge;
  v_order_number := COALESCE(NULLIF(btrim(p_order_number), ''), 'SSM-' || LPAD(FLOOR(random() * 900000 + 100000)::TEXT, 6, '0'));
  v_maps_url := 'https://www.google.com/maps?q=' || p_customer_lat || ',' || p_customer_lng;

  INSERT INTO public.orders (
    id, user_id, auth_user_id, order_number, customer_id, customer_name, customer_phone,
    customer_email, delivery_address, location_id,
    customer_lat, customer_lng, customer_latitude, customer_longitude,
    restaurant_latitude, restaurant_longitude, gps_accuracy, google_maps_url,
    distance_km, delivery_rate_per_km, delivery_tier_label, location_share_consent,
    subtotal, delivery_charge, delivery_fee, discount_amount, coupon_code,
    total_amount, final_total, idempotency_key,
    payment_method, payment_status, order_status, notes, created_at, updated_at
  )
  VALUES (
    v_order_id, v_auth_uid, v_auth_uid, v_order_number, p_customer_id, btrim(p_customer_name), btrim(p_customer_phone),
    NULLIF(btrim(COALESCE(p_customer_email, '')), ''), btrim(p_delivery_address), p_location_id,
    p_customer_lat, p_customer_lng, p_customer_lat, p_customer_lng,
    v_rest_lat, v_rest_lng, p_gps_accuracy, v_maps_url,
    v_dist, 0, 'Flat delivery (within ' || TRIM(TO_CHAR(v_max_km, 'FM999990.##')) || ' km)', TRUE,
    v_subtotal, v_flat_charge, v_flat_charge, v_discount, NULLIF(UPPER(btrim(COALESCE(p_coupon_code, ''))), ''),
    v_total, v_total, NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''),
    CASE WHEN p_payment_method IN ('cash_on_delivery', 'razorpay_online', 'upi') THEN p_payment_method ELSE 'cash_on_delivery' END,
    'pending', 'new', NULLIF(btrim(COALESCE(p_notes, '')), ''), v_now, v_now
  )
  RETURNING * INTO v_saved_order;

  INSERT INTO public.order_items (
    id, user_id, order_id, food_item_id, item_name, category_name, quantity, unit_price, total_price, created_at
  )
  SELECT
    (elem->>'id'),
    v_auth_uid,
    v_order_id,
    (elem->>'food_item_id'),
    (elem->>'item_name'),
    (elem->>'category_name'),
    (elem->>'quantity')::INTEGER,
    (elem->>'unit_price')::NUMERIC,
    (elem->>'total_price')::NUMERIC,
    v_now
  FROM jsonb_array_elements(v_order_items) AS elem;

  RETURN to_jsonb(v_saved_order) || jsonb_build_object('items', v_order_items);
END;
$$;

GRANT EXECUTE ON FUNCTION public.place_verified_order(
  TEXT, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, JSONB, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT
) TO anon, authenticated;
