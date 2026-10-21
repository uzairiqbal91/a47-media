/**
 * ENG-1524 — the shelf's pure rules: what a picked file is, what a paste becomes, which pulled posts
 * are the brand's own writing.
 */
import { describe, expect, it } from 'vitest'

import { shelfFileKind, titleFromText } from '../knowledge-shelf'
import { pastedItem, postItem, ShelfError } from '../shelf-store'

describe('shelfFileKind', () => {
  it('takes the browser type, then the extension, and nothing else', () => {
    expect(shelfFileKind('application/pdf')).toBe('pdf')
    expect(shelfFileKind('application/vnd.openxmlformats-officedocument.presentationml.presentation')).toBe('pptx')
    expect(shelfFileKind('', 'Deck.PPTX')).toBe('pptx')
    expect(shelfFileKind('application/octet-stream', 'report.docx')).toBe('docx')
    expect(shelfFileKind('application/msword', 'old.doc')).toBeNull()
    expect(shelfFileKind('image/png', 'logo.png')).toBeNull()
  })
})

describe('pastedItem', () => {
  it('caps each kind at its own length', () => {
    expect(() => pastedItem({ kind: 'post', text: 'x'.repeat(2_201) })).toThrow(ShelfError)
    expect(pastedItem({ kind: 'post', text: 'x'.repeat(2_200) }).sections[0].text).toHaveLength(2_200)
    expect(() => pastedItem({ kind: 'idea', text: 'x'.repeat(4_001) })).toThrow(/upload it as a file/)
  })

  it('titles an untitled paste from its first words', () => {
    expect(pastedItem({ kind: 'note', text: 'Short note' }).title).toBe('Short note')
    expect(titleFromText('word '.repeat(40), 30)).toBe('word word word word word word…')
  })
})

describe('postItem', () => {
  const post = { account: '@brand', ownerConfirmed: true, foundThrough: '@brand', caption: '  Big news  today ', postUrl: 'https://www.instagram.com/p/x/', postedAt: '2026-10-01T08:00:00Z', postType: 'Image', engagement: null, likes: null, comments: null, views: null }

  it('keeps the brand\'s own post with its link and date', () => {
    expect(postItem(post, 'Brand')).toMatchObject({ kind: 'post', sections: [{ label: 'post', text: 'Big news today' }], sourceUrl: 'https://www.instagram.com/p/x/', postedAt: '2026-10-01T08:00:00.000Z' })
  })

  it('drops a collab another account owns, and a post with no caption', () => {
    expect(postItem({ ...post, account: '@partner' }, 'brand')).toBeNull()
    expect(postItem({ ...post, caption: '   ' }, 'brand')).toBeNull()
  })
})
