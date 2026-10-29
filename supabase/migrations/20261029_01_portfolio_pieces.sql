-- ENG-1783 — the public portfolio at a47media.com/showcase: the videos and pictures A47 shows off.
--
-- Called "portfolio" here, not "showcase": showcase_intake is the in-app Home inspiration queue.
--
-- Staff manage the pieces on /internal/portfolio; visitors see the visible ones on /showcase. Both
-- go through the server with the service role (staff are checked first), so nothing here is granted
-- to anon or authenticated, and the public page filters on is_visible itself. The files live in the
-- public `portfolio` bucket (supabase/infrastructure/20261029_ensure_portfolio_bucket.sql).

BEGIN;

CREATE TABLE IF NOT EXISTS public.portfolio_pieces (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  title            text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description      text NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  -- What kind of work, as a visitor reads it: "Brand film", "Animation", "Social ad".
  work_type        text NOT NULL DEFAULT '' CHECK (char_length(work_type) <= 40),
  kind             text NOT NULL CHECK (kind IN ('video', 'image')),
  -- Paths in the portfolio bucket: the piece itself (MP4 with sound, or WebP), the short silent
  -- loop the wall plays (videos only) and the still shown before anything plays.
  media_path       text NOT NULL,
  loop_path        text,
  poster_path      text NOT NULL,
  width            integer NOT NULL CHECK (width > 0),
  height           integer NOT NULL CHECK (height > 0),
  duration_seconds numeric CHECK (duration_seconds IS NULL OR duration_seconds > 0),
  position         integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  is_visible       boolean NOT NULL DEFAULT true,
  -- The star piece greets visitors first. At most one.
  is_star          boolean NOT NULL DEFAULT false,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'image' OR loop_path IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS portfolio_pieces_one_star ON public.portfolio_pieces (is_star) WHERE is_star;
CREATE INDEX IF NOT EXISTS portfolio_pieces_order_idx ON public.portfolio_pieces (position, created_at);

ALTER TABLE public.portfolio_pieces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portfolio_pieces FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.portfolio_pieces TO service_role;

-- ─── Reorder in one statement ───
--
-- `p_ids` must be exactly every piece, each once. Positions become the array's order.
CREATE OR REPLACE FUNCTION public.portfolio_pieces_reorder(p_ids uuid[])
RETURNS integer AS $$
DECLARE
  n_pieces  integer;
  n_given   integer := coalesce(array_length(p_ids, 1), 0);
  n_matched integer;
BEGIN
  SELECT count(*) INTO n_pieces FROM public.portfolio_pieces;
  SELECT count(DISTINCT a) INTO n_matched
    FROM unnest(p_ids) AS a
   WHERE EXISTS (SELECT 1 FROM public.portfolio_pieces p WHERE p.id = a);
  IF n_given <> n_pieces OR n_matched <> n_pieces OR n_matched <> n_given THEN
    RAISE EXCEPTION 'portfolio reorder: the ids must be exactly the % piece(s), each once (got % ids, % matched)', n_pieces, n_given, n_matched
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.portfolio_pieces p
     SET position = o.ord - 1, updated_at = now()
    FROM unnest(p_ids) WITH ORDINALITY AS o(id, ord)
   WHERE p.id = o.id;
  RETURN n_pieces;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.portfolio_pieces_reorder(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portfolio_pieces_reorder(uuid[]) TO service_role;

-- ─── Star one piece (or none) in one statement ───
CREATE OR REPLACE FUNCTION public.portfolio_pieces_set_star(p_id uuid)
RETURNS void AS $$
BEGIN
  UPDATE public.portfolio_pieces SET is_star = false, updated_at = now() WHERE is_star AND id IS DISTINCT FROM p_id;
  IF p_id IS NOT NULL THEN
    UPDATE public.portfolio_pieces SET is_star = true, is_visible = true, updated_at = now() WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'portfolio star: no piece %', p_id USING ERRCODE = 'no_data_found';
    END IF;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.portfolio_pieces_set_star(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portfolio_pieces_set_star(uuid) TO service_role;

COMMIT;
