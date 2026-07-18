/**
 * U8 — `generate_video` obeys the `agent_config.enabledTools` policy, while `publish_content` stays
 * gated. Two layers: the tool list is filtered (a hint), AND `assertToolEnabled` is the boundary the
 * executor re-checks on every call (a model can emit a name it was never offered).
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-definitions'
import { resolveEnabledTools, toolDefinitionsFor, assertToolEnabled, ToolNotEnabledError } from '@/lib/agent/tool-policy'

/** Minimal client whose `client_workspaces.agent_config` is whatever we pass. */
function clientWithConfig(agentConfig: unknown): SupabaseClient {
  return {
    from() {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.single = async () => ({ data: { agent_config: agentConfig }, error: null })
      return b
    },
  } as unknown as SupabaseClient
}

describe('generate_video tool policy (U8)', () => {
  it('is a registered tool', () => {
    expect(AGENT_TOOL_DEFINITIONS.map((t) => t.function.name)).toContain('generate_video')
  })

  it('is in the DEFAULT set (empty enabledTools); publish_content is NOT', () => {
    const enabled = resolveEnabledTools({})
    expect(enabled.has('generate_video')).toBe(true)
    expect(enabled.has('publish_content')).toBe(false)
  })

  it('is filtered out of the model tool list when a non-empty allowlist omits it', () => {
    const enabled = resolveEnabledTools({ enabledTools: ['research_topic'] })
    expect(enabled.has('generate_video')).toBe(false)
    const offered = toolDefinitionsFor(enabled).map((t) => t.function.name)
    expect(offered).not.toContain('generate_video')
  })

  it('is re-checked in the executor boundary: assertToolEnabled throws when disabled', async () => {
    // allowlist that omits generate_video → the boundary refuses even if the model emits it.
    await expect(
      assertToolEnabled('generate_video', 'ws-1', clientWithConfig({ enabledTools: ['research_topic'] })),
    ).rejects.toBeInstanceOf(ToolNotEnabledError)
  })

  it('allows generate_video through the boundary under the default config', async () => {
    await expect(assertToolEnabled('generate_video', 'ws-1', clientWithConfig({}))).resolves.toBeUndefined()
  })

  it('publish_content stays gated: refused under default, allowed only when explicitly enabled', async () => {
    await expect(
      assertToolEnabled('publish_content', 'ws-1', clientWithConfig({})),
    ).rejects.toBeInstanceOf(ToolNotEnabledError)
    await expect(
      assertToolEnabled('publish_content', 'ws-1', clientWithConfig({ enabledTools: ['publish_content'] })),
    ).resolves.toBeUndefined()
  })
})
