import { describe, expect, it } from 'vitest'
import { AD_NEVER_PROMPT } from '../ad-never-list'
import { buildHowItWasMade, fmtCents, type HowItWasMadeInput, type MadeClip } from '../ad-review-made'

const clip = (over: Partial<MadeClip> = {}): MadeClip => ({
  id: 'clean-1',
  model: 'seedance-2-5',
  provider: 'byteplus',
  prompt: 'Enhanced prompt sent.',
  negativePrompt: null,
  options: {
    ratio: '9:16',
    duration: 15,
    watermark: false,
    resolution: '720p',
    generate_audio: true,
    heldUsageCents: 858,
    references: [{ url: 'https://x.supabase.co/storage/v1/object/public/ai_videos/u/ref.png', role: 'reference_image', type: 'image' }],
  },
  creditCost: 844,
  ...over,
})

const plan = {
  brief: {
    product: 'Ember Roast bag',
    hook: 'Stop ruining your brew',
    cta: 'Grab a bag',
    offer: 'Buy 1, get 1 free',
    durationSec: 15,
    shots: [
      { startSec: 0, endSec: 3.17, action: 'Mug lifts.', camera: 'top-down', onScreen: '{hook}' },
      { startSec: 3.17, endSec: 17.8, action: 'Spoon dips into the {product}.', camera: 'top-down' },
    ],
  },
  plan: {
    durationSec: 15,
    prompt: 'Plan prompt from plan_ad.',
    captions: [{ startSec: 0, endSec: 2.7, text: 'Stop ruining your brew' }],
    spokenLines: [{ startSec: 13.7, endSec: 15, line: 'Buy 1, get 1 free. Grab a bag.' }],
  },
  prompts: { plan: 'Plan prompt, before enhance.', enhanced: 'Enhanced prompt in the plan.' },
}

const input = (over: Partial<HowItWasMadeInput> = {}): HowItWasMadeInput => ({
  clip: clip(),
  fromParent: true,
  parentMissing: false,
  captionedOptions: {
    adCaptions: {
      costUsd: 0,
      captions: [{ fromSec: 0, toSec: 2.7, text: 'Burned-in hook' }],
      endCard: { fromSec: 13.7, toSec: 15.07, offer: 'Buy 1, get 1 free', cta: 'Grab a bag' },
    },
  },
  plan,
  vendorCostUsd: 3.751068,
  vendorProvider: 'byteplus',
  referenceUrls: ['https://signed.example/ref.png?token=t'],
  aiCheck: { costUsd: 0.0061 },
  ...over,
})

