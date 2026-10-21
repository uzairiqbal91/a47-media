-- ENG-1524 — the private `client-knowledge` bucket: the files on a client's knowledge shelf.
--
-- Kept out of supabase/migrations/ for the reason in README.md (the replay harness has no
-- storage.buckets). Idempotent and service-role only: no storage.objects policies are created, so
-- every read and write goes through an authorized server route.
--
-- Objects live at: {client_workspace_id}/{uuid}.{pdf|docx|pptx}
--
-- Private because a client's pitch decks, reports and notes are theirs: never a public object URL.
-- 20 MiB matches the chat's document cap (MAX_CHAT_DOCUMENT_BYTES).
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'client-knowledge',
  'client-knowledge',
  false,
  20971520,
  ARRAY[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Post-apply verification (read-only):
--   SELECT id, public, file_size_limit, allowed_mime_types
--   FROM storage.buckets WHERE id = 'client-knowledge';
