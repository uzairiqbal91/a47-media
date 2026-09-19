/**
 * ENG-708 — a story-size (9:16) Graphic gets a note in the Publish dialog, not a block.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { PublishDialog } from '../PublishDialog'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
vi.mock('@/components/library/UnifiedPostModal', () => ({ UnifiedPostModal: () => null }))
vi.mock('@/components/library/PlatformButton', () => ({
  PlatformButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}))

function detailWith(renderMetadata: Record<string, unknown>) {
  return {
    title: 'Story cover',
    reviewStatus: 'approved',
    content: null,
    carouselCopy: null,
    defaultText: '',
    publishOptions: [
      { platform: 'instagram', postType: 'single_image', label: 'Instagram image' },
      { platform: 'x', postType: 'single_image', label: 'X image' },
    ],
    renderVariants: [{ isSelected: true, renderMetadata }],
    socialConnections: [],
    socialPosts: [],
  }
}

function stubFetch(detail: unknown) {
  global.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => detail,
  })) as unknown as typeof fetch
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PublishDialog — story-size note', () => {
  it('a 1080x1920 picture with a feed destination shows the note and still lists the destination', async () => {
    stubFetch(detailWith({ width: 1080, height: 1920, aspect_ratio: '9:16' }))
    render(<PublishDialog open onOpenChange={() => undefined} contentOutputId="out-1" workspaceId="ws-1" onPublished={() => undefined} />)
    const note = await screen.findByRole('note')
    expect(note.textContent).toContain('story-size (9:16)')
    expect(note.textContent).toContain('Instagram')
    expect(note.textContent).not.toContain('X feed')
    expect(screen.getByRole('button', { name: 'Instagram image' })).toBeTruthy()
  })

  it('a 4:5 picture shows no note', async () => {
    stubFetch(detailWith({ width: 1080, height: 1350, aspect_ratio: '4:5' }))
    render(<PublishDialog open onOpenChange={() => undefined} contentOutputId="out-2" workspaceId="ws-1" onPublished={() => undefined} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Instagram image' })).toBeTruthy())
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('a legacy render with no recorded canvas is treated as 4:5 — no note', async () => {
    stubFetch(detailWith({ renderer: 'html_css', legacy: true }))
    render(<PublishDialog open onOpenChange={() => undefined} contentOutputId="out-3" workspaceId="ws-1" onPublished={() => undefined} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Instagram image' })).toBeTruthy())
    expect(screen.queryByRole('note')).toBeNull()
  })
})
