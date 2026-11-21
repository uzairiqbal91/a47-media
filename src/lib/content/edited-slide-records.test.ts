import { describe, expect, it } from 'vitest'

import { withoutEditedSlideRecords } from './edited-slide-records'

/**
 * ENG-2237 — a slide's new picture makes that slide's measurements and export preparations stale; the other slides'
 * stay. Left in place, the Canva export laid the old layout over the edited slide, and a moved logo came back twice.
 */
describe('withoutEditedSlideRecords', () => {
  const metadata = {
    renderer: 'gpt-image',
    slides: [
      { position: 1, logo_stamp: { box: { x: 0.8 } }, text_geometry: { words: 4 }, model: 'flare' },
      { position: 2, logo_stamp: { box: { x: 0.1 } }, text_geometry: { words: 9 }, model: 'flare' },
    ],
    layout_metrics: [{ position: 1, logoStamp: { box: {} }, headline: 64 }, { position: 2, logoStamp: { box: {} } }],
    seedream_canva: { version: 1, slides: [{ position: 1, status: 'ready' }, { position: 2, status: 'ready' }] },
    editable_reconstruction: { slides: [{ position: 2 }] },
    slide_layer_edits: { 1: { original_url: 'x' }, 2: { original_url: 'y' } },
  }

  it('drops only slide 1\'s logo stamp, word measurements, export preparations and on-slide edit', () => {
    const patch = withoutEditedSlideRecords(metadata, 1)
    expect(patch.slides).toEqual([{ position: 1, model: 'flare' }, metadata.slides[1]])
    expect(patch.layout_metrics).toEqual([{ position: 1, headline: 64 }, metadata.layout_metrics[1]])
    expect(patch.seedream_canva).toEqual({ version: 1, slides: [{ position: 2, status: 'ready' }] })
    expect(patch.editable_reconstruction).toEqual({ slides: [{ position: 2 }] })
    expect(patch.slide_layer_edits).toEqual({ 2: { original_url: 'y' } })
    expect(patch).not.toHaveProperty('renderer')
  })

  it('changes nothing a slide does not have', () => {
    expect(withoutEditedSlideRecords({ renderer: 'x' }, 3)).toEqual({})
  })
})
