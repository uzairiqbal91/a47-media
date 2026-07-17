import { describe, it, expect } from 'vitest'
import { markdownToPlainText } from '@/lib/social/markdown-to-plain-text'

describe('markdownToPlainText', () => {
  it('strips ATX headings but keeps the heading text', () => {
    expect(markdownToPlainText('## The Reality\n\nTakaful is open.')).toBe(
      'The Reality\n\nTakaful is open.',
    )
    expect(markdownToPlainText('#### Deep\n\nx')).toBe('Deep\n\nx')
  })

  it('strips bold and italic without leaving stray asterisks', () => {
    expect(markdownToPlainText('**bold** and *italic*')).toBe('bold and italic')
    expect(markdownToPlainText('***both***')).toBe('both')
    expect(markdownToPlainText('~~gone~~')).toBe('gone')
  })

  it('does not mangle underscores inside identifiers', () => {
    // A naked /_(.+?)_/ would turn this into "snakecasename".
    expect(markdownToPlainText('snake_case_name stays')).toBe(
      'snake_case_name stays',
    )
    expect(markdownToPlainText('_really_ emphasised')).toBe('really emphasised')
  })

  it('converts bullets and keeps link URLs', () => {
    expect(markdownToPlainText('- one\n- two')).toBe('• one\n• two')
    expect(markdownToPlainText('[Takaful](https://x.com)')).toBe(
      'Takaful (https://x.com)',
    )
    expect(markdownToPlainText('![alt](https://img.png)')).toBe('alt')
  })

  it('drops horizontal rules without eating list items', () => {
    expect(markdownToPlainText('a\n\n---\n\nb')).toBe('a\n\nb')
    expect(markdownToPlainText('- real item')).toBe('• real item')
  })

  it('leaves plain prose and non-markdown glyphs untouched', () => {
    const plain = 'Takaful is open to all faiths.\n\n✓ Transparency\n✓ Community'
    expect(markdownToPlainText(plain)).toBe(plain)
  })

  it('returns empty string for empty input', () => {
    expect(markdownToPlainText('')).toBe('')
  })

  it('flattens the real production body (takaful emarat, run 5568e5a2)', () => {
    // Verbatim from content_outputs.content->'content'->>'body' in prod.
    const body = [
      'Here\'s a question we hear often: "Isn\'t Takaful only for Muslims?"',
      '',
      'This misconception prevents many UAE residents from exploring ethical options.',
      '',
      '## The Reality',
      '',
      'Takaful is open to individuals from all faiths.',
      '',
      '## What This Means for You',
      '',
      'Takaful offers:',
      '',
      '✓ Transparency in fund performance',
      '✓ Community-based protection',
      '',
      'Curious about how Takaful works? Explore our plans today.',
    ].join('\n')

    const out = markdownToPlainText(body)

    // The operator's actual complaint: no literal hashes reach the post.
    expect(out).not.toContain('#')
    expect(out).not.toContain('**')
    // The heading survives as readable text, not as a dropped line.
    expect(out).toContain('The Reality')
    expect(out).toContain('What This Means for You')
    // Prose and the checkmark glyphs are untouched.
    expect(out).toContain('Takaful is open to individuals from all faiths.')
    expect(out).toContain('✓ Transparency in fund performance')
  })
})
