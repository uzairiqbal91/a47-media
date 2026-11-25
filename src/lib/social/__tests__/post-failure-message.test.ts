/**
 * ENG-2389 — a failed post tells the person what to do, and never shows storage or vendor text. The token read
 * goes through the real Supabase client, so the error has the shape the app gets.
 */
import { createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadTokenData } from '../oauth-tokens-storage'
import { handlePostFailure, type SocialPlatform } from '../post-helpers'

const HOST = 'https://project.supabase.co'

/** The real client. Storage answers the token read with `status`; every other request is recorded. */
function client(status: number, body: unknown = { statusCode: '404', error: 'not_found', message: 'Object not found' }) {
  const writes: Array<{ path: string; method: string; body: Record<string, unknown> }> = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.pathname.startsWith('/storage/')) {
      const response = new Response(JSON.stringify(body), { status })
      // Vercel's fetch puts the address on the response itself, so it lands in the storage error's message.
      return Object.defineProperty(response, 'url', { value: url.toString(), enumerable: true })
    }
    writes.push({ path: url.pathname, method: init?.method ?? 'GET', body: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(null, { status: 204 })
  }
  return { service: createClient(HOST, 'key', { global: { fetch: fetch as typeof globalThis.fetch } }), writes }
}

async function fail(service: ReturnType<typeof client>['service'], platform: SocialPlatform, error: unknown) {
  await handlePostFailure(service as never, {
    userId: 'user-1',
    contentOutputId: 'co-1',
    platform,
    error,
    notificationTitle: 'Post failed',
    notificationMessage: 'Failed to post.',
  })
}

async function tokenError(service: ReturnType<typeof client>['service'], platform: string): Promise<Error> {
  return downloadTokenData(service as never, 'user-1', platform).then(
    () => { throw new Error('expected a failed read') },
    (error: Error) => error,
  )
}

function seen(writes: ReturnType<typeof client>['writes']) {
  const bell = writes.find((w) => w.path.endsWith('/notifications'))?.body.message
  const row = writes.find((w) => w.path.endsWith('/content_output_posts'))?.body.error_message
  return { bell: String(bell), row: String(row) }
}

let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { logged.mockRestore() })

describe('a post with no saved connection', () => {
  it.each([['linkedin', 'LinkedIn'], ['x', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['facebook', 'Facebook']] as const)(
    '%s: says where to connect it, with no address or code',
    async (platform, label) => {
      const { service, writes } = client(400)
      const error = await tokenError(service, platform)
      await fail(service, platform, error)
      const line = `Connect ${label} on the brand's Connectors or Channels page, then try again.`
      expect(seen(writes)).toEqual({ bell: `Failed to post. ${line}`, row: line })
    },
  )

  it('the raw error, address included, is in the server log', async () => {
    const { service } = client(400)
    const error = await tokenError(service, 'linkedin')
    expect(error.message).toContain(`Token download failed for linkedin: {"url":"${HOST}/storage/v1/object/oauth_tokens/user-1/linkedin/token.json`)
    await fail(service, 'linkedin', error)
    expect(logged).toHaveBeenCalledWith('[linkedin] Post failed:', error.message)
  })

  it('a storage outage does not send them to connect again', async () => {
    const { service, writes } = client(503)
    await fail(service, 'linkedin', await tokenError(service, 'linkedin'))
    expect(seen(writes).row).toBe('Your LinkedIn connection could not be read just now. Try again.')
    expect(seen(writes).bell).not.toMatch(/http|[{}]|oauth_tokens/)
  })

  it('which connection rows a failed read signs out is as before: X yes, LinkedIn no', async () => {
    for (const [platform, expected] of [['x', 1], ['linkedin', 0]] as const) {
      const { service, writes } = client(400)
      await fail(service, platform, await tokenError(service, platform))
      expect(writes.filter((w) => w.path.endsWith('/social_connections')), platform).toHaveLength(expected)
    }
  })
})

describe('other failures', () => {
  it.each([
    ['a stored picture that cannot be read', `Image download failed: {"url":"${HOST}/storage/v1/object/media/x.png"}`],
    ['an address in the middle', `Upload refused by ${HOST}/storage/v1/object/media/x.png`],
    ['an empty storage error', 'Video download failed: {}'],
  ])('%s: the generic sentence', async (_name, raw) => {
    const { service, writes } = client(200)
    await fail(service, 'x', new Error(raw))
    expect(seen(writes)).toEqual({
      bell: 'Failed to post. An unexpected error occurred. Please try again.',
      row: 'An unexpected error occurred. Please try again.',
    })
  })

  it('a login the platform says is gone gets its own sentence, named', async () => {
    const { service, writes } = client(200)
    await fail(service, 'linkedin', new Error('Social account not found'))
    expect(seen(writes).row).toBe('This LinkedIn account is no longer connected. Reconnect it, then try again.')
  })

  it('a plain sentence from the platform is kept', async () => {
    const { service, writes } = client(200)
    await fail(service, 'x', new Error('You are not allowed to create a Tweet with duplicate content.'))
    expect(seen(writes).row).toBe('You are not allowed to create a Tweet with duplicate content.')
  })
})
