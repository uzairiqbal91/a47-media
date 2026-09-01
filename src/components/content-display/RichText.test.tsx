import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RichText } from './RichText'

/**
 * Mission Control renders every text body through RichText. The writer's `⁽¹⁾` markers and the
 * server-appended `Sources:` list are plain text in the stored markdown, so an operator could see
 * which sentence was cited but not what it was cited FROM.
 */
describe('RichText citations', () => {
  const FOOTNOTE = '\n\n---\nSources:\n1. Reuters — https://reuters.com/a'

  it('renders an in-text marker as a link to the source it cites', () => {
    render(<RichText>{`Revenue rose.⁽¹⁾${FOOTNOTE}`}</RichText>)
    const marker = screen.getByRole('link', { name: '⁽¹⁾' })
    expect(marker).toHaveAttribute('href', 'https://reuters.com/a')
    expect(marker).toHaveAttribute('target', '_blank')
  })

  it('renders the footnote line as a single link that still shows the URL', () => {
    render(<RichText>{`Revenue rose.⁽¹⁾${FOOTNOTE}`}</RichText>)
    expect(
      screen.getByRole('link', { name: 'Reuters — https://reuters.com/a' }),
    ).toHaveAttribute('href', 'https://reuters.com/a')
  })

  it('leaves ordinary markdown with no sources block alone', () => {
    render(<RichText>{'## Heading\n\nPlain **body** copy.'}</RichText>)
    expect(screen.getByRole('heading', { name: 'Heading' })).toBeInTheDocument()
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })
})
