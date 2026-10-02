-- ENG-978: private transient bucket for PDF / Word reports attached in the agent chat.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane, on staging AND production,
-- BEFORE the app that offers document attachments is promoted. Do not move this into
-- supabase/migrations/: the replay harness intentionally contains only the public schema.
--
-- Keys are {workspaceId}/{uuid}.{pdf|docx} (the operator's file) and {workspaceId}/{uuid}.{ext}.json
-- (the text extracted from it once, at upload). Both expire via the chat-attachments-cleanup cron.
-- 20 MB = MAX_CHAT_DOCUMENT_BYTES in src/lib/agent/chat-attachments.ts; the type list must match
-- CHAT_DOCUMENT_TYPES there, plus application/json for the stored text.
--
-- No storage.objects policies are created; service-role writes, signed upload URLs and signed reads are
-- the only access path.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'agent-chat-documents',
  'agent-chat-documents',
  false,
  20971520,
  ARRAY[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/json'
  ]
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Verify:
-- SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'agent-chat-documents';
-- Expected: one row, public=false, file_size_limit=20971520, three types.
