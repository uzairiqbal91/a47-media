export const MCP_OAUTH_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, mcp-protocol-version',
  'Access-Control-Max-Age': '86400',
} as const

export function corsJson(body: unknown, status = 200, extra?: HeadersInit): Response {
  return Response.json(body, {
    status,
    headers: {
      ...MCP_OAUTH_CORS_HEADERS,
      'Cache-Control': 'no-store',
      ...extra,
    },
  })
}

export function corsEmpty(status = 204): Response {
  return new Response(null, { status, headers: MCP_OAUTH_CORS_HEADERS })
}

export function oauthError(
  error: string,
  errorDescription: string,
  status: number,
): Response {
  return corsJson({ error, error_description: errorDescription }, status)
}
