/**
 * ENG-535 — the clip fetch's parser, the ONE clearance gate, and the URL shapes it accepts.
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
import type { ClearedFootageInput } from '../fetch-instagram-clip'
import {
  CLIP_RUN_TIMEOUT_SECS,
  clearanceNoteFor,
  clearedEntryFor,
  creditLineFor,
  fetchInstagramPostClip,
  instagramHandleFromUrl,
  isClearedFootageAccount,
  isInstagramMediaHost,
  isInstagramPostUrl,
  parseReelItem,
  resolveFootageForPick,
} from '../fetch-instagram-clip'

const mocks = vi.hoisted(() => ({ run: vi.fn(), items: vi.fn() }))

vi.mock('@/lib/ingest/apify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    isApifyConfigured: () => true,
    runActorBounded: mocks.run,
    fetchDatasetItems: mocks.items,
  }
})

const CLEARED = [{ platform: 'instagram' as const, handle: 'nasajohnson', permission_note: 'Public domain (NASA)' }]

beforeEach(() => {
  mocks.run.mockReset()
  mocks.items.mockReset()
  mocks.run.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds-1', costUsd: 0.0033, runId: 'run-1' })
  mocks.items.mockResolvedValue(postFixture)
})

describe('parseReelItem — against the recorded actor response', () => {
  it('reads every field the compositor needs off a real single-post row', () => {
    const clip = parseReelItem(postFixture[0])!
    expect(clip.videoUrl).toMatch(/^https:\/\//)
    expect(clip.postUrl).toBe('https://www.instagram.com/p/Dcwk7e1yHaY/')
    expect(clip.ownerHandle).toBe('nasajohnson')
    expect(clip.ownerName).toBe('NASA’s Johnson Space Center')
    expect(clip.thumbnailUrl).toMatch(/^https:\/\//)
    expect(clip.postedAt).toBe('2026-09-01T21:08:01.000Z')
    expect(clip.durationSeconds).toBeCloseTo(61.97, 1)
  })

  it('prefers originalWidth/Height over Instagram\'s display box', () => {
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
    // The listing was fetched for @nasa. Not one row is owned by nasa — collabs and reposts surface
    // under the account you asked for, which is why clearance keys on the reported owner.
    expect(accountFixture.map((row) => (row as { ownerUsername: string }).ownerUsername))
      .not.toContain('nasa')
  })

  it('has NO `username` fallback for the owner — that key is the account QUERIED', () => {
    // Reading it as the owner is the collab/repost mistake with extra steps: it would report
    // @nasa as the owner of a jeopardy-owned reel and clear it against the wrong list entry.
    const row = { ...(postFixture[0] as Record<string, unknown>) }
    delete row.ownerUsername
    row.username = 'nasa'
    expect(parseReelItem(row)).toBeNull()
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
})

describe('ENG-1034 — a switched-off account is not used for video on any path', () => {
  it('clearedEntryFor refuses an account whose "repost videos" switch is off, even with clips allowed', () => {
    const list = [{ platform: 'instagram' as const, handle: '@a', clips_allowed: true, permission_note: 'n', repost_videos: false }]
    expect(clearedEntryFor(list, '@a')).toBeNull()
    expect(clearedEntryFor([{ ...list[0], repost_videos: true }], '@a')).not.toBeNull()
  })
})

describe('clearedEntryFor — one lookup, so the flag and the note cannot disagree', () => {
  const cleared = [
    { platform: 'instagram' as const, handle: '@DubaiMedia', permission_note: 'Written permission, 2026-08-01' },
    { platform: 'instagram' as const, handle: 'gulfnews' },
  ]

  it('matches case-insensitively and ignores @', () => {
    expect(isClearedFootageAccount(cleared, 'dubaimedia')).toBe(true)
    expect(isClearedFootageAccount(cleared, '@DUBAIMEDIA')).toBe(true)
    expect(isClearedFootageAccount(cleared, ' GulfNews ')).toBe(true)
  })

  it('refuses by default — a missing or empty list clears NOTHING', () => {
    for (const list of [[], null, undefined]) {
      expect(isClearedFootageAccount(list, 'dubaimedia')).toBe(false)
    }
    expect(isClearedFootageAccount(cleared, '')).toBe(false)
    expect(isClearedFootageAccount(cleared, null)).toBe(false)
  })

  it('does not stamp another platform\'s permission note on an Instagram reel', () => {
    // Before this was one lookup, the boolean filtered on `platform` and the note did not — so a
    // TikTok entry's note could be recorded as the licence for an Instagram clip.
    // Typed loosely on purpose: `cleared_footage_accounts` is jsonb, and a row written before the
    // schema tightened can carry any platform string.
    const tiktokOnly = [{ platform: 'tiktok', handle: 'dubaimedia', permission_note: 'TikTok deal' }] as unknown as ClearedFootageInput
    expect(isClearedFootageAccount(tiktokOnly, 'dubaimedia')).toBe(false)
    expect(clearanceNoteFor(tiktokOnly, 'dubaimedia')).toBeUndefined()
    expect(clearedEntryFor(tiktokOnly, 'dubaimedia')).toBeNull()
  })

  it('carries the permission note through, and only where there is one', () => {
    expect(clearanceNoteFor(cleared, 'DubaiMedia')).toBe('Written permission, 2026-08-01')
    expect(clearanceNoteFor(cleared, 'gulfnews')).toBeUndefined()
  })

  it('accepts a bare string list', () => {
    expect(isClearedFootageAccount(['@DubaiMedia'], 'dubaimedia')).toBe(true)
  })
})

describe('URL shapes', () => {
  it('renders the playbook\'s on-screen credit', () => {
    expect(creditLineFor('@DubaiMedia')).toBe('Video: @dubaimedia')
    expect(creditLineFor('')).toBe('Video: source')
  })

  it('accepts every Instagram POST shape, including a share link', () => {
    for (const url of [
      'https://www.instagram.com/p/Dcwk7e1yHaY/',
      'https://www.instagram.com/reel/Dcwk7e1yHaY/',
      'https://www.instagram.com/reels/Dcwk7e1yHaY/',
      'https://www.instagram.com/tv/Dcwk7e1yHaY/',
      'https://www.instagram.com/share/reel/Dcwk7e1yHaY/',
      'https://www.instagram.com/dubaimedia/reel/Dcwk7e1yHaY/',
    ]) {
      expect(isInstagramPostUrl(url), url).toBe(true)
    }
  })

  it('refuses a PROFILE url — it would silently compose the pinned reel', () => {
    expect(isInstagramPostUrl('https://www.instagram.com/nasa')).toBe(false)
    expect(isInstagramPostUrl('https://www.instagram.com/nasa/')).toBe(false)
    expect(isInstagramPostUrl('https://example.com/p/abc/')).toBe(false)
  })

  it('never reads a share-link segment as an account name', () => {
    // `/share/reel/<code>` is Instagram's own Copy-link shape. A second reserved-path list that
    // did not know about it read "share" as the OWNER and refused the clip as an uncleared account
    // literally called `share`.
    expect(instagramHandleFromUrl('https://www.instagram.com/share/reel/ABC123/')).toBeNull()
    expect(instagramHandleFromUrl('https://www.instagram.com/s/ABC123/')).toBeNull()
    expect(instagramHandleFromUrl('https://www.instagram.com/tv/ABC123/')).toBeNull()
    expect(instagramHandleFromUrl('https://www.instagram.com/p/ABC123/')).toBeNull()
    expect(instagramHandleFromUrl('https://www.instagram.com/dubaimedia/reel/ABC123/')).toBe('dubaimedia')
  })

  it('allows only Instagram/Facebook CDN hosts, over https', () => {
    const hosts = [
      ...accountFixture.map((row) => (row as { videoUrl: string }).videoUrl),
      (postFixture[0] as { videoUrl: string }).videoUrl,
    ]
    for (const url of hosts) expect(isInstagramMediaHost(url)).toBe(true)
    expect(isInstagramMediaHost('https://evil.example.com/x.mp4')).toBe(false)
    expect(isInstagramMediaHost('http://scontent.cdninstagram.com/x.mp4')).toBe(false)
    expect(isInstagramMediaHost('https://cdninstagram.com.evil.test/x.mp4')).toBe(false)
    expect(isInstagramMediaHost('not a url')).toBe(false)
  })
})

describe('fetchInstagramPostClip', () => {
  it('refuses a profile URL before spending anything', async () => {
    const result = await fetchInstagramPostClip({ postUrl: 'https://www.instagram.com/nasa/' })
    expect(result.ok).toBe(false)
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('bounds and caps every actor run', async () => {
    await fetchInstagramPostClip({ postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/' })
    const [actor, input, options] = mocks.run.mock.calls[0] as [string, Record<string, unknown>, Record<string, number>]
    expect(actor).toBe('apify/instagram-reel-scraper')
    // The actor takes usernames OR permalinks in one field — verified against its live schema.
    expect(input.username).toEqual(['https://www.instagram.com/p/Dcwk7e1yHaY/'])
    // ENG-558 — the paired negative. `username` is CORRECT for the reel scraper and WRONG for
    // `apify/instagram-scraper`, which takes `directUrls`; the two actors share a provider, a
    // client, a runner and a cost model, so nothing but this line distinguishes them. `runActorBounded`
    // takes `Record<string, unknown>`, so a swap typechecks; the vendor accepts it, bills the run and
    // returns an empty dataset. A positive assertion tracks whatever the code does — only this one
    // could have failed on the day the confusion was made.
    expect(input).not.toHaveProperty('directUrls')
    expect(options.timeoutSecs).toBe(CLIP_RUN_TIMEOUT_SECS)
    expect(options.maxChargeUsd).toBeGreaterThan(0)
  })
})

describe('resolveFootageForPick — the ONE gate', () => {
  it('refuses an uncleared owner named in the URL WITHOUT calling Apify', async () => {
    const result = await resolveFootageForPick({
      clearedAccounts: CLEARED,
      postUrl: 'https://www.instagram.com/khaleejtimes/reel/ABC123/',
    })
    expect(result.status).toBe('unlicensed')
    expect(result.source_account).toBe('khaleejtimes')
    expect(result.clip).toBeUndefined()
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('refuses an uncleared owner a /p/ permalink hid, without handing back a clip', async () => {
    const result = await resolveFootageForPick({
      clearedAccounts: [{ platform: 'instagram', handle: 'dubaimedia' }],
      postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/',
    })
    expect(mocks.run).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('unlicensed')
    expect(result.source_account).toBe('nasajohnson')
    expect(result.clip).toBeUndefined()
  })

  it('refuses when the list is null or empty — never "not configured, allow"', async () => {
    for (const list of [null, undefined, []]) {
      const result = await resolveFootageForPick({
        clearedAccounts: list,
        postUrl: 'https://www.instagram.com/khaleejtimes/reel/ABC123/',
      })
      expect(result.status, `list=${JSON.stringify(list)}`).toBe('unlicensed')
    }
  })

  it('returns fetched footage with a credit line and the permission note for a cleared owner', async () => {
    const result = await resolveFootageForPick({
      clearedAccounts: CLEARED,
      postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/',
    })
    expect(result.status).toBe('fetched')
    expect(result.credit_line).toBe('Video: @nasajohnson')
    expect(result.licence_note).toBe('Public domain (NASA)')
    expect(result.clip?.videoUrl).toMatch(/^https:\/\//)
  })

  it('re-checks an already-resolved candidate without a second actor run', async () => {
    const candidate = parseReelItem(postFixture[0])!
    const ok = await resolveFootageForPick({ clearedAccounts: CLEARED, resolved: candidate })
    expect(ok.status).toBe('fetched')
    const refused = await resolveFootageForPick({ clearedAccounts: [], resolved: candidate })
    expect(refused.status).toBe('unlicensed')
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('treats a supplied clip as the human\'s own licence, and records who supplied it', async () => {
    const result = await resolveFootageForPick({
      clearedAccounts: CLEARED,
      supplied: {
        clipUrl: 'https://scontent.cdninstagram.com/v/x.mp4',
        ownerHandle: '@NasaJohnson',
        suppliedByLabel: 'Andre',
        durationSeconds: 18,
      },
    })
    expect(result.status).toBe('supplied')
    expect(result.source_account).toBe('nasajohnson')
    expect(result.licence_note).toContain('supplied by Andre')
    // …and the workspace's own note still reaches the row when the account is ALSO cleared.
    expect(result.licence_note).toContain('Public domain (NASA)')
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('escalates an indeterminate run instead of calling it a failure', async () => {
    mocks.run.mockResolvedValue({ status: 'RUNNING', datasetId: null, costUsd: null, runId: 'run-x', indeterminate: true })
    const result = await resolveFootageForPick({
      clearedAccounts: CLEARED,
      postUrl: 'https://www.instagram.com/p/Dcwk7e1yHaY/',
    })
    expect(result.status).toBe('none')
    expect(result.indeterminate).toBe(true)
    expect(result.reason).toMatch(/unknown/i)
  })

  it('never calls Apify when no clip was proposed', async () => {
    const result = await resolveFootageForPick({ clearedAccounts: CLEARED })
    expect(result.status).toBe('none')
    expect(mocks.run).not.toHaveBeenCalled()
  })
})


/**
 * ENG-557 — the list now carries two independent permissions, and only one of them is a licence.
 *
 * Before this, being ON `cleared_footage_accounts` WAS clip clearance. Merging the watch list into
 * it — one list, two ticks, which is what Andre chose — would otherwise have granted a §8 licence
 * to every account added merely to be read for story ideas, silently, the first time one was added.
 */
