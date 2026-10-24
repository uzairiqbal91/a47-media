/**
 * ENG-588 — the open carousel copies its slides into local state once. When the panel re-reads the
 * piece before the hour-long picture links die, the slides on screen must take the renewed links.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'

import { ContentDetailPanel } from '../ContentDetailPanel'
import { resetKeptSignedLinks } from '@/lib/storage/keep-signed-links'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const ORIGIN = 'https://proj.supabase.co'

function signed(expSeconds: number, salt: string): string {
  const payload = btoa(JSON.stringify({ exp: expSeconds })).replace(/=+$/, '')
  return `${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=eyJhbGciOiJIUzI1NiJ9.${payload}.${salt}`
}

function carousel(slideUrl: string) {
  return {
    id: 'co-1', title: 'Gold', summary: '', formatName: 'Carousel', formatCategory: 'carousel',
    reviewStatus: 'pending_review', rejectionReason: null, content: {},
    carouselCopy: { slides: [{ content: { headline: 'Slide 1', image_url: slideUrl } }], caption: 'Caption' },
    carouselQa: null, generatedImageUrls: [], renderVariants: [],
    audioFile: null, videoUrl: null, videoStatus: null,
    createdAt: '2026-08-29T00:00:00Z', guidelineVerdict: null,
  }
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  resetKeptSignedLinks()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('a refreshed carousel shows the renewed picture links', () => {
  it('swaps the slide src for the newly signed link of the same picture', async () => {
    const now = Math.floor(Date.now() / 1000)
    const dying = signed(now + 240, 'old')
    const renewed = signed(now + 3600, 'new')
    let detailCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).endsWith('/detail')) detailCalls += 1
      return new Response(JSON.stringify(carousel(detailCalls <= 1 ? dying : renewed)), { status: 200 })
    }))

    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getAllByAltText('Slide 1').length).toBeGreaterThan(0))
    expect(screen.getAllByAltText('Slide 1').map((img) => img.getAttribute('src'))).toContain(dying)

    // The link is inside its last five minutes: the panel re-reads the piece on the next timer.
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
    await waitFor(() => expect(detailCalls).toBeGreaterThanOrEqual(2))
    await waitFor(() => {
      const srcs = screen.getAllByAltText('Slide 1').map((img) => img.getAttribute('src'))
      expect(srcs).toContain(renewed)
      expect(srcs).not.toContain(dying)
    })
  })
})
