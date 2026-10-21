import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CatalogSidebar } from './CatalogSidebar'
import type { CatalogCategory } from './power-studio-catalog'

function renderSidebar(category: CatalogCategory = 'video') {
  const onAdd = vi.fn()
  render(<CatalogSidebar category={category} onCategoryChange={() => {}} onAdd={onAdd} />)
  return { onAdd, catalog: screen.getByRole('complementary', { name: 'Power Studio catalog' }) }
}

describe('CatalogSidebar families and cards (ENG-1147)', () => {
  it('shows families closed, with a count, and opens one in place', () => {
    const { catalog } = renderSidebar('video')
    const kling = within(catalog).getByRole('button', { name: /Kling 3\.0.*Up to 4K/ })
    expect(kling).toHaveAttribute('aria-expanded', 'false')
    expect(kling).toHaveTextContent('4')
    const list = document.getElementById(kling.getAttribute('aria-controls')!)!
    expect(list).not.toBeVisible()

    fireEvent.click(kling)
    expect(kling).toHaveAttribute('aria-expanded', 'true')
    expect(list).toBeVisible()
    expect(within(list).getAllByRole('button').map(button => button.textContent)).toEqual([
      expect.stringContaining('Kling 3.0'),
      expect.stringContaining('Kling 3.0 Turbo'),
      expect.stringContaining('Kling 3.0 Omni'),
      expect.stringContaining('Kling Motion Control'),
    ])
  })

  it('keeps a model that is alone, like Gemini Omni Flash, as a plain tile', () => {
    const { catalog } = renderSidebar('video')
    const gemini = within(catalog).getByRole('button', { name: /Gemini Omni Flash/ })
    expect(gemini).not.toHaveAttribute('aria-expanded')
  })

  it('opens the matching families while searching', () => {
    const { catalog } = renderSidebar('video')
    fireEvent.change(within(catalog).getByLabelText('Search catalog'), { target: { value: 'restyle' } })
    const family = within(catalog).getByRole('button', { name: /Edit your clip/ })
    expect(family).toHaveAttribute('aria-expanded', 'true')
    expect(family).toHaveTextContent('1')
    expect(within(catalog).getByRole('button', { name: /^Restyle/ })).toBeVisible()
    expect(within(catalog).queryByRole('button', { name: /Seedance 2\.5/ })).toBeNull()

    fireEvent.click(family)
    fireEvent.change(within(catalog).getByLabelText('Search catalog'), { target: { value: '' } })
    expect(within(catalog).getByRole('button', { name: /Edit your clip/ })).toHaveAttribute('aria-expanded', 'false')
  })

  it('adds the model on click', () => {
    const { catalog, onAdd } = renderSidebar('video')
    fireEvent.click(within(catalog).getByRole('button', { name: /Seedance 2\.5.*From words, frames/ }))
    fireEvent.click(within(catalog).getByRole('button', { name: /^Seedance 2\.5 Reference/ }))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'video-seedance-2-5' }))
  })

  it('shows the card on keyboard focus: sentence, starting chip and limits, no price', async () => {
    const { catalog } = renderSidebar('video')
    fireEvent.click(within(catalog).getByRole('button', { name: /Seedance 2\.5.*From words, frames/ }))
    const reference = within(catalog).getByRole('button', { name: /^Seedance 2\.5 Reference/ })
    await act(async () => {
      reference.focus()
    })
    const card = (await screen.findAllByTestId('catalog-card'))[0]
    expect(card).toHaveTextContent('keeps the people, products or places')
    expect(card).not.toHaveTextContent('per Run')
    expect(card).not.toHaveTextContent('$')
    expect(card).toHaveTextContent('Up to 10 clips, 2–30 s each, 30 s in total.')
    const start = within(card).getByText('480p draft')
    expect(start.className).toContain('border-primary')
    expect(within(card).getByText('1080p').className).not.toContain('border-primary')

    fireEvent.keyDown(reference, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('catalog-card')).toBeNull())
  })

  it('tells Seedance 2.5 from Seedance 2.5 Reference without adding either', () => {
    const { catalog } = renderSidebar('video')
    fireEvent.click(within(catalog).getByRole('button', { name: /Seedance 2\.5.*From words, frames/ }))
    expect(within(catalog).getByRole('button', { name: /^Seedance 2\.5From words, or start and end frames/ })).toBeVisible()
    expect(within(catalog).getByRole('button', { name: /^Seedance 2\.5 ReferenceKeeps people and products the same/ })).toBeVisible()
  })
})
