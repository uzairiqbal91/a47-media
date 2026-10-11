/**
 * ENG-1214 — posting a video carousel keeps the video creator's "🎥 @creator" credit (ENG-1038):
 * the caption box opens with it, it is posted untouched, and the operator can still edit the caption.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UnifiedPostModal, holdCreditLines } from '../UnifiedPostModal'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))

const CREDIT = '🎥 @gulfnews on Instagram'
const STORED = `Rain is forecast this weekend.\n\nPhoto: gulfnews.com\n\n${CREDIT}`

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }))

beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function renderModal(defaultText: string, photoCredits: string[] = ['Photo: gulfnews.com']) {
  return render(
    <UnifiedPostModal
      open
      onOpenChange={() => undefined}
      contentOutputId="out-1"
      platform="instagram"
      postType="carousel"
      defaultText={defaultText}
      photoCredits={photoCredits}
      workspaceId="ws-1"
    />,
  )
}

function postedText(): string {
  const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  expect(call[0]).toBe('/api/social/post')
  return JSON.parse(String(call[1].body)).payload.text
}

describe('UnifiedPostModal — video creator credit (ENG-1214)', () => {
  it('opens with the creator credit in the caption and posts it untouched', async () => {
    renderModal(STORED)
    const box = screen.getByLabelText('Caption') as HTMLTextAreaElement
    expect(box.value).toContain(CREDIT)
    expect(box.value).toContain('Photo: gulfnews.com')

    fireEvent.click(screen.getByRole('button', { name: 'Post to Instagram' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(postedText()).toBe(STORED)
  })

  it('a photo credit already in the caption is not previewed or reserved a second time', () => {
    renderModal(STORED)
    expect(screen.queryByTestId('photo-credit-preview')).toBeNull()
    expect(screen.queryByText(/reserved for the photo credit/)).toBeNull()
  })

  it('the operator can still edit the caption, and the edit is what posts', async () => {
    renderModal(STORED)
    const edited = `Heavy rain this weekend.\n\n${CREDIT}`
    fireEvent.change(screen.getByLabelText('Caption'), { target: { value: edited } })
    // The photo line was removed from the box, so publishing adds it back and the dialog says so.
    expect(screen.getByTestId('photo-credit-preview').textContent).toContain('Photo: gulfnews.com')

    fireEvent.click(screen.getByRole('button', { name: 'Post to Instagram' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(postedText()).toBe(edited)
  })

  it('"Just trim it" shortens the words and keeps the photo and creator credits whole', () => {
    const long = `${'Rain is forecast across the country this weekend. '.repeat(60).trim()}\n\nPhoto: gulfnews.com\n\n${CREDIT}`
    renderModal(long)
    fireEvent.click(screen.getByRole('button', { name: 'Just trim it' }))
    const box = screen.getByLabelText('Caption') as HTMLTextAreaElement
    expect(box.value.endsWith(`\n\nPhoto: gulfnews.com\n\n${CREDIT}`)).toBe(true)
    expect(box.value.length).toBeLessThan(long.length)
    expect(screen.queryByText(/over Instagram's limit/)).toBeNull()
  })

  it('"Write a version" rewrites only the words and puts the credits back', async () => {
    const long = `${'Rain is forecast across the country this weekend. '.repeat(60).trim()}\n\nPhoto: gulfnews.com\n\n${CREDIT}`
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ text: 'Rain this weekend.', method: 'rewritten' }), { status: 200 }))
    renderModal(long)
    fireEvent.click(screen.getByRole('button', { name: 'Write a version for Instagram' }))
    await waitFor(() => expect((screen.getByLabelText('Caption') as HTMLTextAreaElement).value).toBe(`Rain this weekend.\n\nPhoto: gulfnews.com\n\n${CREDIT}`))
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(sent.caption).not.toContain(CREDIT)
    expect(sent.caption).not.toContain('Photo: gulfnews.com')
  })
})

describe('UnifiedPostModal — credits longer than the limit (ENG-1223)', () => {
  const credits = Array.from({ length: 10 }, (_, i) => `🎥 @a_rather_long_creator_handle_${i} on TikTok`).join('\n')
  const caption = `Rain is forecast this weekend.\n\n${credits}`

  function renderOnX() {
    return render(
      <UnifiedPostModal
        open
        onOpenChange={() => undefined}
        contentOutputId="out-1"
        platform="x"
        postType="carousel"
        defaultText={caption}
        workspaceId="ws-1"
      />,
    )
  }

  it('"Just trim it" keeps the caption and its credits, and says the words cannot fit', () => {
    renderOnX()
    fireEvent.click(screen.getByRole('button', { name: 'Just trim it' }))
    expect((screen.getByLabelText('Tweet') as HTMLTextAreaElement).value).toBe(caption)
    expect(screen.getByText(/The credit lines alone use \d+ of X's 280 characters, so no words fit/)).toBeTruthy()
  })

  it('"Write a version" does not ask for a rewrite with no room, and says the words cannot fit', () => {
    renderOnX()
    fireEvent.click(screen.getByRole('button', { name: 'Write a version for X' }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Tweet') as HTMLTextAreaElement).value).toBe(caption)
    expect(screen.getByText(/so no words fit/)).toBeTruthy()
  })
})

describe('holdCreditLines', () => {
  it('leaves a caption with no credit lines untouched', () => {
    expect(holdCreditLines('Gold is up.\n\n\nMore.', ['Photo: x.com'])).toEqual({ body: 'Gold is up.\n\n\nMore.', held: '' })
  })
  it('a photo block the operator partly deleted is not held (publishing adds the whole block back)', () => {
    expect(holdCreditLines('Body.\n\nPhoto: a.com', ['Photo: a.com', 'Photo: b.com'])).toEqual({ body: 'Body.\n\nPhoto: a.com', held: '' })
    expect(holdCreditLines('Body.\n\nPhoto: a.com\nPhoto: b.com', ['Photo: a.com', 'Photo: b.com'])).toEqual({ body: 'Body.', held: 'Photo: a.com\nPhoto: b.com' })
  })
  it('holds every creator credit line', () => {
    expect(holdCreditLines(`Body.\n\n${CREDIT}\n🎥 @wam on TikTok`, [])).toEqual({ body: 'Body.', held: `${CREDIT}\n🎥 @wam on TikTok` })
  })
})
