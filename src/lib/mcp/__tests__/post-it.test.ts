/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import { HEADLESS_FORBIDDEN_TOOLS } from '@/lib/agent/tool-registry'
import { registerPostItTools, type PostItToolServer } from '@/lib/mcp/post-it-register'
import {
  runPostItTool,
  type ApprovalRecord,
  type ChannelAccount,
  type ClaimResult,
  type PostItPublisher,
  type PostItStore,
  type ReadyPost,
} from '@/lib/mcp/post-it'
import {
  POST_IT_INSTAGRAM_ONLY,
  POST_IT_NOT_CONFIRMED,
  postItContentVersion,
  postItDailyCap,
  postItOutcomeLine,
  postItPreviewText,
  settleVendorPost,
  zonedDayStartIso,
} from '@/lib/mcp/post-it-policy'
import { POST_IT_HTML } from '@/lib/mcp/post-it-html'
import { POST_IT_URI, postItWidgetMeta } from '@/lib/mcp/post-it-ui'
import { MCP_B2C_TOOL_NAMES, MCP_POST_IT_TOOL_NAMES, MCP_TOOL_ACCESS, mcpToolRoleRefusal } from '@/lib/mcp/tool-access'
import { mcpToolsForMessage } from '@/lib/mcp/tool-groups'

const PUBLISHER = '11111111-1111-4111-8111-111111111111'
const OTHER = '44444444-4444-4444-8444-444444444444'
const WORKSPACE = '22222222-2222-4222-8222-222222222222'
const POST = '33333333-3333-4333-8333-333333333333'
const POST_B = '66666666-6666-4666-8666-666666666666'
const NOW = new Date('2026-11-18T12:00:00.000Z')

function makePost(partial: Partial<ReadyPost> = {}): ReadyPost {
  const post: ReadyPost = {
    id: POST,
    kind: 'content_output',
    brandName: 'North Tea',
    caption: 'A quiet cup.',
    mediaUrls: ['https://cdn.example.com/cup.jpg'],
    mediaKind: 'image',
    aiScore: 82,
    createdAt: '2026-11-18T08:00:00.000Z',
    version: '',
    ...partial,
  }
  post.version = postItContentVersion({
    kind: post.kind,
    id: post.id,
    caption: post.caption,
    mediaUrls: post.mediaUrls,
  })
  return post
}

