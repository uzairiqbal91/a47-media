-- ENG-1986 — group MCP refresh tokens into sign-in families.
--
-- Every token minted from one authorization (the code exchange and each refresh after it) carries
-- the same family_id. When a used refresh token is replayed (a stolen copy), only that family is
-- revoked, never the person's other sign-ins of the same app, so an old stolen token can't keep
-- disconnecting someone after they reconnect.
--
-- Additive and nullable: rows from before this have no family; the code treats a token's own id as
-- its family then. Not billing. Staging first, then production with the code.

alter table public.mcp_oauth_refresh_tokens
  add column if not exists family_id uuid;

create index if not exists mcp_oauth_refresh_tokens_family_live_idx
  on public.mcp_oauth_refresh_tokens (family_id)
  where revoked_at is null;
