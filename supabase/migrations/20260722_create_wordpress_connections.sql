-- Per-client (per-workspace) WordPress connections.
--
-- Ported from NewsroomOS's `connectors` model. Each workspace binds at most one
-- WordPress site (site URL + username + application password). Credentials are
-- AES-256-GCM encrypted at rest in `encrypted_credentials` (never the raw secret).
--
-- Access is SERVER-ONLY: RLS is enabled with NO authenticated/anon policies, so
-- the browser client can never read this table (and never the encrypted blob).
-- All reads/writes go through the per-workspace API routes, which authorize via
-- resolveWorkspaceActor() (created_by = actor OR is_staff) and use the service role.

create table if not exists public.wordpress_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.client_workspaces(id) on delete cascade,
  -- Attribution only (the acting user who connected the site). The workspace is the
  -- ownership anchor (workspace_id cascade above); a client's connection must SURVIVE
  -- the offboarding of the staff user who set it up, so this is SET NULL, never CASCADE.
  publisher_id uuid references auth.users(id) on delete set null,
  site_url text not null,
  username text not null,
  -- AES-256-GCM: iv(12) || authTag(16) || ciphertext, of { appPassword }.
  encrypted_credentials bytea not null,
  status text not null default 'connected' check (status in ('connected', 'error', 'disabled')),
  -- Non-secret publish defaults: { postStatus, category, postType, authorId }.
  config jsonb not null default '{}'::jsonb,
  last_verified_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One WordPress site per workspace (upsert target).
  unique (workspace_id)
);

comment on column public.wordpress_connections.encrypted_credentials is
  'AES-256-GCM encrypted application password. Server-only; never exposed to the browser.';

alter table public.wordpress_connections enable row level security;

-- Deny all direct client access. Service role bypasses RLS; there are deliberately
-- no policies for anon/authenticated. Revoke from the named roles (Supabase default
-- privileges grant them, and RLS does NOT police TRUNCATE) and from PUBLIC for
-- defense-in-depth.
revoke all on public.wordpress_connections from anon, authenticated;
revoke all on public.wordpress_connections from public;

-- Keep updated_at fresh on every write.
create or replace function public.set_wordpress_connections_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_wordpress_connections_updated_at on public.wordpress_connections;
create trigger trg_wordpress_connections_updated_at
  before update on public.wordpress_connections
  for each row
  execute function public.set_wordpress_connections_updated_at();
