import { describe, it, expect } from 'vitest'
import { decideCameraMove, cameraGuidance, allowedCameraKeys, resolveEchoedCameraMove } from '../emotion'
import { CAMERA_VOCAB } from '@/lib/ai/seedance-prompt-kit'

// Throws rather than returning undefined on an unknown key. The band assertions
// below are all negative (`.not.toBe('high')`), so a helper that failed open would
// pass for a typo'd or non-vocab key — green while the decider was broken.
const bandOf = (key: string) => {
  const mv = CAMERA_VOCAB.find(m => m.key === key)
  if (!mv) throw new Error(`bandOf: "${key}" is not a CAMERA_VOCAB key`)
  return mv.intensity
}
const HIGH_BAND = ['whip_pan', 'crash_zoom_in', 'infinite_zoom']
const VOCAB_KEYS = new Set(CAMERA_VOCAB.map(m => m.key))
// Every (family × arousal) branch pickCameraKeys can take, driven through real moods.
const ALL_BRANCHES: Array<[string, number, 'positive' | 'negative' | 'neutral']> = [
  ['crushing devastation', 9, 'negative'], ['crushing devastation', 5, 'negative'], ['crushing devastation', 2, 'negative'],
  ['suffocating tension', 9, 'negative'], ['suffocating tension', 5, 'negative'], ['suffocating tension', 2, 'negative'],
  ['tender, intimate', 8, 'positive'], ['tender, intimate', 5, 'positive'], ['tender, intimate', 2, 'positive'],
  ['frantic panic', 9, 'negative'], ['frantic panic', 5, 'negative'], ['frantic panic', 2, 'negative'],
  ['triumphant catharsis', 10, 'positive'], ['triumphant catharsis', 5, 'positive'], ['triumphant catharsis', 2, 'positive'],
  ['playful mischief', 9, 'positive'], ['playful mischief', 5, 'positive'], ['playful mischief', 2, 'positive'],
  ['curious', 9, 'neutral'], ['curious', 5, 'neutral'], ['curious', 2, 'neutral'],
  ['curious', 9, 'positive'], ['curious', 9, 'negative'],
]

describe('decideCameraMove — still families never go fast at high intensity', () => {
  it('grief @9 → static/slow, never a high-band move (the audited bug)', () => {
    const d = decideCameraMove('crushing devastation', 9, 'negative')!
    expect(d.key).toBe('static')
    expect(bandOf(d.key)).not.toBe('high')
    for (const k of d.alternates) expect(HIGH_BAND).not.toContain(k)
  })
  it('restrained tension @8 → held static', () => {
    const d = decideCameraMove('suffocating tension', 8, 'negative')!
    expect(d.key).toBe('static')
    expect(bandOf(d.key)).not.toBe('high')
  })
  it('tender @8 → a slow push-in (still, intimate)', () => {
    const d = decideCameraMove('tender, intimate', 8, 'positive')!
    expect(d.key).toBe('slow_push_in')
    expect(bandOf(d.key)).toBe('low')
  })
})

describe('decideCameraMove — active families DO scale up at high intensity', () => {
  it('panic @9 → an active move (not static)', () => {
    const d = decideCameraMove('frantic panic', 9, 'negative')!
    expect(d.key).not.toBe('static')
    expect(['whip_pan', 'crash_zoom_in', 'low_tracking']).toContain(d.key)
  })
  it('triumph @10 → a big reveal move, never a crash zoom', () => {
    const d = decideCameraMove('triumphant catharsis', 10, 'positive')!
    expect(['crane_up', 'orbit_cw', 'drone_push_in']).toContain(d.key)
    expect(d.key).not.toBe('crash_zoom_in')
    expect(d.alternates).not.toContain('crash_zoom_in')
  })
})

