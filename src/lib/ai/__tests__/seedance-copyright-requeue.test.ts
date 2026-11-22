import { describe, expect, it, vi } from 'vitest'
import {
  isSeedanceAudioCopyrightRefusal,
  requeueSeedanceCopyrightRefusal,
  requeueSeedanceRefusal,
} from '@/lib/ai/reconcile-generation-failure'
import {
  AD_MUSIC_ORIGINAL,
  AD_SOUND_SPOKEN_NO_MUSIC,
  AD_SOUND_WORDLESS_NO_MUSIC,
  adPromptWithoutMusic,
  adSoundLine,
} from '@/lib/ads/plan-ad'
import { SEEDANCE_EDIT_REFUSAL_MESSAGE } from '@/lib/power-studio/video-extend'

const REFUSAL =
  'The request failed because the output audio may be related to copyright restrictions. Request id: 0217953493242020000'

const BEFORE = 'Vertical 9:16, exactly 15 seconds. Texture ad for The Sunday Bouquet. 13-15s: Hold on the product.'
const AFTER = 'No subtitles or on-screen text. The product is The Sunday Bouquet.'
const adPrompt = (spoken = false) =>
  `${BEFORE} ${adSoundLine(spoken, 'a calm, polished synth pad with a slow, soft pulse, about 70 bpm')} ${AFTER}`

/** select('prompt') answers `prompt`; the update answers whether the row was still processing. */
function clientWith(prompt: string | null, requeued = true) {
  const update = vi.fn()
  let updating = false
  const query = {
    select: () => query,
    update: (payload: unknown) => { updating = true; update(payload); return query },
    eq: () => query,
    maybeSingle: async () => updating
      ? { data: requeued ? { id: 'row-1' } : null, error: null }
      : { data: prompt === null ? null : { prompt }, error: null },
  }
  return { client: { from: () => query } as never, update }
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 'row-1',
  model: 'seedance-2-5',
  seedance_draft_role: null,
  options: { duration: 15, ratio: '9:16', generate_audio: true },
  ...over,
})

describe('adPromptWithoutMusic (ENG-2247)', () => {
  it('takes the music out of a wordless ad sound line and keeps every other word', () => {
    const out = adPromptWithoutMusic(adPrompt())
    expect(out).toBe(`${BEFORE} ${AD_SOUND_WORDLESS_NO_MUSIC} ${AFTER}`)
    expect(out).not.toMatch(/background music|bpm|synth|existing song/i)
  })

  it('keeps the voice when someone speaks', () => {
    expect(adPromptWithoutMusic(adPrompt(true))).toBe(`${BEFORE} ${AD_SOUND_SPOKEN_NO_MUSIC} ${AFTER}`)
  })

  it('leaves a prompt that is not an ad sound line alone', () => {
    expect(adPromptWithoutMusic('A red paper boat on a pond. Background music: piano.')).toBeNull()
    expect(adPromptWithoutMusic(`Something else. ${AD_MUSIC_ORIGINAL}`)).toBeNull()
  })
})

describe('requeueSeedanceCopyrightRefusal (ENG-2247)', () => {
  it('reads BytePlus\'s audio copyright refusal, and nothing else', () => {
    expect(isSeedanceAudioCopyrightRefusal(REFUSAL)).toBe(true)
    expect(isSeedanceAudioCopyrightRefusal('Output video may contain copyrighted characters')).toBe(false)
    expect(isSeedanceAudioCopyrightRefusal('Bad Request')).toBe(false)
  })

  it('resends the ad once without its music, charge kept', async () => {
    const { client, update } = clientWith(adPrompt())
    expect(await requeueSeedanceCopyrightRefusal(client, row(), REFUSAL)).toBe(true)
    expect(update).toHaveBeenCalledWith({
      status: 'pending',
      external_task_id: null,
      error_message: null,
      prompt: `${BEFORE} ${AD_SOUND_WORDLESS_NO_MUSIC} ${AFTER}`,
      options: { duration: 15, ratio: '9:16', generate_audio: true, seedanceCopyrightRetry: true },
    })
    // Never touches the charge or refunds: the hold stays as charged.
    expect(Object.keys(update.mock.calls[0][0])).not.toContain('credit_cost')
  })

  it.each([
    ['another failure', row(), 'Bad Request', adPrompt()],
    ['a second refusal after the resend', row({ options: { seedanceCopyrightRetry: true } }), REFUSAL, adPrompt()],
    ['a draft preview', row({ seedance_draft_role: 'preview' }), REFUSAL, adPrompt()],
    ['Seedance 2.0', row({ model: 'seedance-2-0' }), REFUSAL, adPrompt()],
    ['a prompt that is not an ad', row(), REFUSAL, 'A red paper boat on a pond, soft piano.'],
    ['a row with no prompt read', row(), REFUSAL, null],
  ])('leaves %s to fail as before', async (_case, input, message, prompt) => {
    const { client, update } = clientWith(prompt)
    expect(await requeueSeedanceCopyrightRefusal(client, input, message)).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('reports false when another handler already moved the row', async () => {
    const { client } = clientWith(adPrompt(), false)
    expect(await requeueSeedanceCopyrightRefusal(client, row(), REFUSAL)).toBe(false)
  })
})

describe('requeueSeedanceRefusal', () => {
  it('handles both resends: read as an edit (ENG-1331) and refused music (ENG-2247)', async () => {
    const clip = { type: 'video', role: 'reference_video', url: 'https://x.test/clip.mp4', durationSec: 12 }
    const edit = clientWith(null)
    expect(await requeueSeedanceRefusal(edit.client, row({ options: { duration: 5, references: [clip] } }), SEEDANCE_EDIT_REFUSAL_MESSAGE)).toBe(true)
    const music = clientWith(adPrompt())
    expect(await requeueSeedanceRefusal(music.client, row(), REFUSAL)).toBe(true)
    const other = clientWith(adPrompt())
    expect(await requeueSeedanceRefusal(other.client, row(), 'Bad Request')).toBe(false)
  })
})
