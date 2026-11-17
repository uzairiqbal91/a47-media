import { describe, expect, it } from 'vitest'
import { ALL_EDITORS_REFUSED_PREFIX, BACKUPS_FAILED_PREFIX, failedEditCopy } from './slide-edit-card'

import { editShowedNoChange, readSlideEditApply, slideEditLine, slideEditNoteTone, slideEditReadyCopy } from './slide-edit-card'

describe('slideEditLine (ENG-2010)', () => {
  const at = '2026-11-10T08:00:00.000Z'

  it('says which slides are changing while an edit runs, whatever the review state', () => {
    expect(slideEditLine({ reviewStatus: 'approved', slideEdit: { state: 'working', slides: [3, 1], at } })).toBe('Changing slides 1 and 3…')
    expect(slideEditLine({ reviewStatus: 'pending_review', slideEdit: { state: 'working', slides: [2], at } })).toBe('Changing slide 2…')
  })

  it('says the edited slide is showing once it was switched in', () => {
    expect(slideEditLine({ reviewStatus: 'pending_review', slideEdit: { state: 'applied', slides: [2], at } })).toBe('Slide 2 changed — the new version is showing.')
  })

  it('names why a finished edit was kept aside', () => {
    expect(slideEditLine({ reviewStatus: 'draft', slideEdit: { state: 'kept', slides: [4], at, reason: 'slide_changed' } }))
      .toBe('Slide 4 edit is ready but not in use: that slide changed while it was being edited. Open the piece to use it.')
  })

  it('ENG-2027 — says why when every image AI declined', () => {
    const line = slideEditLine({ reviewStatus: 'pending_review', slideEdit: { state: 'failed', slides: [2], at, reason: 'refused' } })
    expect(line).toBe('Slide 2 edit failed: the image AIs would not make this change (this often happens with real photos of famous people). Nothing was changed. Try Fix slides to swap the picture.')
  })

  it('ENG-2027 — the editor copy tells "declined" from "could not be reached"', () => {
    expect(failedEditCopy(`${ALL_EDITORS_REFUSED_PREFIX}. Seedream: copyright`).title).toBe('The image AIs would not make this edit')
    expect(failedEditCopy(`${BACKUPS_FAILED_PREFIX} make it. Seedream: OutputImageSensitiveContentDetected`).title).toBe('This edit could not be made')
    expect(failedEditCopy('Seedream targeted edit error 400: PolicyViolation').title).toBe('This edit was blocked')
    expect(failedEditCopy(null).title).toBe('Targeted edit failed')
  })

  it('says a failed edit changed nothing', () => {
    expect(slideEditLine({ reviewStatus: 'pending_review', slideEdit: { state: 'failed', slides: [1], at } })).toBe('Slide 1 edit failed. Nothing was changed.')
  })

  it('goes quiet once the piece is decided, and with no edit', () => {
    expect(slideEditLine({ reviewStatus: 'approved', slideEdit: { state: 'applied', slides: [2], at } })).toBeNull()
    expect(slideEditLine({ reviewStatus: 'pending_review', slideEdit: null })).toBeNull()
  })
})

describe('readSlideEditApply', () => {
  it('reads an applied and a kept outcome, and nothing else', () => {
    expect(readSlideEditApply({ edit_apply: { status: 'applied', variant_id: 'v2', at: 'x' } })).toEqual({ status: 'applied', variant_id: 'v2', at: 'x' })
    expect(readSlideEditApply({ edit_apply: { status: 'kept', reason: 'busy', at: 'x' } })).toEqual({ status: 'kept', reason: 'busy', at: 'x' })
    expect(readSlideEditApply({ edit_apply: { status: 'applied' } })).toBeNull()
    expect(readSlideEditApply(null)).toBeNull()
  })

  it('with an edit id, counts only that edit’s outcome', () => {
    const metadata = { edit_apply: { status: 'applied', variant_id: 'v1', at: 'x', edit_id: 'e1' } }
    expect(readSlideEditApply(metadata, 'e1')).toMatchObject({ status: 'applied', edit_id: 'e1' })
    expect(readSlideEditApply(metadata, 'e2')).toBeNull()
  })
})

describe('slideEditReadyCopy', () => {
  it('tells the editor the slide is in the carousel, or why not', () => {
    expect(slideEditReadyCopy({ status: 'applied', variant_id: 'v', at: '' }, 2).title).toBe('Slide 2 changed')
    expect(slideEditReadyCopy({ status: 'kept', reason: 'published', at: '' }, 2).message).toContain('the piece was already published')
    expect(slideEditReadyCopy(null, 2).message).toContain('The source is unchanged')
  })
})

describe('no visible change (ENG-2133)', () => {
  const at = '2026-11-10T08:00:00.000Z'

  it('says the slide looks the same instead of "changed", as a warning', () => {
    const edit = { state: 'applied' as const, slides: [2], at, reason: 'no_visible_change' as const }
    expect(slideEditLine({ reviewStatus: 'pending_review', slideEdit: edit }))
      .toBe('Slide 2: no visible change — try describing the change again (the earlier version is kept in the versions list).')
    expect(slideEditNoteTone(edit)).toBe('warning')
    expect(slideEditNoteTone({ state: 'applied', slides: [2], at })).toBe('success')
    expect(slideEditNoteTone({ state: 'kept', slides: [2], at, reason: 'busy' })).toBe('warning')
    expect(slideEditNoteTone({ state: 'failed', slides: [2], at })).toBe('danger')
  })

  it('the editor says no visible change in a warning tone; a changed edit stays a success', () => {
    const copy = slideEditReadyCopy({ status: 'applied', variant_id: 'v', at: '', no_visible_change: true }, 2)
    expect(copy.title).toBe('No visible change on slide 2')
    expect(copy.message).toContain('Try describing the change again (the earlier version is kept in the versions list).')
    expect(copy.tone).toBe('warning')
    expect(slideEditReadyCopy({ status: 'applied', variant_id: 'v', at: '' }, 2).tone).toBe('success')
    expect(slideEditReadyCopy({ status: 'kept', reason: 'busy', at: '' }, 2).tone).toBe('warning')
  })

  it('reads the flag from the outcome and the check from the edited version', () => {
    expect(readSlideEditApply({ edit_apply: { status: 'applied', variant_id: 'v', at: 'x', no_visible_change: true } }))
      .toEqual({ status: 'applied', variant_id: 'v', at: 'x', no_visible_change: true })
    expect(readSlideEditApply({ edit_apply: { status: 'applied', variant_id: 'v', at: 'x', no_visible_change: 'yes' } }))
      .toEqual({ status: 'applied', variant_id: 'v', at: 'x' })
    expect(editShowedNoChange({ edit_visible_change: { changed_ratio: 0, unchanged: true } })).toBe(true)
    expect(editShowedNoChange({ edit_visible_change: { changed_ratio: 0.3, unchanged: false } })).toBe(false)
    expect(editShowedNoChange({ edit_visible_change: null })).toBe(false)
    expect(editShowedNoChange(null)).toBe(false)
  })
})
