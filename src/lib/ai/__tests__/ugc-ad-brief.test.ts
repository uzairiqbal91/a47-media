import { describe, expect, it } from 'vitest'
import { MAX_PROMPT_LENGTH } from '../ai-image-models'
import { buildSeedanceEnhanceSystemPrompt } from '../seedance-enhance-prompt'
import {
  FRONT_FULL_BODY_CROP,
  parseUgcAdBrief,
  spokenWordBudget,
  ugcBriefRejectionReason,
  ugcBriefSystemPrompt,
  ugcReadFailureMessage,
  ugcVideoRequest,
} from '../ugc-ad-brief'

const valid = {
  reason: 'It cuts the morning rush.',
  durationSec: 8,
  productName: 'Rush soap',
  personName: 'Mina',
  whyFilming: 'She is late and filming in the bathroom.',
  tone: 'Plain and tired',
  personCard: '32, grey hoodie, chipped nail',
  room: 'A small bathroom with a window',
  slices: [
    { startSec: 0, endSec: 4, camera: 'Phone propped on the sink', action: 'She rushes the tap', line: 'Mornings run long.', emotion: 'rushed', tone: 'flat', pace: 'quick' },
    { startSec: 4, endSec: 8, camera: 'She leans the phone closer', action: 'She holds the bottle', line: 'This soap ends it.', emotion: 'relieved', tone: 'warmer', pace: 'easy' },
  ],
  character: {
    age: '32',
    skin: 'warm medium skin',
    hair: 'dark hair tied up',
    mark: 'a chipped nail',
    accessory: 'a hair tie',
    occupation: 'nurse',
    personality: 'direct',
    outfit: 'a grey hoodie',
    palette: ['grey', 'white', 'warm brown', 'steel', 'soft blue'],
    expressions: ['Neutral', 'Soft smile', 'rushed', 'relieved', 'talking'],
    note: 'Mornings run long.',
  },
}

describe('ugc ad brief', () => {
  it('turns a page plan into the locked prompt and a character board', () => {
    const brief = parseUgcAdBrief(JSON.stringify(valid))
    expect(brief?.reason).toBe('It cuts the morning rush.')
    expect(brief?.prompt).toContain('@Image 1 (Mina, the character sheet)')
    expect(brief?.prompt).toContain('@Image 2 (Rush soap)')
    expect(brief?.prompt).toContain('exactly 8 seconds')
    expect(brief?.characterPrompt).toContain('Character sheet')
    expect(brief?.characterPrompt).toContain('left full-body panel')
    expect(brief?.characterPrompt.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(brief?.character.expressions[0]).toBe('Neutral')
    expect(brief?.character.expressions[1]).toBe('Soft smile')
  })

  it('keeps a long character sheet inside the image prompt limit', () => {
    const long = {
      ...valid,
      character: {
        ...valid.character,
        skin: 'warm medium skin '.repeat(40),
        hair: 'dark hair tied up '.repeat(40),
        outfit: 'a grey hoodie '.repeat(40),
        note: 'Mornings run long. '.repeat(40),
        mark: 'a chipped nail '.repeat(40),
        accessory: 'a hair tie '.repeat(40),
      },
    }
    const brief = parseUgcAdBrief(JSON.stringify(long))
    expect(brief?.characterPrompt.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(brief?.characterPrompt).toContain('left full-body panel')
  })

  it('refuses a script that is too long for the clip', () => {
    const long = {
      ...valid,
      slices: [
        { ...valid.slices[0], line: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour twentyfive twentysix' },
        valid.slices[1],
      ],
    }
    expect(parseUgcAdBrief(JSON.stringify(long))).toBeNull()
    expect(spokenWordBudget(8)).toBe(28)
    expect(ugcBriefRejectionReason(JSON.stringify(long))).toMatch(/at most 28/)
    expect(ugcBriefRejectionReason(JSON.stringify(long))).toMatch(/Shorten the lines/)
  })

  it('says an unreadable page was not searched', () => {
    expect(ugcReadFailureMessage('fetch_failed')).toMatch(/could not be opened/)
    expect(ugcReadFailureMessage('fetch_failed')).toMatch(/Nothing else was searched/)
    expect(ugcReadFailureMessage('timeout')).toBe('That page took too long to open. Nothing else was searched, and nothing was charged.')
  })

  it('never says nothing else was tried once the backup reader ran (ENG-1188)', () => {
    expect(ugcReadFailureMessage('blocked_both_readers', 'timeout')).toBe(
      'That page took too long to open, and the backup reader could not open it either. Upload a product photo instead. Nothing was charged.',
    )
    expect(ugcReadFailureMessage('backup_read_unfinished', 'timeout')).toBe(
      'That page took too long to open, and the backup read did not finish in time. Upload a product photo instead. Nothing was charged.',
    )
    expect(ugcReadFailureMessage('blocked_both_readers', 'fetch_failed')).toBe(
      'That shop blocks our reader, and the backup reader could not open it either. Upload a product photo instead. Nothing was charged.',
    )
    expect(ugcReadFailureMessage('fetch_failed', 'timeout')).toBe(
      'That page could not be opened. Our backup reader was tried too. Nothing was charged.',
    )
    for (const [reason, direct] of [['blocked_both_readers', undefined], ['empty_body', 'timeout'], ['barrier_page', 'empty_body']] as const) {
      expect(ugcReadFailureMessage(reason, direct)).not.toMatch(/Nothing else was searched/)
    }
  })

  it('asks the planner to follow the Seedance 2.5 guide and return JSON', () => {
    const prompt = ugcBriefSystemPrompt(buildSeedanceEnhanceSystemPrompt('2.5'))
    expect(prompt).toContain('SEEDANCE 2.5')
    expect(prompt).toContain('Return one JSON object')
    expect(prompt).toContain('at most 40 spoken words')
  })

  it('keeps the front full-body crop inside the lower-left cell', () => {
    expect(FRONT_FULL_BODY_CROP).toEqual({ x: 0, y: 0.58, width: 1 / 3, height: 0.34 })
  })

  it('sends a 480p draft with reference images and a separate 720p job', () => {
    const draft = ugcVideoRequest({
      prompt: 'prompt',
      durationSec: 8,
      characterUrl: 'https://cdn.example/character.png',
      productUrl: 'https://cdn.example/product.png',
      draft: true,
    })
    expect(draft.draftPreview).toBe(true)
    expect(draft.options.resolution).toBe('480p')
    expect(draft.options.ratio).toBe('9:16')
    expect(draft.options.generateAudio).toBe(true)
    expect(draft.options.references.map(ref => ref.role)).toEqual(['reference_image', 'reference_image'])
    expect(draft.options).not.toHaveProperty('firstFrameUrl')

    const voice = ugcVideoRequest({
      prompt: 'prompt',
      durationSec: 8,
      characterUrl: 'https://cdn.example/character.png',
      productUrl: 'https://cdn.example/product.png',
      audioUrl: 'https://cdn.example/voice.mp3',
      draft: false,
    })
    expect(voice).not.toHaveProperty('draftPreview')
    expect(voice.options.resolution).toBe('720p')
    expect(voice.options.generateAudio).toBe(false)
    expect(voice.options.references.map(ref => ref.role)).toEqual(['reference_image', 'reference_image', 'reference_audio'])
  })
})