describe('buildHowItWasMade (ENG-1959)', () => {
  it('ENG-2007 part 2: a plan_ad plan with no measured shots shows its beats and their spoken lines', () => {
    const made = buildHowItWasMade(input({
      plan: {
        brief: { product: 'Cedar soap', offer: 'A free tin' },
        plan: {
          durationSec: 15,
          prompt: 'Plan prompt.',
          beats: [
            { startSec: 0, endSec: 3, job: 'hook', onScreen: 'Look at this bar', line: 'Look at this bar.' },
            { startSec: 3, endSec: 15, job: 'cta', onScreen: 'Shop now' },
          ],
        },
      },
    }))
    expect(made.shots).toEqual([
      { fromSec: 0, toSec: 3, action: 'hook', camera: null, onScreen: 'Look at this bar' },
      { fromSec: 3, toSec: 15, action: 'cta', camera: null, onScreen: 'Shop now' },
    ])
    expect(made.spokenLines).toEqual([{ fromSec: 0, toSec: 3, line: 'Look at this bar.' }])
  })

  it('reads the prompt sent, settings, reference, cost, shots, captions and offer', () => {
    const made = buildHowItWasMade(input())
    expect(made.source).toBe('clean clip')
    expect(made.promptSent).toBe('Enhanced prompt sent.')
    expect(made.planPrompt).toBe('Plan prompt, before enhance.')
    expect(Object.fromEntries(made.settings.map((s) => [s.label, s.value]))).toEqual({
      Model: 'seedance-2-5',
      Provider: 'byteplus',
      Length: '15 s',
      'Shape (ratio)': '9:16',
      'Quality (resolution)': '720p',
      Sound: 'On',
      Watermark: 'Off',
      'Negative prompt': 'None',
    })
    expect(made.references).toEqual([{ label: '@Image 1', role: 'Reference image', url: 'https://signed.example/ref.png?token=t' }])
    expect(made.cost).toEqual({
      quoteCents: 858,
      usageCents: 844,
      vendorUsd: 3.751068,
      vendorProvider: 'byteplus',
      checkUsd: 0.0061,
      captionsUsd: 0,
    })
    expect(made.captions).toEqual([{ fromSec: 0, toSec: 2.7, text: 'Burned-in hook' }])
    expect(made.captionsSource).toBe('burned in')
    expect(made.spokenLines).toEqual([{ fromSec: 13.7, toSec: 15, line: 'Buy 1, get 1 free. Grab a bag.' }])
    expect(made.offer).toBe('Buy 1, get 1 free')
    expect(made.cta).toBe('Grab a bag')
    expect(made.endCard).toEqual({ fromSec: 13.7, toSec: 15.07, offer: 'Buy 1, get 1 free', cta: 'Grab a bag' })
  })

  it('fits shots measured on a longer ad to the clip, and fills in the brief words', () => {
    const { shots } = buildHowItWasMade(input())
    expect(shots).toEqual([
      { fromSec: 0, toSec: 2.7, action: 'Mug lifts.', camera: 'top-down', onScreen: 'Stop ruining your brew' },
      { fromSec: 2.7, toSec: 15, action: 'Spoon dips into the Ember Roast bag.', camera: 'top-down', onScreen: null },
    ])
  })

  it('with no plan, still shows the clip and the burned-in captions, and no shots or plan prompt', () => {
    const made = buildHowItWasMade(input({ plan: null }))
    expect(made.promptSent).toBe('Enhanced prompt sent.')
    expect(made.planPrompt).toBeNull()
    expect(made.shots).toEqual([])
    expect(made.spokenLines).toEqual([])
    expect(made.captionsSource).toBe('burned in')
    expect(made.offer).toBe('Buy 1, get 1 free')
  })

  it('reads the burned beats the caption job saves (ENG-2007), only once they are burned in', () => {
    const beats = [
      { role: 'hook', startSec: 0, endSec: 2.7, text: 'Glow all day ✨' },
      { role: 'cta', startSec: 12, endSec: 15, text: 'Shop now.' },
    ]
    const ready = buildHowItWasMade(input({ captionedOptions: { adCaptions: { status: 'ready', beats } } }))
    expect(ready.captions).toEqual([
      { fromSec: 0, toSec: 2.7, text: 'Glow all day' },
      { fromSec: 12, toSec: 15, text: 'Shop now.' },
    ])
    expect(ready.captionsSource).toBe('burned in')

    const failed = buildHowItWasMade(input({ captionedOptions: { adCaptions: { status: 'failed', beats } } }))
    expect(failed.captionsSource).toBe('plan')
    expect(failed.captions).toEqual([{ fromSec: 0, toSec: 2.7, text: 'Stop ruining your brew' }])
  })

  it('falls back to the plan captions and prompt when there is no clip record', () => {
    const made = buildHowItWasMade(input({ clip: null, fromParent: false, captionedOptions: null, vendorCostUsd: null, referenceUrls: [] }))
    expect(made.source).toBeNull()
    expect(made.promptSent).toBe('Enhanced prompt in the plan.')
    expect(made.captions).toEqual([{ fromSec: 0, toSec: 2.7, text: 'Stop ruining your brew' }])
    expect(made.captionsSource).toBe('plan')
    expect(made.settings.find((s) => s.label === 'Model')?.value).toBe('Not recorded')
    expect(made.cost.quoteCents).toBeNull()
    expect(made.cost.vendorUsd).toBeNull()
  })

  it('flags a missing parent and reads the saved file instead', () => {
    const made = buildHowItWasMade(input({ fromParent: false, parentMissing: true }))
    expect(made.source).toBe('this file')
    expect(made.parentMissing).toBe(true)
  })

  it('never shows a reference it could not sign, and labels each role', () => {
    const made = buildHowItWasMade(
      input({
        clip: clip({
          options: {
            references: [
              { url: 'https://evil.example/a.png', role: 'first_frame', type: 'image' },
              { url: 'https://x.supabase.co/a.png', role: 'reference_image' },
              { url: 'https://x.supabase.co/v.mp4', role: 'reference_video', type: 'video' },
            ],
          },
        }),
        referenceUrls: [null, 'https://signed/b'],
      }),
    )
    expect(made.references).toEqual([
      { label: '@Image 1', role: 'First frame', url: null },
      { label: '@Image 2', role: 'Reference image', url: 'https://signed/b' },
      { label: 'Reference 3', role: 'reference_video', url: null },
    ])
  })

  it('formats usage cents as dollars', () => {
    expect(fmtCents(858)).toBe('$8.58')
    expect(fmtCents(null)).toBe('Not recorded')
  })

  it('ENG-2268: shows the never list sent with the ad under "Negative prompt"', () => {
    const made = buildHowItWasMade(input({ clip: clip({ negativePrompt: AD_NEVER_PROMPT }) }))
    expect(made.settings.find((s) => s.label === 'Negative prompt')?.value).toBe(AD_NEVER_PROMPT)
  })
})
