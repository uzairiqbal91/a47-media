-- Article length becomes a lens fact, seeded from the client's own onboarding samples.
--
-- ─── Why this column exists ───
--
-- Nothing anywhere stated how long an article should be. The lens states SENTENCE length
-- ("typically 10-20 words") and PARAGRAPH length ("1-3 sentences") but has never had a field for
-- the piece as a whole; the editorial guideline's §5 format mix was the only place that carried
-- one, and ENG-241 deleted §5 outright.
--
-- With nothing to read, the storyboard stage invented a number. Its prompt has a `Target Length:`
-- field which falls through `intent words → spec duration → spec length → spec word_count → spec
-- NAME`, so a free-form run whose spec is literally called "Custom Text" received a prose format
-- description in a field labelled "Target Length". The model filled the gap: run fb69fb36 was
-- handed "500-700 words" that no human or document had asked for, built per-section budgets to
-- match, and shipped 621 words — against a publication whose real articles average 198. The next
-- run shipped 748. That drift is the whole defect.
--
-- ─── Why the value is not invented here either ───
--
-- `sample-lens-generator.ts` has, since onboarding, measured every client's pasted sample articles
-- and persisted `avg_words_per_sample` onto the SAMPLE lens's json_payload. Nothing has ever read
-- it. It is a real measurement of the client's own writing, which makes it a far better answer than
-- either a house default or an operator's recollection — and it means this ships POPULATED for
-- every existing workspace instead of null until someone remembers to fill nineteen boxes.
--
-- NULL is a legitimate, permanent value: "this publication has not stated a length". Readers must
-- omit the length line entirely rather than substitute a default — inventing a number is the exact
-- behaviour being removed, and doing it in our own code instead of the model's is no better.

-- ─── KNOWN AND DELIBERATE: this column is NOT named in the lens_versions guard trigger ───
--
-- `20260807_lens_writer_constraints_columns.sql` raises 42501 when a token-bearing client writes any
-- of the confirmation columns directly through PostgREST, because `lens_versions` carries a blanket
-- grant and its UPDATE policy has a `USING` with no `WITH CHECK`. This column is therefore writable
-- by a workspace owner, and that is an accepted gap rather than an oversight.
--
-- The guarded columns are ATTESTATIONS: `writer_forbid_body_questions = false` claims a named person
-- confirmed this publication permits rhetorical questions, and forging one puts a client's name on a
-- decision they never made. Article length claims nothing about who approved it. The blast radius of
-- an owner setting their own target is their own workspace's article length, inside a band this
-- migration and `readTargetArticleWords` both enforce.
--
-- Adding it to the trigger means re-issuing the whole guard function from here, which risks the
-- existing arms on a hand-run production migration for an exposure this small. If the value ever
-- acquires attribution columns, it must move under the trigger at the same time.
alter table public.lens_versions
  add column if not exists writer_target_article_words integer;

comment on column public.lens_versions.writer_target_article_words is
  'Target article length in words. NULL = the lens states no length; readers must then omit the '
  'length instruction rather than default. Seeded from the sample lens''s avg_words_per_sample, '
  'overridable by an operator in the writer-constraints card.';

-- Reject a value no publication plausibly means, so a bad seed or a typo cannot reach a prompt.
-- The band matches PLAUSIBLE_ARTICLE_WORDS in src/lib/lens/writer-constraints.ts; a literal in one
-- place and a constant in the other is a second definition of "plausible" that nothing keeps in
-- step, so the test suite pins them equal.
alter table public.lens_versions
  drop constraint if exists lens_versions_target_article_words_band;
alter table public.lens_versions
  add constraint lens_versions_target_article_words_band
  check (writer_target_article_words is null
         or (writer_target_article_words >= 80 and writer_target_article_words <= 3000));

-- ─── Backfill ───
--
-- Per WORKSPACE, from that workspace's most recent SAMPLE lens. Sample lenses are versioned and
-- several workspaces have more than one extraction (Daman QA has six), so the pick is explicitly
-- the newest by `extracted_at` rather than whichever row a bare join returned.
--
-- Only DEFINITIVE master lens versions are written: those are the rows generation actually resolves
-- against, and seeding an archived or draft version would put a number behind a document nobody is
-- running on.
--
-- Out-of-band averages are skipped, not clamped. Clamping 4,240 to 3,000 would manufacture a
-- confident-looking target out of a test workspace's pasted fragments; leaving it NULL says the
-- honest thing, which is that we do not know. This drops the four test workspaces (Asad_test 33,
-- Daman QA 32, ZZ Gate Test 4,240, ZZ U9b 2,984) and keeps every real client.
with newest_sample as (
  select distinct on (l.client_workspace_id)
    l.client_workspace_id,
    nullif(lv.json_payload->>'avg_words_per_sample', '')::numeric as avg_words
  from public.lens_versions lv
  join public.lenses l on l.id = lv.lens_id
  where lv.lens_type = 'sample'
    and l.client_workspace_id is not null
    and lv.json_payload ? 'avg_words_per_sample'
  order by l.client_workspace_id, (lv.json_payload->>'extracted_at') desc nulls last
)
update public.lens_versions target
set writer_target_article_words = round(newest_sample.avg_words)::integer
from public.lenses target_lens, newest_sample
where target.lens_id = target_lens.id
  and target_lens.client_workspace_id = newest_sample.client_workspace_id
  and target.lens_type = 'master'
  and target.is_definitive = true
  and target.writer_target_article_words is null
  and newest_sample.avg_words between 80 and 3000;
