import {
  AGENT_EFFECT_PROTOCOL_VERSION,
  MAX_AGENT_EFFECT_COMMAND_BYTES,
  agentEffectCommandSchema,
  agentEffectResponseSchema,
  type AgentEffectResponse,
} from '@/lib/agent/effects/command-contracts'
import {
  AgentEffectExecutorError,
  executeAgentEffectCommand,
} from '@/lib/agent/effects/executor'
import { resolveAgentEffectApprovalAction } from '@/lib/agent/effects/approval-actions'
import { CONTENT_EFFECT_HANDLERS } from '@/lib/agent/effects/handlers/content'
import { MEDIA_EFFECT_HANDLERS } from '@/lib/agent/effects/handlers/media'
import { SOCIAL_EFFECT_HANDLERS } from '@/lib/agent/effects/handlers/social'
import {
  AgentEffectOidcError,
  verifyAgentEffectRequest,
  type VerifiedAgentEffectIdentity,
} from '@/lib/agent/effects/oidc'

export const runtime = 'nodejs'

type RouteDependencies = {
  verifyRequest?: (request: Request) => Promise<VerifiedAgentEffectIdentity>
  execute?: typeof executeAgentEffectCommand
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
    const result = dependencies.execute
      ? await dependencies.execute(parsed.data)
      : await executeAgentEffectCommand(parsed.data, {
          handlers: {
            ...CONTENT_EFFECT_HANDLERS,
            ...MEDIA_EFFECT_HANDLERS,
            ...SOCIAL_EFFECT_HANDLERS,
          },
          resolveCurrentApprovalAction: resolveAgentEffectApprovalAction,
        })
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
