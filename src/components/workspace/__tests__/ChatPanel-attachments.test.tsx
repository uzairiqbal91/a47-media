/**
 * U4 (plan 2026-07-22-004, R11) — the chat panel's attachment UX contract: preview chips with
 * per-image remove before send, and Send DISABLED while any upload is in flight (a half-carried
 * message is worse than a blocked click). Attachment-only send is legal once the upload lands.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

const uploadMock = vi.fn()
vi.mock('@/app/w/[workspaceId]/actions', () => ({
  uploadChatAttachment: (...a: unknown[]) => uploadMock(...a),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
// ENG-477 U7 — `ChatPanel` now reads the URL, because it consumes `?prompt=first-piece` (the param
// the onboarding receipt had been emitting to nobody). Rendering an app-router client component
// outside a router therefore throws "invariant expected app router to be mounted". No search params
// here means the first-article path stays dormant, which is what these attachment cases want.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('../WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Client' },
    viewerName: 'Andre',
    bumpFeedRefresh: vi.fn(),
    feedRefreshKey: 0,
    setPendingGeneration: vi.fn(),
    setActiveConversationId: vi.fn(),
  }),
}))

import { ChatPanel } from '../ChatPanel'
import { toast } from 'sonner'

const WS = 'ws-1'

function pngFile(name = 'ref.png', bytes = 1024) {
  return new File([new Uint8Array(bytes)], name, { type: 'image/png' })
}

beforeEach(() => {
  vi.clearAllMocks()
  // The mount-time conversation load.
  global.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ conversations: [] }), { status: 200 }),
  ) as unknown as typeof fetch
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn(() => 'blob:local-preview')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  vi.restoreAllMocks()
})

async function attachFile(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  expect(input).toBeTruthy()
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } })
  })
}

describe('ChatPanel attachments (U4)', () => {
  it('Send is DISABLED while the upload is in flight, then enabled for an attachment-only send', async () => {
    let resolveUpload: ((v: unknown) => void) | null = null
    uploadMock.mockImplementation(
      () => new Promise((resolve) => { resolveUpload = resolve }),
    )
    render(<ChatPanel />)
    await waitFor(() => expect(document.querySelector('input[type="file"]')).toBeTruthy())

    await attachFile(pngFile())

    // Chip visible with the upload spinner; Send blocked mid-flight.
    await waitFor(() => expect(screen.getByTitle('ref.png')).toBeInTheDocument())
    expect(screen.getByTitle('Send')).toBeDisabled()
    expect(uploadMock).toHaveBeenCalledWith(WS, expect.any(FormData))

    await act(async () => {
      resolveUpload!({
        ok: true,
        path: 'agent-chat-attachments/ws-1/att-1.png',
        signedUrl: 'https://signed.example/att-1.png',
        name: 'ref.png',
        size: 1024,
      })
    })

    // Upload landed → attachment-only send becomes legal (empty text, image present).
    await waitFor(() => expect(screen.getByTitle('Send')).toBeEnabled())
  })

  it('a wrong attachment can be REMOVED before send — chip gone, Send disabled again', async () => {
    uploadMock.mockResolvedValue({
      ok: true,
      path: 'agent-chat-attachments/ws-1/att-1.png',
      signedUrl: 'https://signed.example/att-1.png',
      name: 'ref.png',
      size: 1024,
    })
    render(<ChatPanel />)
    await attachFile(pngFile())
    await waitFor(() => expect(screen.getByTitle('Send')).toBeEnabled())

    const removeBtn = await screen.findByTitle('Remove')
    await act(async () => {
      fireEvent.click(removeBtn)
    })
    expect(screen.queryByTitle('ref.png')).not.toBeInTheDocument()
    expect(screen.getByTitle('Send')).toBeDisabled()
  })

  it('a non-raster pick is refused client-side with a toast (the server sniffs too)', async () => {
    render(<ChatPanel />)
    await attachFile(new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' }))
    await waitFor(() =>
      // ENG-566 widened the refusal: video is now a supported kind (ENG-978: and reports), so the message names them
      // families. What must not change is that a non-raster, non-video pick is still REFUSED here
      // and never uploaded — an SVG can carry script, and the client check is the first of two.
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
        expect.stringMatching(/PNG, JPEG, WebP or GIF image, an MP4, MOV or WebM video, or a PDF or Word \(.docx\) report/),
      ),
    )
    expect(uploadMock).not.toHaveBeenCalled()
    expect(screen.queryByTitle('icon.svg')).not.toBeInTheDocument()
  })

  it('an over-10MB pick is refused client-side', async () => {
    render(<ChatPanel />)
    await attachFile(pngFile('huge.png', 11 * 1024 * 1024))
    await waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(expect.stringMatching(/over 10MB/)),
    )
    expect(uploadMock).not.toHaveBeenCalled()
  })
})