describe('decideCameraMove — restraint holds the camera even at high intensity', () => {
  it('"simmering vindication" @7 → held slow move, NOT a big crane/orbit', () => {
    const d = decideCameraMove('simmering vindication', 7, 'positive')!
    expect(bandOf(d.key)).toBe('low') // restraint pulls it to the calmest triumph move
    expect(d.key).not.toBe('crane_up')
  })
  it('"seething rage" @9 → still, not an aggressive move', () => {
    const d = decideCameraMove('seething rage', 9, 'negative')!
    expect(bandOf(d.key)).toBe('low')
    expect(HIGH_BAND).not.toContain(d.key)
  })
  it('unrestrained triumph @10 still gets the big reveal (restraint is opt-in)', () => {
    // Passes the title's OWN mood on purpose: this previously asserted against
    // 'triumphant catharsis' (a duplicate of the test above), so it exercised the
    // lever's OFF path and passed while the negated form was broken.
    expect(bandOf(decideCameraMove('unrestrained triumph', 10, 'positive')!.key)).not.toBe('low')
  })
})

describe('decideCameraMove — restraint markers are negation-aware, not bare substrings', () => {
  // A negated mood CONTAINS its own antonym ("unrestrained" ⊃ "restrain"), so bare
  // substring matching held the camera on the most explosive beats there are — the
  // very inversion this decider exists to prevent.
  //
  // The assertion is EQUALITY WITH THE UN-NEGATED MOOD, not a band check. A band
  // check is vacuous here: "uncontrolled panic" mis-read as restrained yields
  // low_tracking (band 'med'), which sails through `.not.toBe('low')` while being
  // exactly the bug. Pinning "the prefix must not change the decision" cannot pass
  // vacuously — it is the actual property.
  it.each([
    ['unrestrained fury', 'fury', 10, 'negative'],
    ['uncontrolled panic', 'panic', 9, 'negative'],
    ['uncontained terror', 'terror', 9, 'negative'],
    ['spicy playful energy', 'playful energy', 8, 'positive'],
  ] as const)('"%s" decides exactly as "%s" — the prefix must not restrain', (negated, plain, i, valence) => {
    expect(decideCameraMove(negated, i, valence)!.key).toBe(decideCameraMove(plain, i, valence)!.key)
  })

  it('genuine restraint markers still fire, including suffixed and mid-phrase forms', () => {
    // Real prod moods (story_episodes.beat_sheet) — the lever must keep working.
    for (const mood of ['simmering vindication', 'quiet triumph', 'cold control, quiet irony', 'grim determination']) {
      expect(bandOf(decideCameraMove(mood, 9, 'positive')!.key)).toBe('low')
    }
  })
})

describe('decideCameraMove — valence gating + backbone fallback', () => {
  it('an ambiguous positive mood is NOT forced to grief (valence gate)', () => {
    // "devastating" is a grief keyword, but on a positive beat it must fall through
    const d = decideCameraMove('devastating satisfaction', 8, 'positive')!
    expect(d.key).not.toBe('static') // not the grief-still result
    expect(bandOf(d.key)).not.toBe('low') // an energetic positive-hi move
  })
  it('no distinct family → arousal backbone: low → static, high → active', () => {
    expect(decideCameraMove('curious', 2, 'neutral')!.key).toBe('static')
    expect(decideCameraMove('curious', 8, 'neutral')!.key).not.toBe('static')
  })
  it('returns null when there is no signal at all', () => {
    expect(decideCameraMove(null, null)).toBeNull()
  })
})

describe('decideCameraMove — every branch emits real vocab keys (the silent-null guard)', () => {
  // pickCameraKeys hardcodes ~20 bare string literals that the compiler cannot check
  // against CAMERA_VOCAB. A typo or a vocab rename makes decideCameraMove return null
  // ("defensive only"), which silently strips the CAMERA prose, the cameraMove schema
  // field AND the CAMERA MOVE hard rule from the storyboard prompt at once — with no
  // error and no log, while generation still reports success. This is the net.
  it.each(ALL_BRANCHES)('%s @%i/%s resolves to real keys + alternates', (mood, intensity, valence) => {
    const d = decideCameraMove(mood, intensity, valence)
    expect(d).not.toBeNull()
    expect(VOCAB_KEYS.has(d!.key)).toBe(true)
    for (const alt of d!.alternates) expect(VOCAB_KEYS.has(alt)).toBe(true)
    expect(d!.phrase).toBeTruthy()
    expect(d!.effect).toBeTruthy()
  })
})

