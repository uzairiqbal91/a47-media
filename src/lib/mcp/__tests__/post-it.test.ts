/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (url: string, init?: RequestInit) => fetch(url, init),
}))
import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import { HEADLESS_FORBIDDEN_TOOLS } from '@/lib/agent/tool-registry'
import { registerPostItTools, type PostItToolServer } from '@/lib/mcp/post-it-register'
import {
  POST_IT_PERSON_LIKENESS_LINE,
  POST_IT_PERSON_PORTRAIT_LINE,
  POST_IT_WORDS_HARD_TO_READ_LINE,
  runPostItTool,
  type ApprovalRecord,
  type CaptionSave,
  type ChannelAccount,
  type ClaimResult,
  type PostItPublisher,
  type PostItStore,
  type PostItDeps,
  type PostItToolResult,
  type PreparedMedia,
  type ReadyPost,
} from '@/lib/mcp/post-it'
import { NO_WORKSPACE_YET, STAFF_NO_WORKSPACE } from '@/lib/mcp/account-workspaces'
import {
  captionRuleWarnings,
  instagramCaptionRefusal,
  NO_CAPTION_RULES,
  POST_IT_AI_LABEL_LINE,
  POST_IT_CAPTION_SAVED,
  POST_IT_CAPTION_CHANGED,
  POST_IT_CAPTION_UNSUPPORTED,
  type CaptionRules,
} from '@/lib/mcp/post-it-caption'
import {
  POST_IT_CAPTION_NEEDED,
  POST_IT_INSTAGRAM_ONLY,
  POST_IT_MEDIA_GONE,
  POST_IT_MEDIA_MAKING,
  postMediaBlock,
  POST_IT_NOT_CONFIRMED,
  POST_IT_SENT,
  POST_IT_REPLACED,
  POST_IT_SCORE_UNCHECKED,
  POST_IT_TEXT_CONFIRM_MAX_AGE_MS,
  TEXT_PREVIEW_TOO_OLD,
  dedupeCarouselSlides,
  postItContentVersion,
  postItRenderKey,
  postItDailyCap,
  postItAttemptStatus,
  postItOutcomeChanged,
  postItOutcomeLine,
  postItPreviewText,
  textHostPreviewFailure,
  probeMediaUrl,
  providerLinkExpired,
  readyQueueSummary,
  settleVendorPost,
  zonedDayStartIso,
  type PostItSettle,
} from '@/lib/mcp/post-it-policy'
import { deriveFeedRenderState } from '@/lib/content/feed-image-status'
import { preparePostMedia } from '@/lib/mcp/post-it-media'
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
    renderKey: post.renderKey,
  })
  return post
}

function harness(options?: { role?: 'staff' | 'b2c'; cap?: number; pickWorkspace?: PostItDeps['pickWorkspace']; serviceClient?: PostItDeps['serviceClient']; viaApiKey?: boolean }) {
  let posts = [makePost()]
  let viaApiKey = options?.viaApiKey
  const channels: ChannelAccount[] = [
    { platform: 'instagram', handle: 'northtea', connected: true, accountId: 'acct-1' },
  ]
  const approvals = new Map<string, ApprovalRecord>()
  const skipped = new Set<string>()
  let now = new Date(NOW)
  let publishCalls = 0
  let publishImpl: PostItPublisher['publish'] = async () => ({ kind: 'not_confirmed' })
  let claimTail: Promise<void> = Promise.resolve()
  let queueLine = ''
  let captionRules: CaptionRules = NO_CAPTION_RULES
  let saveCaptionResult: CaptionSave = 'saved'
  const savedCaptions: Array<{ postId: string; caption: string }> = []
  let vendorSettle: PostItSettle | null = null
  let prepareImpl: (post: ReadyPost) => Promise<PreparedMedia> = async (post) => ({
    ok: true,
    displayUrls: post.mediaUrls,
    canonicalUrls: post.mediaUrls,
    notes: [],
  })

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
      const visible = posts.filter((post) => !skipped.has(`${post.kind}:${post.id}`)).map((post) => ({ ...post }))
      return { posts: visible, line: queueLine || readyQueueSummary({
        shown: visible.length,
        pendingReview: visible.length,
        automationPending: visible.length,
        skipped: 0,
        busy: 0,
        qualifying: visible.length,
      }) }
    },
    async loadPost(_workspaceId, postId) {
      const post = posts.find((row) => row.id === postId && !skipped.has(`${row.kind}:${row.id}`))
      return post ? { ...post } : null
    },
    async recallPost(record) {
      const post = posts.find((row) => row.id === record.targetId && row.kind === record.targetKind)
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
      for (const row of approvals.values()) {
        if (
          row.workspaceId === input.workspaceId
          && row.accountId === input.accountId
          && row.targetKind === input.post.kind
          && row.targetId === input.post.id
          && !row.consumedAt
          && row.attemptStatus == null
        ) {
          row.attemptStatus = 'voided'
          row.resultText = POST_IT_REPLACED
        }
      }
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
        createdAt: now.toISOString(),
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
    async textPreviewAgeMs(id) {
      const row = approvals.get(id)
      if (!row) return null
      const created = Date.parse(row.createdAt)
      if (!Number.isFinite(created)) return null
      return now.getTime() - created
    },
    async latestUnvoidedApproval(input) {
      const rows = [...approvals.values()].filter((row) =>
        row.publisherId === input.publisherId
        && row.workspaceId === input.workspaceId
        && row.targetKind === input.targetKind
        && row.targetId === input.targetId
        && row.contentVersion === input.contentVersion
        && row.accountId === input.accountId
        && row.attemptStatus !== 'voided')
      const last = rows.at(-1)
      return last ? { ...last } : null
    },
    claimApproval(id, expected, limits) {
      return withClaimLock((): ClaimResult => {
        const row = approvals.get(id)
        if (!row || row.publisherId !== expected.publisherId || row.workspaceId !== expected.workspaceId) {
          return { outcome: 'lost' }
        }
        if (row.attemptStatus === 'voided') return { outcome: 'voided' }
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
    async releaseApproval(id, text) {
      const row = approvals.get(id)
      if (!row || row.attemptStatus !== 'not_confirmed' || !row.consumedAt) return false
      row.consumedAt = null
      row.attemptStatus = 'failed'
      row.resultText = text
      row.liveUrl = null
      return true
    },
    async saveOutcome(id, settled, text) {
      const row = approvals.get(id)
      if (!row) throw new Error('missing approval')
      row.attemptStatus = postItAttemptStatus(settled)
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
      const row = approvals.get(record.id) ?? record
      if (!vendorSettle || !postItOutcomeChanged(row, vendorSettle)) return { ...row }
      row.attemptStatus = postItAttemptStatus(vendorSettle)
      row.resultText = postItOutcomeLine(vendorSettle)
      row.liveUrl = vendorSettle.kind === 'live' ? vendorSettle.url : null
      return { ...row }
    },
    async skip(input) {
      skipped.add(`${input.post.kind}:${input.post.id}`)
    },
    async saveCaption(_workspaceId, post, caption) {
      if (saveCaptionResult !== 'saved') return saveCaptionResult
      savedCaptions.push({ postId: post.id, caption })
      posts = posts.map((row) => (row.id === post.id ? makePost({ ...row, caption }) : row))
      return 'saved'
    },
    async captionRules() {
      return captionRules
    },
  }

  const publisher: PostItPublisher = {
    publish: async (input) => {
      publishCalls += 1
      return publishImpl(input)
    },
  }

  function deps(): PostItDeps {
    return {
      toolActor: { role: options?.role ?? 'staff' },
      store,
      publisher,
      now: () => now,
      dailyCap: options?.cap,
      prepareMedia: async (post) => prepareImpl(post),
      pickWorkspace: options?.pickWorkspace,
      serviceClient: options?.serviceClient,
    }
  }

  async function call(name: 'list_channels' | 'list_ready_posts' | 'post_it' | 'get_post_status' | 'skip_post', args: Record<string, unknown> = {}, actorId = PUBLISHER) {
    const actor = { publisherId: actorId, canSpend: false, ...(viaApiKey === undefined ? {} : { viaApiKey }) }
    return runPostItTool(name, { workspace_id: WORKSPACE, ...args }, actor, deps())
  }

  return {
    call,
    deps,
    setViaApiKey(next: boolean | undefined) { viaApiKey = next },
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
          createdAt: when,
          consumedAt: when,
          attemptStatus: 'live',
          resultText: 'https://www.instagram.com/p/seed',
          liveUrl: 'https://www.instagram.com/p/seed',
        })
      }
    },
    publishCalls: () => publishCalls,
    setPublish(fn: PostItPublisher['publish']) { publishImpl = fn },
    setVendor(next: PostItSettle | null) { vendorSettle = next },
    setPrepare(fn: (post: ReadyPost) => Promise<PreparedMedia>) { prepareImpl = fn },
    setQueueLine(line: string) { queueLine = line },
    setNow(next: Date) { now = next },
    setCaptionRules(next: CaptionRules) { captionRules = next },
    setSaveCaptionResult(next: CaptionSave) { saveCaptionResult = next },
    savedCaptions,
  }
}

