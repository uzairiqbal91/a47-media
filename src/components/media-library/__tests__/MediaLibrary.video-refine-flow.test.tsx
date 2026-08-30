import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 10 }) }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))
vi.mock('@/components/ai-videos/VideoHistoryList', () => ({ VideoHistoryList: () => null }))
vi.mock('@/components/ai-videos/VideoRefinementChat', () => ({ VideoRefinementChat: () => null }))
vi.mock('@/components/shared/FloatingProcessingIndicator', () => ({ FloatingProcessingIndicator: () => null }))
vi.mock('@/components/ai-videos/VideoGeneratorForm', () => ({ VideoGeneratorForm: ({ prefillData }: { prefillData: unknown }) => <output data-testid="consumed-video-prefill">{JSON.stringify(prefillData)}</output> }))

import { MediaLibrary } from '../MediaLibrary'
import { AiVideoStudio } from '@/components/ai-videos/AiVideoStudio'

const VIDEO: MediaLibraryItem = {
  key: 'video:22222222-2222-4222-8222-222222222222', id: '22222222-2222-4222-8222-222222222222', type: 'video', title: 'Ocean passage', prompt: 'A sea turtle swimming through a reef', createdAt: '2026-08-30T07:00:00.000Z', status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/video.mp4', durationSeconds: 8, model: 'seedance-2-0', negativePrompt: 'text overlays', videoOptions: { ratio: '9:16', duration: 8, resolution: '1080p', firstFrameUrl: 'https://unsafe.example/frame.png', references: [{ type: 'image', url: 'https://unsafe.example/reference.png', role: 'reference_image' }] },
}

const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

describe('Library video refinement handoff', () => {
  beforeEach(() => { sessionStorage.clear(); push.mockReset(); vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ items: [VIDEO], nextCursor: null }))) })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('carries safe original settings from the unified dialog into Video Studio and omits media URLs', async () => {
    const user = userEvent.setup()
    const library = render(<MediaLibrary />)
    await user.click(await screen.findByRole('button', { name: `Open video: ${VIDEO.title}` }))
    await user.click(screen.getByRole('button', { name: 'Refine video' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    library.unmount()

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    expect(JSON.parse(await screen.findByTestId('consumed-video-prefill').then(node => node.textContent ?? '{}'))).toEqual({
      prompt: VIDEO.prompt,
      model: 'seedance-2-0',
      negativePrompt: 'text overlays',
      options: { ratio: '9:16', duration: 8, resolution: '1080p' },
    })
  })
})
