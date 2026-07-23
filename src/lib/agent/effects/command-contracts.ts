import { z } from 'zod'

import { EXPECTED_AGENT_TOOLS } from '@/lib/agent/tool-registry'

export const AGENT_EFFECT_PROTOCOL_VERSION = 1 as const
export const MAX_AGENT_EFFECT_COMMAND_BYTES = 64 * 1024
export const MAX_AGENT_EFFECT_RESPONSE_BYTES = 64 * 1024

export const agentToolNameSchema = z.enum(EXPECTED_AGENT_TOOLS)

function encodedBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8')
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

const boundedArgsSchema = z.record(z.string().min(1).max(200), z.unknown())
  .superRefine((value, context) => {
    if (Object.keys(value).length > 100) {
      context.addIssue({ code: 'custom', message: 'args has too many fields' })
    }
    if (encodedBytes(value) > MAX_AGENT_EFFECT_COMMAND_BYTES) {
      context.addIssue({ code: 'custom', message: 'args is too large' })
    }
  })

export const agentEffectCommandSchema = z.strictObject({
  version: z.literal(AGENT_EFFECT_PROTOCOL_VERSION),
  taskId: z.string().uuid(),
  toolCallId: z.string().min(1).max(256)
    .refine((value) => value.trim().length > 0, 'toolCallId must not be blank'),
  toolName: agentToolNameSchema,
  toolVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  operationKey: z.string().trim().min(1).max(100),
  args: boundedArgsSchema,
}).superRefine((value, context) => {
  if (encodedBytes(value) > MAX_AGENT_EFFECT_COMMAND_BYTES) {
    context.addIssue({ code: 'custom', message: 'command is too large' })
  }
})

const effectIdSchema = z.string().uuid()
const succeededResponseSchema = z.strictObject({
  version: z.literal(AGENT_EFFECT_PROTOCOL_VERSION),
  ok: z.literal(true),
  state: z.literal('succeeded'),
  effectId: effectIdSchema,
  replayed: z.boolean(),
  result: z.unknown(),
})
const submittedResponseSchema = z.strictObject({
  version: z.literal(AGENT_EFFECT_PROTOCOL_VERSION),
  ok: z.literal(true),
  state: z.literal('submitted'),
  effectId: effectIdSchema,
  replayed: z.boolean(),
})
const errorResponseSchema = z.strictObject({
  version: z.literal(AGENT_EFFECT_PROTOCOL_VERSION),
  ok: z.literal(false),
  error: z.strictObject({
    code: z.string().min(1).max(100).regex(/^[A-Z][A-Z0-9_]*$/),
    message: z.string().min(1).max(500),
    errorId: z.string().uuid().optional(),
    retryable: z.boolean(),
  }),
})

export const agentEffectResponseSchema = z.union([
  succeededResponseSchema,
  submittedResponseSchema,
  errorResponseSchema,
]).superRefine((value, context) => {
  if (encodedBytes(value) > MAX_AGENT_EFFECT_RESPONSE_BYTES) {
    context.addIssue({ code: 'custom', message: 'response is too large' })
  }
})

export type AgentEffectCommand = z.infer<typeof agentEffectCommandSchema>
export type AgentEffectResponse = z.infer<typeof agentEffectResponseSchema>
export type AgentEffectSuccessResponse = Extract<AgentEffectResponse, { ok: true }>
export type AgentEffectErrorResponse = Extract<AgentEffectResponse, { ok: false }>
