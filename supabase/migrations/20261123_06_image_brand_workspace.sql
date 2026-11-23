-- ENG-2202 — a chat picture can belong to a brand, as a chat video does (ENG-2136), and be posted from it.
--
-- `start_image` and `my_brand fileImages` save the brand on the picture row
-- (`ai_image_generations.client_workspace_id`); the brand's Ads page lists the pictures filed under it
-- and posts them through the Mission Control publisher (see the unique index at the end).
--
-- Additive and nullable: nothing writes or reads the column before this code ships, so applying it
-- first is safe. NULL means "in the maker's own library", which is every existing row. Not billing.
--
-- The FK is ON DELETE SET NULL, as on `ai_avatar_generations.client_workspace_id` (20260718): deleting a
-- workspace never blocks on, or deletes, a picture; the picture stays in its maker's library.
-- (`ai_video_generations.client_workspace_id` has no ON DELETE action, which would block the delete.)
--
-- Who may write it: only the server. The table's RLS lets a signed-in person update their own rows, so
-- without the trigger below they could put their own picture into any brand id and it would show on that
-- brand's Ads page. The server checks the brand first (owner or staff, unlocked, not personal) and
-- writes with the service role. A signed-in session that puts a brand on a picture is refused. Clearing
-- it stays allowed: that only takes the maker's own picture back to their library, and it is what the
-- FK's ON DELETE SET NULL does whoever deletes the workspace. Existing code never sends the column, so
-- nothing it does today is refused.
--
-- Adding a column to an existing table keeps its grants and policies; no new policy is needed (the
-- owner-only RLS policies match `ai_video_generations`, and brand pages read with the service role).

ALTER TABLE public.ai_image_generations
  ADD COLUMN IF NOT EXISTS client_workspace_id uuid
  REFERENCES public.client_workspaces(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_image_workspace
  ON public.ai_image_generations (client_workspace_id)
  WHERE client_workspace_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.ai_image_generations_block_client_workspace_writes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Same test as ai_video_generations_block_client_billing_writes: the service role, and a direct
  -- database session (auth.role() is NULL, as in a migration), may set it.
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL
    AND NEW.client_workspace_id IS NOT NULL
  THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'The brand on an AI image is server-managed'
        USING ERRCODE = '42501';
    ELSIF NEW.client_workspace_id IS DISTINCT FROM OLD.client_workspace_id THEN
      RAISE EXCEPTION 'The brand on an AI image is server-managed'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_image_generations_block_client_workspace_writes_trg ON public.ai_image_generations;
CREATE TRIGGER ai_image_generations_block_client_workspace_writes_trg
  BEFORE INSERT OR UPDATE ON public.ai_image_generations
  FOR EACH ROW EXECUTE FUNCTION public.ai_image_generations_block_client_workspace_writes();

-- A brand picture is posted as one Mission Control piece (`content_outputs`, content.kind 'agent_media',
-- content.source_table 'ai_image_generations'), made by src/lib/social/brand-image-piece.ts. One piece
-- per picture per brand: the publisher's one-post-per-platform claim is per piece, so a second piece for
-- the same picture could post it twice. A second insert fails here and the code reads the first.
-- No existing row matches the predicate (nothing wrote this source_table before), so the build cannot
-- fail on old data, and old code never writes such a row.
CREATE UNIQUE INDEX IF NOT EXISTS content_outputs_brand_image_piece_uniq
  ON public.content_outputs (client_workspace_id, (content->>'source_generation_id'))
  WHERE content->>'kind' = 'agent_media' AND content->>'source_table' = 'ai_image_generations';

-- Verify (expect one row: client_workspace_id | uuid | YES):
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'ai_image_generations' AND column_name = 'client_workspace_id';
