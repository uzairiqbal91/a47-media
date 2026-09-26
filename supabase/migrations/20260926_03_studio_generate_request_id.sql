-- ENG-829 — One Studio Generate press is one job, however many times its request arrives.
--
-- A press whose answer is lost (a dropped connection, a laptop waking, a 504 after the paid
-- submit) may already have created and sent its job. The composer re-sends the same id when the
-- person presses Generate again with the same draft, and the jobs route returns the existing job
-- instead of paying for a second one.

alter table public.studio_generations
  add column if not exists client_request_id uuid;

create unique index if not exists studio_generations_client_request_uidx
  on public.studio_generations (created_by, client_request_id)
  where client_request_id is not null;

comment on column public.studio_generations.client_request_id is
  'The composer''s id for one Generate press; a repeat of the same press returns this job (ENG-829).';
