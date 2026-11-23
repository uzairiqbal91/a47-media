import { buildOpenApi } from '@/lib/api/public/openapi'
import { requestOrigin } from '@/lib/net/request-origin'

// ENG-2304: the OpenAPI 3.1 description of the A47 Media API. Host-aware like llms.txt, so staging describes
// the staging server. /api/openapi.yaml serves the same document.
export function GET(request: Request) {
  return new Response(`${JSON.stringify(buildOpenApi(requestOrigin(request)), null, 2)}\n`, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
      Vary: 'Host',
    },
  })
}
