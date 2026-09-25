/**
 * ENG-829 — Generate and Enhance resolve the model and check pictures the same way, so Enhance never
 * writes for pictures Generate would refuse, and never refuses pictures Generate would take.
 */
import { describe, expect, it } from 'vitest'
import { parseStudioInputs, resolveRequestedModel } from '../inputs'

const START = { assetId: '11111111-1111-1111-1111-111111111111', role: 'start' }

describe('resolveRequestedModel', () => {
  it('reads a catalogue entry the way the composer holds it (outputType, operationTypes)', () => {
    const picture = resolveRequestedModel({ catalogue: { slug: 'vendor/image-model', title: 'Image model', outputType: 'image', operationTypes: ['text2image'] } })
    expect(picture?.kind).toBe('image')

    const video = resolveRequestedModel({ catalogue: { slug: 'vendor/i2v-model', title: 'I2V', outputType: 'video', operationTypes: ['image2video'] } })
    expect(video).toMatchObject({ kind: 'video', supports: { startFrame: true } })
  })

  it('refuses a catalogue slug that is not a vendor/model path', () => {
    expect(resolveRequestedModel({ catalogue: { slug: '../etc', outputType: 'video' } })).toBeNull()
  })
})

describe('parseStudioInputs', () => {
  it('lets a catalogue image-to-video model take a start picture, as Generate does', () => {
    const model = resolveRequestedModel({ catalogue: { slug: 'vendor/i2v-model', outputType: 'video', operationTypes: ['image2video'] } })!
    expect(parseStudioInputs([START], model)).toEqual({ inputs: [START], error: null })
  })

  it('refuses a picture role the model cannot take', () => {
    const model = resolveRequestedModel({ modelId: 'seedance-2.5' })!
    expect(parseStudioInputs([{ ...START, role: 'reference' }], model).error).toMatch(/does not take reference pictures/)
  })
})
