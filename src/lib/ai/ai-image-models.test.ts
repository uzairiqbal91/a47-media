import { describe, expect, it } from 'vitest'
import {
  imageModelIdFromStored,
  isGptImageModelId,
  maxBatchFor,
  maxReferenceImagesFor,
  persistImageModel,
} from './ai-image-models'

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
