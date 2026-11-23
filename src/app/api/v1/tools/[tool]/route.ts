import { POST as mcpPost } from '@/app/api/mcp/route'
import { callApiTool } from '@/lib/api/public/call-tool'
import { apiError } from '@/lib/api/public/errors'
import { requestOrigin } from '@/lib/net/request-origin'

// ENG-2304: the A47 Media API. POST /api/v1/tools/{name} runs the customer MCP tool of that name, with the
// same sign-in, quotes and charges as the MCP (src/lib/api/public/call-tool.ts). /openapi.json describes it.
export const dynamic = 'force-dynamic'
export const maxDuration = 300 // start_image makes the picture inside the request, as the MCP does

export async function POST(request: Request, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return callApiTool(request, tool, mcpPost)
}

function methodNotAllowed(request: Request) {
  const origin = requestOrigin(request)
  return apiError(origin, 405, 'method_not_allowed', 'A47 Media API tools are called with POST.', 'Send POST with a JSON object of the tool arguments.', {
    headers: { Allow: 'POST' },
  })
}

export { methodNotAllowed as GET, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE }
