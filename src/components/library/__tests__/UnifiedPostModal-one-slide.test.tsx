/**
 * ENG-2090 — the publish popup starts with every slide selected. One slide is a choice.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UnifiedPostModal } from '../UnifiedPostModal'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))

const SLIDES = ['https://cdn.example/1.png', 'https://cdn.example/2.png', 'https://cdn.example/3.png', 'https://cdn.example/4.png', 'https://cdn.example/5.png']

function renderModal(platform: 'x' | 'facebook' | 'instagram') {
  return render(
    <UnifiedPostModal
      open
      onOpenChange={() => undefined}
      contentOutputId="out-1"
      platform={platform}
      postType={platform === 'x' ? 'image_tweet' : platform === 'facebook' ? 'multi_photo' : 'carousel'}
      defaultText="Headline"
      slides={SLIDES}
      mediaNote="X takes 4 pictures in one post. This carousel has 5 slides, so X gets the first 4. The rest stay off that post."
    />,
  )
}

describe('UnifiedPostModal — one carousel slide (ENG-2090)', () => {
  it('starts on all slides, and a picked slide says that picture is the only one that posts', async () => {
    const user = userEvent.setup()
    renderModal('facebook')
    const all = screen.getByRole('radio', { name: 'All slides' })
    expect(all).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByText(/sends slide/)).toBeNull()

    await user.click(screen.getByRole('radio', { name: 'Slide 1' }))
    expect(all).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('note').textContent).toBe('This post sends slide 1 only. The other slides stay off.')
  })

  it('X keeps the first-4 note until a single slide is picked', async () => {
    const user = userEvent.setup()
    renderModal('x')
    expect(screen.getByRole('note').textContent).toMatch(/first 4/)
    await user.click(screen.getByRole('radio', { name: 'Slide 5' }))
    expect(screen.getByRole('note').textContent).toBe('This post sends slide 5 only. The other slides stay off.')
  })

  it('Instagram, LinkedIn and TikTok offer the same slide picker', () => {
    const networks = [
      ['instagram', 'carousel'],
      ['linkedin', 'multi_image_li'],
      ['tiktok', 'multi_photo'],
    ] as const
    for (const [platform, postType] of networks) {
      const view = render(
        <UnifiedPostModal
          open
          onOpenChange={() => undefined}
          contentOutputId="out-1"
          platform={platform}
          postType={postType}
          defaultText="Headline"
          slides={SLIDES}
        />,
      )
      expect(screen.getByRole('radio', { name: 'All slides' })).toHaveAttribute('aria-checked', 'true')
      view.unmount()
    }
  })
})
