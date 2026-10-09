-- ENG-1074 — Mission Control demo interest, kept on the user table.
--
-- The public demo (/mission-control/demo) asks a signed-in visitor for a phone number. The number
-- goes in the existing publishers.phone and this flag turns true, so the team finds everyone who
-- asked about Mission Control with one filter, next to their name and account. No separate leads
-- table (engineering, 6 Oct 2026). Visitors who are signed out are sent to sign up first.
--
-- Each person writes only their own row (the existing publishers_update_own policy); the team
-- reads it in the Supabase table editor.

ALTER TABLE public.publishers
  ADD COLUMN IF NOT EXISTS interested_in_mission_control boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.publishers.interested_in_mission_control IS
  'True once the person left a phone number on the Mission Control demo popup. The team may set it back to false.';

-- The team's one filter: who is interested.
CREATE INDEX IF NOT EXISTS publishers_interested_in_mission_control_idx
  ON public.publishers (id) WHERE interested_in_mission_control;
