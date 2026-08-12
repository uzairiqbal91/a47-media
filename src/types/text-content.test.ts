import { describe, expect, it } from 'vitest'
import { blogPostOutputSchema, isBlogPostOutput } from './text-content'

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

  it.each([
    ['a nonblank title', { ...validBlog, content: { ...validBlog.content, title: '   ' } }],
    ['a nonblank introduction', { ...validBlog, content: { ...validBlog.content, introduction: '' } }],
    ['at least one section', { ...validBlog, content: { ...validBlog.content, sections: [] } }],
    ['a nonblank section heading', {
      ...validBlog,
      content: { ...validBlog.content, sections: [{ heading: '', body: 'Oil income supports investment.' }] },
    }],
    ['a nonblank section body', {
      ...validBlog,
      content: { ...validBlog.content, sections: [{ heading: 'Long-term role', body: '  ' }] },
    }],
    ['a nonblank conclusion', { ...validBlog, content: { ...validBlog.content, conclusion: '' } }],
  ])('rejects a fixed writer Blog envelope without %s', (_case, candidate) => {
    expect(blogPostOutputSchema.safeParse(candidate).success).toBe(false)
  })

  it('keeps legacy stored Blog content recognizable without writer-only envelope metadata', () => {
    expect(isBlogPostOutput({ content: validBlog.content })).toBe(true)
  })

  it('keeps structurally valid legacy Blog rows recognizable even with empty strings and sections', () => {
    const legacy = {
      content: {
        title: '',
        introduction: '',
        sections: [],
        conclusion: '',
        meta_description: '',
        tags: [],
      },
    }

    expect(isBlogPostOutput(legacy)).toBe(true)
    expect(blogPostOutputSchema.safeParse(legacy).success).toBe(false)
  })
})
