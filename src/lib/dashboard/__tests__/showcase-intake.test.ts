import { describe, expect, it } from 'vitest'
import {
  OWNED_SHOWCASE_POSTER,
  SHOWCASE_INTAKE_START_MS,
  STAGING_SUPABASE_REF,
  intakeHasStarted,
  pickDailyIntake,
  stagingDatabaseAllowsWrites,
  stagingWriteTarget,
  toShowcaseDraft,
  type CommunityPost,
} from '../showcase-intake'

function video(overrides: Partial<CommunityPost> = {}): CommunityPost {
  return {
    id: 'post-1',
    job_set_type: 'seedance_2_5',
    published_at: 1_786_680_899,
    profile: { username: 'bourgeois_mean' },
    publication: { likes_count: 168 },
    params: {
      prompt: '<<<image_1>>> — Ines\nCamera settings',
      duration: 30,
      width: 1920,
      height: 1080,
      aspect_ratio: '16:9',
      generate_audio: true,
      medias: [{ role: 'image', data: { url: 'https://cdn.example/ref.png' } }],
    },
    results: { raw: { type: 'video', url: 'https://cdn.example/out.mp4' } },
    ...overrides,
  }
}

describe('showcase intake', () => {
  it('keeps one newest unseen Seedance video and clamps a 30 second post to 15', () => {
    const older = video({ id: 'older', published_at: 1_700_000_000 })
    const newer = video({ id: 'newer', published_at: 1_786_700_000 })
    const picture = video({ id: 'pic', results: { raw: { type: 'image', url: 'https://cdn.example/a.webp' } } })
    const picked = pickDailyIntake([older, picture, newer], new Set())
    expect(picked.map((draft) => draft.sourceId)).toEqual(['newer', 'older'])
    expect(picked[0]?.settings.prefillDuration).toBe(15)
    expect(picked[0]?.reviewVideoUrl).toBe('https://cdn.example/out.mp4')
    expect(pickDailyIntake([newer], new Set(['newer']))).toEqual([])
    const many = Array.from({ length: 8 }, (_, index) => video({ id: `v${index}`, published_at: 1_700_000_000 + index }))
    expect(pickDailyIntake(many, new Set())).toHaveLength(7)
  })

  it('does not treat a picture as intake, and marks other video models not runnable', () => {
    expect(toShowcaseDraft(video({ results: { raw: { type: 'image', url: 'https://cdn.example/a.webp' } } }))).toBeNull()
    const other = toShowcaseDraft(video({ job_set_type: 'wan2_5_video' }))
    expect(other?.runnable).toBe(false)
    expect(other?.modelKey).toBeNull()
  })

  it('publishes a card whose preview is ours, never the source video', () => {
    const draft = toShowcaseDraft(video({ params: { ...video().params, prompt: 'x'.repeat(6000) } }))
    expect(draft?.customerPrompt).toHaveLength(5000)
    expect(draft?.prompt).toHaveLength(6000)
    expect(OWNED_SHOWCASE_POSTER.startsWith('/inspiration/')).toBe(true)
    expect(OWNED_SHOWCASE_POSTER).not.toMatch(/^https?:/)
  })

  it('allows writes only when the URL is the staging database', () => {
    expect(stagingDatabaseAllowsWrites(`https://db.example/${STAGING_SUPABASE_REF}`)).toBe(true)
    expect(stagingDatabaseAllowsWrites('https://db.example/production')).toBe(false)
    expect(stagingDatabaseAllowsWrites(undefined)).toBe(false)
    expect(intakeHasStarted(SHOWCASE_INTAKE_START_MS - 1)).toBe(false)
    expect(intakeHasStarted(SHOWCASE_INTAKE_START_MS)).toBe(true)
    const stagingUrl = `https://db.example/${STAGING_SUPABASE_REF}`
    expect(stagingWriteTarget({ publicUrl: 'https://db.example/production', serviceKey: 'live', stagingUrl, stagingKey: 'stage' })).toEqual({ url: stagingUrl, key: 'stage' })
    expect(stagingWriteTarget({ publicUrl: 'https://db.example/production', serviceKey: 'live' })).toBeNull()
  })
})
