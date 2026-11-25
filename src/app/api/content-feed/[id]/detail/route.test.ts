/**
 * ENG-370 U1 — the opened-article payload carries the stored checks the attention panel renders.
 *
 * The property under test is DISPLAY HONESTY, not a decision: every field below is a read of an
 * already-stored record, a check that never ran contributes no field, and nothing here can refuse a
 * piece. The three failure modes these pin are the ones that would break R7:
 *
 *  * a missing column pair 500-ing the whole piece instead of rendering no line for that check;
 *  * a legacy row being handed a fabricated "cannot be published" line because the grandfather
 *    branch lost the `created_at` it fails CLOSED without;
 *  * a §15 violation arriving reworded rather than verbatim.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CONTENT_CLASS_MIGRATION_TS } from '@/lib/content/publish-sources'

const BEFORE_MIGRATION = new Date(Date.parse(CONTENT_CLASS_MIGRATION_TS) - 86_400_000).toISOString()
const AFTER_MIGRATION = new Date(Date.parse(CONTENT_CLASS_MIGRATION_TS) + 86_400_000).toISOString()

const RED_LINE = 'Never explain a financial instrument with an everyday analogy.'
const OFFENDING = 'Think of it like a reference number everyone agrees to look at.'

let row: Record<string, unknown>
/** Column names whose presence in a select makes the query fail with Postgres 42703. */
let absentColumns: string[] = []
/** Every select string the route asked of `content_outputs`, in order. */
let selects: string[] = []
/** ENG-588 — what a `content_outputs` maybeSingle answers (a video carousel's source), when set. */
let sourceCarousel: Record<string, unknown> | null = null
/** The selected render of a video carousel's source carousel, when the preview asks for it. */
let variantRow: Record<string, unknown> | null = null

function baseRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'co-1',
    run_id: 'run-1',
    client_workspace_id: 'ws-1',
    content: { content: { title: 'T', body: 'A body.' } },
    review_status: 'draft',
    rejection_reason: null,
    created_at: AFTER_MIGRATION,
    carousel_structure: null,
    carousel_copy: null,
    generated_image_urls: null,
    audio_file: null,
    video_url: null,
    video_status: null,
    hero_image: null,
    content_class: 'creative',
    sources: null,
    research_derived: false,
    guideline_verdict: null,
    guideline_check: null,
    article_requirements_status: null,
    article_requirements_check: null,
    writing_rule_status: null,
    writing_rule_check: null,
    runs: { publisher_id: 'u1', format_specs: { spec_name: 'Article', format: 'text' }, news: { title: 'N', summary: '' } },
    ...over,
  }
}

function table(name = 'content_outputs') {
  const builder: Record<string, unknown> = {}
  let selected = ''
  Object.assign(builder, {
    select: (columns?: string) => {
      if (typeof columns === 'string') {
        selected = columns
        if (name === 'content_outputs') selects.push(columns)
      }
      return builder
    },
    eq: () => builder,
    in: () => builder,
    is: () => builder,
    order: () => builder,
    limit: () => builder,
    single: async () => {
      const missing = absentColumns.find((column) => selected.includes(column))
      return missing
        ? { data: null, error: { code: '42703', message: `column content_outputs.${missing} does not exist` } }
        : { data: row, error: null }
    },
    maybeSingle: async () => {
      if (name === 'content_render_variants') return { data: variantRow, error: null }
      return { data: name === 'content_outputs' && sourceCarousel ? sourceCarousel : row, error: null }
    },
    then: (onOk: (v: unknown) => unknown) => Promise.resolve(onOk({ data: [], error: null })),
  })
  return builder
}

