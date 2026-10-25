/**
 * ENG-588 (2) — Library history hands these displays signed picture links inside the article text
 * (`body`, `full_text`, `conclusion`). Their Copy buttons put the stored link on the clipboard,
 * never a signed one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { BlogPostDisplay } from './BlogPostDisplay'
import { LinkedInPostDisplay } from './LinkedInPostDisplay'
import { NewsletterDisplay } from './NewsletterDisplay'
import type { BlogPostOutput, LinkedInPostOutput, NewsletterOutput } from '@/types/text-content'

const ORIGIN = 'https://proj.supabase.co'
const PATH = 'hero-images/run-1/body-1.png'
const STORED = `${ORIGIN}/storage/v1/object/public/${PATH}`
const SIGNED = `${ORIGIN}/storage/v1/object/sign/${PATH}?token=eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjF9.sig`
const picture = `![Picture](${SIGNED})`

const writeText = vi.fn(async (text: string) => {
  void text
})

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})
afterEach(() => vi.unstubAllEnvs())

async function copied(button: RegExp): Promise<string> {
  fireEvent.click(screen.getByRole('button', { name: button }))
  await waitFor(() => expect(writeText).toHaveBeenCalled())
  return writeText.mock.calls[0][0]
}

describe('copy buttons keep stored picture links', () => {
  it('Newsletter', async () => {
    const data = {
      generation_meta: { format: 'newsletter', word_count: 10 },
      content: {
        subject_line: 'Subject', preview_text: 'Preview', greeting: 'Hi', introduction: 'Intro',
        sections: [{ heading: 'One', body: `Text\n\n${picture}` }],
        cta: { text: 'Read', button_text: 'Go' }, sign_off: 'Bye',
      },
      quality_checks: {},
    } as unknown as NewsletterOutput
    render(<NewsletterDisplay data={data} />)
    const text = await copied(/copy newsletter/i)
    expect(text).toContain(`![Picture](${STORED})`)
    expect(text).not.toContain('token=')
  })

  it('LinkedIn post', async () => {
    const data = {
      generation_meta: { format: 'linkedin', word_count: 5 },
      content: { hook: 'Hook', body: picture, closing: 'Bye', full_text: `Hook\n\n${picture}\n\nBye` },
      quality_checks: {},
    } as unknown as LinkedInPostOutput
    render(<LinkedInPostDisplay data={data} />)
    const text = await copied(/copy post/i)
    expect(text).toBe(`Hook\n\n![Picture](${STORED})\n\nBye`)
  })

  it('Blog post', async () => {
    const data = {
      generation_meta: { format: 'blog', word_count: 5 },
      content: { title: 'Title', introduction: 'Intro', sections: [{ heading: 'One', body: picture }], conclusion: 'End' },
      quality_checks: {},
    } as unknown as BlogPostOutput
    render(<BlogPostDisplay data={data} />)
    const text = await copied(/copy article/i)
    expect(text).toContain(`![Picture](${STORED})`)
    expect(text).not.toContain('token=')
  })
})
