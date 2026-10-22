/** ENG-1504 (C11) — a PDF of a carousel becomes one PNG reference per page, at most twelve. */
import { describe, expect, it, vi } from 'vitest'

import { PDF_REFERENCE_MAX_PAGES, isPdfFile, pdfPagesAsImages } from '../pdf-reference-pages'

describe('isPdfFile', () => {
  it('by type or by name', () => {
    expect(isPdfFile({ type: 'application/pdf', name: 'x' })).toBe(true)
    expect(isPdfFile({ type: '', name: 'Carousel.PDF' })).toBe(true)
    expect(isPdfFile({ type: 'image/png', name: 'a.png' })).toBe(false)
  })
})

describe('pdfPagesAsImages', () => {
  it('draws every page as a PNG named after the PDF, and stops at the cap', async () => {
    const render = vi.fn(async (page: number) => new TextEncoder().encode(`png ${page}`).buffer as ArrayBuffer)
    const file = new File([new Uint8Array([37, 80, 68, 70])], 'Torchlight carousel.pdf', { type: 'application/pdf' })
    const out = await pdfPagesAsImages(file, async () => ({ totalPages: 15, render }))
    expect(out.totalPages).toBe(15)
    expect(out.images).toHaveLength(PDF_REFERENCE_MAX_PAGES)
    expect(out.images[0].name).toBe('Torchlight carousel-page-1.png')
    expect(out.images[0].type).toBe('image/png')
    expect(await out.images[2].text()).toBe('png 3')
    expect(render).toHaveBeenCalledTimes(PDF_REFERENCE_MAX_PAGES)
  })
})

describe('dataUrlBytes', () => {
  it('decodes a data link without fetching it (the CSP refuses fetch of data:)', async () => {
    const { dataUrlBytes } = await import('../pdf-reference-pages')
    const bytes = new Uint8Array(dataUrlBytes(`data:image/png;base64,${btoa('PNG!')}`))
    expect(new TextDecoder().decode(bytes)).toBe('PNG!')
  })
})