/** The service client's RPC — the route calls none (no staff lookup for lesson text). */
const serviceRpc = vi.hoisted(() => vi.fn())
const actorMock = vi.hoisted(() => vi.fn())
/** Buckets the route signed in, one entry per storage call. */
const signedBuckets = vi.hoisted(() => [] as string[])

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
  createServiceClient: async () => ({
    rpc: serviceRpc,
    from: (name: string) => table(name),
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async () => ({ data: null }),
        // ENG-691: `ai_videos` objects come back signed; a path named `missing` cannot be signed.
        // ENG-588: `A47` / `hero-images` come back as real-shaped `/object/sign/` links.
        createSignedUrls: async (paths: string[]) => {
          signedBuckets.push(bucket)
          return {
            data: paths.map((path) => (path.includes('missing')
              ? { path, signedUrl: null, error: 'not found' }
              : { path, signedUrl: bucket === 'ai_videos' ? `https://signed/${path}?token=t` : `https://proj.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=t`, error: null })),
            error: null,
          }
        },
      }),
    },
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...args: unknown[]) => actorMock(...args),
  workspaceActorErrorResponse: () => new Response(JSON.stringify({ error: 'Not authorized' }), {
    status: 403,
    headers: { 'content-type': 'application/json' },
  }),
}))
vi.mock('@/lib/social/posting-registry', () => ({ getPostablePlatforms: () => [] }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))

import { GET } from './route'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { lessonCopyFingerprint } from '@/lib/learning/lesson-check'

const params = Promise.resolve({ id: 'co-1' })

async function payload(): Promise<Record<string, never>> {
  const res = await GET({} as never, { params })
  expect(res.status).toBe(200)
  return (await res.json()) as Record<string, never>
}

beforeEach(() => {
  row = baseRow()
  sourceCarousel = null
  variantRow = null
  absentColumns = []
  selects = []
  vi.restoreAllMocks()
  vi.mocked(isRegulatedWorkspace).mockResolvedValue(false)
  actorMock.mockReset()
  actorMock.mockResolvedValue({ ok: true, via: 'owner', client: { from: (name: string) => table(name) } })
})

