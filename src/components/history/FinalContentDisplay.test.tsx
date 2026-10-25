/** ENG-588 (2) — the history carousel ZIP says so when a slide cannot be downloaded. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))

import { FinalContentDisplay } from './FinalContentDisplay'

const ORIGIN = 'https://proj.supabase.co'
const STORED = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`
const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  mocks.toastError.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderCarousel() {
  render(
    <FinalContentDisplay contentData={null} carouselStructure={null} carouselCopy={null} generatedImageUrls={[STORED]} formatSpecName="Carousel" />,
  )
}

describe('FinalContentDisplay ZIP', () => {
  it('shows "Download failed" when a slide cannot be read, instead of failing silently', async () => {
    fetchMock.mockResolvedValue(new Response('Bucket not found', { status: 400 }))
    renderCarousel()
    fireEvent.click(screen.getByRole('button', { name: /download all \(zip\)/i }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Download failed'))
    // The stored link went through the checked server download, not straight to storage.
    expect(fetchMock).toHaveBeenCalledWith(`/api/media/download?url=${encodeURIComponent(STORED)}&filename=slide-1.png`)
  })

  it('builds the ZIP without an error when the slide downloads', async () => {
    fetchMock.mockResolvedValue(new Response(new Blob([Buffer.from('png')], { type: 'image/png' })))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    renderCarousel()
    fireEvent.click(screen.getByRole('button', { name: /download all \(zip\)/i }))
    await waitFor(() => expect(click).toHaveBeenCalled())
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
