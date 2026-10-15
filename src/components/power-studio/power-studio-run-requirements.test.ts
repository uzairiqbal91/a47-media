import { describe, expect, it } from 'vitest'
import { createDataFromCatalogEntry, findCatalogEntry, getPowerStudioCatalog } from './power-studio-catalog'
import { runRequirementsFor } from './power-studio-run-requirements'

describe('runRequirementsFor', () => {
  it('marks GPT Image 2.5 Flare text required and Reference 1 optional', () => {
    const entry = findCatalogEntry('image-gpt-image-2.5-flare')!
    const req = runRequirementsFor(createDataFromCatalogEntry(entry))
    expect(req.inputs.map(p => [p.id, p.need, p.label])).toEqual([
      ['text', 'required', 'Text'],
      ['ref-1', 'optional', 'Reference 1'],
    ])
    expect(req.canAddReferenceSlot).toBe(true)
  })

  it('gives a Character lock no inputs: the form is all it needs (ENG-1190)', () => {
    const req = runRequirementsFor(createDataFromCatalogEntry(findCatalogEntry('image-character-lock')!))
    expect(req.inputs).toEqual([])
    expect(req.output).toBe('image')
    expect(req.canAddReferenceSlot).toBe(false)
  })

  it('adds more Reference slots when referenceSlotCount grows', () => {
    const entry = findCatalogEntry('image-gpt-image-2.5-flare')!
    const data = createDataFromCatalogEntry(entry)
    data.referenceSlotCount = 3
    const req = runRequirementsFor(data)
    expect(req.inputs.filter(p => p.id.startsWith('ref-')).map(p => p.label)).toEqual([
      'Reference 1',
      'Reference 2',
      'Reference 3',
    ])
  })

  it('requires a clip and pictures for Genjutsu motion transfer', () => {
    const entry = findCatalogEntry('video-genjutsu-motion-transfer')!
    const req = runRequirementsFor(createDataFromCatalogEntry(entry))
    expect(req.inputs.find(port => port.id === 'text')?.need).toBe('optional')
    expect(req.inputs.find(port => port.id === 'video')?.need).toBe('required')
    expect(req.inputs.find(port => port.id === 'ref-1')?.need).toBe('required')
    expect(req.canAddReferenceSlot).toBe(true)
  })

  it('requires image + video for Kling Motion Control (fixed ports)', () => {
    const motion = getPowerStudioCatalog().find(e => e.title === 'Kling Motion Control')!
    const req = runRequirementsFor(createDataFromCatalogEntry(motion))
    expect(req.inputs.find(p => p.id === 'image')?.need).toBe('required')
    expect(req.inputs.find(p => p.id === 'video')?.need).toBe('required')
    expect(req.canAddReferenceSlot).toBe(false)
  })

  it('requires a picture for HappyHorse image-to-video mode', () => {
    const entry = findCatalogEntry('video-happyhorse-1.1-t2v')!
    const data = createDataFromCatalogEntry(entry)
    const i2v = entry.videoModes?.find(m => m.mode === 'i2v')!
    data.modelId = i2v.modelId
    data.mode = i2v.mode
    const req = runRequirementsFor(data)
    expect(req.inputs.find(p => p.id === 'first-frame')?.need).toBe('required')
    expect(req.canAddReferenceSlot).toBe(false)
  })

  it('keeps an optional picture on HappyHorse text mode', () => {
    const entry = findCatalogEntry('video-happyhorse-1.1-t2v')!
    const req = runRequirementsFor(createDataFromCatalogEntry(entry))
    expect(req.inputs.map(port => [port.id, port.need, port.label])).toEqual([
      ['text', 'required', 'Text'],
      ['first-frame', 'optional', 'Picture'],
    ])
  })

  it('gives Kling 3.0 optional first and last frames', () => {
    const entry = findCatalogEntry('video-kling-3-0')!
    const req = runRequirementsFor(createDataFromCatalogEntry(entry))
    expect(req.inputs.map(port => port.label)).toEqual(['Text', 'First Frame', 'Last Frame'])
    expect(req.canAddReferenceSlot).toBe(false)
  })

  it('caps Gemini Omni reference pictures at 4', () => {
    const entry = findCatalogEntry('video-gemini-omni-flash')!
    const data = createDataFromCatalogEntry(entry)
    data.referenceSlotCount = 9
    const req = runRequirementsFor(data)
    expect(req.inputs.filter(port => port.id.startsWith('ref-'))).toHaveLength(4)
  })

  it('lets Seedance 2.5 add enough slots for 10 clips and 30 pictures', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.referenceSlotCount = 10
    expect(runRequirementsFor(data).inputs.filter(port => port.id.startsWith('ref-'))).toHaveLength(10)
    expect(runRequirementsFor(data).canAddReferenceSlot).toBe(true)
    data.referenceSlotCount = 40
    const full = runRequirementsFor(data)
    expect(full.inputs.filter(port => port.id.startsWith('ref-'))).toHaveLength(40)
    expect(full.canAddReferenceSlot).toBe(false)
  })

  it('Seedance accepts image and video on Reference slots', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const req = runRequirementsFor(createDataFromCatalogEntry(entry))
    const ref = req.inputs.find(p => p.id === 'ref-1')
    expect(ref?.accept).toEqual(['image', 'video'])
    expect(req.canAddReferenceSlot).toBe(true)
    expect(req.inputs.map(port => port.label)).toEqual(['Text', 'Reference 1'])
  })

  it('Seedance 2.5 frames uses First Frame and Last Frame, not extra reference slots', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    expect(data.referenceSlotCount).toBe(0)
    expect(data.modelId).toBe('seedance-2-5')
    const req = runRequirementsFor(data)
    expect(req.inputs.map(port => [port.id, port.need, port.label, port.accept])).toEqual([
      ['text', 'required', 'Text', ['text']],
      ['first-frame', 'optional', 'First Frame', ['image']],
      ['last-frame', 'optional', 'Last Frame', ['image']],
    ])
    expect(req.canAddReferenceSlot).toBe(false)
    expect(req.summary.join(' ')).not.toMatch(/\b(t2v|i2v|r2v)\b/i)
  })
})
