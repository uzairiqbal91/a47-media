-- ============================================
-- Tighten RLS on video_overlay_templates storage bucket
-- Original migration granted INSERT/UPDATE/SELECT to any authenticated user.
-- Licensed .aep files must only be writable by service_role.
-- Reads stay open to authenticated users so the worker can download .aep files
-- via the normal client (signed URLs would be safer but require worker changes).
-- ============================================

-- Drop the permissive policies from 20260414
DROP POLICY IF EXISTS "Auth users can upload overlay templates" ON storage.objects;
DROP POLICY IF EXISTS "Auth users can update overlay templates" ON storage.objects;
DROP POLICY IF EXISTS "Auth users can read overlay templates" ON storage.objects;

-- Writes: service_role only. No INSERT/UPDATE/DELETE policies for authenticated users.
-- Client upload flow now goes through the /api/ae-templates/upload route which uses
-- service_role after an admin check.

-- Reads: authenticated users can download .aep (needed by worker / editors).
-- Path is still opaque — you need the bucket_path from the DB row to find a file.
CREATE POLICY "Auth users can read overlay templates"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'video_overlay_templates'
    AND auth.role() = 'authenticated'
  );

-- ============================================
-- Preview bucket: keep public read, but restrict writes to service_role only.
-- ============================================
DROP POLICY IF EXISTS "Auth users can upload overlay previews" ON storage.objects;
DROP POLICY IF EXISTS "Auth users can update overlay previews" ON storage.objects;

-- (The "Public read overlay previews" SELECT policy from 20260414 stays.)
