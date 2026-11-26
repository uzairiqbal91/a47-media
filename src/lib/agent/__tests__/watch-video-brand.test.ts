/**
 * ENG-1932 — `watch_video` with `brand_check`: the Brand fit part, judged against THIS workspace's
 * saved brand guide (the reel judge's brief, ENG-1171), never another workspace's, never a guess.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const bytesMock = vi.fn()
vi.mock('@/lib/agent/watch-video', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/watch-video')>()
  return { ...actual, analyzeVideoBytes: (...a: unknown[]) => bytesMock(...a) }
})
vi.mock('@/lib/agent/prepare-video', () => ({
  prepareVideoForAnalysis: vi.fn(),
  probeForWatch: async () => ({ durationSeconds: 42, hdr: null }),
}))
const briefMock = vi.fn()
vi.mock('@/lib/clip-reel/chat-reel', () => ({
  chatBrandFitBrief: (...a: unknown[]) => briefMock(...a),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { watchInstruction } from '@/lib/agent/watch-video'
import {
  BRAND_FIT_HEADING,
  BRAND_FIT_NONE_NOTE,
  BRAND_FIT_NOT_WATCHED_NOTE,
  BRAND_FIT_UNAVAILABLE_NOTE,
  BRAND_GUIDE_MAX_CHARS,
  brandFitInstruction,
  brandFitWasWatched,
  loadWatchBrandGuide,
  renderBrandGuide,
  withBrandFitSection,
} from '@/lib/agent/watch-video-brand'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { fenceWatchText } from '@/lib/agent/watch-result-fence'
import type { BrandFitBrief } from '@/lib/clip-reel/brand-fit'
import { TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'
const OBJ = '9f3b2c1d-0000-4000-8000-abcdefabcdef'
const VIDEO_PATH = `${TRANSIENT_VIDEO_BUCKET}/${WS}/${OBJ}.mp4`

const BRIEF: BrandFitBrief = {
  brandName: 'Gulf Daily',
  beat: 'UAE business and transport',
  profile: 'Calm, factual, no hype. Short sentences.',
  audience: 'the brand\'s followers',
  regionLines: [],
  offLimits: [],
  bannedBeats: ['Celebrity gossip'],
  redLines: ['Never show injured people'],
  thingsWeNeverDo: ['Use clickbait questions in headlines'],
}
const EMPTY_BRIEF: BrandFitBrief = { ...BRIEF, beat: null, profile: null, bannedBeats: [], redLines: [], thingsWeNeverDo: [] }

const MODEL_BREAKDOWN =
  '## BREAKDOWN\n**Hook:** a drone shot.\n**Overall:** a launch explainer.\n'
  + `${BRAND_FIT_HEADING}\n- Matches: on the transport beat.\n- Clashes: "Use clickbait questions in headlines" — the title card asks "You won't believe this?"\n- To change: a factual title card.`
const PLAIN_BREAKDOWN = '## BREAKDOWN\n**Hook:** a drone shot.\n**Overall:** a launch explainer.'

const analysis = (breakdown: string) => ({
  transcript: 'The new line opens today.',
  breakdown,
  onScreenText: '',
  raw: 'x',
  model: 'google/gemini',
  partial: false,
  finishReason: 'stop',
  transcriptMode: 'verbatim' as const,
})

let client: SupabaseClient
function makeClient(): SupabaseClient {
  return {
    storage: {
      from: () => ({
        list: async () => ({ data: [{ name: `${OBJ}.mp4`, metadata: { size: 2048 } }], error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://projectref.supabase.co/storage/v1/object/sign/x/${path}?token=t` }, error: null }),
        download: async () => ({ data: new Blob([new Uint8Array(Buffer.alloc(2048, 7))]), error: null }),
      }),
    },
    rpc: async () => ({ data: null, error: null }),
  } as unknown as SupabaseClient
}

/** The resolver admits USER to WS only — any other workspace is refused, as in production. */
function admitOnly(workspaceId: string) {
  vi.mocked(resolveWorkspaceActor).mockImplementation(async (ws: string, actor: string) =>
    (ws === workspaceId && actor === USER
      ? { ok: true, client, actorUserId: USER, workspaceId: ws, via: 'owner' }
      : { ok: false, reason: 'not_authorized' }) as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  client = makeClient()
  admitOnly(WS)
  briefMock.mockResolvedValue(BRIEF)
  bytesMock.mockResolvedValue(analysis(MODEL_BREAKDOWN))
})

