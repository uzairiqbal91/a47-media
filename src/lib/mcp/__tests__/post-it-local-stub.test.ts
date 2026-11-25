/**
 * @vitest-environment node
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/mcp/post-it-local-proof/route'
import { runPostItTool } from '@/lib/mcp/post-it'
import {
  POST_IT_LOCAL_PUBLISHER_ID,
  POST_IT_LOCAL_REEL_ID,
  POST_IT_LOCAL_SECOND_ID,
  POST_IT_LOCAL_STUB_TOKEN,
  POST_IT_LOCAL_STUB_URL,
  POST_IT_LOCAL_WORKSPACE_ID,
  createPostItLocalStubDeps,
  postItLocalStubAuth,
  postItLocalStubEnabled,
  postItLocalStubPublishCount,
  resetPostItLocalStub,
} from '@/lib/mcp/post-it-local-stub'

const ENV_KEYS = ['POST_IT_LOCAL_STUB', 'VERCEL', 'VERCEL_ENV'] as const

function remember() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
}

function restore(saved: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
}

function enableLocal() {
  process.env.POST_IT_LOCAL_STUB = '1'
  vi.stubEnv('NODE_ENV', 'development')
  delete process.env.VERCEL
  delete process.env.VERCEL_ENV
}

function call(name: string, host = 'localhost:3000') {
  return new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { host, 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: {} },
    }),
  })
}

afterEach(() => {
  resetPostItLocalStub()
  vi.unstubAllEnvs()
})

describe('post_it local stub gate', () => {
  it('stays off in production, on Vercel, and when the flag is unset', async () => {
    const saved = remember()
    try {
      enableLocal()
      expect(postItLocalStubEnabled()).toBe(true)

      vi.stubEnv('NODE_ENV', 'production')
      expect(postItLocalStubEnabled()).toBe(false)
      expect(await postItLocalStubAuth(call('post_it'), POST_IT_LOCAL_STUB_TOKEN)).toBeNull()

      enableLocal()
      process.env.VERCEL = '1'
      expect(postItLocalStubEnabled()).toBe(false)

      enableLocal()
      process.env.VERCEL_ENV = 'preview'
      expect(postItLocalStubEnabled()).toBe(false)

      enableLocal()
      process.env.VERCEL_ENV = 'production'
      expect(postItLocalStubEnabled()).toBe(false)

      enableLocal()
      delete process.env.POST_IT_LOCAL_STUB
      expect(postItLocalStubEnabled()).toBe(false)
      expect(await postItLocalStubAuth(call('post_it'), POST_IT_LOCAL_STUB_TOKEN)).toBeNull()
    } finally {
      restore(saved)
    }
  })

  it('accepts only a localhost post_it call', async () => {
    const saved = remember()
    try {
      enableLocal()
      const ok = await postItLocalStubAuth(call('post_it'), POST_IT_LOCAL_STUB_TOKEN)
      expect(ok?.extra).toMatchObject({ publisherId: POST_IT_LOCAL_PUBLISHER_ID })
      expect(ok?.scopes).not.toContain('media:write')
      expect(await postItLocalStubAuth(call('post_it', 'preview.example'), POST_IT_LOCAL_STUB_TOKEN)).toBeNull()
      expect(await postItLocalStubAuth(call('start_image'), POST_IT_LOCAL_STUB_TOKEN)).toBeNull()
      expect(await postItLocalStubAuth(call('post_it'), 'real-api-key')).toBeNull()
    } finally {
      restore(saved)
    }
  })

  it('posts once, keeps the card, and refuses the next post inside the gap', async () => {
    const saved = remember()
    try {
      enableLocal()
      resetPostItLocalStub()
      const deps = createPostItLocalStubDeps()
      const actor = { publisherId: POST_IT_LOCAL_PUBLISHER_ID, canSpend: false }
      const preview = await runPostItTool('post_it', {
        post_id: POST_IT_LOCAL_REEL_ID,
        workspace_id: POST_IT_LOCAL_WORKSPACE_ID,
      }, actor, deps)
      expect(preview.content[0]?.text).toContain('Slow Green')
      expect(preview.content[0]?.text).toContain('Today: 0 of 3')
      const approvalId = preview.structuredContent?.approvalId
      const confirmed = await runPostItTool('post_it', {
        post_id: POST_IT_LOCAL_REEL_ID,
        workspace_id: POST_IT_LOCAL_WORKSPACE_ID,
        confirm: true,
        approval_id: approvalId,
      }, actor, deps)
      expect(confirmed.content[0]?.text).toBe(POST_IT_LOCAL_STUB_URL)
      expect(confirmed.structuredContent).toMatchObject({
        brandName: 'Slow Green',
        caption: 'One reel.',
        postedToday: 1,
        dailyCap: 3,
      })
      expect(postItLocalStubPublishCount()).toBe(1)
      const status = await runPostItTool('get_post_status', {
        approval_id: approvalId,
        workspace_id: POST_IT_LOCAL_WORKSPACE_ID,
      }, actor, deps)
      expect(status.structuredContent).toMatchObject({
        brandName: 'Slow Green',
        caption: 'One reel.',
        postedToday: 1,
        dailyCap: 3,
      })
      const again = await runPostItTool('post_it', {
        post_id: POST_IT_LOCAL_REEL_ID,
        workspace_id: POST_IT_LOCAL_WORKSPACE_ID,
        confirm: true,
        approval_id: approvalId,
      }, actor, deps)
      expect(again.content[0]?.text).toBe(POST_IT_LOCAL_STUB_URL)
      expect(postItLocalStubPublishCount()).toBe(1)
      const second = await runPostItTool('post_it', {
        post_id: POST_IT_LOCAL_SECOND_ID,
        workspace_id: POST_IT_LOCAL_WORKSPACE_ID,
      }, actor, deps)
      const gap = await runPostItTool('post_it', {
        post_id: POST_IT_LOCAL_SECOND_ID,
        workspace_id: POST_IT_LOCAL_WORKSPACE_ID,
        confirm: true,
        approval_id: second.structuredContent?.approvalId,
      }, actor, deps)
      expect(gap.content[0]?.text).toContain('3 hours apart')
      expect(postItLocalStubPublishCount()).toBe(1)
    } finally {
      resetPostItLocalStub()
      restore(saved)
    }
  })

  it('hides the proof page unless the stub is on', async () => {
    const saved = remember()
    try {
      delete process.env.POST_IT_LOCAL_STUB
      expect((await GET()).status).toBe(404)
      enableLocal()
      const page = await GET()
      expect(page.status).toBe(200)
      expect(await page.text()).toContain('post_it on localhost')
    } finally {
      restore(saved)
    }
  })
})
