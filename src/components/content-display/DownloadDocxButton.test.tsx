import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

/**
 * U3 (ENG-31, R5/R6): the Download-as-.docx button builds the doc client-side and hands it to the
 * browser via a blob anchor. This covers the click-to-download flow, the failed-state affordance,
 * and the in-flight double-click guard — the component had no test before.
 */

const buildArticleDocx = vi.fn()
vi.mock('@/lib/export/docx', () => ({
  buildArticleDocx: (md: string, title?: string) => buildArticleDocx(md, title),
  articleDocxFilename: (title?: string) => `${(title || 'article').toLowerCase()}.docx`,
  DOCX_MIME_TYPE: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}))

import { DownloadDocxButton } from './DownloadDocxButton'

let clicks: number
let created: string[]
let revoked: string[]

beforeEach(() => {
  vi.clearAllMocks()
  clicks = 0
  created = []
  revoked = []
  buildArticleDocx.mockResolvedValue(new Blob(['docx-bytes']))
  // jsdom has no object-URL or anchor-download plumbing — stub the pieces the handler touches.
  ;(URL as unknown as { createObjectURL: () => string }).createObjectURL = () => {
    const u = `blob:mock-${created.length}`
    created.push(u)
    return u
  }
  ;(URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = (u: string) => {
    revoked.push(u)
  }
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicks++
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

const MARKDOWN = '## Heading\n\nBody.'

describe('DownloadDocxButton (U3)', () => {
  it('builds the docx and triggers an anchor download, returning to idle', async () => {
    render(<DownloadDocxButton markdown={MARKDOWN} title="My Article" />)
    fireEvent.click(screen.getByRole('button', { name: /download \.docx/i }))

    await waitFor(() => expect(buildArticleDocx).toHaveBeenCalledWith(MARKDOWN, 'My Article'))
    await waitFor(() => expect(clicks).toBe(1))
    expect(created).toHaveLength(1)
    // The button returns to its idle label after a successful export.
    await screen.findByText(/download \.docx/i)
  })

  it('does not revoke the object URL synchronously (Firefox defers the download fetch)', async () => {
    render(<DownloadDocxButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /download \.docx/i }))

    await waitFor(() => expect(clicks).toBe(1))
    // The revoke is deferred (setTimeout), so it must NOT have fired synchronously with the click —
    // revoking synchronously can cancel a browser's deferred download fetch.
    expect(revoked).toHaveLength(0)
  })

  it('shows a failure affordance — never a false success — when the build throws', async () => {
    buildArticleDocx.mockRejectedValue(new Error('pack failed'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<DownloadDocxButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /download \.docx/i }))

    await screen.findByText('Export failed')
    expect(clicks).toBe(0)
  })

  it('ignores a second click while a build is already in flight', async () => {
    let release!: () => void
    buildArticleDocx.mockReturnValue(new Promise((res) => (release = () => res(new Blob(['x'])))))

    render(<DownloadDocxButton markdown={MARKDOWN} />)
    const btn = screen.getByRole('button')
    fireEvent.click(btn)
    fireEvent.click(btn) // second click during 'working' must be a no-op

    expect(buildArticleDocx).toHaveBeenCalledTimes(1)
    await screen.findByText('Preparing…')
    expect(btn).toBeDisabled()

    release()
    await waitFor(() => expect(clicks).toBe(1))
  })
})
