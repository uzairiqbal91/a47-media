/**
 * ENG-2389 — a failed post tells the person what to do, and never shows storage or vendor text. The token read
 * goes through the real Supabase client, so the error has the shape the app gets.
 */
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadTokenData, LINKEDIN_CONNECTION_EXPIRED, LINKEDIN_CONNECTION_INCOMPLETE } from '../oauth-tokens-storage'
import { POSTFORME_NOT_SET_UP_MESSAGE } from '../postforme-client'
import { handlePostFailure, type SocialPlatform } from '../post-helpers'

const HOST = 'https://project.supabase.co'

const MISSING = { statusCode: '404', error: 'not_found', message: 'Object not found' }

/** The real client. Storage answers the token read with `status` and `body`; every other request is recorded. */
function client(status: number, body: unknown = MISSING) {
  const writes: Array<{ path: string; method: string; body: Record<string, unknown> }> = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.pathname.startsWith('/storage/')) {
      if (body instanceof Error) throw body
      const response = new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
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

type Writes = ReturnType<typeof client>['writes']
function seen(writes: Writes) {
  const bell = writes.find((w) => w.path.endsWith('/notifications'))?.body.message
  const row = writes.find((w) => w.path.endsWith('/content_output_posts'))?.body.error_message
  return { bell: String(bell), row: String(row) }
}
const signedOut = (writes: Writes) => writes.filter((w) => w.path.endsWith('/social_connections')).length

const notConnected = (label: string) => `${label} is not connected for this way of posting. If the piece has a Publish button, use that instead.`
const tryAgain = (label: string) => `Your ${label} connection could not be read just now. Try again.`
const GENERIC = 'An unexpected error occurred. Please try again.'

let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { logged.mockRestore() })

describe('a post with no saved connection', () => {
  it.each([['linkedin', 'LinkedIn'], ['x', 'X'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['facebook', 'Facebook']] as const)(
    '%s: says it is not connected, with no address or code',
    async (platform, label) => {
      const { service, writes } = client(400)
      await fail(service, platform, await tokenError(service, platform))
      expect(seen(writes)).toEqual({ bell: `Failed to post. ${notConnected(label)}`, row: notConnected(label) })
    },
  )

  it('the raw error, address included, is in the server log', async () => {
    const { service } = client(400)
    const error = await tokenError(service, 'linkedin')
    expect(error.message).toContain(`Token download failed for linkedin: {"url":"${HOST}/storage/v1/object/oauth_tokens/user-1/linkedin/token.json`)
    expect(error.message).toContain('(404 Object not found)')
    await fail(service, 'linkedin', error)
    expect(logged).toHaveBeenCalledWith('[linkedin] Post failed:', error.message)
  })

  it('marks the X row signed out as before, and LinkedIn\'s not', async () => {
    for (const [platform, expected] of [['x', 1], ['linkedin', 0]] as const) {
      const { service, writes } = client(400)
      await fail(service, platform, await tokenError(service, platform))
      expect(signedOut(writes), platform).toBe(expected)
    }
  })
})

describe('storage sends most failures as 400, with the true code in the body', () => {
  it.each([
    ['503 in the body', 400, { statusCode: '503', error: 'SlowDown', message: 'Please retry' }],
    ['403 in the body', 400, { statusCode: '403', error: 'Unauthorized', message: 'jwt expired' }],
    ['a missing bucket', 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }],
    ['a plain 503', 503, '<html>Service Unavailable</html>'],
    ['a plain 404 from something else', 404, 'Not Found'],
    ['no answer at all', 0, new TypeError('fetch failed')],
  ])('%s: try again, and nothing is signed out', async (_name, status, body) => {
    for (const [platform, label] of [['x', 'X'], ['linkedin', 'LinkedIn']] as const) {
      const { service, writes } = client(status, body)
      await fail(service, platform, await tokenError(service, platform))
      expect(seen(writes)).toEqual({ bell: `Failed to post. ${tryAgain(label)}`, row: tryAgain(label) })
      expect(signedOut(writes), platform).toBe(0)
    }
  })

  it('404 in the body: not connected', async () => {
    const { service, writes } = client(400, MISSING)
    await fail(service, 'x', await tokenError(service, 'x'))
    expect(seen(writes).row).toBe(notConnected('X'))
  })
})

