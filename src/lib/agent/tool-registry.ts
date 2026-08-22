import { z } from 'zod'

import { TOOL_OPERATION_CHECKPOINT_SCHEMAS } from './tool-operation-checkpoints'
import {
  TOOL_OUTPUT_SCHEMAS,
  TOOL_SAFE_OUTPUT_CONTRACTS,
} from './tool-output-contracts'
import { createAgentToolRegistry } from './tool-registrations'
import type {
  AgentToolName,
  AgentToolRegistration,
  RegistrationInput,
} from './tool-registry-types'

export { EXPECTED_AGENT_TOOLS } from './tool-registry-types'
export type {
  AgentEffectCheckpointContract,
  AgentToolName,
  AgentToolRegistration,
  ApprovalPolicy,
  ToolAvailability,
  ToolCatalogStatus,
  ToolExecutionClass,
  ToolHeadlessPolicy,
  ToolRetryPolicy,
} from './tool-registry-types'

export const INVALID_TOOL_RESULT = Object.freeze({
  success: false as const,
  error: 'Tool result did not match its registered output contract.',
})

const SENSITIVE_RESULT_KEYS = [
  'token', 'secret', 'credential', 'apikey', 'authorization', 'password', 'cookie',
  'privatekey', 'signingkey', 'servicekey', 'bearer', 'session', 'jwt', 'headers',
] as const
export const MAX_SAFE_RESULT_BYTES = 32 * 1024

function sensitiveResultKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  return SENSITIVE_RESULT_KEYS.some((fragment) => normalized.includes(fragment))
}

function redactResult(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]'
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.slice(0, 8_000)
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactResult(item, depth + 1))
  if (!value || typeof value !== 'object') return undefined
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value).slice(0, 100)) {
    if (!sensitiveResultKey(key)) result[key] = redactResult(item, depth + 1)
  }
  return result
}

function redactValidatedResult(output: unknown): unknown {
  const redacted = redactResult(output)
  const encoded = JSON.stringify(redacted ?? null)
  if (Buffer.byteLength(encoded, 'utf8') <= MAX_SAFE_RESULT_BYTES) return redacted
  if (redacted && typeof redacted === 'object' && (redacted as { success?: unknown }).success === true) {
    return {
      success: true,
      ...((redacted as { completed?: unknown }).completed === true ? { completed: true } : {}),
      data: {
        truncated: true,
        message: 'Successful tool result exceeded the safe response limit.',
      },
    }
  }
  return INVALID_TOOL_RESULT
}

function register(input: RegistrationInput): AgentToolRegistration<unknown, unknown> {
  const version = input.version ?? 1
  const replayInputSchemas = Object.freeze({ ...input.replayInputSchemas })
  for (const replayVersion of Object.keys(replayInputSchemas).map(Number)) {
    if (!Number.isInteger(replayVersion) || replayVersion < 1 || replayVersion >= version) {
      throw new Error(`Invalid replay input version for ${input.name}`)
    }
  }
  const registeredOutputSchema = TOOL_OUTPUT_SCHEMAS[input.name]
  const safeContract = TOOL_SAFE_OUTPUT_CONTRACTS[input.name]
  const checkpointSchemas = TOOL_OPERATION_CHECKPOINT_SCHEMAS[input.name]
  const checkpointKeys = Object.keys(checkpointSchemas)
  if (
    checkpointKeys.length !== input.operationKeys.length
    || checkpointKeys.some((key, index) => key !== input.operationKeys[index])
  ) {
    throw new Error(`Operation checkpoint contract mismatch for ${input.name}`)
  }
  const operationCheckpoints = Object.freeze(Object.fromEntries(
    Object.entries(checkpointSchemas).map(([operationKey, schema]) => [
      operationKey,
      Object.freeze({
        schema,
        renderSafeCheckpoint: (checkpoint: unknown): Record<string, unknown> => {
          const parsed = schema.safeParse(checkpoint)
          if (!parsed.success) return {}
          const rendered = redactValidatedResult(parsed.data)
          return rendered && typeof rendered === 'object' && !Array.isArray(rendered)
            ? rendered as Record<string, unknown>
            : {}
        },
      }),
    ]),
  ))
  return Object.freeze({
    outputSchema: registeredOutputSchema,
    safeOutputSchema: safeContract.safeOutputSchema,
    operationCheckpoints,
    privateArgAllowedFields: Object.freeze([] as string[]),
    renderSafeResult: (output: unknown) => {
      const parsed = registeredOutputSchema.safeParse(output)
      if (!parsed.success) return INVALID_TOOL_RESULT
      const projected = safeContract.projectionSchema.safeParse(parsed.data)
      if (!projected.success) return INVALID_TOOL_RESULT
      const safe = safeContract.safeOutputSchema.safeParse(projected.data)
      if (!safe.success) return INVALID_TOOL_RESULT
      return Buffer.byteLength(JSON.stringify(safe.data), 'utf8') <= MAX_SAFE_RESULT_BYTES
        ? safe.data
        : INVALID_TOOL_RESULT
    },
    ...input,
    version,
    replayInputSchemas,
    catalogStatus: input.catalogStatus ?? 'active',
    headless: input.headless ?? 'allowed',
  })
}

export const AGENT_TOOL_REGISTRY = createAgentToolRegistry(register)

const REGISTRY_BY_NAME = new Map<string, (typeof AGENT_TOOL_REGISTRY)[number]>(
  AGENT_TOOL_REGISTRY.map((registration) => [registration.name, registration]),
)

export function getAgentToolRegistration(name: string) {
  return REGISTRY_BY_NAME.get(name)
}

export const HEADLESS_FORBIDDEN_TOOLS: readonly AgentToolName[] = Object.freeze(
  AGENT_TOOL_REGISTRY
    .filter((tool) => tool.headless === 'forbidden')
    .map((tool) => tool.name),
)

export function isToolOfferedToModel(
  name: AgentToolName,
  enabled: ReadonlySet<AgentToolName>,
): boolean {
  const registration = REGISTRY_BY_NAME.get(name)
  return Boolean(
    registration
    && registration.catalogStatus === 'active'
    && enabled.has(name),
  )
}

/**
 * Tools the chat model may be given. Hidden/retired stay registered for replay
 * and internal delegation. Pass `enabled` in production so gated tools stay off.
 */
export function offeredAgentTools(options: {
  enabled?: ReadonlySet<AgentToolName>
  forbidden?: readonly string[]
} = {}): AgentToolName[] {
  const forbidden = new Set(options.forbidden ?? [])
  return AGENT_TOOL_REGISTRY
    .filter((tool) => {
      if (tool.catalogStatus !== 'active') return false
      if (forbidden.has(tool.name)) return false
      if (options.enabled && !options.enabled.has(tool.name)) return false
      return true
    })
    .map((tool) => tool.name)
}

export type OpenRouterToolDefinition = Readonly<{
  type: 'function'
  function: Readonly<{
    name: AgentToolName
    description: string
    parameters: Record<string, unknown>
  }>
}>

function modelParameters(schema: z.ZodType<unknown>): Record<string, unknown> {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema, { target: 'draft-7' })
  return parameters
}

/** OpenAI-compatible definitions for the existing OpenRouter chat-completions path. */
export const AGENT_TOOL_DEFINITIONS: readonly OpenRouterToolDefinition[] = Object.freeze(
  AGENT_TOOL_REGISTRY.map((registration) => ({
    type: 'function' as const,
    function: {
      name: registration.name,
      description: registration.description,
      parameters: modelParameters(registration.inputSchema),
    },
  })),
)
