import { corsEmpty, corsJson } from '@/lib/mcp/oauth/http'
import { authorizationServerMetadata } from '@/lib/mcp/oauth/metadata'
import { requestOrigin } from '@/lib/net/request-origin'

export function OPTIONS() {
  return corsEmpty()
}

export function GET(request: Request) {
  return corsJson(authorizationServerMetadata(requestOrigin(request)))
}