describe('a broken token file', () => {
  it.each([
    ['not JSON', 'eyJhbGciSECRET.token'],
    ['cut short', '{"access_token":"SECRET'],
    ['a string', '"SECRET"'],
    ['null', 'null'],
    ['a list', '["SECRET"]'],
  ])('%s: no part of it reaches the person or the log', async (_name, file) => {
    const { service, writes } = client(200, file)
    const error = await tokenError(service, 'linkedin')
    await fail(service, 'linkedin', error)
    expect(seen(writes).row).toBe(notConnected('LinkedIn'))
    expect(JSON.stringify([writes, logged.mock.calls, error.message, error.stack, String(error.cause)])).not.toMatch(/SECRET|eyJ/)
  })

  it('a good file is returned', async () => {
    const { service } = client(200, { access_token: 'a' })
    expect(await downloadTokenData(service as never, 'user-1', 'x')).toEqual({ access_token: 'a' })
  })
})

describe('other failures', () => {
  it.each([
    `Image download failed: {"url":"${HOST}/storage/v1/object/media/x.png"}`,
    `Upload refused by ${HOST}/storage/v1/object/media/x.png`,
    'Video download failed: {}',
    'getaddrinfo ENOTFOUND api.x.com',
    'getaddrinfo EAI_AGAIN upstream',
    'connect ECONNREFUSED 10.0.0.12:443',
    'fetch failed',
    '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>',
    '<!DOCTYPE html><html><body>Bad gateway</body></html>',
    'Upload to project.supabase.co/storage/v1/object/media failed',
    'Unexpected token \'e\', "eyJhbGciOi" is not valid JSON',
    'Cannot read properties of null (reading \'access_token\')',
  ])('raw output becomes the generic sentence: %s', async (raw) => {
    const { service, writes } = client(200)
    await fail(service, 'x', new Error(raw))
    expect(seen(writes)).toEqual({ bell: `Failed to post. ${GENERIC}`, row: GENERIC })
  })

  it.each([
    ['linkedin', 'account service not found, retry'],
    ['linkedin', 'Entity not found in socialMetadata'],
    ['x', 'You are not allowed to create a Tweet with duplicate content.'],
    ['x', 'Video exceeds maximum upload size for X (150MB)'],
    ['linkedin', 'LinkedIn image initializeUpload response missing uploadUrl or image URN'],
    ['instagram', "Instagram couldn't load the slides. Nothing was posted."],
    ['instagram', 'This Instagram account is no longer connected. Reconnect it, then try again.'],
    ['linkedin', POSTFORME_NOT_SET_UP_MESSAGE],
  ] as const)('%s keeps its sentence: %s', async (platform, raw) => {
    const { service, writes } = client(200)
    await fail(service, platform, new Error(raw))
    expect(seen(writes)).toEqual({ bell: `Failed to post. ${raw}`, row: raw })
  })

  it('an expired or incomplete LinkedIn file says so, names no page that is not there, and signs the row out as before', async () => {
    for (const text of [LINKEDIN_CONNECTION_EXPIRED, LINKEDIN_CONNECTION_INCOMPLETE]) {
      const { service, writes } = client(200)
      await fail(service, 'linkedin', new Error(text))
      expect(seen(writes).row).toBe(text)
      expect(text).not.toMatch(/Settings|reconnect/i)
      expect(signedOut(writes)).toBe(1)
    }
  })
})

it('no posting sentence sends a person to Settings', () => {
  for (const file of [
    'src/app/api/linkedin/post-text/route.ts',
    'src/app/api/linkedin/post-image/route.ts',
    'src/app/api/linkedin/post-multi-image/route.ts',
    'src/lib/social/publish-headless.ts',
    'src/lib/social/oauth-tokens-storage.ts',
    'src/components/library/PlatformButton.tsx',
  ]) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/in Settings\b/)
  }
})
