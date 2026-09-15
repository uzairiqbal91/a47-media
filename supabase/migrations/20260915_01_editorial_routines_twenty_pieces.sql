-- ENG-645 (U7) — pieces a day 1–20, for every brand.
--
-- The 2026-09-05 table put the playbook's hard cap of four into three CHECK constraints. Andre's
-- decision (2026-09-14): one to twenty for everyone, with the daily credit cost shown beside the
-- number. The code's own limits (`types.ts`, the setup route, the setup screen) move in the same
-- unit; a row saved by the old code is still valid under the new bounds, so this is a widening and
-- needs no data change. `silence_cap` follows because "how many go out unanswered" cannot be
-- capped below what a client may ask for in a day.
--
-- Rollback: the same three statements with 4 in place of 20 — after checking no row is above 4.

ALTER TABLE public.editorial_routines
  DROP CONSTRAINT editorial_routines_max_pieces_check,
  ADD CONSTRAINT editorial_routines_max_pieces_check CHECK (max_pieces BETWEEN 1 AND 20);

ALTER TABLE public.editorial_routines
  DROP CONSTRAINT editorial_routines_silence_cap_check,
  ADD CONSTRAINT editorial_routines_silence_cap_check CHECK (silence_cap BETWEEN 0 AND 20);

ALTER TABLE public.editorial_routines
  DROP CONSTRAINT editorial_routines_weekend_max_pieces_check,
  ADD CONSTRAINT editorial_routines_weekend_max_pieces_check CHECK (weekend_max_pieces BETWEEN 0 AND 20);