function approvalIdFrom(result: PostItToolResult): string {
  const id = result.structuredContent?.approvalId
    ?? (result._meta?.['a47/post'] as { approvalId?: string } | undefined)?.approvalId
  if (!id) throw new Error('no approval id on the card')
  return id
}

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Same age rule as create_post_it_approval: strictly older, never the new id. */
function olderPreviewIsVoided(
  row: { id: string; createdAt: string },
  created: { id: string; createdAt: string },
): boolean {
  if (row.id === created.id) return false
  if (row.createdAt < created.createdAt) return true
  return row.createdAt === created.createdAt && row.id < created.id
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
    expect(text).toContain('1 image')
    expect(text).toContain('When this is posted, each picture is cropped to 4:5. This preview still shows the full picture.')
    expect(text).not.toContain('https://cdn.example.com/cup.jpg')
    expect(text).toContain('AI score: 82')
    expect(text).toContain('Today: 0 of 3')
    expect(text).toContain('Reply yes to post this to @northtea')
    expect(text).not.toMatch(UUID_IN_TEXT)
    expect(text).not.toMatch(/uploading/i)
    expect(result.structuredContent?.mediaUrls).toEqual(['https://cdn.example.com/cup.jpg'])
    expect(result.structuredContent?.mode).toBe('preview')
    expect(result.structuredContent?.approvalId).toMatch(UUID_IN_TEXT)
    expect(result._meta?.['a47/post']).toMatchObject({ approvalId: result.structuredContent?.approvalId })
    // ENG-2196: the text rides in structuredContent for hosts that show only that copy; it still has no approval id.
    expect(result.structuredContent?.reply).toBe(text)
    expect(result.structuredContent?.reply).not.toMatch(UUID_IN_TEXT)
    expect(result._meta?.['a47/post']).not.toHaveProperty('reply')
  })

  it('refuses a preview and a confirm while the media is still being made', async () => {
    const box = harness()
    const issued = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(issued)
    box.setPrepare(async () => ({ ok: false, message: POST_IT_MEDIA_MAKING }))
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toBe(POST_IT_MEDIA_MAKING)
    expect(preview.content[0]?.text).not.toContain('Reply yes')
    expect(preview.structuredContent?.approvalId).toBeUndefined()
    const confirmed = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(confirmed.content[0]?.text).toBe(`Failed: ${POST_IT_MEDIA_MAKING}`)
    expect(box.publishCalls()).toBe(0)
  })

  it('treats an unfinished carousel as still being made and a finished empty ad as gone', () => {
    expect(postMediaBlock({
      urlCount: 0,
      render: { state: 'rendering', renderedSlides: 0, expectedSlides: 2, renderInFlight: true },
    })).toBe('making')
    expect(postMediaBlock({
      urlCount: 1,
      render: { state: 'ready', renderedSlides: 1, expectedSlides: 2, renderInFlight: false },
    })).toBe('making')
    expect(postMediaBlock({
      urlCount: 2,
      render: { state: 'ready', renderedSlides: 2, expectedSlides: 2, renderInFlight: false },
    })).toBeNull()
    expect(postMediaBlock({
      urlCount: 2,
      render: { state: 'ready', renderedSlides: 2, expectedSlides: 2, renderInFlight: true },
    })).toBe('making')
    expect(postMediaBlock({ urlCount: 1, videoStatus: 'processing' })).toBe('making')
    expect(postMediaBlock({ urlCount: 1, videoStatus: 'queued' })).toBe('making')
    expect(postMediaBlock({
      urlCount: 0,
      render: { state: 'failed', renderedSlides: 0, expectedSlides: 2, renderInFlight: false },
    })).toBe('gone')
    expect(postMediaBlock({ urlCount: 0, videoStatus: 'processing' })).toBe('making')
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
      approval_id: approvalIdFrom(preview),
    })
    expect(confirmed.content[0]?.text).toBe('https://www.instagram.com/p/abc')
    expect(box.publishCalls()).toBe(1)
  })

  it('ENG-2231 — names an AI likeness of a real person on the preview, before anyone says yes', async () => {
    const box = harness()
    box.setPosts([makePost({ personLikeness: true })])
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain(POST_IT_PERSON_LIKENESS_LINE)
    const plain = harness()
    const plainPreview = await plain.call('post_it', { post_id: POST })
    expect(plainPreview.content[0]?.text).not.toContain(POST_IT_PERSON_LIKENESS_LINE)
    expect(plainPreview.content[0]?.text).not.toContain(POST_IT_PERSON_PORTRAIT_LINE)
  })

  it('ENG-2385 — names a portrait on an event slide on the preview, before anyone says yes', async () => {
    const box = harness()
    box.setPosts([makePost({ personPortrait: true })])
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain(POST_IT_PERSON_PORTRAIT_LINE)
  })

  it('ENG-2509 — says on the preview that words were measured hard to read, before anyone says yes', async () => {
    const box = harness()
    box.setPosts([makePost({ wordsHardToRead: true })])
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain(POST_IT_WORDS_HARD_TO_READ_LINE)
    const plain = harness()
    const plainPreview = await plain.call('post_it', { post_id: POST })
    expect(plainPreview.content[0]?.text).not.toContain(POST_IT_WORDS_HARD_TO_READ_LINE)
  })

  describe('ENG-2414 — an API key never posts a piece held for a person check', () => {
    const HELD: Array<[keyof ReadyPost, string]> = [
      ['personLikeness', 'This post shows an AI-made image of a real person. A person must check it and post it from A47. Nothing was posted.'],
      ['personPortrait', 'This post shows a portrait of a person, not a photo of the event. A person must check it and post it from A47. Nothing was posted.'],
      ['personShortName', "This post shows a photo found under a shorter form of the person's name. A person must check it and post it from A47. Nothing was posted."],
      ['personPagePortrait', "This post shows a portrait found by its page's caption, not confirmed from the photo itself. A person must check it and post it from A47. Nothing was posted."],
    ]

    it.each(HELD)('refuses the preview of a %s slide for an API key, with no approval to confirm', async (flag, words) => {
      const box = harness({ viaApiKey: true })
      box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/no' }))
      box.setPosts([makePost({ [flag]: true })])
      const preview = await box.call('post_it', { post_id: POST })
      expect(preview.content[0]?.text).toBe(words)
      expect(preview.structuredContent).toBeUndefined()
      expect(box.approvals.size).toBe(0)
      const confirmed = await box.call('post_it', { post_id: POST, confirm: true })
      expect(confirmed.content[0]?.text).toMatch(/^Failed: /)
      expect(box.publishCalls()).toBe(0)
      const list = await box.call('list_ready_posts')
      expect(list.content[0]?.text).toContain(words)
    })

    it('refuses an API-key confirm of a preview a person opened, before the claim', async () => {
      const box = harness()
      box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/no' }))
      box.setPosts([makePost({ personShortName: true })])
      const preview = await box.call('post_it', { post_id: POST })
      expect(preview.content[0]?.text).toContain('Reply yes to post this')
      box.setViaApiKey(true)
      const confirmed = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(preview) })
      expect(confirmed.content[0]?.text).toBe(`Failed: ${HELD[2]![1]}`)
      expect(box.publishCalls()).toBe(0)
      expect(box.approvals.get(approvalIdFrom(preview))?.consumedAt).toBeNull()
    })

    it('leaves a staff person signed in to the app unchanged, and tells the publisher who is posting', async () => {
      const seen: boolean[] = []
      const person = harness({ viaApiKey: false })
      person.setPublish(async (input) => { seen.push(input.machineActor); return { kind: 'live', url: 'https://www.instagram.com/p/yes' } })
      person.setPosts([makePost({ personLikeness: true })])
      const preview = await person.call('post_it', { post_id: POST })
      expect(preview.content[0]?.text).toContain(POST_IT_PERSON_LIKENESS_LINE)
      const confirmed = await person.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(preview) })
      expect(confirmed.content[0]?.text).toBe('https://www.instagram.com/p/yes')
      expect((await person.call('list_ready_posts')).content[0]?.text).not.toContain('A person must check it')

      const key = harness({ viaApiKey: true })
      key.setPublish(async (input) => { seen.push(input.machineActor); return { kind: 'live', url: 'https://www.instagram.com/p/plain' } })
      const plain = await key.call('post_it', { post_id: POST })
      const sent = await key.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(plain) })
      expect(sent.content[0]?.text).toBe('https://www.instagram.com/p/plain')
      expect(seen).toEqual([false, true])
    })

    it('reads the API key from the server sign-in record: only OAuth is a person', async () => {
      const handlers = new Map<string, (args: Record<string, unknown>, ctx: unknown) => Promise<PostItToolResult>>()
      const server = {
        registerTool(name: string, _config: unknown, handler: (args: Record<string, unknown>, ctx: unknown) => Promise<PostItToolResult>) {
          handlers.set(name, handler)
        },
        registerResource: () => undefined,
      } as unknown as PostItToolServer
      const box = harness()
      box.setPosts([makePost({ personPortrait: true })])
      registerPostItTools(server, { actorFromAuth: () => ({ publisherId: PUBLISHER, canSpend: false }) }, box.deps())
      const postIt = handlers.get('post_it')!
      const asKey = await postIt({ workspace_id: WORKSPACE, post_id: POST }, { http: { authInfo: { token: 't', clientId: PUBLISHER, scopes: [], extra: { publisherId: PUBLISHER, authMethod: 'api_key' } } } })
      expect(asKey.content[0]?.text).toBe(HELD[1]![1])
      const unknown = await postIt({ workspace_id: WORKSPACE, post_id: POST }, { http: { authInfo: { token: 't', clientId: PUBLISHER, scopes: [], extra: { publisherId: PUBLISHER } } } })
      expect(unknown.content[0]?.text).toBe(HELD[1]![1])
      const asPerson = await postIt({ workspace_id: WORKSPACE, post_id: POST }, { http: { authInfo: { token: 't', clientId: PUBLISHER, scopes: [], extra: { publisherId: PUBLISHER, authMethod: 'oauth' } } } })
      expect(asPerson.content[0]?.text).toContain(POST_IT_PERSON_PORTRAIT_LINE)
    })
  })

  it('does not post without an approval id', async () => {
    const box = harness()
    const result = await box.call('post_it', { post_id: POST, confirm: true })
    expect(result.content[0]?.text).toBe('Failed: Ask for a preview first. Nothing was posted.')
    expect(box.publishCalls()).toBe(0)
  })

  it('lets a text host confirm a preview under 10 minutes old, and stops an older one', async () => {
    const fresh = harness()
    fresh.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/yes' }))
    await fresh.call('post_it', { post_id: POST })
    fresh.setNow(new Date(NOW.getTime() + 9 * 60 * 1000))
    const confirmed = await fresh.call('post_it', { post_id: POST, confirm: true })
    expect(confirmed.content[0]?.text).toBe('https://www.instagram.com/p/yes')
    expect(fresh.publishCalls()).toBe(1)

    const older = harness()
    older.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/yes' }))
    const preview = await older.call('post_it', { post_id: POST })
    older.setNow(new Date(NOW.getTime() + 10 * 60 * 1000))
    const late = await older.call('post_it', { post_id: POST, confirm: true })
    expect(late.content[0]?.text).toBe(`Failed: ${TEXT_PREVIEW_TOO_OLD}`)
    expect(older.publishCalls()).toBe(0)
    const widget = await older.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview),
    })
    expect(widget.content[0]?.text).toBe('https://www.instagram.com/p/yes')
    expect(older.publishCalls()).toBe(1)
    expect(textHostPreviewFailure(POST_IT_TEXT_CONFIRM_MAX_AGE_MS - 1)).toBeNull()
    expect(textHostPreviewFailure(POST_IT_TEXT_CONFIRM_MAX_AGE_MS)).toBe(TEXT_PREVIEW_TOO_OLD)
    expect(TEXT_PREVIEW_TOO_OLD).not.toContain('more than')
  })

  it('confirms the latest preview from the post id when the text has no approval id', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/yes' }))
    const first = await box.call('post_it', { post_id: POST })
    const second = await box.call('post_it', { post_id: POST })
    const confirmed = await box.call('post_it', { post_id: POST, confirm: true })
    expect(confirmed.content[0]?.text).toBe('https://www.instagram.com/p/yes')
    expect(confirmed.content[0]?.text).not.toMatch(UUID_IN_TEXT)
    expect(box.publishCalls()).toBe(1)
    const again = await box.call('post_it', { post_id: POST, confirm: true })
    expect(again.content[0]?.text).toBe('https://www.instagram.com/p/yes')
    expect(box.publishCalls()).toBe(1)
    const stale = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(first) })
    expect(stale.content[0]?.text).toBe(POST_IT_REPLACED)
    expect(approvalIdFrom(second)).not.toBe(approvalIdFrom(first))

    const changed = harness()
    const preview = await changed.call('post_it', { post_id: POST })
    changed.setPosts([makePost({ caption: 'A different cup.' })])
    const moved = await changed.call('post_it', { post_id: POST, confirm: true })
    expect(moved.content[0]?.text).toBe('Failed: Ask for a preview first. Nothing was posted.')
    expect(changed.publishCalls()).toBe(0)
    const widget = await changed.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview),
    })
    expect(widget.content[0]?.text).toContain('changed since the preview')
  })

  it('rejects a changed post, a changed account, an expiry, and another person', async () => {
    const box = harness()
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview)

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
    const approvalId = approvalIdFrom(preview)
    const first = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    const second = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(first.content[0]?.text).toBe(POST_IT_NOT_CONFIRMED)
    expect(second.content[0]?.text).toBe(POST_IT_NOT_CONFIRMED)
    expect(box.publishCalls()).toBe(1)
    expect(first.content[0]?.text).not.toMatch(/uploading/i)
  })

  it('ENG-2317: says Sent, not "not confirmed", when the posting service took it, and shows the real count for today', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'not_confirmed', sent: true }))
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview)
    const first = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(first.content[0]?.text).toBe(POST_IT_SENT)
    expect(POST_IT_SENT).toContain('do not post again')
    expect(JSON.stringify(first.structuredContent)).toContain('"postedToday":1')
    const status = await box.call('get_post_status', { approval_id: approvalId })
    expect(status.content[0]?.text).toBe(POST_IT_SENT)
    expect(JSON.stringify(status.structuredContent)).toContain('"postedToday":1')
    expect(JSON.stringify(status.structuredContent)).not.toContain('"dailyCap":0')
    const second = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(second.content[0]?.text).toBe(POST_IT_SENT)
    expect(box.publishCalls()).toBe(1)
  })

  it('stores a thrown publish as not confirmed and does not retry it', async () => {
    const box = harness()
    box.setPublish(async () => { throw new Error('socket reset while uploading') })
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview)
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
      approval_id: approvalIdFrom(preview),
    })
    expect(capped.content[0]?.text).toContain('The cap is 3.')
    expect(box.publishCalls()).toBe(0)

    const later = harness()
    later.setStats({ count: 1, lastAt: '2026-11-18T11:00:00.000Z' })
    const again = await later.call('post_it', { post_id: POST })
    const gap = await later.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(again),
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
        approval_id: approvalIdFrom(first),
      }),
      box.call('post_it', {
        post_id: POST_B,
        confirm: true,
        approval_id: approvalIdFrom(second),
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
        approval_id: approvalIdFrom(leftPreview),
      }),
      spaced.call('post_it', {
        post_id: POST_B,
        confirm: true,
        approval_id: approvalIdFrom(rightPreview),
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
    expect(sql).toContain('The lock is per workspace and Instagram account')
    const voidSql = readFileSync(new URL('../../../../supabase/migrations/20261118_02_post_it_approval_void.sql', import.meta.url), 'utf8')
    expect(voidSql).toContain("'voided'")
    expect(voidSql).toContain("IF v_row.attempt_status = 'voided' THEN")
    expect(voidSql).toContain('CREATE OR REPLACE FUNCTION public.create_post_it_approval')
    expect(voidSql).toContain('INSERT INTO public.post_it_approvals')
    expect(voidSql).toContain("SET attempt_status = 'voided'")
    const createSql = voidSql.slice(
      voidSql.indexOf('CREATE OR REPLACE FUNCTION public.create_post_it_approval'),
      voidSql.indexOf('REVOKE ALL ON FUNCTION public.create_post_it_approval'),
    )
    const claimSql = voidSql.slice(
      voidSql.indexOf('CREATE OR REPLACE FUNCTION public.claim_post_it_approval'),
      voidSql.indexOf('REVOKE ALL ON FUNCTION public.claim_post_it_approval'),
    )
    expect(createSql.indexOf('pg_advisory_xact_lock')).toBeGreaterThan(-1)
    expect(createSql.indexOf('pg_advisory_xact_lock')).toBeLessThan(createSql.indexOf('INSERT INTO public.post_it_approvals'))
    expect(createSql).toContain("hashtextextended('post_it:' || p_workspace_id::text || ':' || p_account_id, 0)")
    expect(claimSql).toContain("hashtextextended('post_it:' || p_workspace_id::text || ':' || p_account_id, 0)")
    expect(createSql).toContain('p_expires_at, clock_timestamp()')
    expect(createSql.indexOf('p_expires_at, clock_timestamp()')).toBeLessThan(createSql.indexOf("SET attempt_status = 'voided'"))
    expect(createSql).toContain('created_at < v_row.created_at')
    expect(createSql).toContain('created_at = v_row.created_at AND id < v_row.id')
    const ageSql = readFileSync(new URL('../../../../supabase/migrations/20261118_03_post_it_text_preview_age.sql', import.meta.url), 'utf8')
    expect(ageSql).toContain('clock_timestamp() - created_at')
    expect(ageSql).not.toContain('p_now')
    expect(ageSql).toContain('post_it_text_preview_age_ms')
    expect(createSql).toContain('id <> v_row.id')
    expect(claimSql.indexOf('pg_advisory_xact_lock')).toBeLessThan(claimSql.indexOf("v_row.attempt_status = 'voided'"))
    expect(olderPreviewIsVoided(
      { id: 'a', createdAt: '2026-11-18T12:00:00.000Z' },
      { id: 'b', createdAt: '2026-11-18T12:00:01.000Z' },
    )).toBe(true)
    expect(olderPreviewIsVoided(
      { id: 'b', createdAt: '2026-11-18T12:00:01.000Z' },
      { id: 'a', createdAt: '2026-11-18T12:00:00.000Z' },
    )).toBe(false)
    expect(olderPreviewIsVoided(
      { id: 'a', createdAt: '2026-11-18T12:00:00.000Z' },
      { id: 'b', createdAt: '2026-11-18T12:00:00.000Z' },
    )).toBe(true)
    expect(olderPreviewIsVoided(
      { id: 'b', createdAt: '2026-11-18T12:00:00.000Z' },
      { id: 'a', createdAt: '2026-11-18T12:00:00.000Z' },
    )).toBe(false)
    expect(olderPreviewIsVoided(
      { id: 'b', createdAt: '2026-11-18T12:00:01.000Z' },
      { id: 'b', createdAt: '2026-11-18T12:00:01.000Z' },
    )).toBe(false)
    expect(voidSql).toContain('REVOKE ALL ON FUNCTION public.create_post_it_approval(uuid, uuid, text, uuid, text, text, text, timestamptz, text) FROM PUBLIC, anon, authenticated;')
    expect(voidSql).toContain('GRANT EXECUTE ON FUNCTION public.create_post_it_approval(uuid, uuid, text, uuid, text, text, text, timestamptz, text) TO service_role;')
    const db = readFileSync(new URL('../post-it-db.ts', import.meta.url), 'utf8')
    expect(db).toContain("rpc('create_post_it_approval'")
    expect(db).not.toContain("attempt_status: 'voided'")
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

  it('refuses an empty caption or dead media before any approval, and any platform other than Instagram', async () => {
    const empty = harness()
    empty.setPosts([makePost({ caption: '  ' })])
    const preview = await empty.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toBe(POST_IT_CAPTION_NEEDED)
    expect(preview.content[0]?.text).not.toContain('Reply yes')
    expect(preview.structuredContent?.approvalId).toBeUndefined()
    expect(empty.approvals.size).toBe(0)
    expect(empty.publishCalls()).toBe(0)

    const dead = harness()
    dead.setPrepare(async () => ({ ok: false, message: POST_IT_MEDIA_GONE }))
    const gone = await dead.call('post_it', { post_id: POST })
    expect(gone.content[0]?.text).toBe(POST_IT_MEDIA_GONE)
    expect(gone.content[0]?.text).not.toContain('Reply yes')
    expect(gone.structuredContent).toBeUndefined()
    expect(dead.approvals.size).toBe(0)
    const confirmGone = await dead.call('post_it', { post_id: POST, confirm: true, approval_id: POST })
    expect(confirmGone.content[0]?.text).toContain('That preview was not found.')
    expect(dead.publishCalls()).toBe(0)

    const bare = harness()
    bare.setPrepare(async () => ({ ok: false, message: POST_IT_MEDIA_GONE }))
    const shown = await bare.call('post_it', { post_id: POST })
    expect(shown.content[0]?.text).toBe(POST_IT_MEDIA_GONE)

    const other = harness()
    const tiktok = await other.call('post_it', { post_id: POST, platform: 'tiktok', confirm: true })
    expect(tiktok.content[0]?.text).toBe(POST_IT_INSTAGRAM_ONLY)
    expect(other.publishCalls()).toBe(0)
  })

  it('rechecks media at confirm time and does not publish a dead file', async () => {
    const box = harness()
    const preview = await box.call('post_it', { post_id: POST })
    box.setPrepare(async () => ({ ok: false, message: POST_IT_MEDIA_GONE }))
    const confirmed = await box.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview),
    })
    expect(confirmed.content[0]?.text).toContain("media is gone")
    expect(box.publishCalls()).toBe(0)
  })

  it('voids an older preview for the same post', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/fresh' }))
    const first = await box.call('post_it', { post_id: POST })
    const firstId = approvalIdFrom(first)
    const second = await box.call('post_it', { post_id: POST })
    const secondId = approvalIdFrom(second)
    expect(secondId).not.toBe(firstId)
    const status = await box.call('get_post_status', { approval_id: firstId })
    expect(status.content[0]?.text).toBe(POST_IT_REPLACED)
    expect(status.content[0]?.text).not.toMatch(UUID_IN_TEXT)
    const stale = await box.call('post_it', { post_id: POST, confirm: true, approval_id: firstId })
    expect(stale.content[0]?.text).toBe(POST_IT_REPLACED)
    expect(box.publishCalls()).toBe(0)
    const fresh = await box.call('post_it', { post_id: POST, confirm: true, approval_id: secondId })
    expect(fresh.content[0]?.text).toBe('https://www.instagram.com/p/fresh')
    expect(box.publishCalls()).toBe(1)
  })

  it('says how many pending reviews are hidden and why', async () => {
    const box = harness()
    box.setQueueLine(readyQueueSummary({
      shown: 7,
      pendingReview: 282,
      automationPending: 5,
      skipped: 0,
      busy: 0,
      qualifying: 7,
    }))
    const listed = await box.call('list_ready_posts')
    expect(listed.content[0]?.text.startsWith('showing 7 of 7, 277 hidden because they are not automation drafts or completed ads.')).toBe(true)
    const capped = readyQueueSummary({
      shown: 20,
      pendingReview: 280,
      automationPending: 40,
      skipped: 1,
      busy: 2,
      qualifying: 30,
    })
    expect(capped).toBe('showing 20 of 33, 10 hidden because this list shows the newest 20, 1 hidden because they were skipped, 2 hidden because they are already queued or posted, 240 hidden because they are not automation drafts or completed ads.')
  })

  it('tells staff how to pick a workspace and leaves the customer sentence alone', async () => {
    // A stand-in client: with the workspace left out, the lookup opens one before it asks pickWorkspace.
    const service = {} as NonNullable<PostItDeps['serviceClient']>
    const box = harness({
      pickWorkspace: async () => ({ ok: false, message: NO_WORKSPACE_YET, isError: false }),
      serviceClient: service,
    })
    const staff = await box.call('list_ready_posts', { workspace_id: undefined })
    expect(staff.content[0]?.text).toBe(STAFF_NO_WORKSPACE)
    const customer = harness({
      role: 'b2c',
      pickWorkspace: async () => ({ ok: false, message: NO_WORKSPACE_YET, isError: false }),
      serviceClient: service,
    })
    const b2c = await customer.call('list_ready_posts', { workspace_id: undefined })
    expect(b2c.content[0]?.text).toBe(mcpToolRoleRefusal('list_ready_posts'))
    expect(NO_WORKSPACE_YET).toBe('This account is not on a workspace yet.')
  })

  it('strips the vendor waiting word from a failure', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'failed', reason: 'Still uploading to Instagram' }))
    const preview = await box.call('post_it', { post_id: POST })
    const result = await box.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview),
    })
    expect(result.content[0]?.text).toBe('Failed: Still waiting to Instagram')
    expect(result.content[0]?.text).not.toMatch(/uploading/i)
    const again = await box.call('post_it', {
      post_id: POST,
      confirm: true,
      approval_id: approvalIdFrom(preview),
    })
    expect(again.content[0]?.text).toBe('Failed: Still waiting to Instagram')
    expect(box.publishCalls()).toBe(1)
  })

  it('keeps the same preview when the media check fails before anything is posted', async () => {
    const box = harness()
    const sentence = "Instagram couldn't load the slides. Nothing was posted."
    box.setPublish(async () => ({ kind: 'failed', reason: sentence, releasesPreview: true }))
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview)
    const failed = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(failed.content[0]?.text).toBe(`Failed: ${sentence}`)
    expect(box.publishCalls()).toBe(1)
    box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/retry' }))
    const again = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(again.content[0]?.text).toBe('https://www.instagram.com/p/retry')
    expect(box.publishCalls()).toBe(2)
  })

  it('reports status without posting again and skip needs a reason', async () => {
    const box = harness()
    box.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/live1' }))
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview)
    const waiting = await box.call('get_post_status', { approval_id: approvalId })
    expect(waiting.content[0]?.text).toBe('Nothing has been posted yet.')
    expect(box.publishCalls()).toBe(0)
    await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    const status = await box.call('get_post_status', { approval_id: approvalId })
    expect(status.content[0]?.text).toBe('https://www.instagram.com/p/live1')
    expect(status.structuredContent).toMatchObject({
      brandName: 'North Tea',
      caption: 'A quiet cup.',
      postedToday: 1,
      dailyCap: 3,
    })
    expect(box.publishCalls()).toBe(1)

    const skipEmpty = await box.call('skip_post', { post_id: POST })
    expect(skipEmpty.content[0]?.text).toContain('A reason is required')
    const listed = await box.call('list_ready_posts')
    expect(listed.content[0]?.text).toContain(POST)
    const skipped = await box.call('skip_post', { post_id: POST, reason: 'Wrong product' })
    expect(skipped.content[0]?.text).toBe('Skipped. It is off the queue. Reason: Wrong product')
    const after = await box.call('list_ready_posts')
    expect(after.content[0]?.text).toBe('No drafts are waiting. Nothing was posted.')
    const still = await box.call('get_post_status', { approval_id: approvalId })
    expect(still.content[0]?.text).toBe('https://www.instagram.com/p/live1')
    expect(still.structuredContent).toMatchObject({ brandName: 'North Tea', caption: 'A quiet cup.', dailyCap: 3 })
  })

  it('keeps a sent post from posting twice, then shows the link with the brand and the cap', async () => {
    const box = harness()
    box.setStats({ count: 1, lastAt: '2026-11-18T08:00:00.000Z' })
    box.setPublish(async () => settleVendorPost({ submitted: 'accepted', status: 'uploading', handedOver: true }))
    const preview = await box.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain('Today: 1 of 3')
    const approvalId = approvalIdFrom(preview)
    const confirmed = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(confirmed.content[0]?.text).toBe(POST_IT_SENT)
    expect(confirmed.structuredContent).toMatchObject({
      brandName: 'North Tea',
      caption: 'A quiet cup.',
      postedToday: 2,
      dailyCap: 3,
    })
    const again = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(again.content[0]?.text).toBe(POST_IT_SENT)
    expect(box.publishCalls()).toBe(1)
    const waiting = await box.call('get_post_status', { approval_id: approvalId })
    expect(waiting.structuredContent).toMatchObject({
      brandName: 'North Tea',
      caption: 'A quiet cup.',
      postedToday: 2,
      dailyCap: 3,
      resultText: POST_IT_SENT,
    })
    box.setVendor(settleVendorPost({
      submitted: 'accepted',
      status: 'completed',
      url: 'https://www.instagram.com/reel/live',
      handedOver: true,
    }))
    const live = await box.call('get_post_status', { approval_id: approvalId })
    expect(live.content[0]?.text).toBe('https://www.instagram.com/reel/live')
    expect(live.structuredContent).toMatchObject({
      brandName: 'North Tea',
      caption: 'A quiet cup.',
      postedToday: 2,
      dailyCap: 3,
    })
    const second = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(second.content[0]?.text).toBe('https://www.instagram.com/reel/live')
    expect(box.publishCalls()).toBe(1)
  })

  it('posts a reel, a single image, and a 4:5 carousel once each, with the cap and the gap still in force', async () => {
    const shapes: Array<{ label: string; post: ReadyPost; url: string }> = [
      {
        label: 'reel',
        post: makePost({
          id: POST,
          kind: 'ad_video',
          brandName: 'Slow Green',
          caption: 'One reel.',
          mediaKind: 'video',
          mediaUrls: ['https://cdn.example.com/reel.mp4'],
        }),
        url: 'https://www.instagram.com/reel/one',
      },
      {
        label: 'image',
        post: makePost({
          id: POST,
          kind: 'content_output',
          brandName: 'Low Light',
          caption: 'One image.',
          mediaKind: 'image',
          mediaUrls: ['https://cdn.example.com/frame.jpg'],
        }),
        url: 'https://www.instagram.com/p/two',
      },
      {
        label: 'carousel',
        post: makePost({
          id: POST,
          kind: 'content_output',
          brandName: 'Vale Loom',
          caption: 'Four slides.',
          mediaKind: 'image',
          mediaUrls: [1, 2, 3, 4].map((n) => `https://cdn.example.com/slide-${n}.jpg`),
          picturesAlreadyFeedFrame: true,
        }),
        url: 'https://www.instagram.com/p/four',
      },
    ]
    for (const shape of shapes) {
      const box = harness()
      box.setPosts([shape.post])
      box.setPublish(async () => ({ kind: 'live', url: shape.url }))
      const preview = await box.call('post_it', { post_id: shape.post.id })
      expect(preview.content[0]?.text).toContain(shape.post.brandName)
      expect(preview.content[0]?.text).toContain('Today: 0 of 3')
      if (shape.label === 'carousel') {
        expect(preview.content[0]?.text).toContain('Carousel, 4 slides')
        expect(preview.content[0]?.text).not.toContain('cropped to 4:5')
      }
      if (shape.label === 'reel') expect(preview.content[0]?.text).toContain('1 video')
      if (shape.label === 'image') {
        expect(preview.content[0]?.text).toContain('1 image')
        expect(preview.content[0]?.text).toContain('cropped to 4:5')
      }
      const approvalId = approvalIdFrom(preview)
      const confirmed = await box.call('post_it', { post_id: shape.post.id, confirm: true, approval_id: approvalId })
      expect(confirmed.content[0]?.text).toBe(shape.url)
      const status = await box.call('get_post_status', { approval_id: approvalId })
      expect(status.content[0]?.text).toBe(shape.url)
      expect(status.structuredContent).toMatchObject({
        brandName: shape.post.brandName,
        caption: shape.post.caption,
        postedToday: 1,
        dailyCap: 3,
      })
      const again = await box.call('post_it', { post_id: shape.post.id, confirm: true, approval_id: approvalId })
      expect(again.content[0]?.text).toBe(shape.url)
      expect(box.publishCalls()).toBe(1)

      const next = harness()
      next.setPosts([shape.post, makePost({ id: POST_B, caption: 'Too soon.' })])
      next.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/second' }))
      const first = await next.call('post_it', { post_id: shape.post.id })
      await next.call('post_it', { post_id: shape.post.id, confirm: true, approval_id: approvalIdFrom(first) })
      const secondPreview = await next.call('post_it', { post_id: POST_B })
      const gap = await next.call('post_it', { post_id: POST_B, confirm: true, approval_id: approvalIdFrom(secondPreview) })
      expect(gap.content[0]?.text).toContain('3 hours apart')
      expect(next.publishCalls()).toBe(1)
    }

    const capped = harness()
    capped.setStats({ count: 3, lastAt: '2026-11-18T08:00:00.000Z' })
    capped.setPublish(async () => ({ kind: 'live', url: 'https://www.instagram.com/p/over' }))
    const preview = await capped.call('post_it', { post_id: POST })
    const blocked = await capped.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(preview) })
    expect(blocked.content[0]?.text).toContain('The cap is 3.')
    expect(capped.publishCalls()).toBe(0)

    const missing = harness()
    const unknown = await missing.call('post_it', { post_id: POST, confirm: true, approval_id: POST })
    expect(unknown.content[0]?.text).toContain('That preview was not found.')
    const expiredBox = harness()
    const issued = await expiredBox.call('post_it', { post_id: POST })
    const row = expiredBox.approvals.get(approvalIdFrom(issued))
    if (!row) throw new Error('missing approval')
    row.expiresAt = '2020-01-01T00:00:00.000Z'
    const expired = await expiredBox.call('post_it', { post_id: POST, confirm: true, approval_id: row.id })
    expect(expired.content[0]?.text).toContain('This preview expired.')
    expect(expiredBox.publishCalls()).toBe(0)
  })

  it('lists channel health', async () => {
    const box = harness()
    box.channels.push({ platform: 'tiktok', handle: 'north', connected: false, accountId: null })
    const result = await box.call('list_channels')
    expect(result.content[0]?.text).toContain('instagram · @northtea · connected')
    expect(result.content[0]?.text).toContain('tiktok · @north · needs a reconnect')
  })
})