describe('the brand guide text', () => {
  it('names the beat, voice and written rules, and is empty when there are none', () => {
    const guide = renderBrandGuide(BRIEF)
    expect(guide).toContain('UAE business and transport')
    expect(guide).toContain('Calm, factual, no hype.')
    expect(guide).toContain('- Use clickbait questions in headlines')
    expect(guide).toContain('- Never show injured people')
    expect(renderBrandGuide(EMPTY_BRIEF)).toBe('')
  })

  it('is capped, so it cannot crowd the 8,192-token answer budget', () => {
    const guide = renderBrandGuide({ ...BRIEF, profile: 'x'.repeat(20_000) })
    expect(guide.length).toBeLessThanOrEqual(BRAND_GUIDE_MAX_CHARS)
  })

  it('asks for matches, clashes and changes, tied to the guide, inside a data fence', () => {
    const text = brandFitInstruction('Gulf Daily', renderBrandGuide(BRIEF))
    expect(text).toContain(BRAND_FIT_HEADING)
    expect(text).toMatch(/Matches/)
    expect(text).toMatch(/Clashes/)
    expect(text).toMatch(/To change/)
    expect(text).toMatch(/never invent a rule/)
    expect(text).toContain('<BRAND_GUIDELINES>\nWhat the brand covers: UAE business and transport')
  })

  it('leaves the watch prompt byte-for-byte unchanged without a brand instruction', () => {
    expect(watchInstruction('the hook', 120, undefined)).toBe(watchInstruction('the hook', 120))
    expect(watchInstruction('the hook', 120, 'BRAND CHECK: x')).toBe(`${watchInstruction('the hook', 120)}\n\nBRAND CHECK: x`)
  })
})

describe('loading the guide — this workspace only', () => {
  it('re-authorizes the acting human for the turn\'s workspace, then reads THAT workspace\'s guide', async () => {
    const out = await loadWatchBrandGuide(client, { workspaceId: WS, actorUserId: USER })
    expect(out).toMatchObject({ status: 'loaded', brandName: 'Gulf Daily' })
    expect(resolveWorkspaceActor).toHaveBeenCalledWith(WS, USER, client)
    expect(briefMock).toHaveBeenCalledTimes(1)
    expect(briefMock.mock.calls[0][1]).toBe(WS)
  })

  it('never loads another workspace\'s guide: a workspace the actor may not access reads nothing', async () => {
    const out = await loadWatchBrandGuide(client, { workspaceId: OTHER_WS, actorUserId: USER })
    expect(out).toEqual({ status: 'unavailable' })
    expect(briefMock).not.toHaveBeenCalled()
  })

  it('a failed lookup reads nothing and guesses nothing', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: false, reason: 'infra_error', error: 'down' } as never)
    expect(await loadWatchBrandGuide(client, { workspaceId: WS, actorUserId: USER })).toEqual({ status: 'unavailable' })
    briefMock.mockRejectedValueOnce(new Error('guideline read failed'))
    expect(await loadWatchBrandGuide(client, { workspaceId: WS, actorUserId: USER })).toEqual({ status: 'unavailable' })
  })

  it('a workspace with no beat, voice or rules has no guide', async () => {
    briefMock.mockResolvedValueOnce(EMPTY_BRIEF)
    expect(await loadWatchBrandGuide(client, { workspaceId: WS, actorUserId: USER })).toEqual({ status: 'none', brandName: 'Gulf Daily' })
  })
})

describe('the Brand fit part of the breakdown', () => {
  const loaded = { status: 'loaded' as const, brandName: 'B', guide: 'g' }
  it('keeps the model\'s own part when it judged a watched video against a loaded guide', () => {
    expect(withBrandFitSection(MODEL_BREAKDOWN, loaded, true)).toBe(MODEL_BREAKDOWN)
  })
  it('says why there is none, and drops any part the model wrote without a real guide or video', () => {
    expect(withBrandFitSection(PLAIN_BREAKDOWN, { status: 'none', brandName: 'B' }, true)).toBe(`${PLAIN_BREAKDOWN}\n${BRAND_FIT_HEADING} ${BRAND_FIT_NONE_NOTE}`)
    expect(withBrandFitSection(MODEL_BREAKDOWN, { status: 'none', brandName: 'B' }, true)).not.toContain('Clashes')
    expect(withBrandFitSection(PLAIN_BREAKDOWN, { status: 'unavailable' }, true)).toContain(BRAND_FIT_UNAVAILABLE_NOTE)
    expect(withBrandFitSection(MODEL_BREAKDOWN, loaded, false)).toBe(`${PLAIN_BREAKDOWN}\n${BRAND_FIT_HEADING} ${BRAND_FIT_NOT_WATCHED_NOTE}`)
  })
  it('treats a differently cased or unbolded heading as the Brand fit part', () => {
    const cased = PLAIN_BREAKDOWN + '\n**Brand Fit:**\n- Matches: the beat.'
    const plain = PLAIN_BREAKDOWN + '\nBrand fit: the beat.'
    expect(withBrandFitSection(cased, loaded, true)).toBe(cased)
    expect(withBrandFitSection(plain, loaded, true)).toBe(plain)
    expect(withBrandFitSection(cased, loaded, false)).toBe(`${PLAIN_BREAKDOWN}\n${BRAND_FIT_HEADING} ${BRAND_FIT_NOT_WATCHED_NOTE}`)
    expect(withBrandFitSection(plain, { status: 'none', brandName: 'B' }, true)).not.toContain('the beat')
  })
  it('a caption-only or not-watched result is not a watched video', () => {
    expect(brandFitWasWatched(undefined)).toBe(true)
    expect(brandFitWasWatched('duration_cap')).toBe(true)
    expect(brandFitWasWatched('no_breakdown')).toBe(false)
    expect(brandFitWasWatched('not_watched')).toBe(false)
  })
})

