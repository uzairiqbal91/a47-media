import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AiImageStudio } from './ai-images/AiImageStudio'
import { AiVideoStudio } from './ai-videos/AiVideoStudio'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('./ai-images/ImageModelSelector', () => ({ ImageModelSelector: () => null }))
vi.mock('./ai-images/ImagePromptBar', () => ({ ImagePromptBar: () => null }))
vi.mock('./ai-images/ImageGrid', () => ({ ImageGrid: () => null }))
vi.mock('./ai-images/ImageLightbox', () => ({ ImageLightbox: () => null }))
vi.mock('./ai-videos/VideoGeneratorForm', () => ({ VideoGeneratorForm: () => null }))
vi.mock('./ai-videos/VideoHistoryList', () => ({ VideoHistoryList: () => null }))
vi.mock('@/components/shared/FloatingProcessingIndicator', () => ({ FloatingProcessingIndicator: () => null }))
vi.mock('@/components/dashboard/CreationSheet', () => ({ CreationSheet: () => null }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 0 }) }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))

describe('AI studio desktop shells', () => {
  it('lets the page shell allocate the remaining height without a viewport offset', () => {
    const imageStudio = render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)
    const videoStudio = render(<AiVideoStudio initialVideos={[]} maxConcurrent={1} />)

    expect(imageStudio.container.firstElementChild).toHaveClass('flex-1', 'min-h-0')
    expect(imageStudio.container.firstElementChild).not.toHaveClass('h-[calc(100vh-105px)]')
    expect(videoStudio.container.firstElementChild).toHaveClass('flex-1', 'min-h-0')
    expect(videoStudio.container.firstElementChild).not.toHaveClass('h-[calc(100vh-105px)]')
  })
})
