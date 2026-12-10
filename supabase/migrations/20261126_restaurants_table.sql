-- Migration: Reuse/Ensure single authoritative Sri Sathya Sai Mess restaurant record
-- Preserves existing coordinates without creating duplicate restaurant records or altering existing coordinates.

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
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view active restaurants" ON public.restaurants;
CREATE POLICY "Public can view active restaurants"
ON public.restaurants FOR SELECT
USING (TRUE);

-- Insert only if no existing restaurant record with this ID exists (never overwrites existing coordinates)
INSERT INTO public.restaurants (
    id,
    name,
    address,
    place_id,
    maps_url,
    latitude,
    longitude,
    max_delivery_meters,
    rate_per_km,
    is_active
)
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