describe('the §15 record travels verbatim', () => {
  beforeEach(() => {
    row = baseRow({
      guideline_verdict: 'violated',
      guideline_check: {
        final: {
          outcome: 'violated',
          redLineCount: 3,
          categoriesChecked: ['red_lines'],
          violations: [{ redLine: RED_LINE, reason: `The piece writes: "${OFFENDING}"`, category: 'red_lines' }],
          model: 'm',
          latencyMs: 1,
          checkedAt: AFTER_MIGRATION,
        },
        preRepair: null,
        // 60,000 characters of text that never shipped — useful to an analyst, useless to a reader.
        repair: { attempted: true, accepted: false, outcome: 'fidelity_refused', mismatches: [], refusedCandidate: 'x'.repeat(2000) },
        unenforcedCountable: [],
        lengthViolations: [],
        judgedAt: AFTER_MIGRATION,
      },
    })
  })

  it('carries the verdict and every violation entry unchanged', async () => {
    const body = await payload()
    expect(body.guidelineVerdict).toBe('violated')
    expect(body.guidelineViolations).toEqual([
      { redLine: RED_LINE, reason: `The piece writes: "${OFFENDING}"`, category: 'red_lines' },
    ])
  })

  it('does NOT ship the repair’s refused candidate to the browser', async () => {
    // It is the text that was REFUSED — it never shipped, so a reader shown it would be reading
    // prose that is not in the piece in front of them.
    expect(JSON.stringify(await payload())).not.toContain('xxxxxxxxxx')
  })

  it('a row with no verdict carries no violations and no invented status', async () => {
    row = baseRow()
    const body = await payload()
    expect(body.guidelineVerdict).toBeNull()
    expect(body.guidelineViolations).toEqual([])
  })

  it('a word-band miss travels in its OWN field, never as a blocking violation', async () => {
    row = baseRow({
      // A band miss warns since 2026-08-22, so the verdict beside it is the JUDGE's own.
      guideline_verdict: 'compliant',
      guideline_check: {
        final: {
          outcome: 'compliant',
          redLineCount: 3,
          categoriesChecked: ['red_lines'],
          violations: [],
          model: 'm',
          latencyMs: 1,
          checkedAt: AFTER_MIGRATION,
        },
        preRepair: null,
        repair: null,
        unenforcedCountable: [],
        lengthViolations: [{ code: 'article_words_over', actual: 749, max: 400 }],
        judgedAt: AFTER_MIGRATION,
      },
    })
    const body = await payload()
    expect(body.guidelineVerdict).toBe('compliant')
    // NOT in the blocking list — the panel renders that one under "this stops it publishing".
    expect(body.guidelineViolations).toEqual([])
    expect(body.guidelineLengthViolations).toEqual([
      {
        redLine: 'Article length: at most 400 words',
        reason: 'This piece is 749 words — 349 over the cap this publication confirmed.',
      },
    ])
  })

  it.each(['stale_after_violation', null])(
    'WITHHOLDS the length warning once the verdict is voided (%s) — the count is about text that is gone',
    async (verdict) => {
      // ENG-392: an edit voids the verdict but keeps `guideline_check` as forensics, so the stored
      // count outlives the body it counted. Shipping it would tell an operator who just trimmed a
      // 749-word piece to 380 that it still runs 349 words over.
      row = baseRow({
        guideline_verdict: verdict,
        guideline_check: {
          final: {
            outcome: 'compliant',
            redLineCount: 3,
            categoriesChecked: ['red_lines'],
            violations: [],
            model: 'm',
            latencyMs: 1,
            checkedAt: AFTER_MIGRATION,
          },
          preRepair: null,
          repair: null,
          unenforcedCountable: [],
          lengthViolations: [{ code: 'article_words_over', actual: 749, max: 400 }],
          judgedAt: AFTER_MIGRATION,
        },
      })
      const body = await payload()
      expect(body.guidelineLengthViolations).toEqual([])
    },
  )

  it('a pre-ENG-385 record that never stored the measure yields an empty list, inventing nothing', async () => {
    // Nine production rows were written while the measure was decided on and thrown away. Their
    // panel keeps its honest fallback line; this route must not crash on the absent field.
    const legacy = {
      final: {
        outcome: 'compliant',
        redLineCount: 3,
        categoriesChecked: ['red_lines'],
        violations: [],
        model: 'm',
        latencyMs: 1,
        checkedAt: AFTER_MIGRATION,
      },
      preRepair: null,
      repair: null,
      unenforcedCountable: [],
      judgedAt: AFTER_MIGRATION,
    }
    row = baseRow({
      guideline_verdict: 'violated',
      guideline_check: legacy as never,
    })
    const body = await payload()
    expect(body.guidelineVerdict).toBe('violated')
    expect(body.guidelineViolations).toEqual([])
    expect(body.guidelineLengthViolations).toEqual([])
  })
})

describe('a diagnostic column pair that does not exist yet', () => {
  it('still serves the piece, with the writing-rule fields null', async () => {
    // ENG-371's migration is hand-applied, so merge-then-apply happens. A 500 here would take the
    // whole piece off the screen to hide one line that has nothing to say.
    absentColumns = ['writing_rule_status', 'writing_rule_check']
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const body = await payload()

    expect(body.writingRuleStatus).toBeNull()
    expect(body.writingRuleCheck).toBeNull()
    // …and the retry differed from the primary in the SELECT LIST alone.
    // The version-log read is a later select and is not one of these attempts.
    const detailSelects = selects.filter((sql) => sql.includes('guideline_verdict'))
    expect(detailSelects).toHaveLength(2)
    expect(detailSelects[0]).toContain('writing_rule_status')
    expect(detailSelects[1]).not.toContain('writing_rule_status')
    expect(detailSelects[1]).toContain('guideline_verdict')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('writing_rule_* columns are missing'))
  })

  it('still serves the piece when the ENG-326 pair is absent too', async () => {
    absentColumns = ['writing_rule_status', 'writing_rule_check', 'article_requirements_status', 'article_requirements_check']
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const body = await payload()

    expect(body.requirementsStatus).toBeNull()
    expect(body.requirementsCheck).toBeNull()
    expect(selects[2]).not.toContain('article_requirements')
  })

  it('a 42703 naming some OTHER column is not swallowed as a missing pair', async () => {
    // Retrying without our keys would hide a real bug behind a second identical failure.
    absentColumns = ['hero_image']
    const res = await GET({} as never, { params })
    expect(res.status).toBe(404)
    expect(selects).toHaveLength(1)
  })
})