describe('ENG-2213 — a caption from the chat', () => {
  it('saves a caption on a post that has none, previews it, and posts exactly that caption', async () => {
    const box = harness()
    box.setPosts([makePost({ caption: '', kind: 'ad_video', mediaKind: 'video', mediaUrls: ['https://cdn.example.com/reel.mp4'] })])
    const refused = await box.call('post_it', { post_id: POST })
    expect(refused.content[0]?.text).toBe(POST_IT_CAPTION_NEEDED)
    expect(POST_IT_CAPTION_NEEDED).toContain('Pass caption to post_it')

    const preview = await box.call('post_it', { post_id: POST, caption: '  Slow mornings, one bowl at a time.  ' })
    const text = preview.content[0]?.text ?? ''
    expect(box.savedCaptions).toEqual([{ postId: POST, caption: 'Slow mornings, one bowl at a time.' }])
    expect(text).toContain('Slow mornings, one bowl at a time.')
    expect(text).toContain(POST_IT_AI_LABEL_LINE)
    expect(text).toContain(POST_IT_CAPTION_SAVED)
    expect(preview.structuredContent?.caption).toBe('Slow mornings, one bowl at a time.')

    let posted = ''
    box.setPublish(async (input) => {
      posted = input.post.caption
      return { kind: 'live', url: 'https://www.instagram.com/reel/abc' }
    })
    const confirm = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(preview) })
    expect(confirm.content[0]?.text).toContain('https://www.instagram.com/reel/abc')
    expect(posted).toBe('Slow mornings, one bowl at a time.')
    expect(box.publishCalls()).toBe(1)
  })

  it('saves nothing when the media is not ready', async () => {
    const box = harness()
    box.setPrepare(async () => ({ ok: false, message: POST_IT_MEDIA_GONE }))
    const result = await box.call('post_it', { post_id: POST, caption: 'New words.' })
    expect(result.content[0]?.text).toBe(POST_IT_MEDIA_GONE)
    expect(box.savedCaptions).toEqual([])
  })

  it('does not save the same caption again', async () => {
    const box = harness()
    await box.call('post_it', { post_id: POST, caption: 'A quiet cup.' })
    expect(box.savedCaptions).toEqual([])
    expect(box.approvals.size).toBe(1)
  })

  it('a caption changed after the preview makes the old preview fail', async () => {
    const box = harness()
    const first = await box.call('post_it', { post_id: POST })
    await box.call('post_it', { post_id: POST, caption: 'A louder cup.' })
    const stale = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(first) })
    expect(stale.content[0]?.text).not.toContain('instagram.com')
    expect(box.publishCalls()).toBe(0)
  })

  it("blocks a caption over Instagram's limits before saving it", async () => {
    const box = harness()
    const long = await box.call('post_it', { post_id: POST, caption: 'a'.repeat(2201) })
    expect(long.content[0]?.text).toContain("1 characters over Instagram's 2,200")
    const tags = Array.from({ length: 31 }, (_, index) => `#tag${index}`).join(' ')
    const many = await box.call('post_it', { post_id: POST, caption: `Tea. ${tags}` })
    expect(many.content[0]?.text).toContain('31 hashtags')
    expect(box.savedCaptions).toEqual([])
    expect(box.approvals.size).toBe(0)
  })

  it('ENG-2344: a caption with a blank still to fill in is refused before saving, previewing or posting', async () => {
    const box = harness()
    const given = await box.call('post_it', { post_id: POST, caption: 'This week’s stems: [stem names].' })
    expect(given.content[0]?.text).toContain('This caption still has a blank to fill in: "[stem names]".')
    expect(given.content[0]?.text).toContain('Nothing was posted.')
    expect(box.savedCaptions).toEqual([])
    expect(box.approvals.size).toBe(0)

    // Saved on the post already (production e9ec6d08): no preview, and an older preview cannot be confirmed.
    const saved = harness()
    saved.setPosts([makePost({ caption: 'This week’s stems: [stem names].' })])
    const preview = await saved.call('post_it', { post_id: POST })
    expect(preview.content[0]?.text).toContain('"[stem names]"')
    expect(saved.approvals.size).toBe(0)

    // Previewed before this check existed, for these exact words: the confirm is refused, nothing is sent.
    const old = harness()
    const clean = await old.call('post_it', { post_id: POST })
    const blank = makePost({ caption: 'This week’s stems: [stem names].' })
    old.setPosts([blank])
    old.approvals.get(approvalIdFrom(clean))!.contentVersion = blank.version
    const confirmed = await old.call('post_it', { post_id: POST, confirm: true, approval_id: approvalIdFrom(clean) })
    expect(confirmed.content[0]?.text).toContain('This caption still has a blank to fill in: "[stem names]".')
    expect(old.publishCalls()).toBe(0)
    expect(old.approvals.get(approvalIdFrom(clean))?.consumedAt).toBeNull()

    // Real brackets still preview.
    const fine = await box.call('post_it', { post_id: POST, caption: 'From [12:57]. [link in bio]' })
    expect(fine.structuredContent?.approvalId).toMatch(UUID_IN_TEXT)
  })

  it("warns, and does not block, when the caption breaks the brand's rules", async () => {
    const box = harness()
    box.setCaptionRules({ bans: ['emoji', 'hashtags'], wordsToAvoid: ['Complete meal', 'Health, nutrition or vet claims'] })
    const preview = await box.call('post_it', { post_id: POST, caption: 'A complete meal for your cat 🐱 #cats' })
    const text = preview.content[0]?.text ?? ''
    expect(text).toContain('Brand rules (a warning, not a block):')
    expect(text).toContain("This brand's lessons say no emoji in captions.")
    expect(text).toContain("This brand's lessons say no hashtags in captions.")
    expect(text).toContain('This brand avoids "Complete meal".')
    expect(text).toContain("Check it against this brand's words to avoid: Health, nutrition or vet claims.")
    expect(preview.structuredContent?.approvalId).toMatch(UUID_IN_TEXT)
  })

  it("says so when this kind of post can't keep a caption", async () => {
    const box = harness()
    box.setSaveCaptionResult('unsupported')
    const result = await box.call('post_it', { post_id: POST, caption: 'New words.' })
    expect(result.content[0]?.text).toBe(POST_IT_CAPTION_UNSUPPORTED)
    // ENG-2325: names the place, not only "Mission Control".
    expect(result.content[0]?.text).toContain('choose Publish on its card, then Instagram')
    expect(box.approvals.size).toBe(0)
  })

  it('ENG-2325: says so, and previews nothing, when the saved caption changed meanwhile', async () => {
    const box = harness()
    box.setSaveCaptionResult('changed')
    const result = await box.call('post_it', { post_id: POST, caption: 'New words.' })
    expect(result.content[0]?.text).toBe(POST_IT_CAPTION_CHANGED)
    expect(box.approvals.size).toBe(0)
  })

  it('ENG-2325: names the reason a caption was not saved, and previews nothing', async () => {
    const box = harness()
    box.setSaveCaptionResult({ notSaved: 'This post is rejected. Nothing was saved or posted.' })
    const result = await box.call('post_it', { post_id: POST, caption: 'New words.' })
    expect(result.content[0]?.text).toBe('This post is rejected. Nothing was saved or posted.')
    expect(box.approvals.size).toBe(0)
  })

  it('checks limits and rules as pure functions', () => {
    expect(instagramCaptionRefusal('fine')).toBeNull()
    expect(captionRuleWarnings('Hello!', { bans: ['exclamation_marks'], wordsToAvoid: [] })).toEqual([
      "This brand's lessons say no exclamation marks in captions.",
    ])
    expect(captionRuleWarnings('Hello.', NO_CAPTION_RULES)).toEqual([])
  })

  it('tells the chat how to add or write a caption', async () => {
    const tools = new Map<string, { inputSchema?: { shape?: Record<string, unknown> }; description?: string }>()
    const server = {
      registerTool: (name: string, config: { inputSchema?: { shape?: Record<string, unknown> }; description?: string }) => { tools.set(name, config) },
      registerResource: () => undefined,
    } as unknown as PostItToolServer
    registerPostItTools(server, { actorFromAuth: () => null })
    const postIt = tools.get('post_it')
    expect(postIt?.inputSchema?.shape).toHaveProperty('caption')
    expect(postIt?.description).toContain("read the brand's voice with my_brand")
    expect(postIt?.description).toContain('only after they say yes')
  })
})

