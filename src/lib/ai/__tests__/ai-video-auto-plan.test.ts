import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_VIDEO_MODELS, getVisibleModelGroups } from '@/lib/ai/ai-video-models'
import {
  autoVideoInputsSchema, autoVideoPlanSchema, autoVideoRouterCandidateSchema,
  type AutoVideoInputs, type AutoVideoReferenceUse,
} from '@/lib/ai/ai-video-auto-contracts'
import {
  AUTO_VIDEO_CAPABILITIES, autoVideoCandidateFailureReason, autoVideoInputFingerprint, deterministicAutoVideoPlan,
  eligibleAutoVideoCapabilities, getAutoVideoModelAvailability, normalizeAutoVideoCandidate,
  submissionDraftFromAutoPlan,
} from '@/lib/ai/ai-video-auto-plan'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'

const { accountCount } = vi.hoisted(() => ({ accountCount: vi.fn(() => 2) }))
vi.mock('@/lib/ai/byteplus-accounts', () => ({ getAccountCount: accountCount }))

const allAvailable = { byteplus: true, google: true, dashscope: true, kling: true, minimax: false, higgsfield: false }
const noneAvailable = { byteplus: false, google: false, dashscope: false, kling: false, minimax: false, higgsfield: false }
function inputs(...types: Array<'image' | 'video' | 'audio'>): AutoVideoInputs {
  return {
    prompt: 'A quiet tracking shot',
    references: types.map((type, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      type, url: `https://project.supabase.co/storage/v1/object/public/ai_videos/user/uploads/${index}`,
      ...(type !== 'image' && { durationSec: 5 }),
    })),
  }
}
function candidate(model: string, operation: string, ...uses: AutoVideoReferenceUse[]) {
  return { model, operation, referenceUses: uses.map((use, referenceIndex) => ({ referenceIndex, use })) }
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); accountCount.mockReturnValue(2) })

describe('Auto input boundaries', () => {
  it('accepts paired advisory video dimensions and rejects malformed or non-video dimensions', () => {
    const reference = inputs('video').references[0]
    expect(autoVideoInputsSchema.safeParse({ ...inputs(), references: [{ ...reference, width: 1920, height: 1080 }] }).success).toBe(true)
    for (const dimensions of [{ width: 1920 }, { height: 1080 }, { width: 0, height: 1080 },
      { width: 1920.5, height: 1080 }, { width: 65_536, height: 1080 }, { width: Infinity, height: 1080 },
      { width: '1920', height: 1080 }]) {
      expect(autoVideoInputsSchema.safeParse({ ...inputs(), references: [{ ...reference, ...dimensions }] }).success).toBe(false)
    }
    expect(autoVideoInputsSchema.safeParse({ ...inputs(), references: [{ ...reference, type: 'audio', width: 1920, height: 1080 }] }).success).toBe(false)
  })

  it('trims prompts and rejects unknown input, reference, candidate, and assignment fields', () => {
    expect(autoVideoInputsSchema.parse({ ...inputs(), prompt: '  A shot  ' }).prompt).toBe('A shot')
    for (const value of [
      { ...inputs(), prompt: ' ' }, { ...inputs(), prompt: 'a'.repeat(5001) },
      { ...inputs(), callbackUrl: 'https://example.com' },
      { ...inputs('image'), references: [{ ...inputs('image').references[0], thumbnail: 'data:image/jpeg' }] },
      { ...inputs('video'), references: [{ ...inputs('video').references[0], durationSec: Infinity }] },
      { ...inputs('image'), references: [{ ...inputs('image').references[0], id: 'not-a-uuid' }] },
      { ...inputs('image'), references: [{ ...inputs('image').references[0], url: 'relative.png' }] },
    ]) expect(autoVideoInputsSchema.safeParse(value).success).toBe(false)
    for (const value of [
      { ...candidate('seedance-2-0', 'create'), options: { quantity: 9 } },
      { ...candidate('seedance-2-0', 'create'), reason: 'untrusted prose' },
      { model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'first_frame' }] },
      { model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference', url: 'https://example.com' }] },
    ]) expect(autoVideoRouterCandidateSchema.safeParse(value).success).toBe(false)
  })

  it('enforces 9 image, 3 video, 3 audio, and 12 total caps, plus unique reference IDs', () => {
    expect(autoVideoInputsSchema.safeParse(inputs(...Array(9).fill('image'), ...Array(3).fill('audio'))).success).toBe(true)
    for (const value of [inputs(...Array(10).fill('image')), inputs(...Array(4).fill('video')),
      inputs(...Array(4).fill('audio')), inputs(...Array(9).fill('image'), ...Array(3).fill('video'), 'audio'),
      { ...inputs('image'), references: [inputs('image').references[0], inputs('image').references[0]] },
    ]) expect(autoVideoInputsSchema.safeParse(value).success).toBe(false)
  })
})

