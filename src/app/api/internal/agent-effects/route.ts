import {
  AGENT_EFFECT_PROTOCOL_VERSION,
  MAX_AGENT_EFFECT_COMMAND_BYTES,
  agentEffectCommandSchema,
  agentEffectResponseSchema,
  type AgentEffectResponse,
} from '@/lib/agent/effects/command-contracts'
import {
  AgentEffectExecutorError,
} from '@/lib/agent/effects/executor'
import { executeDefaultAgentEffectCommand } from '@/lib/agent/effects/default-executor'
import {
  AgentEffectOidcError,
  verifyAgentEffectRequest,
  type VerifiedAgentEffectIdentity,
} from '@/lib/agent/effects/oidc'

export const runtime = 'nodejs'

/**
 * §15 U4 step 6 — this route DECLARES its budget instead of inheriting the platform default.
 *
 * The whole generation runs here. The automation cron's own `maxDuration` is irrelevant to it: that
 * cron dispatches in seconds and the work happens on this invocation, so sizing from the cron's
 * number would have been sizing from the wrong clock.
 *
 * THE WORST-CASE SEAM SUM, stated rather than estimated, for one article on a workspace with
 * strict §15 rules and every stage firing:
 *
 *   constraint enforcement (`enforceConstraints`, up to 4 model passes)      ~120s
 *   anti-slop filter                                                          ~30s
 *   article-requirements repair (its own declared timeout)                    240s
 *   §15 judge (45s timeout)                                                    45s
 *   §15 repair (120s timeout)                                                 120s
 *   §15 re-judge (45s timeout)                                                 45s
 *   hero image, post-completion but inside the invocation                    ~120s
 *   ─────────────────────────────────────────────────────────────────────────────
 *                                                                            ~720s
 *
 * 800 is that sum with a small margin, and it is inside Vercel's 300s-default-but-configurable
 * ceiling for this plan (Fluid Compute allows up to 800s on Pro). The §15 chain adds ~210s to a
 * worst case that was already ~510s — which is why the route needed a declared number at all: on
 * the platform default it would now be killed mid-repair, and a kill after the judge but before the
 * insert loses a generated article, which is the one outcome R11 forbids.
 *
 * The typical added time is ~90s (one judge call on a compliant piece is ~15s; the 210s figure is
 * the every-stage-fires tail).
 *
 * The other consumer of this ceiling is the carousel render: its `render-carousel` operation
 * claims `RENDER_CAROUSEL_LEASE_SECONDS` (ENG-729) and is sized to spend it. The route's
 * test pins the lease under this number; trim it on the strength of the table above and the
 * render is what gets killed.
 */
export const maxDuration = 800

type RouteDependencies = {
  verifyRequest?: (request: Request) => Promise<VerifiedAgentEffectIdentity>
  execute?: typeof executeDefaultAgentEffectCommand
}

function jsonResponse(
  response: AgentEffectResponse,
  status: number,
): Response {
  const parsed = agentEffectResponseSchema.parse(response)
  return Response.json(parsed, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  errorId?: string,
): Response {
  return jsonResponse({
    version: AGENT_EFFECT_PROTOCOL_VERSION,
    ok: false,
    error: {
      code,
      message,
      ...(errorId ? { errorId } : {}),
      retryable: status === 429 || status >= 500 || code === 'EFFECT_BUSY',
    },
  }, status)
}

async function readBoundedBody(request: Request): Promise<string> {
  const contentLength = request.headers.get('content-length')
  if (
    contentLength
    && (!/^\d+$/.test(contentLength)
      || Number(contentLength) > MAX_AGENT_EFFECT_COMMAND_BYTES)
  ) {
    throw new AgentEffectExecutorError('INVALID_COMMAND', 400)
  }
  if (!request.body) throw new AgentEffectExecutorError('INVALID_COMMAND', 400)
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > MAX_AGENT_EFFECT_COMMAND_BYTES) {
      await reader.cancel()
      throw new AgentEffectExecutorError('INVALID_COMMAND', 400)
    }
    text += decoder.decode(chunk.value, { stream: true })
  }
  return text + decoder.decode()
}

export async function handleAgentEffectRequest(
  request: Request,
  dependencies: RouteDependencies = {},
): Promise<Response> {
  try {
    await (dependencies.verifyRequest ?? verifyAgentEffectRequest)(request)
  } catch (error) {
    if (error instanceof AgentEffectOidcError) {
      return errorResponse(error.code, error.message, error.status)
    }
    return errorResponse('UNAUTHORIZED', 'Unauthorized', 401)
  }

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? ''
  if (!/^application\/json(?:\s*;|$)/.test(contentType)) {
    return errorResponse('INVALID_COMMAND', 'The effect command is invalid.', 400)
  }
  let command: unknown
  try {
    command = JSON.parse(await readBoundedBody(request))
  } catch {
    return errorResponse('INVALID_COMMAND', 'The effect command is invalid.', 400)
  }
  const parsed = agentEffectCommandSchema.safeParse(command)
  if (!parsed.success) {
    return errorResponse('INVALID_COMMAND', 'The effect command is invalid.', 400)
  }

  try {
    const result = await (
      dependencies.execute ?? executeDefaultAgentEffectCommand
    )(parsed.data)
    return jsonResponse(result, 200)
  } catch (error) {
    if (error instanceof AgentEffectExecutorError) {
      return errorResponse(error.code, error.message, error.status, error.errorId)
    }
    return errorResponse(
      'EXECUTION_FAILED',
      'The effect could not be executed.',
      500,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleAgentEffectRequest(request)
}