describe('the sources line is the gate’s own answer, never a guess', () => {
  it('reports the reason for a research-derived row with no sources attached', async () => {
    row = baseRow({ content_class: 'factual', sources: [] })
    const body = await payload()
    expect(body.sourcesGateReason).toContain('no sources attached')
  })

  it('is null for a clean row', async () => {
    row = baseRow({ content_class: 'factual', sources: [{ url: 'https://example.com/a', title: 'A' }] })
    expect((await payload()).sourcesGateReason).toBeNull()
  })

  it('a legacy NULL-class row created before the classification shipped gets NO line', async () => {
    // The grandfather branch fails CLOSED without `created_at`. On a publish gate that is correct;
    // on a DISPLAY surface a lost timestamp would print "this piece cannot be published" against a
    // legacy row that publishes fine — a fabricated violation, which is exactly what R7 forbids.
    row = baseRow({ content_class: null, research_derived: false, created_at: BEFORE_MIGRATION })
    expect((await payload()).sourcesGateReason).toBeNull()
  })

  it('a NULL-class row created AFTER the classification shipped still gets its real line', async () => {
    row = baseRow({ content_class: null, research_derived: false, created_at: AFTER_MIGRATION })
    expect((await payload()).sourcesGateReason).toBeTruthy()
  })
})

describe('the payload carries what the panel needs to decide who may act', () => {
  it('reports the workspace regulation flag from the server, not from the request', async () => {
    vi.mocked(isRegulatedWorkspace).mockResolvedValue(true)
    expect((await payload()).regulated).toBe(true)
  })

  it('carries created_at — the R6 note reads it', async () => {
    expect((await payload()).createdAt).toBe(AFTER_MIGRATION)
  })
})

describe('ENG-892 — the client lessons checked on this piece', () => {
  const copy = { caption: 'Gemini rate-limits production. #AI', slides: [{ content: { headline: 'Rate limits', body: 'Teams hit it.' } }] }
  const flagged = {
    status: 'flagged',
    copyFingerprint: lessonCopyFingerprint(copy),
    violations: [{ lessonId: 'l-1', lesson: 'Never use hashtags in the caption.', quote: '#AI' }],
  }

  it('names the broken lesson and quotes the words that broke it', async () => {
    row = baseRow({ carousel_copy: copy, lesson_check: flagged })
    const body = await payload()
    expect(body.lessonCheck).toEqual({
      status: 'flagged',
      describesCopy: true,
      failureReason: null,
      violations: [{ lesson: 'Never use hashtags in the caption.', quote: '#AI' }],
      uncheckedCount: 0,
    })
  })

  it("shows the check's lessons as stored — a verbatim lesson included — with no staff lookup", async () => {
    const verbatim = 'Reviewer\'s correction, in their words: "No hashtags in the caption, and keep the headline font the same on every slide."'
    row = baseRow({ carousel_copy: copy, lesson_check: { ...flagged, violations: [{ lessonId: 'l-v', lesson: verbatim, quote: '#AI' }] } })
    expect(((await payload()).lessonCheck as { violations: unknown }).violations).toEqual([{ lesson: verbatim, quote: '#AI' }])
    expect(serviceRpc).not.toHaveBeenCalled()
  })

  it('withholds the quote once the copy was edited after the check', async () => {
    row = baseRow({ carousel_copy: { ...copy, caption: 'Edited by a person.' }, lesson_check: flagged })
    const body = await payload()
    expect(body.lessonCheck).toMatchObject({ describesCopy: false, violations: [{ quote: null }] })
  })

  it('still serves the piece before the lesson_check column exists', async () => {
    absentColumns = ['lesson_check']
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const body = await payload()
    expect(body.lessonCheck).toBeNull()
    expect(selects[1]).not.toContain('lesson_check')
  })

  it('a piece nobody approved is never called auto-approved', async () => {
    row = baseRow({ review_status: 'pending_review' })
    expect((await payload()).approvedAutomatically).toBe(false)
  })
})

