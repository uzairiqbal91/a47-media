-- ENG-219 · Platform learning store foundation.
--
-- A47-wide craft signals only. This table is an audit/write data plane: it has no workspace
-- generation, prompt, guideline, or ENG-39 read path. Raw client copy, Lens text, brand-kit
-- material, prompts, guidelines, and source material do not belong in this schema.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_learning_signals (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_type         text NOT NULL,
  failure_signature   text NOT NULL,
  content_format      text,
  reason_codes        text[] NOT NULL DEFAULT '{}'::text[],
  abstracted_note     text,
  source_workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE SET NULL,
  content_output_id   uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT platform_learning_signals_failure_signature_key
    UNIQUE (failure_signature),
  CONSTRAINT platform_learning_signals_signal_type_check
    CHECK (
      char_length(signal_type) BETWEEN 1 AND 64
      AND signal_type ~ '^[a-z0-9]+(_[a-z0-9]+)*$'
    ),
  CONSTRAINT platform_learning_signals_failure_signature_check
    CHECK (
      char_length(failure_signature) BETWEEN 1 AND 128
      AND failure_signature ~ '^[a-z0-9]+(_[a-z0-9]+)*$'
    ),
  CONSTRAINT platform_learning_signals_content_format_check
    CHECK (
      content_format IS NULL
      OR (
        char_length(content_format) BETWEEN 1 AND 64
        AND content_format ~ '^[a-z0-9]+(_[a-z0-9]+)*$'
      )
    ),
  CONSTRAINT platform_learning_signals_reason_codes_check
    CHECK (
      cardinality(reason_codes) <= 10
      AND array_position(reason_codes, NULL) IS NULL
      AND array_to_string(reason_codes, ',') ~ '^[a-z0-9_]*(,[a-z0-9_]+)*$'
      AND char_length(array_to_string(reason_codes, ',')) <= 649
    ),
  CONSTRAINT platform_learning_signals_abstracted_note_check
    CHECK (
      abstracted_note IS NULL
      OR (
        char_length(abstracted_note) <= 240
        AND abstracted_note !~ E'[\r\n]'
      )
    )
);

-- Explicit grants are required because postgres default privileges may otherwise hand new tables
-- write/TRUNCATE privileges that RLS does not police to anon/authenticated.
REVOKE ALL ON public.platform_learning_signals FROM PUBLIC;
REVOKE ALL ON public.platform_learning_signals FROM anon;
REVOKE ALL ON public.platform_learning_signals FROM authenticated;
GRANT SELECT ON public.platform_learning_signals TO authenticated;
GRANT ALL ON public.platform_learning_signals TO service_role;

ALTER TABLE public.platform_learning_signals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_learning_signals_staff_select
  ON public.platform_learning_signals;
CREATE POLICY platform_learning_signals_staff_select
  ON public.platform_learning_signals
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- Deliberately no authenticated INSERT/UPDATE/DELETE policy and no Realtime publication.

COMMENT ON TABLE public.platform_learning_signals IS
  'A47-wide abstracted craft-quality signals (ENG-187/ENG-219). Staff-readable for audit; service-role-written only; never a workspace generation input.';

COMMENT ON COLUMN public.platform_learning_signals.failure_signature IS
  'Normalized stable craft-failure signature and global retry-deduplication key.';

COMMENT ON COLUMN public.platform_learning_signals.source_workspace_id IS
  'Optional audit provenance only. Never use this table as workspace generation input.';

COMMENT ON COLUMN public.platform_learning_signals.content_output_id IS
  'Optional audit provenance only. Never use this table as workspace generation input.';

COMMIT;

-- Post-apply verification:
--   SELECT relrowsecurity FROM pg_class WHERE relname = 'platform_learning_signals'; -- true
--   SELECT grantee, privilege_type
--     FROM information_schema.role_table_grants
--    WHERE table_name = 'platform_learning_signals'
--      AND grantee IN ('anon', 'authenticated', 'service_role');
--   -- authenticated: SELECT only; anon: no rows; service_role: full table privileges.
