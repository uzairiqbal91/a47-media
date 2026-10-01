-- ENG-947 — MCP OAuth for Claude.ai / ChatGPT (personal media). Service-role only.
--
-- Stores Dynamic Client Registration rows, one-time authorization codes, and
-- rotating refresh tokens. Access tokens are JWTs and are not stored here.
--
-- Idempotent. Apply staging then production.

BEGIN;

CREATE TABLE IF NOT EXISTS public.mcp_oauth_clients (
  client_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name text NOT NULL,
  redirect_uris text[] NOT NULL,
  token_endpoint_auth_method text NOT NULL DEFAULT 'none',
  client_secret_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT mcp_oauth_clients_auth_method_known CHECK (
    token_endpoint_auth_method IN ('none', 'client_secret_post', 'client_secret_basic')
  ),
  CONSTRAINT mcp_oauth_clients_has_redirect CHECK (cardinality(redirect_uris) >= 1)
);

CREATE TABLE IF NOT EXISTS public.mcp_oauth_authorization_codes (
  code_hash text PRIMARY KEY,
  client_id uuid NOT NULL REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  scopes text[] NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  resource text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_oauth_authorization_codes_expiry_idx
  ON public.mcp_oauth_authorization_codes (expires_at)
  WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS public.mcp_oauth_refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  client_id uuid NOT NULL REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE,
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  scopes text[] NOT NULL,
  resource text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_oauth_refresh_tokens_hash_live_idx
  ON public.mcp_oauth_refresh_tokens (token_hash)
  WHERE revoked_at IS NULL;

ALTER TABLE public.mcp_oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_authorization_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_refresh_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mcp_oauth_clients FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mcp_oauth_authorization_codes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mcp_oauth_refresh_tokens FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_oauth_clients TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_oauth_authorization_codes TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_oauth_refresh_tokens TO service_role;

COMMENT ON TABLE public.mcp_oauth_clients IS
  'ENG-947 MCP OAuth DCR clients. Redirect URIs are allowlisted in app code.';
COMMENT ON TABLE public.mcp_oauth_authorization_codes IS
  'ENG-947 one-time PKCE authorization codes. Only the SHA-256 is stored.';
COMMENT ON TABLE public.mcp_oauth_refresh_tokens IS
  'ENG-947 rotating refresh tokens. Only the SHA-256 is stored.';

COMMIT;
