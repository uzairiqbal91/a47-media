import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AiImageStudio } from './ai-images/AiImageStudio'
import { AiVideoStudio } from './ai-videos/AiVideoStudio'

vi.mock('./ai-images/ImageModelSelector', () => ({ ImageModelSelector: () => null }))
vi.mock('./ai-images/ImagePromptBar', () => ({ ImagePromptBar: () => null }))
vi.mock('./ai-images/ImageGrid', () => ({ ImageGrid: () => null }))
vi.mock('./ai-images/ImageLightbox', () => ({ ImageLightbox: () => null }))
vi.mock('./ai-videos/VideoGeneratorForm', () => ({ VideoGeneratorForm: () => null }))
vi.mock('./ai-videos/VideoHistoryList', () => ({ VideoHistoryList: () => null }))
vi.mock('./ai-videos/VideoRefinementChat', () => ({ VideoRefinementChat: () => null }))
vi.mock('@/components/shared/FloatingProcessingIndicator', () => ({ FloatingProcessingIndicator: () => null }))
vi.mock('@/components/dashboard/CreationSheet', () => ({ CreationSheet: () => null }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 0 }) }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))

describe('AI studio desktop shells', () => {
  it('fit the 105px dashboard offset without viewport overflow', () => {
    const imageStudio = render(<AiImageStudio initialImages={[]} />)
    const videoStudio = render(<AiVideoStudio initialVideos={[]} maxConcurrent={1} />)

    expect(imageStudio.container.firstElementChild).toHaveClass('h-[calc(100vh-105px)]')
    expect(videoStudio.container.firstElementChild).toHaveClass('h-[calc(100vh-105px)]')
  })
})
