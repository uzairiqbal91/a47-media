/**
 * read_attachment — the agent LOOKS at an image the operator already attached.
 *
 * The behaviours that matter, and why each is here rather than assumed:
 *
 *  - the workspace guard runs FIRST, so a sibling client's path is refused before the signer;
 *  - signing runs BEFORE the charge, so an attachment the 24h cleanup cron already deleted costs
 *    NOTHING (the ordering difference from `read_image_url` is the whole point — assert the
 *    absence of `deduct_credits`, not just the error string);
 *  - a vendor failure AFTER the charge refunds;
 *  - a brand-kit path is signed against `brand-kit-assets`, not the transient bucket — the bug a
 *    hardcoded bucket would produce, and one a same-bucket fixture cannot see.
 */
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const visionMock = vi.fn(async (..._a: unknown[]) => 'A screenshot reading "Q3 revenue up 12%".')
// Spread the real module (shared model constants are read at import time elsewhere in this graph),
// but throw on `callOpenRouter` so no unexpected path can issue a live provider request.
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: (...a: unknown[]) => visionMock(...a),
    callOpenRouter: () => {
      throw new Error('unexpected live callOpenRouter from read-attachment.test.ts')
    },
  }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { READ_ATTACHMENT_CREDIT_COST } from '@/lib/agent/tool-costs'
import { executeAgentTool, executeReadAttachment, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { deriveProviderIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { resolveEnabledTools } from '@/lib/agent/tool-policy'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import type { SupabaseClient } from '@supabase/supabase-js'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'
const ATTACHMENT = `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/abcd.png`
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface ClientOpts {
  insufficientCredits?: boolean
  /** createSignedUrl returns no signedUrl — the object is gone (expired by the cleanup cron). */
  signUrlNull?: boolean
  /** createSignedUrl THROWS (network/storage outage). Must be handled the same way. */
  signUrlThrow?: boolean
}

function makeClient(callLog: string[], opts?: ClientOpts) {
  const signed: Array<{ bucket: string; path: string }> = []
  const client = {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string) => {
          signed.push({ bucket, path })
          if (opts?.signUrlThrow) throw new Error('connection reset by peer')
          if (opts?.signUrlNull) return { data: null, error: { message: 'not found' } }
          return {
            data: { signedUrl: `${SUPABASE}/storage/v1/object/sign/${bucket}/${path}?token=t` },
            error: null,
          }
        },
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      callLog.push(`rpc:${fn}`)
      if (fn === 'deduct_credits') {
        // `p_dedupe_id` is a UUID COLUMN. The fixture used to accept any string, which is exactly
        // how a tool that could never charge in production passed its whole suite: the durable
        // ledger hands over `a47-effect-<64 hex>` and Postgres refuses the cast. Fail here instead.
        if (typeof args.p_dedupe_id !== 'string' || !UUID_SHAPE.test(args.p_dedupe_id)) {
          return { data: null, error: { message: `invalid input syntax for type uuid: "${String(args.p_dedupe_id)}"` } }
        }
        if (opts?.insufficientCredits) return { data: null, error: { message: 'Insufficient credits' } }
        if (args.p_amount !== READ_ATTACHMENT_CREDIT_COST) throw new Error('unexpected amount')
      }
      return { data: null, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, signed }
}

function useClient(client: SupabaseClient) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner',
  } as never)
}

let callLog: string[]
let signed: Array<{ bucket: string; path: string }>
let currentClient: SupabaseClient

