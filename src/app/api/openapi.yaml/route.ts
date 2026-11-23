import { buildOpenApi } from '@/lib/api/public/openapi'
import { requestOrigin } from '@/lib/net/request-origin'

// ENG-2304: the same document as /openapi.json, at the other address agents look for. It is written in JSON
// form, which is valid YAML 1.2 (YAML 1.2 is a superset of JSON), so every YAML parser reads it.
export function GET(request: Request) {
  return new Response(`${JSON.stringify(buildOpenApi(requestOrigin(request)), null, 2)}\n`, {
    headers: {
      'Content-Type': 'application/yaml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
      Vary: 'Host',
    },
  })
}