describe('clips_allowed is what clears a clip, not membership', () => {
  it('clears an account ticked for clips', () => {
    expect(
      isClearedFootageAccount(
        [{ platform: 'instagram', handle: '@a47news', clips_allowed: true, read_for_ideas: true }],
        '@a47news',
      ),
    ).toBe(true)
  })

  it('REFUSES an account we only watch for ideas', () => {
    expect(
      isClearedFootageAccount(
        [{ platform: 'instagram', handle: '@a47news', clips_allowed: false, read_for_ideas: true }],
        '@a47news',
      ),
    ).toBe(false)
  })

  it('still clears a LEGACY entry that predates the ticks', () => {
    // Every stored entry was added back when the list meant clip clearance and carries a permission
    // note because the route always demanded one. Reading a missing key as `false` would revoke a
    // licence nobody revoked.
    expect(
      isClearedFootageAccount(
        [{ platform: 'instagram', handle: '@a47news', permission_note: 'DM, 4 Sept' }],
        '@a47news',
      ),
    ).toBe(true)
  })

  it('still accepts a bare handle string', () => {
    expect(isClearedFootageAccount(['@a47news'], '@a47news')).toBe(true)
  })

  it('does not return a read-only entry from clearedEntryFor either', () => {
    // The note lookup and the credit line both go through this. A read-only account must not be
    // able to supply a clearance note for a clip it never licensed.
    expect(
      clearedEntryFor(
        [{ platform: 'instagram', handle: '@a47news', clips_allowed: false, read_for_ideas: true }],
        '@a47news',
      ),
    ).toBeNull()
  })

  it('picks the licensed account when a read-only one shares the list', () => {
    expect(
      isClearedFootageAccount(
        [
          { platform: 'instagram', handle: '@watched', clips_allowed: false, read_for_ideas: true },
          { platform: 'instagram', handle: '@licensed', clips_allowed: true, read_for_ideas: true },
        ],
        '@licensed',
      ),
    ).toBe(true)
  })
})
