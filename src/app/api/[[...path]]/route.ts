import { apiError } from '@/lib/api/public/errors'
import { requestOrigin } from '@/lib/net/request-origin'

// ENG-2304: any /api path no route answers gets a JSON 404 instead of the HTML not-found page, so software
// calling a wrong address can read what went wrong. Every real /api route is more specific, so it wins.
export const dynamic = 'force-dynamic'

function notFound(request: Request) {
  const origin = requestOrigin(request)
  return apiError(
    origin,
    404,
    'not_found',
    `There is no API endpoint at ${new URL(request.url).pathname}.`,
    `See ${origin}/openapi.json for every A47 Media API endpoint.`,
  )
}

export { notFound as GET, notFound as POST, notFound as PUT, notFound as PATCH, notFound as DELETE, notFound as OPTIONS }
