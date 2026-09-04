-- ENG-548 — record what actually reached the writer, per article.
--
-- WHY THIS COLUMN EXISTS
--
-- A client-confirmed article length band reached the writer on 2 of 187 Daman runs. An operator's
-- per-run word target short-circuited it, silently, every day, and it was found by accident while
-- testing something unrelated. Auditing the same question one path over found a second instance
-- immediately: the pipeline has two text-writer branches and only one sends the publisher's red
-- lines, on 17 live articles across two real clients.
--
-- Both are the same defect: something was supposed to reach the writer and whether it did was never
-- recorded. This column makes arrival a stored fact.
--
-- WRITTEN ON EVERY WRITER RUN, INCLUDING CLEAN ONES. "Everything arrived" and "nobody ever checked"
-- are different states, and a column populated only on failure cannot distinguish them — which is
-- exactly how 185 silent overrides accumulated without anyone noticing. A NULL here therefore means
-- "this row predates the receipt", never "nothing was missing".
--
-- Shape, matching `ConstraintReceipt` in `src/lib/lens/constraint-receipt.ts`:
--   {
--     "checkedAt":   "2026-09-04T…Z",
--     "promptChars": 18422,
--     "arrivals":    [{ "what": "red_lines", "status": "present" }, …],
--     "missing":     ["red_lines"],
--     "overridden":  ["article_length"],
--     "ok":          false
--   }
--
-- `status` is one of present | absent | overridden | not_applicable. `overridden` is deliberately
-- NOT a kind of absent: a length band replaced by a deliberate operator request is a different
-- event from one that silently failed to arrive, and collapsing them would make the column useless
-- for the question it was added to answer.

alter table public.content_outputs
  add column if not exists constraint_receipt jsonb;

comment on column public.content_outputs.constraint_receipt is
  'ENG-548. What steered this writer, recorded rather than assumed: did the lens, the publisher''s '
  'red lines and each confirmed writing constraint literally reach the assembled prompt. Records '
  'arrival only, never obedience — ENG-391 established that an instruction reaching the writer says '
  'nothing about whether it was followed. NULL means the row predates the receipt, not that nothing '
  'was missing.';

-- Find articles where something that should have steered the writer did not arrive.
-- Partial: the overwhelming majority of rows are clean, and this index is only ever used to find
-- the ones that are not.
create index if not exists content_outputs_constraint_receipt_not_ok
  on public.content_outputs ((constraint_receipt ->> 'ok'))
  where constraint_receipt is not null and constraint_receipt ->> 'ok' = 'false';
