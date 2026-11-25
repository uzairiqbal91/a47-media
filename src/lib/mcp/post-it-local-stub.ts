/**
 * Localhost-only stand-in for post_it.
 * The Instagram publisher is never called. No usage is spent. No approval row is written.
 * Off unless POST_IT_LOCAL_STUB=1, and still off in production and on Vercel.
 */

import { randomUUID } from 'node:crypto'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { MEDIA_READ_SCOPE } from '@/lib/api/v1/api-key-auth'
import { MCP_POST_IT_TOOL_NAMES, mcpToolCalls } from '@/lib/mcp/tool-access'
import {
  POST_IT_NOT_CONFIRMED,
  POST_IT_REPLACED,
  postItAttemptStatus,
  postItContentVersion,
  zonedDayStartIso,
  type PostItSettle,
} from '@/lib/mcp/post-it-policy'
import type {
  ApprovalRecord,
  ClaimResult,
  PostItDeps,
  ReadyPost,
} from '@/lib/mcp/post-it'

export const POST_IT_LOCAL_STUB_TOKEN = 'post-it-local-stub'
export const POST_IT_LOCAL_PUBLISHER_ID = '11111111-1111-4111-8111-111111111111'
export const POST_IT_LOCAL_WORKSPACE_ID = '22222222-2222-4222-8222-222222222222'
export const POST_IT_LOCAL_REEL_ID = '33333333-3333-4333-8333-333333333333'
export const POST_IT_LOCAL_SECOND_ID = '66666666-6666-4666-8666-666666666666'
export const POST_IT_LOCAL_STUB_URL = 'https://www.instagram.com/p/local-stub'

const LOCAL_NOW = new Date('2026-11-25T12:00:00.000Z')
const POST_IT_NAMES = new Set<string>(MCP_POST_IT_TOOL_NAMES)

let deps: PostItDeps | null = null
let publishCalls = 0

/** True only for a local dev process that asked for the stub. Never on Vercel, never in production. */
export function postItLocalStubEnabled(): boolean {
  if (process.env.POST_IT_LOCAL_STUB !== '1') return false
  if (process.env.NODE_ENV === 'production') return false
  if (process.env.VERCEL === '1') return false
  if (process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview') return false
  return true
}

export function postItLocalStubPublishCount(): number {
  return publishCalls
}

/** Drops the seeded posts so a fresh page load can run the flow again. */
export function resetPostItLocalStub(): void {
  if (!postItLocalStubEnabled()) return
  deps = null
  publishCalls = 0
}

/**
 * Staff auth for the seeded posts. Only a localhost post_it call, and only while the stub is on.
 * Other tools keep the normal key check, so this token cannot spend usage.
 */
export async function postItLocalStubAuth(req: Request, token: string | undefined): Promise<AuthInfo | null> {
  if (!postItLocalStubEnabled()) return null
  if (token !== POST_IT_LOCAL_STUB_TOKEN) return null
  const host = (req.headers.get('host') ?? '').split(',')[0]?.trim().split(':')[0] ?? ''
  if (host !== 'localhost' && host !== '127.0.0.1') return null
  let body: unknown
  try {
    body = await req.clone().json()
  } catch {
    return null
  }
  const calls = mcpToolCalls(body)
  if (calls.length === 0 || calls.some((call) => !POST_IT_NAMES.has(call.name))) return null
  return {
    token,
    scopes: [MEDIA_READ_SCOPE],
    clientId: POST_IT_LOCAL_PUBLISHER_ID,
    extra: { publisherId: POST_IT_LOCAL_PUBLISHER_ID, authMethod: 'api_key' },
  }
}

export function createPostItLocalStubDeps(): PostItDeps {
  if (!postItLocalStubEnabled()) throw new Error('post_it local stub is off')
  if (!deps) deps = buildDeps()
  return deps
}

function seededPost(partial: Pick<ReadyPost, 'id' | 'kind' | 'brandName' | 'caption' | 'mediaUrls' | 'mediaKind'>): ReadyPost {
  const post: ReadyPost = {
    ...partial,
    aiScore: 82,
    createdAt: '2026-11-25T08:00:00.000Z',
    version: '',
  }
  post.version = postItContentVersion({
    kind: post.kind,
    id: post.id,
    caption: post.caption,
    mediaUrls: post.mediaUrls,
  })
  return post
}

function buildDeps(): PostItDeps {
  const posts = [
    seededPost({
      id: POST_IT_LOCAL_REEL_ID,
      kind: 'ad_video',
      brandName: 'Slow Green',
      caption: 'One reel.',
      mediaKind: 'video',
      mediaUrls: ['https://example.com/local-stub/reel.mp4'],
    }),
    seededPost({
      id: POST_IT_LOCAL_SECOND_ID,
      kind: 'content_output',
      brandName: 'Slow Green',
      caption: 'Too soon.',
      mediaKind: 'image',
      mediaUrls: ['https://example.com/local-stub/frame.jpg'],
    }),
  ]
  const approvals = new Map<string, ApprovalRecord>()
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

  return {
    toolActor: { role: 'staff' },
    now: () => new Date(LOCAL_NOW),
    prepareMedia: async (post) => ({
      ok: true,
      displayUrls: post.mediaUrls,
      canonicalUrls: post.mediaUrls,
      notes: [],
    }),
    publisher: {
      publish: async () => {
        publishCalls += 1
        console.log(`[post-it-local-stub] instagram not called; stub publish ${publishCalls}`)
        const settled: PostItSettle = { kind: 'live', url: POST_IT_LOCAL_STUB_URL }
        return settled
      },
    },
    store: {
      async channels() {
        return [{ platform: 'instagram', handle: 'slowgreen', connected: true, accountId: 'local-acct' }]
      },
      async readyPosts() {
        return { posts: posts.map((post) => ({ ...post })), line: `${posts.length} drafts are waiting.` }
      },
      async loadPost(_workspaceId, postId) {
        const post = posts.find((row) => row.id === postId)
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
        return { accountId: 'local-acct', handle: 'slowgreen' }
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
          createdAt: LOCAL_NOW.toISOString(),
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
        return LOCAL_NOW.getTime() - Date.parse(row.createdAt)
      },
      async latestUnvoidedApproval(input) {
        const last = [...approvals.values()].filter((row) =>
          row.publisherId === input.publisherId
          && row.workspaceId === input.workspaceId
          && row.targetKind === input.targetKind
          && row.targetId === input.targetId
          && row.contentVersion === input.contentVersion
          && row.accountId === input.accountId
          && row.attemptStatus !== 'voided').at(-1)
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
        const last = [...approvals.values()].filter((row) =>
          row.workspaceId === workspaceId && row.targetId === postId && row.publisherId === publisherId).at(-1)
        return last ? { ...last } : null
      },
      async refresh(record) {
        const row = approvals.get(record.id) ?? record
        return { ...row }
      },
      async skip() {
        return undefined
      },
    },
  }
}
