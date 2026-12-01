/**
 * ENG-1560 (Fish, 26 Oct) — the generator's Save modal: "Best for" tags (Tags B) go out with the
 * save, suggestions stay unsaved until tapped, and the switch names the image carousel default.
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { SaveDialog } from '../SaveDialog'
import type { StyleRoundVariation } from '@/lib/brand/style-set-generator'

const variation = {
  letter: 'D', version: 1, name: 'Weather desk', description: 'A calm data card with one big number.',
  fonts: { heading: 'Fraunces', body: 'Inter' }, status: 'ready', progress: { done: 4, total: 4 },
  slides: [], chargeStatus: null, adoptedReferenceSetId: null,
} as unknown as StyleRoundVariation

describe('SaveDialog', () => {
  it('saves the tapped suggestion and a tag of their own, and names the default', () => {
    const onSave = vi.fn()
    render(<SaveDialog variation={variation} currentStyleName="Clean Arc" busy={false} onClose={() => {}} onSave={onSave} />)
    const dialog = screen.getByTestId('save-dialog')
    expect(dialog).toHaveTextContent('Use as the default for image carousels')
    expect(dialog).toHaveTextContent('Used when no tag matches a story. Clean Arc stays saved.')

    const tags = within(dialog).getByTestId('save-tags')
    // "data" in the description suggests Data & numbers; nothing is picked until it is tapped.
    expect(within(tags).getByTestId('save-tags-count')).toHaveTextContent('0 of 8')
    fireEvent.click(within(tags).getByRole('button', { name: 'Add suggested tag Data & numbers' }))
    fireEvent.click(within(tags).getByTestId('save-tags-add'))
    fireEvent.change(within(tags).getByLabelText('Find or type your own tag'), { target: { value: 'Weather' } })
    fireEvent.click(within(tags).getByTestId('save-tags-custom'))

    fireEvent.click(within(dialog).getByTestId('save-confirm'))
    expect(onSave).toHaveBeenCalledWith({ name: 'Weather desk', useNow: true, tags: ['Data & numbers', 'Weather'], videoCover: false })
  })

  it('turns on a matching video cover and marks the cover slide Video (ENG-1564)', () => {
    const onSave = vi.fn()
    const withSlides = { ...variation, slides: [{ label: 'Cover', url: '/c.jpg' }, { label: 'Inside', url: '/i.jpg' }] } as unknown as StyleRoundVariation
    render(<SaveDialog variation={withSlides} currentStyleName={null} busy={false} onClose={() => {}} onSave={onSave} />)
    const dialog = screen.getByTestId('save-dialog')
    expect(within(dialog).queryByTestId('video-mark')).toBeNull()
    fireEvent.click(within(dialog).getByTestId('save-video-cover'))
    expect(within(dialog).getAllByTestId('video-mark')).toHaveLength(1)
    fireEvent.click(within(dialog).getByTestId('save-confirm'))
    expect(onSave).toHaveBeenCalledWith({ name: 'Weather desk', useNow: true, tags: [], videoCover: true })
  })

  it('stops at eight tags', () => {
    render(<SaveDialog variation={variation} currentStyleName={null} busy={false} onClose={() => {}} onSave={() => {}} />)
    const tags = screen.getByTestId('save-tags')
    for (const tag of ['Breaking', 'Serious news', 'Uplifting', 'Sports', 'Tech', 'Explainer', 'Opinion', 'Promo']) {
      fireEvent.click(within(tags).getByTestId('save-tags-add'))
      fireEvent.click(within(tags).getByRole('button', { name: tag }))
    }
    expect(within(tags).getByTestId('save-tags-count')).toHaveTextContent('8 of 8')
    expect(within(tags).getByTestId('save-tags-add')).toBeDisabled()
    expect(tags).toHaveTextContent('8 tags is the most for one set. Remove one to add another.')
  })

  it('ENG-1553: a client owner saves without tags (tags are edited by the A47 team)', () => {
    const onSave = vi.fn()
    render(<SaveDialog variation={variation} currentStyleName={null} busy={false} canTag={false} onClose={() => {}} onSave={onSave} />)
    expect(screen.queryByTestId('save-tags')).toBeNull()
    fireEvent.click(screen.getByTestId('save-confirm'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Weather desk', useNow: true, tags: [] }))
  })
})