describe('allowedCameraKeys — the offer and the enforcement are one set', () => {
  it('is exactly {key} ∪ alternates ∪ static, deduped', () => {
    const d = decideCameraMove('crushing devastation', 9, 'negative')!
    expect(allowedCameraKeys('crushing devastation', 9, 'negative'))
      .toEqual(Array.from(new Set([d.key, ...d.alternates, 'static'])))
  })
  // Name says OFFERS, and that is exactly what it asserts. The enforcement half —
  // that an off-family answer is REJECTED — is resolveEchoedCameraMove's suite below.
  it('never offers a high-band move to a grief beat', () => {
    const allowed = allowedCameraKeys('crushing devastation', 9, 'negative')
    for (const k of HIGH_BAND) expect(allowed).not.toContain(k)
  })
  it('offers only real vocab keys on every branch', () => {
    for (const [mood, i, v] of ALL_BRANCHES) {
      for (const k of allowedCameraKeys(mood, i, v)) expect(VOCAB_KEYS.has(k)).toBe(true)
    }
  })
  it('is empty when there is no signal (no camera contract to enforce)', () => {
    expect(allowedCameraKeys(null, null)).toEqual([])
  })
})

describe('resolveEchoedCameraMove — the enforcement half of the camera contract', () => {
  // The audited bug, at the layer that actually decides what reaches the DB. The
  // prompt only ASKS the model for a same-family move; this is what happens when a
  // temp-0.7 model ignores it. `whip_pan` is a legal CAMERA_VOCAB key, which is why
  // the original vocab-wide check persisted it on a grief beat.
  const griefAllowed = allowedCameraKeys('crushing devastation', 9, 'negative')

  it('rejects an off-family key that IS a real vocab key (grief beat → whip_pan)', () => {
    expect(griefAllowed).toContain('static')          // the contract is non-empty…
    expect(CAMERA_VOCAB.map(m => m.key)).toContain('whip_pan') // …and whip_pan IS valid vocab…
    expect(resolveEchoedCameraMove('whip_pan', griefAllowed)).toBeNull() // …yet is rejected here.
  })

  it('keeps an in-contract key verbatim', () => {
    for (const k of griefAllowed) expect(resolveEchoedCameraMove(k, griefAllowed)).toBe(k)
  })

  it('rejects the PHRASE echoed instead of the key (would breach the schema max(40) and kill the scene)', () => {
    const phrase = CAMERA_VOCAB.find(m => m.key === 'slow_push_in')!.phrase
    expect(phrase.length).toBeGreaterThan(40) // the reason this must be dropped pre-parse
    expect(resolveEchoedCameraMove(phrase, griefAllowed)).toBeNull()
  })

  it.each([
    ['a hallucinated key', 'dolly_zoom_supreme'],
    ['a non-string', 123],
    ['null', null],
    ['an object', {}],
    ['an array', []],
    ['empty string', ''],
  ])('rejects %s', (_label, echo) => {
    expect(resolveEchoedCameraMove(echo, griefAllowed)).toBeNull()
  })

  it('rejects everything when the beat has no camera contract (empty allowed set)', () => {
    expect(resolveEchoedCameraMove('static', [])).toBeNull()
  })
})

describe('cameraGuidance — prose derived from the single decision', () => {
  it('grief high-intensity prose names stillness, never "aggressive"/"fast, unstable"', () => {
    const line = cameraGuidance('crushing devastation', 9, 'negative')
    expect(line).toContain('static locked-off')
    expect(line).not.toMatch(/aggressive|fast, unstable/)
  })
  it('offers same-family alternates + a static fallback', () => {
    expect(cameraGuidance('triumphant catharsis', 10, 'positive')).toMatch(/also work; or hold static/)
  })
  it('empty string when there is no signal', () => {
    expect(cameraGuidance(null, null)).toBe('')
  })
})