describe('the video link (ENG-691: ai_videos is private)', () => {
  const PUBLIC = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/owner-1/reel.mp4'

  it('hands the viewer a signed link for an ai_videos video', async () => {
    row = baseRow({ video_url: PUBLIC, runs: { ...(baseRow().runs as Record<string, unknown>), publisher_id: 'owner-1' } })
    expect((await payload()).videoUrl).toBe('https://signed/owner-1/reel.mp4?token=t')
  })

  it('ENG-2367 — leaves a link to anyone else\'s file as stored', async () => {
    row = baseRow({ video_url: PUBLIC.replace('owner-1', 'owner-2'), runs: { ...(baseRow().runs as Record<string, unknown>), publisher_id: 'owner-1' } })
    expect((await payload()).videoUrl).toBe(PUBLIC.replace('owner-1', 'owner-2'))
  })

  it('passes a link outside ai_videos, or one that could not be signed, through unchanged', async () => {
    row = baseRow({ video_url: 'https://cdn.example/v.mp4' })
    expect((await payload()).videoUrl).toBe('https://cdn.example/v.mp4')
    row = baseRow({ video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/owner-1/missing.mp4' })
    expect((await payload()).videoUrl).toBe('https://proj.supabase.co/storage/v1/object/public/ai_videos/owner-1/missing.mp4')
  })
})

describe('ENG-1256 — the version log rides the same authorized read as the piece', () => {
  it('includes the log for someone who can open the piece', async () => {
    const body = await payload()
    expect(body.contentLog).toEqual([
      expect.objectContaining({ version: 1, createdBy: 'The agent', createdByKind: 'agent', rejection: null }),
    ])
  })

  it('does not return a log when the viewer is not allowed into the workspace', async () => {
    actorMock.mockResolvedValue({ ok: false })
    const res = await GET({} as never, { params })
    expect(res.status).toBe(403)
    expect(await res.json()).not.toHaveProperty('contentLog')
  })
})

describe('ENG-1214 — the publish composer opens with the caption a video carousel posts with', () => {
  it('keeps the "🎥 @creator" line the source carousel caption does not have', async () => {
    const stored = 'Rain this weekend.\n\nPhoto: gulfnews.com\n\n🎥 @gulfnews on Instagram'
    row = baseRow({
      content: { kind: 'video_carousel', modality: 'video', text: stored, caption: stored, video_carousel_of: 'car-1' },
      carousel_copy: { caption: 'Rain this weekend.', slides: [{ content: { headline: 'Rain' } }] },
      video_url: 'https://cdn.example/v.mp4',
      video_status: 'completed',
      runs: { publisher_id: 'u1', format_specs: { spec_name: 'Video', format: 'video' }, news: { title: 'N', summary: '' } },
    })
    expect((await payload()).defaultText).toBe(stored)
  })

  it('an ordinary carousel still opens with its own caption', async () => {
    row = baseRow({ content: 'CAROUSEL_FORMAT', carousel_copy: { caption: 'Gold is up.', slides: [{ content: { headline: 'Gold' } }] } })
    expect((await payload()).defaultText).toBe('Gold is up.')
  })
})

describe('ENG-588 (1a) — Mission Control pictures go out as signed links', () => {
  const OBJ = 'https://proj.supabase.co/storage/v1/object'
  const slide = `${OBJ}/public/A47/CarouselVariants/run-1/v-1/slide-1.png`
  const hero = `${OBJ}/public/hero-images/run-1/hero-v1.png`
  const signedSlide = `${OBJ}/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=t`
  const signedHero = `${OBJ}/sign/hero-images/run-1/hero-v1.png?token=t`

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    signedBuckets.length = 0
  })
  afterEach(() => vi.unstubAllEnvs())

  it('signs slides, the render variant, carousel copy, the hero and body images; no public A47 / hero link is left', async () => {
    const storedBody = `Lead.\n\n![](${hero})\n\nMore.`
    row = baseRow({
      generated_image_urls: [slide],
      hero_image: { status: 'completed', image_url: hero, storage_path: 'run-1/hero-v1.png' },
      carousel_copy: { caption: 'Gold is up.', slides: [{ content: { headline: 'Gold' }, image_urls: [slide] }] },
      content: { content: { title: 'T', body: storedBody } },
    })
    const body = await payload()
    expect(JSON.stringify(body)).not.toMatch(/\/object\/public\/(A47|hero-images)\//)
    expect(body.generatedImageUrls).toEqual([signedSlide])
    expect((body.renderVariants as Array<{ imageUrls: string[] }>)[0].imageUrls).toEqual([signedSlide])
    expect((body.carouselCopy as { slides: Array<{ image_urls: string[] }> }).slides[0].image_urls).toEqual([signedSlide])
    expect((body.heroImage as { image_url: string }).image_url).toBe(signedHero)
    expect((body.content as { content: { body: string } }).content.body).toBe(`Lead.\n\n![](${signedHero})\n\nMore.`)
    // One call per bucket for the whole response; the stored row is untouched.
    expect([...signedBuckets].sort()).toEqual(['A47', 'hero-images'])
    expect(row.generated_image_urls).toEqual([slide])
    expect((row.content as { content: { body: string } }).content.body).toBe(storedBody)
  })

  it("never signs free text or another run's picture (no signing oracle once the buckets are private)", async () => {
    const foreign = `${OBJ}/public/A47/CarouselVariants/run-9/v-1/slide-1.png`
    const foreignHero = `${OBJ}/public/hero-images/run-9/hero-v1.png`
    row = baseRow({
      rejection_reason: `Use ${slide} instead`,
      generated_image_urls: [foreign],
      content: { content: { title: 'T', body: `![](${foreignHero})\n\n![](${hero})` } },
      carousel_copy: { caption: `Gold ${slide}`, slides: [{ content: { headline: 'Gold' } }] },
    })
    const body = await payload()
    expect(body.rejectionReason).toBe(`Use ${slide} instead`)
    expect(body.generatedImageUrls).toEqual([foreign])
    expect((body.content as { content: { body: string } }).content.body).toBe(`![](${foreignHero})\n\n![](${signedHero})`)
    expect((body.carouselCopy as { caption: string }).caption).toBe(`Gold ${slide}`)
    expect(body.defaultText).not.toContain('token=')
  })

  it("signs a video carousel's slides from its source carousel's run", async () => {
    const sourceSlide = `${OBJ}/public/A47/CarouselVariants/run-1/v-1/slide-2.png`
    sourceCarousel = { id: 'car-1', run_id: 'run-1' }
    row = baseRow({
      run_id: 'run-vc',
      content: { kind: 'video_carousel', modality: 'video', video_carousel_of: 'car-1' },
      generated_image_urls: [sourceSlide],
      runs: { publisher_id: 'u1', format_specs: { spec_name: 'Video', format: 'video' }, news: { title: 'N', summary: '' } },
    })
    expect((await payload()).generatedImageUrls).toEqual([`${OBJ}/sign/A47/CarouselVariants/run-1/v-1/slide-2.png?token=t`])
  })

  it('fills the cut height from the source carousel when the video carousel saved none', async () => {
    const carouselId = '11111111-1111-4111-8111-111111111111'
    variantRow = { render_metadata: { width: 1080, height: 1440 }, image_urls: [] }
    row = baseRow({
      content: { kind: 'video_carousel', modality: 'video', video_carousel_of: carouselId },
      generated_image_urls: [`${OBJ}/public/A47/CarouselVariants/run-1/v-1/slide-1.png`],
      runs: { publisher_id: 'u1', format_specs: { spec_name: 'Video', format: 'video' }, news: { title: 'N', summary: '' } },
    })
    expect((await payload()).content).toMatchObject({ video_carousel_of: carouselId, carousel_frame_height: 1440 })
  })

  it('keeps the stored link when a picture cannot be signed (fail-open while the buckets are public)', async () => {
    const missing = `${OBJ}/public/A47/CarouselVariants/run-1/v-1/missing.png`
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    row = baseRow({ generated_image_urls: [missing] })
    expect((await payload()).generatedImageUrls).toEqual([missing])
  })
})
