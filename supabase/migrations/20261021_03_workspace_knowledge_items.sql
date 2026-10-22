-- ENG-1524 (piece 8, 1/5) — a client's knowledge shelf: the files, notes, ideas and past posts the
-- agents will read to know the client (ENG-1505). One row per item, each with an on/off switch.
--
-- Files are stored privately in the `client-knowledge` bucket (supabase/infrastructure/
-- 20261021_ensure_client_knowledge_bucket.sql — apply it first). Their text is read ONCE, at upload,
-- and kept here in `sections`, so nothing downstream parses a document again.
--
-- Service-role only: RLS on with no policies. Every read and write goes through
-- `src/lib/knowledge/shelf-access.ts` (owner or staff; review-only guests refused).

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_knowledge_items (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- file: an uploaded PDF / Word / PowerPoint. note: pasted background. idea: something the client
  -- wants made. post: one of the brand's own past posts (pulled from Instagram or pasted).
  kind                text NOT NULL CHECK (kind IN ('file', 'note', 'idea', 'post')),
  file_kind           text CHECK (file_kind IN ('pdf', 'docx', 'pptx')),
  title               text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),

  -- The text, in reading order: [{ "label": "page 3", "text": "…" }, …]. One section for a note.
  sections            jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sections) = 'array'),
  char_count          integer NOT NULL DEFAULT 0 CHECK (char_count >= 0),
  page_count          integer CHECK (page_count IS NULL OR page_count >= 0),
  truncated           boolean NOT NULL DEFAULT false,

  storage_path        text UNIQUE,
  file_size_bytes     bigint CHECK (file_size_bytes IS NULL OR file_size_bytes > 0),
  -- A post's permalink, or a link an idea came with. Shown to the operator; never cited as a source.
  source_url          text CHECK (source_url IS NULL OR source_url ~ '^https?://'),
  posted_at           timestamptz,

  is_enabled          boolean NOT NULL DEFAULT true,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT workspace_knowledge_items_file_shape_check
    CHECK ((kind = 'file') = (storage_path IS NOT NULL AND file_kind IS NOT NULL)),
  CONSTRAINT workspace_knowledge_items_storage_path_check
    CHECK (storage_path IS NULL OR storage_path LIKE client_workspace_id::text || '/%')
);

CREATE INDEX IF NOT EXISTS workspace_knowledge_items_workspace_idx
  ON public.workspace_knowledge_items (client_workspace_id, created_at DESC);

-- A pulled post is stored once: pulling again adds only posts the shelf does not have.
CREATE UNIQUE INDEX IF NOT EXISTS workspace_knowledge_items_post_url_uidx
  ON public.workspace_knowledge_items (client_workspace_id, source_url)
  WHERE kind = 'post' AND source_url IS NOT NULL;

ALTER TABLE public.workspace_knowledge_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.workspace_knowledge_items FROM PUBLIC;
REVOKE ALL ON public.workspace_knowledge_items FROM anon;
REVOKE ALL ON public.workspace_knowledge_items FROM authenticated;
GRANT ALL ON public.workspace_knowledge_items TO service_role;

COMMENT ON TABLE public.workspace_knowledge_items IS
  'ENG-1505 knowledge shelf: a client''s files, notes, ideas and past posts, with their text extracted once at upload. Service-role only.';

COMMIT;

-- Verification (run after the transaction):
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.workspace_knowledge_items'::regclass;
--   Expected: true.