describe('post_it wording and widget', () => {
  it('maps vendor rows to the three allowed lines', () => {
    expect(settleVendorPost({ submitted: 'unknown' })).toEqual({ kind: 'not_confirmed' })
    expect(settleVendorPost({ submitted: 'accepted', status: 'queued', handedOver: true })).toEqual({ kind: 'not_confirmed', sent: true })
    // A lost answer: the row waits with no id from the posting service, so nobody may say it was sent.
    expect(settleVendorPost({ submitted: 'accepted', status: 'uploading', handedOver: false })).toEqual({ kind: 'not_confirmed' })
    expect(postItOutcomeLine(settleVendorPost({ submitted: 'unknown' }))).toBe(POST_IT_NOT_CONFIRMED)
    expect(settleVendorPost({ submitted: 'accepted', status: 'uploading' }).kind).toBe('not_confirmed')
    expect(settleVendorPost({ submitted: 'accepted', status: 'queued' }).kind).toBe('not_confirmed')
    expect(postItOutcomeLine(settleVendorPost({ submitted: 'accepted', status: 'uploading', handedOver: true }))).toBe(POST_IT_SENT)
    expect(postItAttemptStatus(settleVendorPost({ submitted: 'accepted', status: 'uploading', handedOver: true }))).toBe('not_confirmed')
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

  it('keeps one copy of a repeated slide and flags a repaint name', () => {
    const origin = 'https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/run/v'
    const doubled = dedupeCarouselSlides([
      `${origin}/slide-4.png`,
      `${origin}/slide-4-repeat.png`,
      `${origin}/slide-5.png`,
    ])
    expect(doubled.urls.map((url) => url.split('/').pop())).toEqual(['slide-4-repeat.png', 'slide-5.png'])
    expect(doubled.notes[0]).toContain('listed twice')
    const repaint = dedupeCarouselSlides([`${origin}/slide-4-repeat.png`, `${origin}/slide-7-repeat.png`])
    expect(repaint.urls).toHaveLength(2)
    expect(repaint.notes[0]).toContain('sent once')
    const text = postItPreviewText({
      brandName: 'North Tea',
      handle: 'northtea',
      caption: 'A quiet cup.',
      mediaUrls: repaint.urls,
      mediaNotes: repaint.notes,
      mediaKind: 'image',
      aiScore: 70,
      postedToday: 0,
      dailyCap: 3,
    })
    expect(text).toContain('Carousel, 2 slides')
    expect(text).toContain('When this is posted, each picture is cropped to 4:5. This preview still shows the full picture.')
    expect(text).not.toContain('https://')
    expect(text).toContain('Reply yes to post this to @northtea')
    expect(text).not.toMatch(UUID_IN_TEXT)
  })

  it('treats an expired Seedance link as dead and does not download it', async () => {
    const stamped = Date.parse('2026-10-07T13:15:50.000Z')
    const url = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Date=20261007T131550Z&X-Tos-Expires=86400'
    expect(providerLinkExpired(url, stamped + 86400 * 1000)).toBe(true)
    expect(providerLinkExpired(url, stamped + 1000)).toBe(false)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    try {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 400 })
      expect(await probeMediaUrl('https://cdn.example.com/missing.png')).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'HEAD' })
      fetchMock.mockResolvedValueOnce({ ok: false, status: 405 })
      fetchMock.mockResolvedValueOnce({ ok: true, status: 206 })
      expect(await probeMediaUrl('https://cdn.example.com/range.png')).toBe(true)
      expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ Range: 'bytes=0-0' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('writes a short text fallback', () => {
    const text = postItPreviewText({
      brandName: 'North Tea',
      handle: 'northtea',
      caption: 'A quiet cup.',
      mediaUrls: ['https://cdn.example.com/cup.jpg'],
      mediaKind: 'image',
      aiScore: null,
      postedToday: 1,
      dailyCap: 3,
    })
    expect(text).toContain('1 image')
    expect(text).toContain('When this is posted, each picture is cropped to 4:5. This preview still shows the full picture.')
    expect(text).not.toContain('https://cdn.example.com/cup.jpg')
    expect(text).toContain(POST_IT_SCORE_UNCHECKED)
    expect(text).toContain('Reply yes to post this to @northtea')
    expect(text).not.toMatch(UUID_IN_TEXT)
    expect(text.split('\n').length).toBeLessThan(12)
    const video = postItPreviewText({
      brandName: 'North Tea',
      handle: 'northtea',
      caption: 'A quiet cup.',
      mediaUrls: ['https://cdn.example.com/clip.mp4'],
      mediaKind: 'video',
      aiScore: null,
      postedToday: 1,
      dailyCap: 3,
    })
    expect(video).toContain('1 video')
    expect(video).not.toContain('cropped to 4:5')
    const ready = postItPreviewText({
      brandName: 'North Tea',
      handle: 'northtea',
      caption: 'A quiet cup.',
      mediaUrls: ['https://cdn.example.com/cup.jpg'],
      mediaKind: 'image',
      picturesAlreadyFeedFrame: true,
      aiScore: null,
      postedToday: 1,
      dailyCap: 3,
    })
    expect(ready).not.toContain('cropped to 4:5')
    expect(ready.split('\n').length).toBeLessThan(12)
  })

  it('registers the MCP Apps resource and the ChatGPT aliases', async () => {
    const tools = new Map<string, { description?: string; _meta?: Record<string, unknown> }>()
    const resources: Array<{ uri: string; read: () => Promise<{ contents: Array<{ uri: string; mimeType: string; text: string; _meta?: Record<string, unknown> }> }> }> = []
    const server = {
      registerTool(name: string, config: { description?: string; _meta?: Record<string, unknown> }) {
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
    expect(tools.get('post_it')?.description?.startsWith('Preview only. Nothing is posted until a separate confirm.')).toBe(true)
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

describe('preparePostMedia while pictures are unfinished', () => {
  function tables(rows: Record<string, Array<Record<string, unknown>>>) {
    return {
      from(table: string) {
        const filters: Record<string, unknown> = {}
        const matched = () => (rows[table] ?? []).filter((row) =>
          Object.entries(filters).every(([key, value]) => row[key] === value))
        const builder = {
          select() { return builder },
          eq(key: string, value: unknown) {
            filters[key] = value
            return builder
          },
          maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
          then(onFulfilled: (value: { data: unknown; error: null }) => unknown) {
            return Promise.resolve({ data: matched(), error: null }).then(onFulfilled)
          },
        }
        return builder
      },
    }
  }

  const post = makePost({
    id: POST,
    kind: 'content_output',
    mediaUrls: [],
  })

  it('refuses a carousel that is still rendering and does not issue a file', async () => {
    const service = tables({
      content_outputs: [{
        id: POST,
        video_status: null,
        created_at: '2026-11-18T07:27:35.000Z',
        run_id: '55555555-5555-4555-8555-555555555555',
        generated_image_urls: [],
        carousel_structure: { total_slides: 2 },
      }],
      content_render_variants: [{
        content_output_id: POST,
        status: 'rendering',
        image_urls: [],
        is_selected: false,
        paint_progress: { done: 0, total: 2 },
      }],
      runs: [{ id: '55555555-5555-4555-8555-555555555555', status: 'rendering' }],
    })
    const result = await preparePostMedia(service as never, post, Date.now())
    expect(result).toEqual({ ok: false, message: POST_IT_MEDIA_MAKING })
  })

  const slides = [
    'https://cdn.example.com/slide-1.png',
    'https://cdn.example.com/slide-2.png',
  ]
  const runId = '55555555-5555-4555-8555-555555555555'

  function deck(variants: Array<Record<string, unknown>>, videoStatus: string | null) {
    return tables({
      content_outputs: [{
        id: POST,
        video_status: videoStatus,
        created_at: '2026-11-18T07:27:35.000Z',
        run_id: runId,
        generated_image_urls: slides,
        carousel_structure: { total_slides: 2 },
      }],
      content_render_variants: variants,
      runs: [{ id: runId, status: 'completed' }],
    })
  }

  it('blocks a visible 2 of 2 deck while a sibling render is still running', async () => {
    const facts = [
      { status: 'pass', imageCount: 2, isSelected: true, paintedCount: 2 },
      { status: 'rendering', imageCount: 0, isSelected: false, paintedCount: 0 },
    ]
    expect(deriveFeedRenderState(facts, 2, { inFlight: false, rowAgeMs: 60_000 }, 2).state).toBe('ready')
    const service = deck([
      {
        content_output_id: POST,
        status: 'pass',
        image_urls: slides,
        is_selected: true,
        paint_progress: { done: 2, total: 2 },
      },
      {
        content_output_id: POST,
        status: 'rendering',
        image_urls: [],
        is_selected: false,
        paint_progress: { done: 0, total: 2 },
      },
    ], null)
    const result = await preparePostMedia(service as never, makePost({ mediaUrls: slides }), Date.now())
    expect(result).toEqual({ ok: false, message: POST_IT_MEDIA_MAKING })
  })

  it('blocks a live hero while the video is still processing', async () => {
    const hero = ['https://cdn.example.com/hero.jpg']
    const service = tables({
      content_outputs: [{
        id: POST,
        video_status: 'processing',
        created_at: '2026-11-18T07:27:35.000Z',
        run_id: runId,
        generated_image_urls: hero,
        carousel_structure: null,
      }],
      content_render_variants: [{
        content_output_id: POST,
        status: 'pass',
        image_urls: hero,
        is_selected: true,
        paint_progress: { done: 1, total: 1 },
      }],
      runs: [{ id: runId, status: 'completed' }],
    })
    expect(deriveFeedRenderState(
      [{ status: 'pass', imageCount: 1, isSelected: true, paintedCount: 1 }],
      null,
      { inFlight: false, rowAgeMs: 60_000 },
      1,
    ).state).toBe('ready')
    const result = await preparePostMedia(
      service as never,
      makePost({ mediaUrls: hero, mediaKind: 'image' }),
      Date.now(),
    )
    expect(result).toEqual({ ok: false, message: POST_IT_MEDIA_MAKING })
  })

  it('does not confirm an approval from before the render, and re-checks at confirm', async () => {
    const finishedKey = postItRenderKey([{ id: 'variant-a', status: 'pass' }])
    const renderingKey = postItRenderKey([
      { id: 'variant-a', status: 'pass' },
      { id: 'variant-b', status: 'rendering' },
    ])
    expect(finishedKey).not.toBe(renderingKey)
    const box = harness()
    box.setPosts([makePost({ mediaUrls: slides, renderKey: finishedKey })])
    const preview = await box.call('post_it', { post_id: POST })
    const approvalId = approvalIdFrom(preview)
    box.setPosts([makePost({ mediaUrls: slides, renderKey: renderingKey })])
    const changed = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(changed.content[0]?.text).toContain('This post changed since the preview.')
    expect(box.publishCalls()).toBe(0)

    const service = deck([
      {
        content_output_id: POST,
        status: 'pass',
        image_urls: slides,
        is_selected: true,
        paint_progress: { done: 2, total: 2 },
      },
      {
        content_output_id: POST,
        status: 'rendering',
        image_urls: [],
        is_selected: false,
        paint_progress: { done: 0, total: 2 },
      },
    ], null)
    box.setPosts([makePost({ mediaUrls: slides, renderKey: finishedKey })])
    box.setPrepare(async (post) => preparePostMedia(service as never, post, Date.now()))
    const blocked = await box.call('post_it', { post_id: POST, confirm: true, approval_id: approvalId })
    expect(blocked.content[0]?.text).toBe(`Failed: ${POST_IT_MEDIA_MAKING}`)
    expect(box.publishCalls()).toBe(0)
  })
})
