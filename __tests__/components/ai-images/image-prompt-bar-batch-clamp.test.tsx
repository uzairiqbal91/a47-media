/**
 * The quantity a one-per-request model actually receives.
 *
 * `count` is component state that survives a model switch, while the quantity buttons re-render
 * from `maxBatchFor(model)`. Pick 4 on Seedream, switch to GPT Image 2 or Nano Banana Pro, and the
 * stale 4 was still submitted. The route clamps it, so no extra image is billed — but the studio
 * draws `count` shimmer placeholders BEFORE the response comes back, so the user watched three
 * tiles that never resolved. This asserts the clamp at the seam that produces the placeholders.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { ImagePromptBar } from '@/components/ai-images/ImagePromptBar'
import { maxBatchFor, type ImageModelId } from '@/lib/ai/ai-image-models'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

type Generate = ComponentProps<typeof ImagePromptBar>['onGenerate']

function props(model: ImageModelId, onGenerate: Generate) {
  return {
    onGenerate,
    availableSlots: 4,
    model,
    onModelChange: vi.fn(),
    gptQuality: 'medium' as const,
    gptSize: '1:1' as const,
    onQualityChange: vi.fn(),
    onSizeChange: vi.fn(),
    referenceImages: [],
    onAddReference: vi.fn(),
    onRemoveReference: vi.fn(),
    onClearAllReferences: vi.fn(),
  }
}

describe('ImagePromptBar quantity', () => {
  it('clamps a stale count to the newly selected model’s cap', () => {
    const onGenerate = vi.fn<Generate>().mockResolvedValue({ accepted: true })
    const { rerender } = render(<ImagePromptBar {...props('seedream', onGenerate)} />)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a mug' } })
    fireEvent.click(screen.getByRole('button', { name: '4' }))

    // Switch models WITHOUT touching quantity again — the 4 button is gone, the state is not.
    rerender(<ImagePromptBar {...props('nano-banana-pro', onGenerate)} />)
    expect(maxBatchFor('nano-banana-pro')).toBe(1)
    expect(screen.queryByRole('button', { name: '4' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Generate/i }))

    expect(onGenerate).toHaveBeenCalledTimes(1)
    expect(onGenerate.mock.calls[0][0].count).toBe(1)
  })

  it('leaves a within-cap count alone', () => {
    const onGenerate = vi.fn<Generate>().mockResolvedValue({ accepted: true })
    render(<ImagePromptBar {...props('seedream', onGenerate)} />)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a mug' } })
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    fireEvent.click(screen.getByRole('button', { name: /Generate/i }))

    expect(onGenerate.mock.calls[0][0].count).toBe(3)
  })
})