describe('Auto capability policy', () => {
  it.each([undefined, { width: 1920, height: 1080 }, { width: 1280, height: 720 }])('never treats advisory dimensions %j as proof of Seedance eligibility', dimensions => {
    const input = { ...inputs('video'), references: [{ ...inputs('video').references[0], ...dimensions }] }
    const cards = eligibleAutoVideoCapabilities(input, allAvailable)
    expect(cards.map(card => card.model)).toContain('gemini-omni-flash')
    expect(cards.some(card => card.model.startsWith('seedance-'))).toBe(false)
    for (const model of ['seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini', 'seedance-2-5']) {
      expect(() => normalizeAutoVideoCandidate(candidate(model, 'reference_guided', 'reference_video'), input, allAvailable)).toThrow()
    }
  })

  it('requires configuration again after advisory dimensions change or disappear', () => {
    const input = { ...inputs('video'), references: [{ ...inputs('video').references[0], width: 1920, height: 1080 }] }
    const plan = normalizeAutoVideoCandidate(candidate('gemini-omni-flash', 'edit_video', 'edit_video'), input, allAvailable)
    for (const changed of [inputs('video'), { ...input, references: [{ ...input.references[0], width: 1280, height: 720 }] }]) {
      expect(() => submissionDraftFromAutoPlan(plan, changed, allAvailable)).toThrow()
    }
    expect(submissionDraftFromAutoPlan(plan, input, allAvailable).options).not.toHaveProperty('width')
  })

  it('makes an explicit decision for every visible model', () => {
    const visible = getVisibleModelGroups().flatMap(group => group.models)
    const manualOnly = visible.filter(id => id.startsWith('genjutsu-') || id.startsWith('minimax-'))
    expect(manualOnly).toEqual(['minimax-h3-max', 'minimax-h3-max-reference', 'genjutsu-motion-transfer', 'genjutsu-object-swap', 'genjutsu-restyle', 'genjutsu-light-motion-transfer', 'genjutsu-light-object-swap'])
    expect(visible.filter(id => !manualOnly.includes(id)).sort()).toEqual(Object.keys(AUTO_VIDEO_CAPABILITIES).sort())
    expect(() => normalizeAutoVideoCandidate(candidate('genjutsu-restyle', 'create'), inputs(), allAvailable)).toThrow()
    const fixtures = [
      ['seedance-2-5', [], 'create'], ['seedance-2-0', [], 'create'],
      ['gemini-omni-flash', ['video'], 'edit_video'],
      ['happyhorse-1.1-t2v', [], 'create'], ['happyhorse-1.1-i2v', ['image'], 'animate_image'],
      ['happyhorse-1.1-r2v', ['image'], 'reference_guided'],
      ['wan3.0-t2v', [], 'create'], ['wan3.0-i2v', ['image'], 'animate_image'],
      ['wan3.0-r2v', ['image'], 'reference_guided'],
      ['kling-3-0', [], 'create'], ['kling-3-0-turbo', [], 'create'],
      ['kling-3-0-omni', ['image'], 'reference_guided'], ['kling-3-0-motion', ['image', 'video'], 'motion_transfer'],
    ] as const
    for (const [model, types, operation] of fixtures) {
      expect(eligibleAutoVideoCapabilities(inputs(...types), allAvailable)).toContainEqual(expect.objectContaining({ model, operations: expect.arrayContaining([operation]) }))
    }
  })

  it('excludes hidden, unconfigured, unknown, prototype, and unready models', () => {
    expect(eligibleAutoVideoCapabilities(inputs(), noneAvailable)).toEqual([])
    for (const model of ['seedance-1-5', 'seedance-2-0-fast', 'seedance-2-0-mini', 'happyhorse-1.0-t2v', 'wan2.7-t2v', 'invented', '__proto__', 'constructor']) {
      expect(() => normalizeAutoVideoCandidate(candidate(model, 'create'), inputs(), allAvailable)).toThrow()
    }
    expect(() => normalizeAutoVideoCandidate(candidate('seedance-2-0', 'create'), inputs(), noneAvailable)).toThrow()
    Object.defineProperty(AI_VIDEO_MODELS['seedance-2-0'], 'readiness', { value: 'pricing-pending', configurable: true })
    try {
      expect(eligibleAutoVideoCapabilities(inputs(), allAvailable).map(card => card.model)).not.toContain('seedance-2-0')
    } finally { Reflect.deleteProperty(AI_VIDEO_MODELS['seedance-2-0'], 'readiness') }
  })

  it('uses account count and only each provider key for live availability', () => {
    vi.stubEnv('DASHSCOPE_API_KEY', '')
    vi.stubEnv('GEMINI_API_KEY', 'gemini-test-key')
    vi.stubEnv('KLING_API_KEY', '')
    expect(getAutoVideoModelAvailability()).toEqual({ byteplus: true, google: true, dashscope: false, kling: false, minimax: false, higgsfield: false })
    accountCount.mockReturnValue(0)
    vi.stubEnv('DASHSCOPE_API_KEY', 'dashscope-test-key')
    vi.stubEnv('GEMINI_API_KEY', '')
    vi.stubEnv('KLING_API_KEY', 'kling-test-key')
    expect(getAutoVideoModelAvailability()).toEqual({ byteplus: false, google: false, dashscope: true, kling: true, minimax: false, higgsfield: false })
  })

  it('rejects omitted, duplicate, out-of-range, wrong-type and mismatched-operation assignments', () => {
    const image = inputs('image')
    for (const value of [
      candidate('seedance-2-0', 'reference_guided'),
      candidate('seedance-2-0', 'reference_guided', 'visual_reference', 'visual_reference'),
      candidate('seedance-2-0', 'reference_guided', 'audio_reference'),
      candidate('seedance-2-0', 'create', 'visual_reference'),
      candidate('seedance-2-0', 'animate_image', 'source_image'),
      { ...candidate('seedance-2-0', 'reference_guided'), referenceUses: [{ referenceIndex: 2, use: 'visual_reference' }] },
      { ...candidate('seedance-2-0', 'reference_guided'), referenceUses: [{ referenceIndex: 0, use: 'first_frame' }] },
    ]) expect(() => normalizeAutoVideoCandidate(value, image, allAvailable)).toThrow()
    expect(() => normalizeAutoVideoCandidate({ ...candidate('seedance-2-0', 'reference_guided'), referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }, { referenceIndex: 0, use: 'visual_reference' }] }, inputs('image', 'image'), allAvailable)).toThrow()
  })

  it('classifies reference assignments separately from unknown normalization failures', () => {
    let assignmentError: unknown
    try { normalizeAutoVideoCandidate(candidate('seedance-2-0', 'reference_guided', 'audio_reference'), inputs('image'), allAvailable) }
    catch (error) { assignmentError = error }

    expect(autoVideoCandidateFailureReason(assignmentError)).toBe('reference_assignment')
    expect(autoVideoCandidateFailureReason(new Error('PRIVATE_NORMALIZATION_FAILURE'))).toBe('normalization_failure')
  })

  it('never offers R2V video references that existing media conversion would retype as images', () => {
    for (const model of ['wan3.0-r2v', 'happyhorse-1.1-r2v']) {
      expect(() => normalizeAutoVideoCandidate(candidate(model, 'reference_guided', 'reference_video'), inputs('video'), allAvailable)).toThrow()
    }
  })

  it('derives media limits from existing model validation and enforces companion and duration contracts', () => {
    for (const [model, count] of [['gemini-omni-flash', 5], ['kling-3-0-omni', 8], ['wan3.0-r2v', 6]] as const) {
      expect(() => normalizeAutoVideoCandidate(candidate(model, 'reference_guided', ...Array(count).fill('visual_reference')), inputs(...Array(count).fill('image')), allAvailable)).toThrow()
    }
    expect(() => normalizeAutoVideoCandidate(candidate('seedance-2-0', 'reference_guided', 'audio_reference'), inputs('audio'), allAvailable)).toThrow()
    expect(() => normalizeAutoVideoCandidate(candidate('seedance-2-0', 'reference_guided', 'reference_video', 'reference_video', 'reference_video'), { ...inputs('video', 'video', 'video'), references: inputs('video', 'video', 'video').references.map(ref => ({ ...ref, durationSec: 6 })) }, allAvailable)).toThrow()
  })

  it('admits complete reference sets at the supported limits', () => {
    const maximum = inputs(...Array(9).fill('image'), ...Array(3).fill('audio'))
    expect(deterministicAutoVideoPlan(maximum, allAvailable).referenceUses).toHaveLength(12)
    expect(() => deterministicAutoVideoPlan(inputs('video', 'video', 'video'), allAvailable)).toThrow()
    for (const [model, count] of [['gemini-omni-flash', 4], ['kling-3-0-omni', 7], ['wan3.0-r2v', 5]] as const) {
      expect(normalizeAutoVideoCandidate(candidate(model, 'reference_guided', ...Array(count).fill('visual_reference')), inputs(...Array(count).fill('image')), allAvailable).referenceUses).toHaveLength(count)
    }
  })
})