function harness(options?: { role?: 'staff' | 'b2c'; cap?: number }) {
  let posts = [makePost()]
  const channels: ChannelAccount[] = [
    { platform: 'instagram', handle: 'northtea', connected: true, accountId: 'acct-1' },
  ]
  const approvals = new Map<string, ApprovalRecord>()
  const skipped = new Set<string>()
  let publishCalls = 0
  let publishImpl: PostItPublisher['publish'] = async () => ({ kind: 'not_confirmed' })
  let claimTail: Promise<void> = Promise.resolve()

  function counted(workspaceId: string, accountId: string) {
    return [...approvals.values()].filter((row) =>
      row.workspaceId === workspaceId
      && row.accountId === accountId
      && row.consumedAt
      && (row.attemptStatus === 'live' || row.attemptStatus === 'not_confirmed'))
  }

  function withClaimLock<T>(fn: () => T): Promise<T> {
    const run = claimTail.then(() => fn())
    claimTail = run.then(() => undefined, () => undefined)
    return run
  }

  const store: PostItStore = {
    async channels() {
      return channels.map((row) => ({ ...row }))
    },
    async readyPosts() {
      return posts.filter((post) => !skipped.has(`${post.kind}:${post.id}`)).map((post) => ({ ...post }))
    },
    async loadPost(_workspaceId, postId) {
      const post = posts.find((row) => row.id === postId && !skipped.has(`${row.kind}:${row.id}`))
      return post ? { ...post } : null
    },
    async dayStats(workspaceId, accountId, now) {
      const start = Date.parse(zonedDayStartIso(now, 'UTC'))
      const rows = counted(workspaceId, accountId)
      const stamps = rows.map((row) => row.consumedAt!).sort()
      return {
        count: rows.filter((row) => Date.parse(row.consumedAt!) >= start).length,
        lastAt: stamps.at(-1) ?? null,
      }
    },
    async instagram() {
      const rows = channels.filter((row) => row.platform === 'instagram' && row.connected && row.accountId)
      if (rows.length === 0) return 'missing'
      if (rows.length > 1) return 'many'
      return { accountId: rows[0]!.accountId!, handle: rows[0]!.handle ?? 'instagram' }
    },
    async createApproval(input) {
      const row: ApprovalRecord = {
        id: randomUUID(),
        publisherId: input.publisherId,
        workspaceId: input.workspaceId,
        targetKind: input.post.kind,
        targetId: input.post.id,
        contentVersion: input.post.version,
        accountId: input.accountId,
        handle: input.handle,
        expiresAt: input.expiresAt,
        consumedAt: null,
        attemptStatus: null,
        resultText: null,
        liveUrl: null,
      }
      approvals.set(row.id, row)
      return { ...row }
    },
    async readApproval(id) {
      const row = approvals.get(id)
      return row ? { ...row } : null
    },
    claimApproval(id, expected, limits) {
      return withClaimLock((): ClaimResult => {
        const row = approvals.get(id)
        if (!row || row.publisherId !== expected.publisherId || row.workspaceId !== expected.workspaceId) {
          return { outcome: 'lost' }
        }
        if (row.consumedAt) return { outcome: 'consumed', record: { ...row } }
        if (Date.parse(row.expiresAt) <= expected.now) return { outcome: 'lost' }
        if (row.targetKind !== expected.targetKind || row.targetId !== expected.targetId) return { outcome: 'lost' }
        if (row.contentVersion !== expected.contentVersion || row.accountId !== expected.accountId) return { outcome: 'lost' }
        const start = Date.parse(zonedDayStartIso(new Date(expected.now), 'UTC'))
        const rows = counted(row.workspaceId, row.accountId)
        const count = rows.filter((item) => Date.parse(item.consumedAt!) >= start).length
        const lastAt = rows.map((item) => item.consumedAt!).sort().at(-1) ?? null
        if (count >= limits.cap) return { outcome: 'capped', count, cap: limits.cap }
        if (lastAt && expected.now - Date.parse(lastAt) < limits.gapMs) return { outcome: 'gap', lastAt }
        row.consumedAt = new Date(expected.now).toISOString()
        row.attemptStatus = 'not_confirmed'
        row.resultText = POST_IT_NOT_CONFIRMED
        return { outcome: 'claimed', record: { ...row }, postedToday: count }
      })
    },
    async saveOutcome(id, settled, text) {
      const row = approvals.get(id)
      if (!row) throw new Error('missing approval')
      row.attemptStatus = settled.kind
      row.resultText = text
      row.liveUrl = settled.kind === 'live' ? settled.url : null
      return { ...row }
    },
    async latestForPost(workspaceId, postId, publisherId) {
      const rows = [...approvals.values()].filter((row) =>
        row.workspaceId === workspaceId && row.targetId === postId && row.publisherId === publisherId)
      const last = rows.at(-1)
      return last ? { ...last } : null
    },
    async refresh(record) {
      const row = approvals.get(record.id)
      return row ? { ...row } : { ...record }
    },
    async skip(input) {
      skipped.add(`${input.post.kind}:${input.post.id}`)
    },
  }

  const publisher: PostItPublisher = {
    publish: async (input) => {
      publishCalls += 1
      return publishImpl(input)
    },
  }

  async function call(name: 'list_channels' | 'list_ready_posts' | 'post_it' | 'get_post_status' | 'skip_post', args: Record<string, unknown> = {}, actorId = PUBLISHER) {
    return runPostItTool(name, { workspace_id: WORKSPACE, ...args }, { publisherId: actorId, canSpend: false }, {
      toolActor: { role: options?.role ?? 'staff' },
      store,
      publisher,
      now: () => NOW,
      dailyCap: options?.cap,
    })
  }

  return {
    call,
    channels,
    approvals,
    setPosts(next: ReadyPost[]) { posts = next },
    setStats(next: { count: number; lastAt: string | null }) {
      for (const [id, row] of approvals) {
        if (id.startsWith('seed-')) approvals.delete(id)
      }
      const when = next.lastAt ?? NOW.toISOString()
      for (let index = 0; index < next.count; index += 1) {
        const id = `seed-${index}`
        approvals.set(id, {
          id,
          publisherId: PUBLISHER,
          workspaceId: WORKSPACE,
          targetKind: 'content_output',
          targetId: `77777777-7777-4777-8777-77777777777${index}`,
          contentVersion: 'a'.repeat(64),
          accountId: 'acct-1',
          handle: 'northtea',
          expiresAt: when,
          consumedAt: when,
          attemptStatus: 'live',
          resultText: 'https://www.instagram.com/p/seed',
          liveUrl: 'https://www.instagram.com/p/seed',
        })
      }
    },
    publishCalls: () => publishCalls,
    setPublish(fn: PostItPublisher['publish']) { publishImpl = fn },
  }
}

