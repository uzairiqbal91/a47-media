-- Roll back the temporary manifest freeze before the security finalizer.
-- Existing owner-scoped RLS policies remain authoritative.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cloned_voices TO authenticated;