describe('Auto plan materialization', () => {
  it.each([
    ['seedance-2-0', 'reference_guided', ['image', 'audio'], ['visual_reference', 'audio_reference'], { references: [{ type: 'image', role: 'reference_image' }, { type: 'audio', role: 'reference_audio' }] }],
    ['wan3.0-i2v', 'animate_image', ['image'], ['source_image'], { imgUrl: expect.any(String) }],
    ['happyhorse-1.1-r2v', 'reference_guided', ['image'], ['character_reference'], { media: [{ type: 'image', url: expect.any(String) }] }],
    ['gemini-omni-flash', 'reference_guided', ['image'], ['visual_reference'], { referenceUrls: [expect.any(String)] }],
    ['gemini-omni-flash', 'edit_video', ['video'], ['edit_video'], { editVideoUrl: expect.any(String) }],
    ['kling-3-0-omni', 'reference_guided', ['image'], ['character_reference'], { referenceImageUrls: [expect.any(String)] }],
    ['kling-3-0-motion', 'motion_transfer', ['image', 'video'], ['appearance_image', 'motion_video'], { motionImageUrl: expect.any(String), motionVideoUrl: expect.any(String), characterOrientation: 'video' }],
  ] as const)('maps %s %s to the existing submission options', (model, operation, types, uses, options) => {
    const input = inputs(...types)
    const plan = normalizeAutoVideoCandidate(candidate(model, operation, ...uses), input, allAvailable)
    const draft = submissionDraftFromAutoPlan(plan, input, allAvailable)
    expect(draft.options).toMatchObject(options)
    expect(draft.options.quantity).toBe(1)
    const normalized = normalizeVideoSubmission(draft, { pricingMode: 'auto_conservative' })
    expect(normalized).toMatchObject({ ok: true, value: { quantity: 1, totalCost: plan.estimatedCredits } })
    if (normalized.ok) expect(normalized.value.referencedUploads.map(ref => ref.type)).toEqual(types)
    expect(autoVideoPlanSchema.safeParse(plan).success).toBe(true)
    expect(JSON.stringify(plan)).not.toMatch(/https:|callback|safetyIdentifier|thumbnail|providerOptions/)
  })

  it('uses registry defaults and public settings that describe provider-determined output honestly', () => {
    expect(normalizeAutoVideoCandidate(candidate('seedance-2-0', 'create'), inputs(), allAvailable)).toMatchObject({ quantity: 1, settings: { duration: 5, ratio: 'adaptive', resolution: '720p', audio: 'generated' }, estimatedCredits: 184, estimateKind: 'exact' })
    expect(normalizeAutoVideoCandidate(candidate('gemini-omni-flash', 'edit_video', 'edit_video'), inputs('video'), allAvailable)).toMatchObject({ settings: { duration: 'provider_determined', ratio: 'source_derived', audio: 'native' }, estimatedCredits: 246, estimateKind: 'maximum_hold' })
    expect(normalizeAutoVideoCandidate(candidate('kling-3-0-motion', 'motion_transfer', 'appearance_image', 'motion_video'), inputs('image', 'video'), allAvailable)).toMatchObject({ settings: { duration: 'provider_determined', ratio: 'source_derived', audio: 'original' }, estimatedCredits: 918, estimateKind: 'maximum_hold' })
  })

  it('does not accept short claimed durations as a substitute for verified Seedance video dimensions', () => {
    for (const model of ['seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini', 'seedance-2-5']) {
      const planAt = (durationSec: number) => normalizeAutoVideoCandidate(candidate(model, 'reference_guided', 'reference_video'), { ...inputs('video'), references: [{ ...inputs('video').references[0], durationSec }] }, allAvailable)
      expect(() => planAt(2)).toThrow()
      expect(() => planAt(15)).toThrow()
    }
  })

  it('does not approve a Seedance video with missing browser metadata', () => {
    const input = inputs('video')
    delete input.references[0].durationSec
    expect(() => normalizeAutoVideoCandidate(candidate('seedance-2-0', 'reference_guided', 'reference_video'), input, allAvailable)).toThrow()
  })

  it('canonicalizes assignments and rejects stale or tampered plans before drafting', () => {
    const input = inputs('image', 'image')
    const selection = candidate('seedance-2-0', 'reference_guided', 'visual_reference', 'character_reference')
    const plan = normalizeAutoVideoCandidate({ ...selection, referenceUses: selection.referenceUses.toReversed() }, input, allAvailable)
    expect(plan.referenceUses).toEqual(selection.referenceUses)
    for (const value of [{ ...plan, quantity: 2 }, { ...plan, estimatedCredits: 0 }, { ...plan, settings: { ...plan.settings, duration: 15 } }, { ...plan, providerOptions: { callbackUrl: 'https://example.com' } }]) {
      expect(() => submissionDraftFromAutoPlan(value, input, allAvailable)).toThrow()
    }
    expect(() => submissionDraftFromAutoPlan(plan, { ...input, prompt: 'Changed' }, allAvailable)).toThrow()
    expect(() => submissionDraftFromAutoPlan(plan, input, noneAvailable)).toThrow()
  })

  it('requires configuration again after a registry default changes', () => {
    const plan = normalizeAutoVideoCandidate(candidate('seedance-2-0', 'create'), inputs(), allAvailable)
    const duration = AI_VIDEO_MODELS['seedance-2-0'].options.duration
    const original = Object.getOwnPropertyDescriptor(duration, 'default')!
    Object.defineProperty(duration, 'default', { value: 6, configurable: true })
    try { expect(() => submissionDraftFromAutoPlan(plan, inputs(), allAvailable)).toThrow() }
    finally { Object.defineProperty(duration, 'default', original) }
  })

  it('accepts Configure fallback warnings without weakening the plan comparison', () => {
    const input = inputs()
    const plan = deterministicAutoVideoPlan(input, allAvailable)
    const warned = { ...plan, warnings: [...plan.warnings, 'Automatic recommendation fallback was used.'] }
    expect(submissionDraftFromAutoPlan(warned, input, allAvailable)).toEqual(submissionDraftFromAutoPlan(plan, input, allAvailable))
    for (const changed of [
      { ...warned, estimatedCredits: plan.estimatedCredits + 1 },
      { ...warned, settings: { ...plan.settings, duration: 15 } },
      { ...warned, inputFingerprint: '0'.repeat(64) },
      { ...warned, referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }] },
      { ...warned, source: 'untrusted' },
    ]) expect(() => submissionDraftFromAutoPlan(changed, input, allAvailable)).toThrow()
  })

  it('fingerprints trimmed prompt plus ordered URL/type/duration and policy, excluding client UUIDs', () => {
    expect(autoVideoInputFingerprint(inputs())).toBe('0e332d86cadea37782c7d307163aa084077ac15e37829e9ebcb50aeb4288b0cd')
    const input = inputs('image', 'video')
    const fingerprint = autoVideoInputFingerprint(input)
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(autoVideoInputFingerprint({ ...input, prompt: ` ${input.prompt} ` })).toBe(fingerprint)
    expect(autoVideoInputFingerprint({ ...input, references: input.references.map(ref => ({ ...ref, id: crypto.randomUUID() })) })).toBe(fingerprint)
    for (const value of [{ ...input, prompt: 'Another shot' }, { ...input, references: input.references.toReversed() }, { ...input, references: input.references.map(ref => ({ ...ref, durationSec: 7 })) }, { ...input, references: input.references.map(ref => ({ ...ref, url: `${ref.url}x` })) }, { ...input, references: input.references.map(ref => ({ ...ref, type: 'audio' as const })) }]) {
      expect(autoVideoInputFingerprint(value)).not.toBe(fingerprint)
    }
  })
})

