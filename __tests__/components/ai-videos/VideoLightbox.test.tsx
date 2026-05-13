/**
 * Tests for `<VideoLightbox>` pinnedMedia state machine.
 *
 * Locks in the contract for the four behavioral branches that have regressed
 * twice in 2026 (Mar and May):
 *   A. Same-id URL swap holds the pinned URL (background reupload must not
 *      restart playback).
 *   B. Arrow nav to a different id swaps src AND remounts the <video> element
 *      via `key={video.id}` (so playback fully resets for the new clip).
 *   C. processing -> completed on the same id adopts the newly-arrived URL
 *      (the pin starts with url=undefined and must accept the real URL when
 *      the poll completes).
 *
 * Hooks that hit network or external state (useRefinementChat, useReuploadStatus)
 * are mocked to keep the render path pure. The Refine entry is gated by a
 * `false &&` flag in the source today, so the refinement panel never renders
 * during these tests — but we mock the hooks defensively in case that gate
 * flips back on.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'

// ── Mocks ────────────────────────────────────────────────────────────────

vi.mock('@/components/ai-videos/useRefinementChat', () => ({
  useRefinementChat: () => ({
    messages: [],
    isTyping: false,
    isAnalyzing: false,
    turnCount: 0,
    input: '',
    messagesEndRef: { current: null },
    textareaRef: { current: null },
    sendMessage: vi.fn(),
    handleInputChange: vi.fn(),
  }),
  RefinementChatMessages: () => null,
}))

vi.mock('@/components/ai-videos/useReuploadStatus', () => ({
  useReuploadStatus: () => ({
    isReady: false,
    isPolling: false,
    timedOut: false,
  }),
}))

// VideoLightbox uses copyToClipboard / downloadFile / isIOS from ./utils.
// None are invoked by render paths we test, so leave them unmocked.

beforeEach(() => {
  // jsdom does not actually play media; stub to no-op so autoPlay does not
  // emit "play() failed" noise during render.
  window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined) as typeof HTMLMediaElement.prototype.play
  window.HTMLMediaElement.prototype.pause = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// Import AFTER mocks
import { VideoLightbox } from '@/components/ai-videos/VideoLightbox'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

// ── Fixture builder ──────────────────────────────────────────────────────

function makeVideo(over: Partial<AiVideoGeneration> & Pick<AiVideoGeneration, 'id'>): AiVideoGeneration {
  const base: AiVideoGeneration = {
    id: over.id,
    publisher_id: 'pub-1',
    prompt: 'A dog playing fetch',
    model: 'seedance-1-5-pro',
    options: {},
    status: 'completed',
    credit_cost: 5,
    credits_refunded: false,
    storage_provider: 'supabase',
    created_at: '2026-05-13T00:00:00Z',
    updated_at: '2026-05-13T00:00:01Z',
    video_url: 'https://cdn.example/default.mp4',
  }
  return { ...base, ...over }
}

function renderLightbox(video: AiVideoGeneration) {
  return render(
    <VideoLightbox
      videos={[video]}
      currentIndex={0}
      onClose={vi.fn()}
      onDelete={vi.fn().mockResolvedValue(undefined)}
      onRetry={vi.fn()}
      onRefine={vi.fn()}
      onSubmitRefined={vi.fn()}
      availableSlots={5}
    />
  )
}

function queryVideoEl(container: HTMLElement): HTMLVideoElement | null {
  return container.querySelector('video')
}

// ── Tests ────────────────────────────────────────────────────────────────

describe('<VideoLightbox> pinnedMedia state machine', () => {
  it('Test A — same-id URL swap preserves pinned media', () => {
    const initial = makeVideo({
      id: 'v1',
      status: 'completed',
      video_url: 'https://cdn.example/v1-a.mp4',
    })
    const { container, rerender } = renderLightbox(initial)

    const firstVideoEl = queryVideoEl(container)
    expect(firstVideoEl).not.toBeNull()
    expect(firstVideoEl!.getAttribute('src')).toBe('https://cdn.example/v1-a.mp4')

    // Background reupload swaps the URL but keeps the same id.
    const swapped = makeVideo({
      id: 'v1',
      status: 'completed',
      video_url: 'https://supabase.example/v1-b.mp4',
    })
    rerender(
      <VideoLightbox
        videos={[swapped]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        onRetry={vi.fn()}
        onRefine={vi.fn()}
        onSubmitRefined={vi.fn()}
        availableSlots={5}
      />
    )

    const afterSwap = queryVideoEl(container)
    expect(afterSwap).not.toBeNull()
    // Pin held — still pointing at the original URL.
    expect(afterSwap!.getAttribute('src')).toBe('https://cdn.example/v1-a.mp4')
  })

  it('Test B — arrow-nav to a different id swaps src AND remounts the <video>', () => {
    const v1 = makeVideo({
      id: 'v1',
      status: 'completed',
      video_url: 'https://cdn.example/v1.mp4',
    })
    const v2 = makeVideo({
      id: 'v2',
      status: 'completed',
      video_url: 'https://cdn.example/v2.mp4',
    })

    // Render with both videos available, opened on v1.
    const { container } = render(
      <VideoLightbox
        videos={[v1, v2]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        onRetry={vi.fn()}
        onRefine={vi.fn()}
        onSubmitRefined={vi.fn()}
        availableSlots={5}
      />
    )

    const firstNode = queryVideoEl(container)
    expect(firstNode).not.toBeNull()
    expect(firstNode!.getAttribute('src')).toBe('https://cdn.example/v1.mp4')

    // Simulate arrow-right key press — internal index advances 0 -> 1.
    act(() => {
      fireEvent.keyDown(window, { key: 'ArrowRight' })
    })

    const secondNode = queryVideoEl(container)
    expect(secondNode).not.toBeNull()
    expect(secondNode!.getAttribute('src')).toBe('https://cdn.example/v2.mp4')
    // Different DOM node identity proves the remount via key={video.id}.
    expect(secondNode).not.toBe(firstNode)
  })

  it('Test C — processing -> completed on same id adopts the new URL', () => {
    const processing = makeVideo({
      id: 'v3',
      status: 'processing',
      video_url: null,
    })
    const { container, rerender } = renderLightbox(processing)

    // While processing, the <video> element is not rendered.
    expect(queryVideoEl(container)).toBeNull()

    const completed = makeVideo({
      id: 'v3',
      status: 'completed',
      video_url: 'https://cdn.example/v3.mp4',
    })
    rerender(
      <VideoLightbox
        videos={[completed]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        onRetry={vi.fn()}
        onRefine={vi.fn()}
        onSubmitRefined={vi.fn()}
        availableSlots={5}
      />
    )

    const videoEl = queryVideoEl(container)
    expect(videoEl).not.toBeNull()
    expect(videoEl!.getAttribute('src')).toBe('https://cdn.example/v3.mp4')
  })
})
