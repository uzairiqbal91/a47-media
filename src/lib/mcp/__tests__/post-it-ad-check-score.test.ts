/**
 * @vitest-environment node
 *
 * ENG-2466 — post_it read an ad video's check from the top of the stored result, but both stores keep the
 * check_ad result under `data`, so every ad said "not checked yet". It now reads `data`, from the automatic
 * check (`ad_auto_checks`) and from a person's check_ad run (`check_ad_quotes`), whichever is newer.
 */
import { describe, expect, it, vi } from 'vitest'
import { fakeDb, type Row } from '@/lib/social/__tests__/brand-image-fake-db'

import { createPostItStore } from '@/lib/mcp/post-it-db'
import { adCheckReading, newerAdCheck, POST_IT_SCORE_UNCHECKED, postItPreviewText } from '@/lib/mcp/post-it-policy'

const BRAND = '11111111-1111-4111-8111-111111111111'
const PASSED = '44444444-4444-4444-8444-444444444444'
const WARNED = '55555555-5555-4555-8555-555555555555'
const FAILED = '66666666-6666-4666-8666-666666666666'
const UNCHECKED = '77777777-7777-4777-8777-777777777777'
const REMAKE = '88888888-8888-4888-8888-888888888888'

function ad(id: string, createdAt: string): Row {
  return {
    id,
    publisher_id: 'maker',
    client_workspace_id: BRAND,
    status: 'completed',
    video_url: `https://cdn.example.com/${id}.mp4`,
    options: {},
    created_at: createdAt,
  }
}

function data(overall: 'pass' | 'fail', checks: Array<[string, 'pass' | 'warn' | 'fail' | 'skipped']>) {
  return { overall, platform: 'reels', durationSeconds: 8, usageCents: 40, version: 13, checks: checks.map(([check, status]) => ({ check, status })) }
}

function auto(id: string, result: Record<string, unknown>, extra: Row = {}): Row {
  return { generation_id: id, current_generation_id: id, result, results: [result], ...extra }
}

function quote(id: string, createdAt: string, resultText: string, clipPath = `ads/${id}.mp4`): Row {
  return { quote_id: `q-${id}-${createdAt}`, clip_kind: 'media', clip_id: id, clip_path: clipPath, state: 'done', result_text: resultText, created_at: createdAt }
}

function store(tables: { ad_auto_checks?: Row[]; check_ad_quotes?: Row[]; ads?: Row[] }) {
  return createPostItStore(fakeDb({
    client_workspaces: [{ id: BRAND, name: 'Lumen Dew' }],
    ai_video_generations: tables.ads ?? [
      ad(PASSED, '2026-11-28T10:00:00.000Z'),
      ad(WARNED, '2026-11-28T09:00:00.000Z'),
      ad(FAILED, '2026-11-28T08:00:00.000Z'),
      ad(UNCHECKED, '2026-11-28T07:00:00.000Z'),
    ],
    ad_auto_checks: tables.ad_auto_checks ?? [],
    check_ad_quotes: tables.check_ad_quotes ?? [],
  }).client)
}

