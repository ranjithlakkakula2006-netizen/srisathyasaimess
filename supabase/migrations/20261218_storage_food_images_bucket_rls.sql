-- ==============================================================================
-- Migration: Configure Public 'food-images' Supabase Storage Bucket & RLS
-- Preserves all existing food items, prices, categories, and orders untouched.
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

-- Allow clients to inspect the public 'food-images' bucket metadata
DROP POLICY IF EXISTS "Public can view food-images bucket" ON storage.buckets;
CREATE POLICY "Public can view food-images bucket"
ON storage.buckets FOR SELECT
USING (id = 'food-images');

-- Allow public read access to uploaded dish images in 'food-images'
DROP POLICY IF EXISTS "Public Access to Food Images" ON storage.objects;
CREATE POLICY "Public Access to Food Images"
ON storage.objects FOR SELECT
USING (bucket_id = 'food-images');

-- Restrict uploads, updates, and deletes in 'food-images' strictly to verified owner admins or service_role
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