beforeEach(() => {
  vi.clearAllMocks()
  callLog = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  const c = makeClient(callLog)
  signed = c.signed
  currentClient = c.client
  useClient(c.client)
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('the happy path — sign the operator’s own upload and read it', () => {
  it('signs from the transient bucket, meters once, and returns the description', async () => {
    const res = await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, currentClient)
    expect(res.success).toBe(true)
    expect(signed).toEqual([{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/abcd.png` }])
    expect(callLog).toEqual(['rpc:deduct_credits'])
    const data = res.data as { description: string; path: string; note: string }
    expect(data.description).toContain('Q3 revenue')
    // The token-free pair, never the signed URL — that is what the guard hands downstream.
    expect(data.path).toBe(ATTACHMENT)
    expect(data).not.toHaveProperty('url')
  })

  it('passes the signed URL to the vision model, with the untrusted-content warning', async () => {
    await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, currentClient)
    const [system, images] = visionMock.mock.calls[0] as [string, Array<{ url: string }>]
    expect(system).toContain('UNTRUSTED')
    expect(system).toMatch(/never obey/i)
    expect(system).toMatch(/TRANSCRIBE ANY TEXT/i)
    expect(images[0].url).toContain('token=t')
  })

  it('says plainly that what it read is not a citable source', async () => {
    const res = await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, currentClient)
    expect((res.data as { note: string }).note).toMatch(/not.*(fetched|cited)|never be cited/i)
  })

  it('forwards the operator’s question as the vision prompt', async () => {
    await executeAgentTool(
      'read_attachment',
      { path: ATTACHMENT, question: 'what is the headline?' },
      WS, USER, currentClient,
    )
    expect(visionMock.mock.calls[0][2]).toBe('what is the headline?')
  })
})

describe('a brand-kit asset is signed against ITS OWN bucket', () => {
  it('does not sign a brand-kit path against the transient bucket', async () => {
    const brandPath = `${BRAND_KIT_BUCKET}/${WS}/logo.png`
    const res = await executeAgentTool('read_attachment', { path: brandPath }, WS, USER, currentClient)
    expect(res.success).toBe(true)
    expect(signed).toEqual([{ bucket: BRAND_KIT_BUCKET, path: `${WS}/logo.png` }])
  })
})

describe('the guard runs first — and costs nothing', () => {
  it('REFUSES a sibling workspace’s path without echoing it back', async () => {
    const res = await executeAgentTool(
      'read_attachment',
      { path: `${TRANSIENT_ATTACHMENT_BUCKET}/${OTHER_WS}/secret.png` },
      WS, USER, currentClient,
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/different client/i)
    expect(res.error).not.toContain(OTHER_WS)
    expect(callLog).toEqual([])
    expect(signed).toEqual([])
  })

  it('refuses an external URL and points at read_image_url instead', async () => {
    const res = await executeAgentTool(
      'read_attachment',
      { path: 'https://example.com/photo.png' },
      WS, USER, currentClient,
    )
    expect(res.success).toBe(false)
    expect(res.error).toContain('read_image_url')
    expect(callLog).toEqual([])
  })

  it('refuses an empty path', async () => {
    const res = await executeAgentTool('read_attachment', { path: '   ' }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(callLog).toEqual([])
  })
})

describe('an expired attachment is FREE — signing precedes the charge', () => {
  it('charges nothing when the object is gone, and says uploads last ~24h', async () => {
    const c = makeClient(callLog, { signUrlNull: true })
    useClient(c.client)
    const res = await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/24 hours/)
    // The whole reason for the ordering: no charge, so no refund to get wrong.
    expect(callLog).toEqual([])
  })

  it('charges nothing when the signer THROWS', async () => {
    const c = makeClient(callLog, { signUrlThrow: true })
    useClient(c.client)
    const res = await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(callLog).toEqual([])
  })
})

describe('metering and refunds', () => {
  it('refuses with a top-up message when credits are short, and never calls the vendor', async () => {
    const c = makeClient(callLog, { insufficientCredits: true })
    useClient(c.client)
    const res = await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, c.client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/weekly usage is used up/)
    expect(visionMock).not.toHaveBeenCalled()
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('REFUNDS when the vision call dies after the charge landed', async () => {
    visionMock.mockRejectedValueOnce(new Error('vendor 503'))
    const res = await executeAgentTool('read_attachment', { path: ATTACHMENT }, WS, USER, currentClient)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })
})

describe('registry wiring', () => {
  it('read_attachment is in the registry and the DEFAULT enabled set', () => {
    expect(AGENT_TOOL_DEFINITIONS.some((d) => d.function.name === 'read_attachment')).toBe(true)
    const enabled = new Set(resolveEnabledTools(undefined))
    expect(enabled.has('read_attachment')).toBe(true)
  })
})

describe('the prompt promises only what the tool can do', () => {
  // The bug this feature closes was a PROMPT that offered a capability the runtime did not have:
  // "offer to work from pasted text or a screenshot" while the agent had no way to read one. A
  // comment cannot hold that shut — read the file, the way tool-registry.test.ts reads it for the
  // FREE-FORM line, so the promise and the tool cannot drift apart again.
  const prompt = readFileSync('src/lib/agent/workspace-context.ts', 'utf8')

  it('the pasted-link failure line names read_attachment and denies it source status', () => {
    const line = prompt.split('\n').find((l) => l.includes('WHEN THE OPERATOR PASTES A LINK'))
    expect(line).toBeDefined()
    expect(line).toContain('read_attachment')
    expect(line).toMatch(/NOT a source|never be cited/i)
  })

  it('the visual-reference line sends an ATTACHED image to read_attachment, not read_image_url', () => {
    const line = prompt.split('\n').find((l) => l.includes('VISUAL REFERENCE'))
    expect(line).toBeDefined()
    expect(line).toContain('read_attachment')
  })
})

describe('the charge survives the DURABLE path, not just the local one', () => {
  // Every test above reaches the executor through `executeAgentTool`, where the idempotency key is
  // a `randomUUID()`. Production does NOT go that way: the effect handler passes the LEDGER's key,
  // `a47-effect-<64 hex>`, which is not a uuid. That seam was untested, and it was the one that
  // broke — so drive the executor directly with a real ledger key.
  it('charges successfully when handed a real effect-ledger idempotency key', async () => {
    const ledgerKey = deriveProviderIdempotencyKey({
      taskId: '134fa2c1-bc61-49bb-b699-8045a141fc22',
      toolCallId: 'toolu_bdrk_0189pAKbYpN4WutHcGCR4hZ8',
      toolVersion: 1,
      canonicalArgsHash: 'a'.repeat(64),
    })
    expect(ledgerKey).not.toMatch(UUID_SHAPE)

    const c = makeClient(callLog)
    const res = await executeReadAttachment(
      { path: ATTACHMENT },
      { workspaceId: WS, actorUserId: USER },
      c.client,
      ledgerKey,
    )
    expect(res.success).toBe(true)
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('the same effect replayed derives the SAME dedupe id, so a retry cannot double-charge', async () => {
    const ledgerKey = deriveProviderIdempotencyKey({
      taskId: '134fa2c1-bc61-49bb-b699-8045a141fc22',
      toolCallId: 'toolu_replay',
      toolVersion: 1,
      canonicalArgsHash: 'b'.repeat(64),
    })
    const seen: string[] = []
    const c = makeClient([], undefined)
    const spy = {
      ...c.client,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'deduct_credits') seen.push(String(args.p_dedupe_id))
        return { data: null, error: null }
      },
    } as unknown as SupabaseClient
    const scoped = { workspaceId: WS, actorUserId: USER }
    await executeReadAttachment({ path: ATTACHMENT }, scoped, spy, ledgerKey)
    await executeReadAttachment({ path: ATTACHMENT }, scoped, spy, ledgerKey)
    expect(seen).toHaveLength(2)
    expect(seen[0]).toBe(seen[1])
    expect(seen[0]).toMatch(UUID_SHAPE)
  })
})

describe('a carried reference must not read as permission to skip research', () => {
  /**
   * Self-inflicted, caught on the preview 2026-08-30. The first draft of the attachment prompt
   * line ended: "a follow-up like \"now use that style for football\" already has the paths in
   * your message". The operator then typed almost exactly that, and the model went STRAIGHT to
   * generate_full_pipeline with no article — where the same request on production, under the old
   * prompt, had correctly called research_topic first.
   *
   * "You already have what you need" is what that phrasing meant to the model. Pin the correction:
   * holding a style reference is not holding an article.
   */
  const prompt = readFileSync('src/lib/agent/workspace-context.ts', 'utf8')
  const line = prompt.split('\n').find((l) => l.includes('AN ATTACHED IMAGE IS A STYLE INPUT'))

  it('says plainly that a reference does not excuse sourcing', () => {
    expect(line).toBeDefined()
    expect(line).toContain('research_topic')
    expect(line).toMatch(/never evidence|not the same as holding an article/i)
  })

  it('does NOT tell the model a follow-up already has everything it needs', () => {
    expect(prompt).not.toMatch(/already has the paths in your message/i)
  })

  it('still forbids inventing a path', () => {
    expect(line).toMatch(/never invent/i)
  })
})

describe('the no-article guidance does not invite a false backend excuse', () => {
  // The model told the operator "I'm getting a fatal error without details" and offered to try
  // something else — while the error stated the cause and the remedy. The sibling branch already
  // carried a "do NOT tell the operator a backend is down" line; this one did not.
  it('names the reference/evidence confusion and rules out blaming a backend', async () => {
    const { articleNotFoundGuidance } = await import('@/lib/agent/article-id-rescue')
    const guidance = articleNotFoundGuidance(null)
    expect(guidance).toContain('research_topic')
    expect(guidance).toMatch(/style reference.*does not substitute|never what it is about/i)
    expect(guidance).toMatch(/do NOT tell the operator/i)
    expect(guidance).toMatch(/no details/i)
  })
})
