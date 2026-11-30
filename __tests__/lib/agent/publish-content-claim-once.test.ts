/**
 * ENG-2490 — the agent's publish_content judges a piece once and hands that one verdict to every platform's
 * publisher, which reuses it (`preparePublish` calls `checkClaimsOnce(input.claimCache, …)`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const judge = vi.hoisted(() => vi.fn())
vi.mock('@/lib/content/claim-check', async (io) => ({
  ...(await io<typeof import('@/lib/content/claim-check')>()),
  checkClaims: judge,
}))

const headless = vi.hoisted(() => vi.fn())
vi.mock('@/lib/social/publish-headless', async (io) => ({
  ...(await io<typeof import('@/lib/social/publish-headless')>()),
  publishContentOutputHeadless: headless,
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true, workspaceId, actorUserId, via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: current.client,
  })),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { checkClaimsOnce } from '@/lib/content/claim-check-cache'
import type { ClaimCheckCache } from '@/lib/content/claim-check-cache'

const current = { client: null as unknown as SupabaseClient }

const OUTPUT = {
  id: 'co-2490',
  review_status: 'approved',
  client_workspace_id: 'ws-2490',
  content: { content: { body: 'A body long enough to resolve as an article body.' } },
  sources: [{ url: 'https://reuters.com/story', excerpt: 'evidence', excerpt_v: 2 }],
  research_derived: true,
  content_class: 'factual',
  created_at: new Date().toISOString(),
}

function client(): SupabaseClient {
  const c = {
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.eq = self
      chain.or = self
      chain.single = () => Promise.resolve(
        table === 'client_workspaces'
          ? { data: { agent_config: { enabledTools: ['publish_content'] } }, error: null }
          : table === 'content_outputs' ? { data: OUTPUT, error: null } : { data: null, error: null },
      )
      chain.maybeSingle = () => Promise.resolve({ data: null, error: null })
      chain.insert = () => Promise.resolve({ error: null })
      return chain
    },
  } as unknown as SupabaseClient
  current.client = c
  return c
}

beforeEach(() => {
  judge.mockReset()
  judge.mockResolvedValue({ ok: true })
  headless.mockReset()
})

describe('ENG-2490 — one claim verdict per post', () => {
  it('a 3-platform publish judges once: every platform gets the same cache, already holding the verdict', async () => {
    const caches: ClaimCheckCache[] = []
    headless.mockImplementation(async (_service: unknown, input: { claimCache?: ClaimCheckCache }) => {
      caches.push(input.claimCache!)
      // What preparePublish does for the piece's body: ask the shared cache.
      await checkClaimsOnce(input.claimCache, {
        body: OUTPUT.content.content.body,
        sources: structuredClone(OUTPUT.sources),
        contentClass: 'factual',
        outputId: OUTPUT.id,
        brandClaims: [],
      })
      return { ok: true, status: 'uploading', postRowId: 'row', externalId: 'ext', sourcesOmitted: false }
    })

    const result = await executeAgentTool('publish_content', { content_output_id: OUTPUT.id, platforms: ['linkedin', 'x', 'facebook'] }, 'ws-2490', 'user-2490', client())

    expect(result.success).toBe(true)
    expect(caches).toHaveLength(3)
    expect(new Set(caches).size).toBe(1)
    expect(judge).toHaveBeenCalledTimes(1)
  })

  it('preparePublish asks the request cache, not the judge directly', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/social/publish-headless.ts'), 'utf8')
    expect(src).toMatch(/await checkClaimsOnce\(input\.claimCache, \{/)
    expect(src).not.toMatch(/await checkClaims\(/)
  })
})
