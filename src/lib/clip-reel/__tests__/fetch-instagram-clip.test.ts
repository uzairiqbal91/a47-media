/**
 * ENG-535 — the clip fetch's parser, its licensing gate, and the host allowlist.
 *
 * The two fixtures are REAL `apify/instagram-reel-scraper` dataset rows, recorded on 2026-09-05:
 * `…-account.json` is `{username:['nasa'], resultsLimit:3}`, `…-post.json` is one reel by permalink.
 * Only `latestComments`/`firstComment` were removed — third parties' comment text is personal data
 * with no business in this repo. Every field the parser reads is present exactly as the actor
 * emitted it, which is the point: a fixture written the way the parser expects proves nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import accountFixture from './fixtures/apify-instagram-reel-scraper-account.json'
import postFixture from './fixtures/apify-instagram-reel-scraper-post.json'
import {
  CLIP_MAX_CHARGE_USD,
  CLIP_RUN_TIMEOUT_SECS,
  clearanceNoteFor,
  creditLineFor,
  instagramHandleFromUrl,
  isClearedFootageAccount,
  isInstagramMediaHost,
  parseReelItem,
  resolveFootageForPick,
} from '../fetch-instagram-clip'

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  listItems: vi.fn(),
  waitForFinish: vi.fn(),
  abort: vi.fn(),
}))

vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: () => true,
  apifyClient: () => ({
    actor: () => ({ start: mocks.start }),
    run: () => ({ waitForFinish: mocks.waitForFinish, abort: mocks.abort }),
    dataset: () => ({ listItems: mocks.listItems }),
  }),
}))

beforeEach(() => {
  mocks.start.mockReset()
  mocks.listItems.mockReset()
  mocks.waitForFinish.mockReset()
  mocks.abort.mockReset()
})

describe('parseReelItem — against the recorded actor response', () => {
  it('reads every field the compositor needs off a real single-post row', () => {
    const clip = parseReelItem(postFixture[0])
    expect(clip).not.toBeNull()
    expect(clip!.videoUrl).toMatch(/^https:\/\//)
    expect(clip!.postUrl).toBe('https://www.instagram.com/p/Dcwk7e1yHaY/')
    expect(clip!.ownerHandle).toBe('nasajohnson')
    expect(clip!.ownerName).toBe('NASA’s Johnson Space Center')
    expect(clip!.thumbnailUrl).toMatch(/^https:\/\//)
    expect(clip!.postedAt).toBe('2026-09-01T21:08:01.000Z')
    expect(clip!.durationSeconds).toBeCloseTo(61.97, 1)
  })

  it('prefers originalWidth/Height over Instagram\'s display box', () => {
    // The recorded row is 1080x1920 originally and 720x1280 as displayed. Taking the display pair
    // would tell the compositor the source is smaller than it is and fail the 1080p check.
    const row = postFixture[0] as Record<string, unknown>
    expect(row.originalWidth).toBe(1080)
    expect(row.dimensionsWidth).toBe(720)
    const clip = parseReelItem(row)!
    expect(clip.width).toBe(1080)
    expect(clip.height).toBe(1920)
  })

  it('parses all three rows of the account listing', () => {
    const parsed = accountFixture.map(parseReelItem)
    expect(parsed.every((item) => item !== null)).toBe(true)
    expect(parsed.map((item) => item!.ownerHandle)).toEqual(['jeopardy', 'astro_anil', 'nasajohnson'])
  })

  it('the owner is NOT the account that was queried', () => {
    // The listing above was fetched for @nasa. Not one row is owned by nasa — collabs and reposts
    // surface under the account you asked for, which is why clearance keys on the reported owner.
    expect(accountFixture.map((row) => (row as { ownerUsername: string }).ownerUsername))
      .not.toContain('nasa')
  })

  it('returns null rather than a half-built clip when videoUrl is missing', () => {
    const { videoUrl: _dropped, ...noVideo } = postFixture[0] as Record<string, unknown>
    expect(parseReelItem(noVideo)).toBeNull()
    expect(parseReelItem(null)).toBeNull()
    expect(parseReelItem('nope')).toBeNull()
  })

  it('rebuilds a permalink from the shortcode when no url field is present', () => {
    const { url: _dropped, inputUrl: _also, ...row } = postFixture[0] as Record<string, unknown>
    expect(parseReelItem(row)!.postUrl).toBe('https://www.instagram.com/p/Dcwk7e1yHaY/')
  })

  it('tolerates snake_case alternates', () => {
    const row = {
      video_url: 'https://scontent.cdninstagram.com/v/x.mp4',
      shortcode: 'ABC123',
      owner_username: '@SomeOne',
      display_url: 'https://scontent.cdninstagram.com/v/x.jpg',
      video_duration: 14,
    }
    const clip = parseReelItem(row)!
    expect(clip.ownerHandle).toBe('someone')
    expect(clip.durationSeconds).toBe(14)
  })
})

describe('isClearedFootageAccount', () => {
  const cleared = [
    { platform: 'instagram', handle: '@DubaiMedia', permission_note: 'Written permission, 2026-08-01' },
    { platform: 'instagram', handle: 'gulfnews' },
  ]

  it('matches case-insensitively and ignores @', () => {
    expect(isClearedFootageAccount(cleared, 'dubaimedia')).toBe(true)
    expect(isClearedFootageAccount(cleared, '@DUBAIMEDIA')).toBe(true)
    expect(isClearedFootageAccount(cleared, ' GulfNews ')).toBe(true)
  })

  it('refuses by default — an empty or absent list clears nothing', () => {
    expect(isClearedFootageAccount([], 'dubaimedia')).toBe(false)
    expect(isClearedFootageAccount(null, 'dubaimedia')).toBe(false)
    expect(isClearedFootageAccount(undefined, 'dubaimedia')).toBe(false)
    expect(isClearedFootageAccount(cleared, '')).toBe(false)
    expect(isClearedFootageAccount(cleared, null)).toBe(false)
  })

  it('does not match a different account, or the same handle on another platform', () => {
    expect(isClearedFootageAccount(cleared, 'khaleejtimes')).toBe(false)
    expect(isClearedFootageAccount([{ platform: 'tiktok', handle: 'dubaimedia' }], 'dubaimedia')).toBe(false)
  })

  it('accepts a bare string list', () => {
    expect(isClearedFootageAccount(['@DubaiMedia'], 'dubaimedia')).toBe(true)
  })

  it('carries the permission note through', () => {
    expect(clearanceNoteFor(cleared, 'DubaiMedia')).toBe('Written permission, 2026-08-01')
    expect(clearanceNoteFor(cleared, 'gulfnews')).toBeUndefined()
  })
})

describe('creditLineFor', () => {
  it('renders the playbook\'s on-screen credit', () => {
    expect(creditLineFor('@DubaiMedia')).toBe('Video: @dubaimedia')
    expect(creditLineFor('')).toBe('Video: source')
  })
})

describe('isInstagramMediaHost', () => {
  it('accepts the CDN hosts the fixtures actually carry', () => {
    const hosts = [
      ...accountFixture.map((row) => (row as { videoUrl: string }).videoUrl),
      (postFixture[0] as { videoUrl: string }).videoUrl,
    ]
    for (const url of hosts) expect(isInstagramMediaHost(url)).toBe(true)
  })

  it('refuses anything else, http, and suffix look-alikes', () => {
    expect(isInstagramMediaHost('https://evil.example.com/x.mp4')).toBe(false)
    expect(isInstagramMediaHost('http://scontent.cdninstagram.com/x.mp4')).toBe(false)
    expect(isInstagramMediaHost('https://cdninstagram.com.evil.test/x.mp4')).toBe(false)
    expect(isInstagramMediaHost('not a url')).toBe(false)
  })
})

describe('instagramHandleFromUrl', () => {
  it('reads the handle out of the permalink shape that carries one', () => {
    expect(instagramHandleFromUrl('https://www.instagram.com/dubaimedia/reel/ABC123/')).toBe('dubaimedia')
    expect(instagramHandleFromUrl('https://instagram.com/DubaiMedia/p/ABC123/')).toBe('dubaimedia')
  })

  it('returns null for the shape that does not, rather than guessing', () => {
    expect(instagramHandleFromUrl('https://www.instagram.com/p/Dcwk7e1yHaY/')).toBeNull()
    expect(instagramHandleFromUrl('https://www.instagram.com/reel/Dcwk7e1yHaY/')).toBeNull()
    expect(instagramHandleFromUrl('https://evil.example.com/dubaimedia/reel/x/')).toBeNull()
    expect(instagramHandleFromUrl('nonsense')).toBeNull()
  })
})

describe('resolveFootageForPick', () => {
  it('refuses an uncleared owner named in the URL WITHOUT calling Apify', async () => {
    const result = await resolveFootageForPick({
      clearedAccounts: [{ platform: 'instagram', handle: 'dubaimedia' }],
      postUrl: 'https://www.instagram.com/khaleejtimes/reel/ABC123/',
    })

    expect(result.status).toBe('unlicensed')
    expect(result.source_account).toBe('khaleejtimes')
    expect(result.reason).toContain('cleared footage list')
    expect(result.clip).toBeUndefined()
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('refuses an uncleared owner a /p/ permalink hid, and hands back no clip', async () => {
    // A `/p/<code>/` link names nobody, so the owner costs one actor run to learn. The refusal
    // still happens before any media is returned — nothing is downloaded, nothing is stored.
    mocks.start.mockResolvedValue({ id: 'run-1', status: 'SUCCEEDED', defaultDatasetId: 'ds-1' })
    mocks.listItems.mockResolvedValue({ items: postFixture })

    const result = await resolveFootageForPick({
      clearedAccounts: [{ platform: 'instagram', handle: 'dubaimedia' }],
      postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/',
    })

    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('unlicensed')
    expect(result.source_account).toBe('nasajohnson')
    expect(result.clip).toBeUndefined()
  })

  it('caps the actor run\'s cost and its timeout on every call', async () => {
    mocks.start.mockResolvedValue({ id: 'run-3', status: 'SUCCEEDED', defaultDatasetId: 'ds-3' })
    mocks.listItems.mockResolvedValue({ items: postFixture })

    await resolveFootageForPick({ clearedAccounts: ['nasajohnson'], postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/' })

    const [input, options] = mocks.start.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>]
    // `maxItems` is a silent no-op on a PAY_PER_EVENT actor; this is the cap that binds.
    expect(options.maxTotalChargeUsd).toBe(CLIP_MAX_CHARGE_USD)
    expect(options.timeout).toBe(CLIP_RUN_TIMEOUT_SECS)
    expect(CLIP_RUN_TIMEOUT_SECS).toBeLessThanOrEqual(300)
    // The actor takes usernames OR permalinks in one `username` field — verified against its live
    // input schema, and the reason a URL and a handle share one code path here.
    expect(input.username).toEqual(['https://www.instagram.com/p/Dcwk7e1yHaY/'])
  })

  it('returns fetched footage, a credit line and the permission note for a cleared owner', async () => {
    mocks.start.mockResolvedValue({ id: 'run-2', status: 'SUCCEEDED', defaultDatasetId: 'ds-2' })
    mocks.listItems.mockResolvedValue({ items: postFixture })

    const result = await resolveFootageForPick({
      clearedAccounts: [{ platform: 'instagram', handle: 'nasajohnson', permission_note: 'Public domain (NASA)' }],
      postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/',
    })

    expect(result.status).toBe('fetched')
    expect(result.credit_line).toBe('Video: @nasajohnson')
    expect(result.licence_note).toBe('Public domain (NASA)')
    expect(result.clip?.videoUrl).toMatch(/^https:\/\//)
  })

  it('never calls Apify when no post URL was proposed', async () => {
    const result = await resolveFootageForPick({ clearedAccounts: ['dubaimedia'], postUrl: undefined })
    expect(result.status).toBe('none')
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