function approvalIdFrom(text: string): string {
  const match = text.match(/approval_id: ([0-9a-f-]{36})/)
  if (!match?.[1]) throw new Error(`no approval id in ${text}`)
  return match[1]
}

describe('post_it rules', () => {
  it('keeps the five tools staff only', () => {
    expect(MCP_POST_IT_TOOL_NAMES).toEqual([
      'list_channels',
      'list_ready_posts',
      'post_it',
      'get_post_status',
      'skip_post',
    ])
    for (const name of MCP_POST_IT_TOOL_NAMES) {
      expect(MCP_B2C_TOOL_NAMES as readonly string[]).not.toContain(name)
      expect(MCP_TOOL_ACCESS[name]).toEqual(['staff'])
    }
    expect(MCP_B2C_TOOL_NAMES).toHaveLength(30)
  })

  it('refuses a B2C caller before any publish', async () => {
    const box = harness({ role: 'b2c' })
    const result = await box.call('post_it', { post_id: POST, confirm: true })
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toBe(mcpToolRoleRefusal('post_it'))
    expect(box.publishCalls()).toBe(0)
  })

  it('preview never posts and the text stands alone', async () => {
    const box = harness()
    const result = await box.call('post_it', { post_id: POST })
    const text = result.content[0]?.text ?? ''
    expect(box.publishCalls()).toBe(0)
    expect(text).toContain('North Tea · @northtea')
    expect(text).toContain('A quiet cup.')
    expect(text).toContain('Media: https://cdn.example.com/cup.jpg')
    expect(text).toContain('AI score: 82')
    expect(text).toContain('Today: 0 of 3')
    expect(text).toContain('Reply yes to post this to @northtea')
    expect(text).not.toMatch(/uploading/i)
    expect(result.structuredContent?.mode).toBe('preview')
    expect(result.structuredContent?.approvalId).toBe(approvalIdFrom(text))
  })

  it('warns on a low score and still allows confirm', async () => {
    const box = harness()
    box.setPosts([makePost({ aiScore: 40 })])
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain('Worth a look before posting.')
    box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/abc' }))
    const confirmed = await box.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview.content[0]?.text ?? ''),
    })
    expect(confirmed.content[0]?.text).toBe('https://www.instagram.com/p/abc')
    expect(box.publishCalls()).toBe(1)
  })

  it('does not post without an approval id', async () => {
    const box = harness()
    const result = await box.call('post_it', { post_id: POST, confirm: true })
    expect(result.content[0]?.text).toBe('Failed: Ask for a preview first. Nothing was posted.')
    expect(box.publishCalls()).toBe(0)
  })

  it('rejects a changed post, a changed account, an expiry, and another person', async () => {
    const box = harness()
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview.content[0]?.text ?? '')

    box.setPosts([makePost({ caption: 'A different cup.' })])
    const changed = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(changed.content[0]?.text).toContain('This post changed since the preview.')
    expect(box.publishCalls()).toBe(0)

    box.setPosts([makePost()])
    box.channels[0]!.accountId = 'acct-2'
    const account = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(account.content[0]?.text).toContain('The Instagram account changed.')
    box.channels[0]!.accountId = 'acct-1'

    const row = box.approvals.get(approvalId)
    if (!row) throw new Error('missing approval')
    row.expiresAt = '2020-01-01T00:00:00.000Z'
    const expired = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(expired.content[0]?.text).toContain('This preview expired.')
    row.expiresAt = new Date(NOW.getTime() + 60_000).toISOString()

    const other = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId }, OTHER)
    expect(other.content[0]?.text).toContain('That preview was not found.')
    expect(box.publishCalls()).toBe(0)
  })

  it('posts once and a second confirm does not post again', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'not_confirmed' }))
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview.content[0]?.text ?? '')
    const first = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    const second = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(first.content[0]?.text).toBe(POST_IT_NOT_CONFIRMED)
    expect(second.content[0]?.text).toBe(POST_IT_NOT_CONFIRMED)
    expect(box.publishCalls()).toBe(1)
    expect(first.content[0]?.text).not.toMatch(/uploading/i)
  })

  it('stores a thrown publish as not confirmed and does not retry it', async () => {
    const box = harness()
    box.setPublish(async () => { throw new Error('socket reset while uploading') })
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview.content[0]?.text ?? '')
    const first = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    const second = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(first.content[0]?.text).toBe(POST_IT_NOT_CONFIRMED)
    expect(second.content[0]?.text).toBe(POST_IT_NOT_CONFIRMED)
    expect(box.publishCalls()).toBe(1)
  })

  it('blocks the daily cap and the gap only on confirm', async () => {
    const box = harness()
    box.setStats({ count: 3, lastAt: '2026-11-18T11:30:00.000Z' })
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain('Today: 3 of 3')
    expect(box.publishCalls()).toBe(0)
    const capped = await box.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview.content[0]?.text ?? ''),
    })
    expect(capped.content[0]?.text).toContain('The cap is 3.')
    expect(box.publishCalls()).toBe(0)

    const later = harness()
    later.setStats({ count: 1, lastAt: '2026-11-18T11:00:00.000Z' })
    const again = await later.call('post_it', { post_id: POST })
    const gap = await later.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(again.content[0]?.text ?? ''),
    })
    expect(gap.content[0]?.text).toContain('3 hours apart')
    expect(later.publishCalls()).toBe(0)
  })

  it('lets only one of two concurrent confirms publish at cap 1, and keeps the gap', async () => {
    const box = harness({ cap: 1 })
    box.setPosts([
      makePost(),
      makePost({ id: POST_B, caption: 'A second cup.' }),
    ])
    box.setPublish(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return { kind: 'live', url: 'https://www.instagram.com/p/one' }
    })
    const first = await box.call('post_it', { post_id: POST })
    const second = await box.call('post_it', { post_id: POST_B })
    const [left, right] = await Promise.all([
      box.call('post_it', {
        post_id: POST,
        confirm: true,
        approval_id: approvalIdFrom(first.content[0]?.text ?? ''),
      }),
      box.call('post_it', {
        post_id: POST_B,
        confirm: true,
        approval_id: approvalIdFrom(second.content[0]?.text ?? ''),
      }),
    ])
    const texts = [left.content[0]?.text ?? '', right.content[0]?.text ?? '']
    expect(texts.filter((text) => text.includes('https://www.instagram.com/p/one'))).toHaveLength(1)
    expect(texts.filter((text) => text.includes('The cap is 1.'))).toHaveLength(1)
    expect(box.publishCalls()).toBe(1)

    const spaced = harness({ cap: 3 })
    spaced.setPosts([
      makePost(),
      makePost({ id: POST_B, caption: 'A second cup.' }),
    ])
    spaced.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/gap' }))
    const leftPreview = await spaced.call('post_it', { post_id: POST })
    const rightPreview = await spaced.call('post_it', { post_id: POST_B })
    const [one, two] = await Promise.all([
      spaced.call('post_it', {
        post_id: POST,
        confirm: true,
        approval_id: approvalIdFrom(leftPreview.content[0]?.text ?? ''),
      }),
      spaced.call('post_it', {
        post_id: POST_B,
        confirm: true,
        approval_id: approvalIdFrom(rightPreview.content[0]?.text ?? ''),
      }),
    ])
    const gapTexts = [one.content[0]?.text ?? '', two.content[0]?.text ?? '']
    expect(gapTexts.filter((text) => text.includes('https://www.instagram.com/p/gap'))).toHaveLength(1)
    expect(gapTexts.filter((text) => text.includes('3 hours apart'))).toHaveLength(1)
    expect(spaced.publishCalls()).toBe(1)
  })

  it('keeps the cap lock and the customer tool text in the files that ship', () => {
    const sql = readFileSync(new URL('../../../../supabase/migrations/20261118_01_post_it_approvals.sql', import.meta.url), 'utf8')
    expect(sql).toContain('pg_advisory_xact_lock')
    expect(sql).toContain("attempt_status IN ('live', 'not_confirmed')")
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.claim_post_it_approval(uuid, uuid, uuid, text, uuid, text, text, timestamptz, timestamptz, integer, integer, text) FROM PUBLIC, anon, authenticated;')
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.claim_post_it_approval(uuid, uuid, uuid, text, uuid, text, text, timestamptz, timestamptz, integer, integer, text) TO service_role;')
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_post_it_approval[\s\S]*TO (anon|authenticated)/)

    const customerFiles = [
      new URL('../../../app/api/mcp/route.ts', import.meta.url),
      new URL('../public-tools.ts', import.meta.url),
      new URL('../connect.ts', import.meta.url),
    ]
    for (const file of customerFiles) {
      expect(readFileSync(file, 'utf8')).not.toContain('Staff publish a ready Instagram draft with post_it.')
    }
  })

  it('refuses a missing caption or media, and any platform other than Instagram', async () => {
    const empty = harness()
    empty.setPosts([makePost({ caption: '  ' })])
    const preview = await empty.call('post_it', { post_id: POST })
    const noCaption = await empty.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview.content[0]?.text ?? ''),
    })
    expect(noCaption.content[0]?.text).toContain('no caption')
    expect(empty.publishCalls()).toBe(0)

    const bare = harness()
    bare.setPosts([makePost({ mediaUrls: [] })])
    const shown = await bare.call('post_it', { post_id: POST })
    const noMedia = await bare.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(shown.content[0]?.text ?? ''),
    })
    expect(noMedia.content[0]?.text).toContain('no media')

    const other = harness()
    const tiktok = await other.call('post_it', { post_id: POST, platform: 'tiktok', confirm: true })
    expect(tiktok.content[0]?.text).toBe(POST_IT_INSTAGRAM_ONLY)
    expect(other.publishCalls()).toBe(0)
  })

  it('strips the vendor waiting word from a failure', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'failed', reason: 'Still uploading to Instagram' }))
    const preview = await box.call('post_it', { post_id: POST })
    const result = await box.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview.content[0]?.text ?? ''),
    })
    expect(result.content[0]?.text).toBe('Failed: Still waiting to Instagram')
    expect(result.content[0]?.text).not.toMatch(/uploading/i)
  })

  it('reports status without posting again and skip needs a reason', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/live1' }))
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview.content[0]?.text ?? '')
    const waiting = await box.call('get_post_status', { approval_id: approvalId })
    expect(waiting.content[0]?.text).toBe('Nothing has been posted yet.')
    expect(box.publishCalls()).toBe(0)
    await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    const status = await box.call('get_post_status', { approval_id: approvalId })
    expect(status.content[0]?.text).toBe('https://www.instagram.com/p/live1')
    expect(box.publishCalls()).toBe(1)

    const skipEmpty = await box.call('skip_post', { post_id: POST })
    expect(skipEmpty.content[0]?.text).toContain('A reason is required')
    const listed = await box.call('list_ready_posts')
    expect(listed.content[0]?.text).toContain(POST)
    const skipped = await box.call('skip_post', { post_id: POST, reason: 'Wrong product' })
    expect(skipped.content[0]?.text).toBe('Skipped. It is off the queue. Reason: Wrong product')
    const after = await box.call('list_ready_posts')
    expect(after.content[0]?.text).toBe('No drafts are waiting. Nothing was posted.')
  })

  it('lists channel health', async () => {
    const box = harness()
    box.channels.push({ platform: 'tiktok', handle: 'north', connected: false, accountId: null })
    const result = await box.call('list_channels')
    expect(result.content[0]?.text).toContain('instagram · @northtea · connected')
    expect(result.content[0]?.text).toContain('tiktok · @north · needs a reconnect')
  })
})

