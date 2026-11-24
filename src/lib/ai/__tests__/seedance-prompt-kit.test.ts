import { describe, it, expect } from 'vitest'
import {
  refToken,
  constraintTail,
  withConstraintTail,
  seedancePromptWithNegatives,
  negativesList,
  applyCameraPhrase,
  applyCameraAssets,
  cameraAssetsFromSeedanceRefs,
  CAMERA_VOCAB,
  stripCameraPhrase,
  stripCameraAssets,
  cameraPhrase,
  cameraMovesFor,
  STYLE_NEGATIVES,
} from '../seedance-prompt-kit'

describe('refToken', () => {
  it('emits the canonical @-prefixed token (not square brackets)', () => {
    expect(refToken('Image', 1)).toBe('@Image 1')
    expect(refToken('Video', 2)).toBe('@Video 2')
    expect(refToken('Audio', 3)).toBe('@Audio 3')
  })
  it('never emits the retired [Image N] bracket form', () => {
    const t = refToken('Image', 1)
    expect(t).not.toContain('[')
    expect(t).not.toContain(']')
  })
})

describe('constraintTail', () => {
  it('starts with an inline "Avoid:" line (Seedance 2.0 has no negative_prompt field)', () => {
    expect(constraintTail()).toMatch(/^Avoid:/)
  })
  it('always includes the audit-added duplication + object-physics negatives', () => {
    const tail = constraintTail()
    expect(tail).toContain('duplicate or cloned subjects')
    expect(tail).toContain('warping or melting objects')
  })
  it('pins subject count when a subject is given (the A/B fix)', () => {
    expect(constraintTail({ subject: 'car' })).toContain('exactly one car')
  })
  it('falls back to a generic count clause with no subject', () => {
    expect(constraintTail()).toContain('exactly one of each subject')
  })
  it('prepends style-aware negatives when a visual style is given', () => {
    expect(constraintTail({ visualStyle: 'cinematic' })).toContain(STYLE_NEGATIVES.cinematic)
    // anime style should NOT carry the cinematic negatives
    expect(constraintTail({ visualStyle: 'anime' })).not.toContain('doll face')
  })
  it('adds the i2v first-frame-preservation clause only when i2v is set', () => {
    expect(constraintTail({ i2v: true })).toContain('apply only the described camera movement')
    expect(constraintTail()).not.toContain('apply only the described camera movement')
  })
})

describe('negativesList', () => {
  it('joins style + motion + the audit-added dedup & object-physics fragments (no Avoid/Keep wrapper)', () => {
    const list = negativesList({ visualStyle: 'cinematic' })
    expect(list).toContain(STYLE_NEGATIVES.cinematic)      // style
    expect(list).toContain('deformed hands')                // motion
    expect(list).toContain('duplicate or cloned subjects')  // dedup (new)
    expect(list).toContain('warping or melting objects')    // object-physics (new)
    expect(list).not.toMatch(/Avoid:|Keep /)               // fragments only
  })
  it('omits style negatives when no visual style is given', () => {
    expect(negativesList()).not.toContain(STYLE_NEGATIVES.cinematic)
  })
})

describe('withConstraintTail', () => {
  it('appends the tail to a plain prompt', () => {
    const out = withConstraintTail('a red car drives down a road')
    expect(out).toContain('a red car drives down a road')
    expect(out).toContain('Avoid:')
    expect(out).toContain('duplicate or cloned subjects')
  })
  it('is idempotent — leaves a prompt that already has an Avoid line untouched (no double-negating)', () => {
    const storyPrompt = 'a woman turns to camera. Sound: room tone. Avoid: morphing faces, flicker'
    expect(withConstraintTail(storyPrompt)).toBe(storyPrompt)
  })
  it('passes subject through to pin count', () => {
    expect(withConstraintTail('a car', { subject: 'car' })).toContain('exactly one car')
  })
})

