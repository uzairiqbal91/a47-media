import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 10 }) }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))
vi.mock('./VideoHistoryList', () => ({ VideoHistoryList: () => null }))
vi.mock('./VideoRefinementChat', () => ({ VideoRefinementChat: () => null }))
vi.mock('@/components/shared/FloatingProcessingIndicator', () => ({ FloatingProcessingIndicator: () => null }))
vi.mock('./VideoGeneratorForm', () => ({ VideoGeneratorForm: ({ prefillData }: { prefillData: unknown }) => <output data-testid="video-prefill">{JSON.stringify(prefillData)}</output> }))

import { AiVideoStudio } from './AiVideoStudio'

describe('AiVideoStudio creation prefill', () => {
  beforeEach(() => sessionStorage.clear())

  it('consumes a safe refined-video prefill with original model, settings, and negative prompt', async () => {
    saveCreationPrefill({ mode: 'video', prompt: 'A slow orbit around Earth', model: 'seedance-2-0', negativePrompt: 'text overlays', options: { ratio: '9:16', duration: 8, resolution: '1080p', firstFrameUrl: 'https://unsafe.example/frame.png' } })
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    expect(JSON.parse(await screen.findByTestId('video-prefill').then(node => node.textContent ?? '{}'))).toEqual({ prompt: 'A slow orbit around Earth', model: 'seedance-2-0', negativePrompt: 'text overlays', options: { ratio: '9:16', duration: 8, resolution: '1080p' } })
  })

  it('uses the same two-container desktop hierarchy as AI Images', () => {
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    const creationControls = screen.getByRole('region', { name: 'Video creation controls' })
    expect(creationControls).toBeInTheDocument()
    expect(within(creationControls).queryByText('Create', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Create video' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Video creations library' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Creations' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Sort videos' })).toHaveTextContent('Newest')
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(/credits$/i)).not.toBeInTheDocument()
  })
})
