import { describe, expect, it } from 'vitest'
import {
  AI_IMAGE_MODELS,
  imageModelDisplay,
  imageModelIdFromStored,
  isGptImageModelId,
  isImageModelId,
  resolveImageModelChoice,
  VALID_MODELS,
  maxBatchFor,
  maxReferenceImagesFor,
  persistImageModel,
} from './ai-image-models'

describe('ENG-1138 — GPT Image 2 is retired', () => {
  it('is no longer a choice, and a choice that names it runs on GPT Image 2.5 Flare', () => {
    expect(VALID_MODELS).not.toContain('gpt-image-2')
    expect(isImageModelId('gpt-image-2')).toBe(false)
    expect(resolveImageModelChoice('gpt-image-2')).toBe('gpt-image-2.5-flare')
    expect(resolveImageModelChoice('gpt-image-2.5-sunburst')).toBe('gpt-image-2.5-sunburst')
    expect(resolveImageModelChoice('seedream')).toBe('seedream')
  })

  it('keeps its label for images it already made', () => {
    expect(imageModelIdFromStored('gpt-image-2')).toBe('gpt-image-2')
    expect(imageModelDisplay('gpt-image-2')).toEqual({ label: AI_IMAGE_MODELS['gpt-image-2'].label, provider: 'OpenAI' })
  })
})

describe('GPT Image 2.5 model configuration', () => {
  it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const)(
    'preserves %s as database provenance',
    (model) => {
      expect(isGptImageModelId(model)).toBe(true)
      expect(persistImageModel(model)).toBe(model)
      expect(imageModelIdFromStored(model)).toBe(model)
    },
  )

  it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'] as const)(
    'keeps %s within the existing GPT safety limits',
    (model) => {
      expect(maxBatchFor(model)).toBe(1)
      expect(maxReferenceImagesFor(model)).toBe(10)
    },
  )
})