describe('CAMERA_VOCAB', () => {
  it('holds the probe-validated moves plus the slow low-band additions, each with a phrase + intent', () => {
    expect(CAMERA_VOCAB).toHaveLength(13)
    for (const m of CAMERA_VOCAB) {
      expect(m.key).toBeTruthy()
      expect(m.phrase).toBeTruthy()
      expect(m.intent).toBeTruthy()
    }
  })
  it('has unique keys', () => {
    const keys = CAMERA_VOCAB.map(m => m.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('cameraPhrase resolves a known key and returns undefined otherwise', () => {
    expect(cameraPhrase('orbit_cw')).toContain('orbit clockwise')
    expect(cameraPhrase('does_not_exist')).toBeUndefined()
  })
  it('applyCameraPhrase replaces a previous Camera sentence instead of stacking', () => {
    const once = applyCameraPhrase('A chef plates a dish.', 'static locked-off shot, no camera movement')
    expect(once).toBe('A chef plates a dish. Camera: static locked-off shot, no camera movement.')
    const twice = applyCameraPhrase(once, 'orbit clockwise around the subject')
    expect(twice).toBe('A chef plates a dish. Camera: orbit clockwise around the subject.')
    expect(twice.match(/Camera:/g)).toHaveLength(1)
    expect(stripCameraPhrase(twice)).toBe('A chef plates a dish.')
  })
  it('maps Seedance uploads by role without restating the photo', () => {
    const assets = cameraAssetsFromSeedanceRefs([
      { type: 'image', role: 'reference_image' },
      { type: 'image', role: 'last_frame' },
      { type: 'image', role: 'first_frame' },
      { type: 'video', role: 'reference_video' },
    ])
    const once = applyCameraPhrase(
      'A chef plates a dish.',
      'orbit clockwise around the subject',
      assets,
      { refTokens: true },
    )
    expect(once).toBe(
      'A chef plates a dish. Assets: @Image 1 as the first frame; @Image 2 as the last frame; @Image 3 as a subject or scene reference; @Video 1 as an action and camera reference. Camera: orbit clockwise around the subject.',
    )
    const swapped = applyCameraPhrase(once, 'a slow, almost imperceptible push in toward the subject', assets, { refTokens: true })
    expect(swapped.match(/Assets:/g)).toHaveLength(1)
    expect(swapped.match(/Camera:/g)).toHaveLength(1)
    expect(swapped).toContain('Camera: a slow, almost imperceptible push in toward the subject.')
    expect(stripCameraAssets(stripCameraPhrase(swapped))).toBe('A chef plates a dish.')
  })
  it('names uploads in plain language when the model does not take @Image tokens', () => {
    expect(applyCameraPhrase(
      'Hold on the speaker.',
      'static locked-off shot, no camera movement',
      [{ kind: 'Image', purpose: 'first_frame' }],
    )).toBe(
      'Hold on the speaker. Assets: the uploaded first frame. Camera: static locked-off shot, no camera movement.',
    )
  })
  it('applyCameraAssets replaces the mapping when uploads change', () => {
    const withFirst = applyCameraAssets('A calm scene.', [{ kind: 'Image', purpose: 'first_frame' }], { refTokens: true })
    expect(withFirst).toBe('A calm scene. Assets: @Image 1 as the first frame.')
    const withBoth = applyCameraAssets(withFirst, [
      { kind: 'Image', purpose: 'first_frame' },
      { kind: 'Image', purpose: 'last_frame' },
    ], { refTokens: true })
    expect(withBoth).toBe('A calm scene. Assets: @Image 1 as the first frame; @Image 2 as the last frame.')
    expect(applyCameraAssets(withBoth, [])).toBe('A calm scene.')
  })
  it('every move carries an intensity band + emotional effect', () => {
    for (const m of CAMERA_VOCAB) {
      expect(['low', 'med', 'high']).toContain(m.intensity)
      expect(m.effect.length).toBeGreaterThan(0)
    }
  })
  it('cameraMovesFor returns only moves in the requested band', () => {
    expect(cameraMovesFor('low').every(m => m.intensity === 'low')).toBe(true)
    expect(cameraMovesFor('high').length).toBeGreaterThan(0)
    expect(cameraMovesFor('static' as never)).toEqual([])
  })
  it('the low band carries slow still-family moves, not just static', () => {
    const lowKeys = cameraMovesFor('low').map(m => m.key)
    expect(lowKeys).toContain('static')
    expect(lowKeys).toContain('slow_push_in')
    expect(lowKeys).toContain('slow_pull_out')
    expect(lowKeys).toContain('slow_drift')
  })
})

describe('ENG-2268 seedancePromptWithNegatives', () => {
  it('is the plain constraint tail with no negative prompt', () => {
    expect(seedancePromptWithNegatives('A bottle on a desk.', null)).toBe(withConstraintTail('A bottle on a desk.'))
  })

  it('leads the Avoid list with the negative prompt instead of dropping it', () => {
    const sent = seedancePromptWithNegatives('A bottle on a desk.', 'warped or deformed hands, flicker.')
    expect(sent).toMatch(/^A bottle on a desk\. Avoid: warped or deformed hands, flicker, morphing/)
    expect(sent.match(/Avoid:/g)).toHaveLength(1)
    expect(sent).toContain('Keep exactly one of each subject')
  })

  it('adds the negative as its own line when the prompt brings its own Avoid line', () => {
    expect(seedancePromptWithNegatives('A bottle. Avoid: smoke.', 'flicker')).toBe('A bottle. Avoid: smoke.\n\nAvoid: flicker')
  })

  it('does not add a negative the prompt already carries', () => {
    const once = seedancePromptWithNegatives('A bottle.', 'flicker')
    expect(seedancePromptWithNegatives(once, 'flicker')).toBe(once)
  })
})
