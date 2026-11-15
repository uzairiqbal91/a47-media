import { describe, expect, it } from 'vitest'
import { websiteLookPatch, withReadableText } from '../setup-brand-from-store'

const signal = (colors: string[]) => ({
  url: 'https://www.allbirds.com/',
  title: 'Allbirds',
  description: null,
  colors,
  fonts: [],
  logoUrl: null,
  tokens: {},
  extracted_at: '2026-11-15T10:27:07.326Z',
})

describe('readable text from a website look (ENG-2114)', () => {
  it('replaces near-white text on a near-white background with dark text', () => {
    // allbirds.com on 15 Nov: primary, secondary, accent, background, text.
    const patch = websiteLookPatch(null, signal(['#212121', '#ece9e2', '#1a1a1a', '#e3e3e3', '#e8e8e8']) as never)
    expect(patch?.colors).toMatchObject({ background: '#e3e3e3', text: '#111111', primary: '#212121' })
  })

  it('picks light text on a dark background', () => {
    expect(withReadableText({ background: '#101820', text: '#1a1a1a' })).toEqual({ background: '#101820', text: '#ffffff' })
  })

  it('keeps text that already reads well', () => {
    const colors = { background: '#ffffff', text: '#333333' }
    expect(withReadableText(colors)).toBe(colors)
  })
})
