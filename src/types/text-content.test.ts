import { describe, expect, it } from 'vitest'
import { isBlogPostOutput } from './text-content'

const validBlog = {
  generation_meta: { format: 'Blog Post Long' },
  content: {
    title: 'Oil prices in the United Arab Emirates',
    introduction: 'Oil prices remain important to the United Arab Emirates economy.',
    sections: [{
      heading: 'Long-term role',
      body: 'Oil income supports national investment and diversification.',
    }],
    conclusion: 'Oil prices remain important as the economy diversifies.',
  },
  quality_checks: {},
}

describe('isBlogPostOutput', () => {
  it('accepts a valid legacy Blog without optional metadata fields', () => {
    expect(isBlogPostOutput(validBlog)).toBe(true)
  })

  it('rejects an array-valued section body', () => {
    expect(isBlogPostOutput({
      ...validBlog,
      content: {
        ...validBlog.content,
        sections: [{ heading: 'Long-term role', body: ['rendered', 'but malformed'] }],
      },
    })).toBe(false)
  })
})
