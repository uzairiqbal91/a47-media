import { describe, expect, it } from 'vitest'
import { bufferIncompleteMarkdown } from '@/lib/format/buffer-incomplete-markdown'

describe('bufferIncompleteMarkdown', () => {
  it('leaves complete emphasis and links alone', () => {
    expect(bufferIncompleteMarkdown('hello **world**')).toBe('hello **world**')
    expect(bufferIncompleteMarkdown('a *b* c')).toBe('a *b* c')
    expect(bufferIncompleteMarkdown('[Reuters](https://reuters.com)')).toBe(
      '[Reuters](https://reuters.com)',
    )
    expect(bufferIncompleteMarkdown('use `code` here')).toBe('use `code` here')
  })

  it('strips an unfinished bold token and keeps the words', () => {
    expect(bufferIncompleteMarkdown('hello **wor')).toBe('hello wor')
  })

  it('strips an unfinished italic token', () => {
    expect(bufferIncompleteMarkdown('hello *wor')).toBe('hello wor')
  })

  it('strips an unfinished inline code token', () => {
    expect(bufferIncompleteMarkdown('run `npm i')).toBe('run npm i')
  })

  it('strips an unfinished link and keeps the label', () => {
    expect(bufferIncompleteMarkdown('see [Reuters')).toBe('see Reuters')
    expect(bufferIncompleteMarkdown('see [Reuters](https://reut')).toBe('see Reuters')
  })

  it('does not hide a list opener mid-stream', () => {
    expect(bufferIncompleteMarkdown('Items:\n* ')).toBe('Items:\n* ')
  })

  it('leaves an unclosed fence alone so code stays raw', () => {
    expect(bufferIncompleteMarkdown('```js\nconst x = 1')).toBe('```js\nconst x = 1')
  })
})