describe('post_it wording and widget', () => {
  it('maps vendor rows to the three allowed lines', () => {
    expect(settleVendorPost({ submitted: 'unknown' })).toEqual({ kind: 'not_confirmed' })
    expect(settleVendorPost({ submitted: 'accepted', status: 'uploading' }).kind).toBe('not_confirmed')
    expect(settleVendorPost({ submitted: 'accepted', status: 'queued' }).kind).toBe('not_confirmed')
    expect(settleVendorPost({ submitted: 'accepted', status: 'completed', url: 'http://instagram.com/p/x' }).kind).toBe('not_confirmed')
    expect(postItOutcomeLine(settleVendorPost({
      submitted: 'accepted',
      status: 'completed',
      url: 'https://www.instagram.com/p/ok',
    }))).toBe('https://www.instagram.com/p/ok')
    expect(postItOutcomeLine(settleVendorPost({
      submitted: 'accepted',
      status: 'failed',
      error: 'token expired while uploading',
    }))).toBe('Failed: token expired while waiting')
    expect(postItOutcomeLine(settleVendorPost({ submitted: 'refused', refusal: 'No connection' }))).toBe('Failed: No connection')
    expect(postItDailyCap('rollout')).toBe(1)
    expect(postItDailyCap(undefined)).toBe(3)
  })

  it('writes a short text fallback', () => {
    const text = postItPreviewText({
      brandName: 'North Tea',
      handle: 'northtea',
      caption: 'A quiet cup.',
      mediaUrls: ['https://cdn.example.com/cup.jpg'],
      aiScore: null,
      postedToday: 1,
      dailyCap: 3,
      approvalId: '55555555-5555-4555-8555-555555555555',
    })
    expect(text).toContain('AI score: not checked yet')
    expect(text).toContain('Reply yes to post this to @northtea')
    expect(text.split('\n').length).toBeLessThan(12)
  })

  it('registers the MCP Apps resource and the ChatGPT aliases', async () => {
    const tools = new Map<string, { _meta?: Record<string, unknown> }>()
    const resources: Array<{ uri: string; read: () => Promise<{ contents: Array<{ uri: string; mimeType: string; text: string; _meta?: Record<string, unknown> }> }> }> = []
    const server = {
      registerTool(name: string, config: { _meta?: Record<string, unknown> }) {
        tools.set(name, config)
      },
      registerResource(_name: string, uri: string, _config: unknown, read: () => Promise<{ contents: Array<{ uri: string; mimeType: string; text: string; _meta?: Record<string, unknown> }> }>) {
        resources.push({ uri, read })
      },
    }
    registerPostItTools(server as unknown as PostItToolServer, { actorFromAuth: () => null })
    const meta = postItWidgetMeta(['https://cdn.example.com'])
    expect(meta.ui.resourceUri).toBe(POST_IT_URI)
    expect(meta['openai/outputTemplate']).toBe(POST_IT_URI)
    expect(meta['openai/widgetCSP'].resource_domains).toEqual(['https://cdn.example.com'])
    expect(meta['openai/widgetAccessible']).toBe(true)
    expect(meta).not.toHaveProperty('openai/widgetDomain')
    expect(tools.get('post_it')?._meta).toMatchObject({
      ui: { resourceUri: POST_IT_URI },
      'openai/outputTemplate': POST_IT_URI,
      'ui/resourceUri': POST_IT_URI,
    })
    expect(resources.map((item) => item.uri)).toEqual([POST_IT_URI])
    const read = await resources[0]!.read()
    expect(read.contents[0]?.mimeType).toBe('text/html;profile=mcp-app')
    expect(read.contents[0]?.text).toContain('Post now')
    expect(read.contents[0]?.text).toContain('Skip')
    expect(read.contents[0]?.text).not.toMatch(/POSTFORME|service_role|eyJ/)
    expect(read.contents[0]?._meta).toMatchObject({ 'openai/outputTemplate': POST_IT_URI })
  })

  it('the widget posts only with the approval id from the preview', () => {
    const source = readFileSync(new URL('../post-it-view/main.ts', import.meta.url), 'utf8')
    expect(source).toContain("name: 'post_it'")
    expect(source).toContain('confirm: true')
    expect(source).toContain('approval_id: card.approvalId')
    expect(source).toContain("name: 'skip_post'")
    expect(source).toContain('Post now')
    expect(source).toContain("postNow.disabled = busy || !card.approvalId")
    expect(POST_IT_HTML).toContain('Post now')
    expect(POST_IT_HTML).not.toMatch(/POSTFORME_API_KEY|service_role/)
  })

  it('keeps post tools on a staff "post it" turn and off a greeting', () => {
    const allowed = ['publish_content', ...MCP_POST_IT_TOOL_NAMES]
    expect(mcpToolsForMessage('Post it', allowed)).toEqual(allowed)
    expect(mcpToolsForMessage('hi', allowed)).toEqual([])
    expect(mcpToolsForMessage('Post it', ['publish_content'])).toEqual(['publish_content'])
  })

  it('queues an automation draft and never publishes it', () => {
    expect(HEADLESS_FORBIDDEN_TOOLS).toContain('publish_content')
    expect(HEADLESS_DIRECTIVE).toContain('Never publish. Leave the draft awaiting approval. Do not approve it.')
    const pipeline = readFileSync(new URL('../../automation/pipeline.ts', import.meta.url), 'utf8')
    expect(pipeline).toContain('insertPayload.review_status = AUTOMATION_POST_REVIEW_STATUS')
    const runner = readFileSync(new URL('../automation-tools.ts', import.meta.url), 'utf8')
    expect(runner).toContain('Nothing is posted.')
    expect(runner).toContain('post_it')
  })
})
