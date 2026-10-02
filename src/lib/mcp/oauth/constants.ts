import { MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'

export const MCP_OAUTH_AUTHORIZE_PATH = '/oauth/mcp/authorize'
export const MCP_OAUTH_CONSENT_PATH = '/oauth/mcp/consent'
export const MCP_OAUTH_TOKEN_PATH = '/oauth/mcp/token'
export const MCP_OAUTH_REGISTER_PATH = '/oauth/mcp/register'
export const MCP_OAUTH_PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource'
export const MCP_OAUTH_AS_METADATA_PATH = '/.well-known/oauth-authorization-server'

export const MCP_OAUTH_SCOPES = [MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE] as const
export const MCP_OAUTH_OFFLINE_SCOPE = 'offline_access'

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60
export const AUTH_CODE_TTL_SECONDS = 10 * 60
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30
export const CONSENT_TTL_SECONDS = 10 * 60

export const JWT_TYP = 'at+jwt'
