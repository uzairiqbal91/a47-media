-- Maintenance-window freeze for the immutable legacy sample manifest.
-- Reads remain available. The service role remains able to run the dual-read application.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.cloned_voices FROM PUBLIC, anon, authenticated;