describe('locked file jobs', () => {
  it.each([
    [[], 'seedance-2-5', 'create', [], { duration: 5, ratio: 'adaptive', resolution: '480p', audio: 'generated' }, 182, 'provider_reconciled'],
    [['image'], 'seedance-2-5', 'reference_guided', ['visual_reference'], { resolution: '480p', audio: 'generated' }, 182, 'provider_reconciled'],
    [['image', 'audio'], 'seedance-2-5', 'reference_guided', ['visual_reference', 'audio_reference'], { resolution: '480p', audio: 'reference' }, 182, 'provider_reconciled'],
    [['video'], 'gemini-omni-flash', 'edit_video', ['edit_video'], { duration: 'provider_determined', ratio: 'source_derived', resolution: '720p', audio: 'native' }, 246, 'maximum_hold'],
    [['image', 'video'], 'kling-3-0-motion', 'motion_transfer', ['appearance_image', 'motion_video'], { duration: 'provider_determined', audio: 'original' }, 918, 'maximum_hold'],
  ] as const)('maps %j to %s', (types, model, operation, uses, settings, credits, estimateKind) => {
    const input = inputs(...types)
    const plan = deterministicAutoVideoPlan(input, allAvailable)
    expect(plan).toMatchObject({ source: 'deterministic', model, operation, estimatedCredits: credits, estimateKind, settings })
    expect(plan.referenceUses.map(ref => ref.use)).toEqual(uses)
    expect(deterministicAutoVideoPlan(input, allAvailable)).toEqual(plan)
  })

  it('uses the next preference-list model when Seedance 2.5 is unavailable', () => {
    expect(deterministicAutoVideoPlan(inputs(), { ...allAvailable, byteplus: false }).model).toBe('gemini-omni-flash')
  })

  it('names the mixes that cannot be made', () => {
    expect(() => deterministicAutoVideoPlan(inputs('audio', 'audio'), allAvailable)).toThrow(/2 audio files/)
    expect(() => deterministicAutoVideoPlan(inputs('video', 'video', 'video'), allAvailable)).toThrow(/3 videos/)
    expect(() => deterministicAutoVideoPlan(inputs('image', 'video', 'audio'), allAvailable)).toThrow(/picture, a video, and audio/)
  })

  // ENG-1743: Wan 3.0 Prime ignores a custom soundtrack, so Auto never sends audio to Wan 3.0.
  it('asks for a picture beside a lone soundtrack, and never gives Wan 3.0 audio', () => {
    expect(() => deterministicAutoVideoPlan(inputs('audio'), allAvailable)).toThrow('To use your own audio, add a picture too.')
    for (const model of ['wan3.0-t2v', 'wan3.0-i2v'] as const) {
      expect(() => normalizeAutoVideoCandidate(candidate(model, 'attach_audio', 'audio_track'), inputs('audio'), allAvailable)).toThrow()
      expect(() => normalizeAutoVideoCandidate(candidate(model, 'attach_audio', 'source_image', 'audio_track'), inputs('image', 'audio'), allAvailable)).toThrow()
    }
    expect(deterministicAutoVideoPlan(inputs('image', 'audio'), allAvailable)).toMatchObject({ model: 'seedance-2-5', referenceUses: [{ use: 'visual_reference' }, { use: 'audio_reference' }] })
  })

  it('fails when no available model can do the job', () => {
    for (const [input, available] of [
      [inputs('image'), noneAvailable],
      [inputs('video'), { ...noneAvailable, google: false }],
      [inputs('image', 'video'), { ...noneAvailable, kling: false }],
      [inputs(), noneAvailable],
    ] as const) expect(() => deterministicAutoVideoPlan(input, available)).toThrow(/No available model/)
  })
})
