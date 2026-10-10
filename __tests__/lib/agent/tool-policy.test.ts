/**
 * U1's gate — `agent_config.enabledTools` is finally read, and `publish_content` is off
 * unless a human turned it on.
 *
 * Binding content to its client workspace is what makes `publish_content` operative for a
 * client: before it, the tool's queries returned zero rows by construction. The mandatory
 * human interrupt that is supposed to guard publishing does not land until the durable
 * runtime does, and a non-regulated workspace needs only `review_status === 'approved'`
 * before the tool marks the piece published itself. So the FK and the gate ship together.
 */
import { describe, it, expect } from 'vitest'
import {
  loadEnabledTools,
  resolveEnabledTools,
  toolDefinitionsFor,
  GATED_TOOLS,
  ALWAYS_ON_TOOLS,
} from '@/lib/agent/tool-policy'
import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-definitions'
import { AGENT_TOOL_REGISTRY } from '@/lib/agent/tool-registry'

describe('resolveEnabledTools', () => {
  it('withholds publish_content by default — the gate', () => {
    const enabled = resolveEnabledTools({})
    expect(enabled.has('publish_content')).toBe(false)
  })

  it('offers every non-gated, non-retired tool by default, so nothing else regresses', () => {
    const enabled = resolveEnabledTools({ enabledTools: [] })

    for (const def of AGENT_TOOL_DEFINITIONS) {
      const name = def.function.name as never
      const gated = GATED_TOOLS.includes(name)
      // ENG-1217 — a retired tool (the dropped agent AI video) is never enabled.
      const retired = AGENT_TOOL_REGISTRY.find((tool) => tool.name === name)?.catalogStatus === 'retired'
      expect(enabled.has(name)).toBe(!gated && !retired)
    }
  })

  it('treats a missing or malformed agent_config as the default set, not as no tools', () => {
    // enabledTools defaults to [] in the schema. Reading [] as an empty allowlist would
    // strip every workspace of every tool — the empty array must mean "defaults".
    for (const config of [null, undefined, {}, { enabledTools: [] }, 'garbage']) {
      const enabled = resolveEnabledTools(config)
      expect(enabled.has('search_articles')).toBe(true)
      expect(enabled.has('research_topic')).toBe(true) // the web-search source, on by default
      expect(enabled.has('publish_content')).toBe(false)
    }
  })

  it('honours an explicit opt-in to publish_content', () => {
    const enabled = resolveEnabledTools({
      enabledTools: ['list_content_feed', 'publish_content'],
    })
    expect(enabled.has('publish_content')).toBe(true)
  })

  it('does not offer a tool the operator left out of a non-empty allowlist', () => {
    const enabled = resolveEnabledTools({ enabledTools: ['search_articles'] })

    expect(enabled.has('search_articles')).toBe(true)
    expect(enabled.has('generate_full_pipeline')).toBe(false)
    expect(enabled.has('review_content')).toBe(false)
  })

  it('always keeps complete_task, or an allowlist would strand the loop at 15 iterations', () => {
    const enabled = resolveEnabledTools({ enabledTools: ['search_articles'] })
    for (const name of ALWAYS_ON_TOOLS) {
      expect(enabled.has(name)).toBe(true)
    }
  })

  it('derives gated and always-on policy from the canonical registry', () => {
    expect(GATED_TOOLS).toEqual(
      AGENT_TOOL_REGISTRY.filter((tool) => tool.availability === 'gated').map((tool) => tool.name),
    )
    expect(ALWAYS_ON_TOOLS).toEqual(
      AGENT_TOOL_REGISTRY.filter((tool) => tool.availability === 'always').map((tool) => tool.name),
    )
    expect(GATED_TOOLS).toContain('publish_content')
    expect(ALWAYS_ON_TOOLS).toContain('complete_task')
  })

  it('does not expose retired avatar tools', () => {
    const enabled = resolveEnabledTools({})
    expect(Array.from(enabled)).not.toContain('generate_avatar')
    expect(toolDefinitionsFor(enabled).map((d) => d.function.name)).not.toContain('generate_avatar')
  })

  it('ignores an unknown tool name rather than inventing a tool', () => {
    const enabled = resolveEnabledTools({
      enabledTools: ['search_articles', 'drop_database'],
    })
    expect(Array.from(enabled).sort()).toEqual(['complete_task', 'search_articles'])
  })
})

describe('toolDefinitionsFor', () => {
  it('keeps a disabled or hidden tool out of what the model is shown', () => {
    const defs = toolDefinitionsFor(resolveEnabledTools({}))
    const names = defs.map((d) => d.function.name)

    expect(names).not.toContain('publish_content')
    expect(names).not.toContain('generate_avatar')
    expect(names).toContain('search_articles')
    expect(names).toContain('complete_task')
  })

  it('shows publish_content once a human enables it', () => {
    const defs = toolDefinitionsFor(
      resolveEnabledTools({ enabledTools: [...AGENT_TOOL_DEFINITIONS.map((d) => d.function.name)] }),
    )
    expect(defs.map((d) => d.function.name)).toContain('publish_content')
    expect(defs.map((d) => d.function.name)).not.toContain('generate_avatar')
  })
})

describe('loadEnabledTools — authoritative fail-closed read', () => {
  function client(result: { data: unknown; error: unknown }) {
    const query: Record<string, unknown> = {}
    query.from = () => query
    query.select = () => query
    query.eq = () => query
    query.single = async () => result
    return query as never
  }

  it.each([
    ['database error', { data: null, error: { message: 'offline' } }],
    ['missing workspace', { data: null, error: null }],
    ['missing agent_config', { data: {}, error: null }],
    ['malformed agent_config', { data: { agent_config: 'garbage' }, error: null }],
  ])('throws instead of offering defaults after a %s', async (_label, result) => {
    await expect(loadEnabledTools('workspace-1', client(result))).rejects.toThrow(/tool policy/i)
  })

  it('loads defaults only from a valid authoritative config', async () => {
    const enabled = await loadEnabledTools(
      'workspace-1',
      client({ data: { agent_config: { enabledTools: [] } }, error: null }),
    )
    expect(enabled.has('research_topic')).toBe(true)
    expect(enabled.has('publish_content')).toBe(false)
  })

  it('cannot offer default definitions when the policy read fails', async () => {
    const failing = client({ data: null, error: { message: 'offline' } })
    await expect(
      loadEnabledTools('workspace-1', failing).then(toolDefinitionsFor),
    ).rejects.toThrow(/tool policy/i)
  })
})
