-- ENG-1551 — a brand book (guidelines PDF on the knowledge shelf) read into colours, fonts, logo
-- rules and tone, each with its page, for staff to accept, edit or ignore. One row per reading;
-- the screen shows a brand's latest. Server-owned: written and read only through the service role
-- (the brand-book routes check staff), so no policies.

CREATE TABLE IF NOT EXISTS public.brand_book_readings (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_kit_id         uuid NOT NULL REFERENCES public.brand_kits(id) ON DELETE CASCADE,
  client_workspace_id  uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  knowledge_item_id    uuid REFERENCES public.workspace_knowledge_items(id) ON DELETE SET NULL,
  document_title       text NOT NULL CHECK (length(btrim(document_title)) BETWEEN 1 AND 200),
  page_count           integer CHECK (page_count IS NULL OR page_count >= 0),
  status               text NOT NULL CHECK (status IN ('running', 'ready', 'failed')),
  error                text,
  -- [{ id, kind, page, reliability, decision, colour | font | text }]: see src/lib/brand/brand-book.ts.
  found_values         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(found_values) = 'array'),
  started_by           uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- One reading at a time per brand: a second start while one runs is refused.
CREATE UNIQUE INDEX IF NOT EXISTS brand_book_readings_one_running
  ON public.brand_book_readings (brand_kit_id) WHERE status = 'running';

CREATE INDEX IF NOT EXISTS brand_book_readings_kit_idx
  ON public.brand_book_readings (brand_kit_id, created_at DESC);

ALTER TABLE public.brand_book_readings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.brand_book_readings FROM anon, authenticated;

-- One colour role set in place, so two accepts at once both land (a read-merge-write in the app
-- would let the second overwrite the first). Service role only; the caller checks staff.
CREATE OR REPLACE FUNCTION public.brand_kit_set_color_override(p_brand_kit_id uuid, p_role text, p_hex text)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  UPDATE public.brand_kits
     SET color_overrides = COALESCE(color_overrides, '{}'::jsonb) || jsonb_build_object(p_role, lower(p_hex))
   WHERE id = p_brand_kit_id
     AND p_role IN ('primary', 'secondary', 'accent', 'background', 'text')
     AND p_hex ~ '^#[0-9A-Fa-f]{6}$'
  RETURNING color_overrides;
$$;

REVOKE EXECUTE ON FUNCTION public.brand_kit_set_color_override(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.brand_kit_set_color_override(uuid, text, text) TO service_role;
