import { mcpServerUrl } from '@/lib/mcp/connect'
import {
  MCP_OAUTH_AUTHORIZE_PATH,
  MCP_OAUTH_OFFLINE_SCOPE,
  MCP_OAUTH_REGISTER_PATH,
  MCP_OAUTH_SCOPES,
  MCP_OAUTH_TOKEN_PATH,
} from '@/lib/mcp/oauth/constants'

export function mcpIssuer(origin: string): string {
  return origin.replace(/\/$/, '')
}

export function mcpResourceUrl(origin: string): string {
  return mcpServerUrl(origin)
}

export function protectedResourceMetadata(origin: string) {
  const issuer = mcpIssuer(origin)
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: [...MCP_OAUTH_SCOPES],
    resource_documentation: `${issuer}/llms.txt`,
  }
}

export function authorizationServerMetadata(origin: string) {
  const issuer = mcpIssuer(origin)
  return {
    issuer,
    authorization_endpoint: `${issuer}${MCP_OAUTH_AUTHORIZE_PATH}`,
    token_endpoint: `${issuer}${MCP_OAUTH_TOKEN_PATH}`,
    registration_endpoint: `${issuer}${MCP_OAUTH_REGISTER_PATH}`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [...MCP_OAUTH_SCOPES, MCP_OAUTH_OFFLINE_SCOPE],
    authorization_response_iss_parameter_supported: true,
    resource_indicator_supported: true,
  }
}
