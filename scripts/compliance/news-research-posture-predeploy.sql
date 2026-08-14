-- Read-only release gate for 20260812_news_research_posture.sql.
-- Exit 0 means the application may deploy; any exception blocks the release.
DO $probe$
DECLARE
  column_type text;
  column_nullable text;
  constraint_definition text;
  normalized_constraint text;
  constraint_validated boolean;
BEGIN
  SELECT data_type, is_nullable
    INTO column_type, column_nullable
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'news'
     AND column_name = 'research_posture';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'release blocked: public.news.research_posture is missing';
  END IF;
  IF column_type IS DISTINCT FROM 'text' OR column_nullable IS DISTINCT FROM 'YES' THEN
    RAISE EXCEPTION
      'release blocked: public.news.research_posture must be nullable text (found type %, nullable %)',
      column_type,
      column_nullable;
  END IF;

  SELECT pg_get_constraintdef(c.oid), c.convalidated
    INTO constraint_definition, constraint_validated
    FROM pg_constraint c
   WHERE c.conrelid = 'public.news'::regclass
     AND c.conname = 'news_research_posture_check'
     AND c.contype = 'c';

  IF NOT FOUND OR constraint_validated IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'release blocked: validated news_research_posture_check is missing';
  END IF;
  normalized_constraint := regexp_replace(
    lower(constraint_definition),
    '[[:space:]()]',
    '',
    'g'
  );
  IF normalized_constraint NOT IN (
    'checkresearch_postureisnullorresearch_posture=anyarray[''evergreen''::text,''current_news''::text]',
    'checkresearch_postureisnullorresearch_posture=anyarray[''current_news''::text,''evergreen''::text]'
  ) THEN
    RAISE EXCEPTION
      'release blocked: news_research_posture_check has unexpected definition: %',
      constraint_definition;
  END IF;

  RAISE NOTICE 'PASS: public.news.research_posture schema dependency is ready';
END
$probe$;