describe('post_it shows an ad video\'s real AI check (ENG-2466)', () => {
  it('reads the automatic check under data: pass, warn and fail, and leaves an unchecked ad unchecked', async () => {
    const queue = await store({
      ad_auto_checks: [
        auto(PASSED, { text: 'This ad passed.', data: data('pass', [['hook', 'pass']]), generationId: PASSED, attempt: 0, checkedAt: '2026-11-28T10:05:00.000Z' }),
        auto(WARNED, { text: 'This ad passed.', data: data('pass', [['hook', 'pass'], ['payoff', 'warn']]), generationId: WARNED, attempt: 0, checkedAt: '2026-11-28T09:05:00.000Z' }),
        auto(FAILED, { text: 'This ad did not pass.', data: data('fail', [['hook', 'fail'], ['offer', 'fail'], ['brand', 'pass']]), generationId: FAILED, attempt: 0, checkedAt: '2026-11-28T08:05:00.000Z', failed: ['hook', 'offer'] }),
      ],
    }).readyPosts(BRAND)
    const byId = new Map(queue.posts.map((post) => [post.id, post]))
    expect(byId.get(PASSED)).toMatchObject({ aiScore: 100 })
    expect(byId.get(PASSED)?.aiCheckNote).toBeUndefined()
    expect(byId.get(WARNED)).toMatchObject({ aiScore: 100, aiCheckNote: 'The ad check passed with a warning: payoff.' })
    expect(byId.get(FAILED)).toMatchObject({ aiScore: 0, aiCheckNote: 'The ad check failed: hook, offer. Worth a look before posting.' })
    expect(byId.get(UNCHECKED)).toMatchObject({ aiScore: null })
  })

  it('shows a person\'s check_ad run, the newer check winning, and never a Reel-mode check', async () => {
    const s = store({
      ad_auto_checks: [
        auto(FAILED, { text: 'This ad did not pass.', data: data('fail', [['hook', 'fail']]), generationId: FAILED, attempt: 0, checkedAt: '2026-11-28T08:05:00.000Z', failed: ['hook'] }),
      ],
      check_ad_quotes: [
        // A person fixed the hook and checked it again later: the newer pass wins.
        quote(FAILED, '2026-11-28T11:00:00.000Z', JSON.stringify({ v: 1, text: 'This ad passed.', data: data('pass', [['hook', 'pass']]) })),
        quote(PASSED, '2026-11-28T10:30:00.000Z', JSON.stringify({ v: 1, text: 'This ad did not pass.', data: data('fail', [['captions', 'fail']]) })),
        quote(PASSED, '2026-11-28T10:10:00.000Z', JSON.stringify({ v: 1, text: 'This ad passed.', data: data('pass', [['hook', 'pass']]) })),
        quote(UNCHECKED, '2026-11-28T07:30:00.000Z', JSON.stringify({ v: 1, text: 'This reel passed.', data: data('pass', []) }), `ads/${UNCHECKED}.mp4#reel`),
        quote(WARNED, '2026-11-28T09:30:00.000Z', 'This ad did not pass.\ncaptions: none.'),
      ],
    })
    const byId = new Map((await s.readyPosts(BRAND)).posts.map((post) => [post.id, post]))
    expect(byId.get(FAILED)).toMatchObject({ aiScore: 100 })
    expect(byId.get(PASSED)).toMatchObject({ aiScore: 0, aiCheckNote: 'The ad check failed: captions. Worth a look before posting.' })
    expect(byId.get(UNCHECKED)?.aiScore).toBeNull()
    // Plain text from an old run is not guessed at.
    expect(byId.get(WARNED)?.aiScore).toBeNull()
    // The same reading when post_it loads the ad to preview it, and when it recalls it for the result card.
    expect(await s.loadPost(BRAND, PASSED)).toMatchObject({ aiScore: 0 })
    expect(await s.recallPost({ targetKind: 'ad_video', targetId: PASSED, workspaceId: BRAND } as never)).toMatchObject({ aiScore: 0 })
  })

  it('gives a remake its own check, not the original\'s', async () => {
    const original = { text: 'This ad did not pass.', data: data('fail', [['hook', 'fail']]), generationId: PASSED, attempt: 0, checkedAt: '2026-11-28T10:05:00.000Z', failed: ['hook'] }
    const remade = { text: 'This ad passed.', data: data('pass', [['hook', 'pass']]), generationId: REMAKE, attempt: 1, checkedAt: '2026-11-28T10:30:00.000Z' }
    const queue = await store({
      ads: [ad(PASSED, '2026-11-28T10:00:00.000Z'), ad(REMAKE, '2026-11-28T10:20:00.000Z')],
      ad_auto_checks: [{ generation_id: PASSED, current_generation_id: REMAKE, result: remade, results: [original, remade] }],
    }).readyPosts(BRAND)
    const byId = new Map(queue.posts.map((post) => [post.id, post]))
    expect(byId.get(PASSED)).toMatchObject({ aiScore: 0 })
    expect(byId.get(REMAKE)).toMatchObject({ aiScore: 100 })
  })

  it('holds each file by its own latest automatic check for claims (ENG-2226), the original and a remake alike', async () => {
    const originalClaims = { text: 'Fail.', data: data('fail', [['claims agree', 'fail']]), generationId: PASSED, attempt: 0, checkedAt: '2026-11-28T10:05:00.000Z', failed: ['claims'] }
    const remakeClaims = { text: 'Fail.', data: data('fail', [['claims agree', 'fail']]), generationId: REMAKE, attempt: 1, checkedAt: '2026-11-28T10:30:00.000Z', failed: ['claims'] }
    const remakePass = { text: 'Pass.', data: data('pass', []), generationId: REMAKE, attempt: 1, checkedAt: '2026-11-28T10:30:00.000Z' }
    const ads = [ad(PASSED, '2026-11-28T10:00:00.000Z'), ad(REMAKE, '2026-11-28T10:20:00.000Z')]
    const both = await store({ ads, ad_auto_checks: [{ generation_id: PASSED, current_generation_id: REMAKE, result: remakeClaims, results: [originalClaims, remakeClaims] }] }).readyPosts(BRAND)
    expect(both.posts.map((post) => post.id)).toEqual([])
    // The remake passing never releases the original, whose own check failed claims.
    const released = await store({ ads, ad_auto_checks: [{ generation_id: PASSED, current_generation_id: REMAKE, result: remakePass, results: [originalClaims, remakePass] }] }).readyPosts(BRAND)
    expect(released.posts.map((post) => post.id)).toEqual([REMAKE])
  })

  it('treats a failed read of check_ad runs as no check, and still lists the ads', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const base = fakeDb({
      client_workspaces: [{ id: BRAND, name: 'Lumen Dew' }],
      ai_video_generations: [ad(PASSED, '2026-11-28T10:00:00.000Z')],
      ad_auto_checks: [auto(PASSED, { text: 'Pass.', data: data('pass', []), generationId: PASSED, attempt: 0, checkedAt: '2026-11-28T10:05:00.000Z' })],
    }).client
    const failing: Record<string, unknown> = {
      select: () => failing,
      in: () => failing,
      eq: () => failing,
      then: (resolve: (value: unknown) => unknown) => resolve({ data: null, error: { message: 'statement timeout', code: '57014' } }),
    }
    const client = { ...base, from: (name: string) => (name === 'check_ad_quotes' ? failing : base.from(name)) }
    const queue = await createPostItStore(client as never).readyPosts(BRAND)
    expect(queue.posts).toMatchObject([{ id: PASSED, aiScore: 100 }])
    quiet.mockRestore()
  })

  it('keeps the later of two runs with the same time', () => {
    const fail = adCheckReading({ data: data('fail', []) }, null)
    const pass = adCheckReading({ data: data('pass', []) }, null)
    expect(newerAdCheck(fail, pass)).toBe(pass)
  })

  it('reads both stored shapes and nothing else', () => {
    expect(adCheckReading({ text: 't', data: data('pass', []) }, '2026-11-28T10:00:00.000Z')).toEqual({ score: 100, note: null, checkedAt: Date.parse('2026-11-28T10:00:00.000Z') })
    expect(adCheckReading(JSON.stringify(data('fail', [])), null)).toMatchObject({ score: 0, note: 'The ad check failed. Worth a look before posting.' })
    expect(adCheckReading({ text: 't', data: data('pass', [['payoff', 'warn'], ['brand', 'warn']]) }, null)?.note)
      .toBe('The ad check passed with 2 warnings: payoff, brand.')
    expect(adCheckReading({ overall: 'pass' }, null)).toMatchObject({ score: 100 })
    expect(adCheckReading({ text: 'The check could not finish.' }, null)).toBeNull()
    expect(adCheckReading('This ad passed.', null)).toBeNull()
    expect(adCheckReading('{not json', null)).toBeNull()
    expect(adCheckReading(null, null)).toBeNull()
  })

  it('says the check on the preview text, under the score', () => {
    const base = { brandName: 'Lumen Dew', handle: 'lumendew', caption: 'Glow.', mediaUrls: ['https://cdn.example.com/a.mp4'], mediaKind: 'video' as const, postedToday: 0, dailyCap: 3 }
    const failed = postItPreviewText({ ...base, aiScore: 0, scoreNote: 'The ad check failed: hook. Worth a look before posting.' })
    expect(failed).toContain('AI score: 0\nThe ad check failed: hook. Worth a look before posting.')
    expect(failed).not.toContain('AI check score is 0')
    expect(postItPreviewText({ ...base, aiScore: null })).toContain(POST_IT_SCORE_UNCHECKED)
  })
})
