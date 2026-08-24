/**
 * Which tools is the agent allowed to call in this workspace?
 *
 * ─── Why this exists ───
 *
 * `agent_config.enabledTools` was persisted and never read: every workspace got
 * every tool, unconditionally. That was harmless only because content produced by
 * the automation path carried no `client_workspace_id`, so `list_content_feed`
 * and `publish_content` returned zero rows by construction. Writing that FK is
 * exactly what makes `publish_content` operative for a client workspace — and the
 * mandatory human interrupt that is supposed to guard it does not land until the
 * durable runtime does. Non-regulated workspaces need only `review_status ===
 * 'approved'`, after which the tool marks the piece published itself.
 *
 * So `publish_content` is gated: OFF unless a human explicitly turns it on for
 * this workspace. An LLM must not be one hallucinated tool call away from a
 * client's real social account.
 *
 * ─── Semantics ───
 *
 *   enabledTools: []           → the default set: every tool except the gated ones
 *                                and catalog-retired tools
 *   enabledTools: ['a', 'b']   → an allowlist: exactly those, plus the always-on ones
 *                                (catalog-retired names are ignored)
 *
 * The empty array is the schema default, so it must mean "defaults", not "nothing" —
 * treating it as an empty allowlist would silently strip every workspace of every tool.
 *
 * ─── Enforced twice, on purpose ───
 *
 * Filtering the tool *definitions* (and the Workflow adapters) keeps a disabled
 * or catalog-hidden tool out of the model's context. That is a hint, not a
 * boundary — a model can emit a tool call for a name it was never offered.
 * {@link assertToolEnabled} is the boundary, and the executor calls it on every
 * tool call.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'
import {
  AGENT_TOOL_DEFINITIONS,
  AGENT_TOOL_REGISTRY,
  getAgentToolRegistration,
  isToolOfferedToModel,
  type AgentToolName,
} from './tool-registry'

/**
 * Tools that require explicit opt-in. Absent from the default set; a workspace
 * gets them only by naming them in `agent_config.enabledTools`.
 */
export const GATED_TOOLS: readonly AgentToolName[] = AGENT_TOOL_REGISTRY
  .filter((tool) => tool.availability === 'gated')
  .map((tool) => tool.name)

/**
 * Tools the loop cannot run without. `complete_task` is how the agent signals it
 * is done; an allowlist that omitted it would burn all 15 iterations every turn.
 * It has no side effects.
 */
export const ALWAYS_ON_TOOLS: readonly AgentToolName[] = AGENT_TOOL_REGISTRY
  .filter((tool) => tool.availability === 'always')
  .map((tool) => tool.name)

const ALL_TOOL_NAMES: readonly AgentToolName[] = AGENT_TOOL_REGISTRY.map((tool) => tool.name)

/**
 * The tool names this workspace's agent may call.
 *
 * @param agentConfig the raw `client_workspaces.agent_config` JSONB (unvalidated)
 */
export function resolveEnabledTools(agentConfig: unknown): Set<AgentToolName> {
  const parsed = agentConfigSchema.safeParse(agentConfig)
  const configured = parsed.success ? parsed.data.enabledTools : []

  const enabled = new Set<AgentToolName>(
    configured.length === 0
      ? ALL_TOOL_NAMES.filter((name) => {
          const tool = getAgentToolRegistration(name)
          return tool?.availability !== 'gated' && tool?.catalogStatus !== 'retired'
        })
      : (configured.filter((name): name is AgentToolName => {
          if (!ALL_TOOL_NAMES.includes(name as AgentToolName)) return false
          return getAgentToolRegistration(name as AgentToolName)?.catalogStatus !== 'retired'
        })),
  )

  for (const name of ALWAYS_ON_TOOLS) {
    if (getAgentToolRegistration(name)?.catalogStatus !== 'retired') enabled.add(name)
  }

  return enabled
}

/** The OpenRouter tool definitions for exactly the tools this workspace may call. */
export function toolDefinitionsFor(
  enabled: Set<AgentToolName>,
): readonly (typeof AGENT_TOOL_DEFINITIONS)[number][] {
  return AGENT_TOOL_DEFINITIONS.filter((t) =>
    isToolOfferedToModel(t.function.name as AgentToolName, enabled),
  )
}

/** Read the workspace's tool policy straight from the database. */
export async function loadEnabledTools(
  workspaceId: string,
  client: SupabaseClient,
): Promise<Set<AgentToolName>> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('agent_config')
    .eq('id', workspaceId)
    .single()

  if (error || !data || !Object.prototype.hasOwnProperty.call(data, 'agent_config')) {
    throw new ToolPolicyReadError(
      error ? 'database read failed' : 'workspace or agent_config is missing',
    )
  }
  const config = (data as { agent_config: unknown }).agent_config
  if (!agentConfigSchema.safeParse(config).success) {
    throw new ToolPolicyReadError('workspace agent_config is malformed')
  }
  return resolveEnabledTools(config)
}

/**
 * The boundary. Throws if the tool is not enabled for this workspace, whether the
 * model was offered it or invented it. Re-read per tool call, so an operator who
 * disables a tool mid-turn is obeyed at the next call rather than the next task.
 */
export async function assertToolEnabled(
  toolName: AgentToolName,
  workspaceId: string,
  client: SupabaseClient,
): Promise<void> {
  if (getAgentToolRegistration(toolName)?.catalogStatus === 'retired') {
    throw new ToolNotEnabledError(toolName)
  }
  const enabled = await loadEnabledTools(workspaceId, client)
  if (!enabled.has(toolName)) {
    throw new ToolNotEnabledError(toolName)
  }
}

export class ToolNotEnabledError extends Error {
  constructor(public readonly toolName: AgentToolName) {
    super(
      `Tool "${toolName}" is not enabled for this workspace. An operator must enable it in the workspace's agent config.`,
    )
    this.name = 'ToolNotEnabledError'
  }
}

/** No tool — including complete_task — is available without an authoritative policy read. */
export class ToolPolicyReadError extends Error {
  constructor(reason: string) {
    super(`Tool policy could not be loaded: ${reason}.`)
    this.name = 'ToolPolicyReadError'
  }
}
