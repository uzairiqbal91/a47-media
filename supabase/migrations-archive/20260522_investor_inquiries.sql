-- Inbound investor inquiries from the public /investors page.
-- Written only by the server action (submitInvestorInquiry) via the service role.
-- RLS is enabled with no policies, so anon/authenticated cannot read or write;
-- the team reads via the Supabase SQL editor (service role).

create table if not exists public.investor_inquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  email text not null,
  firm text,
  role text,
  message text,
  source text not null default 'investors-page'
);

comment on table public.investor_inquiries is 'Inbound investor inquiries from the public /investors page. Written only by the server action via the service role. RLS enabled with no policies; team reads via the SQL editor.';

alter table public.investor_inquiries enable row level security;

-- Defense in depth: ensure the public API roles hold no table grants either.
revoke all on public.investor_inquiries from anon, authenticated;