describe('watch_video with brand_check', () => {
  it('is an optional boolean on a bumped tool version', () => {
    const reg = getAgentToolRegistration('watch_video')!
    // ENG-1953 bumped it again for `confirm_cents`.
    expect(reg.version).toBe(7)
    expect(getAgentToolRegistration('read_social_post')!.description).toMatch(/Instagram and Facebook videos go to watch_video/)
    expect(reg.inputSchema.safeParse({ path: VIDEO_PATH, brand_check: true }).success).toBe(true)
    expect(reg.inputSchema.safeParse({ path: VIDEO_PATH }).success).toBe(true)
    expect(reg.inputSchema.safeParse({ path: VIDEO_PATH, brand_check: 'yes' }).success).toBe(false)
  })

  it('with a guide: the watch prompt carries this workspace\'s guide and the breakdown ends in Brand fit', async () => {
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH, brand_check: true }, WS, USER, client)
    expect(res.success).toBe(true)
    const brandInstruction = bytesMock.mock.calls[0][3] as string
    expect(brandInstruction).toContain('Gulf Daily')
    expect(brandInstruction).toContain('Use clickbait questions in headlines')
    expect(briefMock.mock.calls[0][1]).toBe(WS)
    const breakdown = String((res.data as Record<string, unknown>).breakdown)
    expect(breakdown).toContain(BRAND_FIT_HEADING)
    expect(breakdown).toContain('Use clickbait questions in headlines')
  })

  it('a caption-only result does not judge Brand fit from the captions', async () => {
    bytesMock.mockResolvedValueOnce({ ...analysis(MODEL_BREAKDOWN), partial: true, partialReason: 'no_breakdown' })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH, brand_check: true }, WS, USER, client)
    expect(res.success).toBe(true)
    const breakdown = String((res.data as Record<string, unknown>).breakdown)
    expect(breakdown).toContain(BRAND_FIT_NOT_WATCHED_NOTE)
    expect(breakdown).not.toContain('Clashes')
  })

  it('a not-watched result does not judge Brand fit either', async () => {
    bytesMock.mockResolvedValueOnce({ ...analysis(MODEL_BREAKDOWN), partial: true, partialReason: 'not_watched' })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH, brand_check: true }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(String((res.data as Record<string, unknown>).breakdown)).toContain(BRAND_FIT_NOT_WATCHED_NOTE)
  })

  it('ignores a workspace the model names in its arguments: only the turn\'s workspace is read', async () => {
    await executeAgentTool('watch_video', { path: VIDEO_PATH, brand_check: true, workspace_id: OTHER_WS, workspaceId: OTHER_WS }, WS, USER, client)
    expect(briefMock).toHaveBeenCalledTimes(1)
    expect(briefMock.mock.calls[0][1]).toBe(WS)
    expect(briefMock.mock.calls.flat()).not.toContain(OTHER_WS)
  })

  it('without a guide: the prompt is unchanged and the breakdown says none is set', async () => {
    briefMock.mockResolvedValueOnce(EMPTY_BRIEF)
    bytesMock.mockResolvedValueOnce(analysis(PLAIN_BREAKDOWN))
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH, brand_check: true }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(bytesMock.mock.calls[0][3]).toBeUndefined()
    expect(String((res.data as Record<string, unknown>).breakdown)).toBe(fenceWatchText('breakdown', `${PLAIN_BREAKDOWN}\n${BRAND_FIT_HEADING} ${BRAND_FIT_NONE_NOTE}`))
  })

  it('without brand_check: no guide is read and the result is unchanged', async () => {
    bytesMock.mockResolvedValueOnce(analysis(PLAIN_BREAKDOWN))
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(briefMock).not.toHaveBeenCalled()
    expect(bytesMock.mock.calls[0][3]).toBeUndefined()
    expect((res.data as Record<string, unknown>).breakdown).toBe(fenceWatchText('breakdown', PLAIN_BREAKDOWN))
  })
})
