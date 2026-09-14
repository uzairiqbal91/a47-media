import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AutoImagePlanPreview } from './AutoImagePlanPreview'
import type { AutoImagePlan } from '@/lib/ai/ai-image-auto-plan'

const plan: AutoImagePlan = {
  version: 1,
  inputFingerprint: 'a'.repeat(64),
  model: 'gpt-image-2',
  aspectRatio: '9:16',
  quality: 'high',
  size: '9:16',
  imageCount: 1,
  reasonCode: 'prompt_fidelity',
  reason: 'Best for precise prompt following and detailed single images.',
  warnings: ['Fine-detail generation can take longer.'],
  estimatedCredits: 1,
  source: 'ai',
}

describe('AutoImagePlanPreview', () => {
  it('labels every approved setting and offers a manual override', async () => {
    const user = userEvent.setup()
    const onChangeSettings = vi.fn()

    render(<AutoImagePlanPreview plan={plan} onChangeSettings={onChangeSettings} />)

    const preview = screen.getByRole('region', { name: 'Automatic image configuration' })
    expect(within(preview).getByLabelText('Model')).toHaveTextContent('GPT Image 2')
    expect(within(preview).getByLabelText('Aspect ratio')).toHaveTextContent('Portrait (9:16)')
    expect(within(preview).getByLabelText('Quality')).toHaveTextContent('High')
    expect(within(preview).getByLabelText('Reason')).toHaveTextContent(plan.reason)
    expect(within(preview).getByLabelText('Warnings')).toHaveTextContent(plan.warnings[0])
    expect(within(preview).getByLabelText('Estimated credits')).toHaveTextContent('1 credit')

    await user.click(within(preview).getByRole('button', { name: 'Change settings' }))
    expect(onChangeSettings).toHaveBeenCalledOnce()
  })

  it('uses plain resolution wording and hides an empty warnings section', () => {
    render(<AutoImagePlanPreview
      plan={{
        ...plan,
        model: 'seedream-pro',
        aspectRatio: '',
        quality: '',
        size: '2K',
        warnings: [],
      }}
      onChangeSettings={vi.fn()}
    />)

    expect(screen.getByLabelText('Resolution')).toHaveTextContent('2K resolution')
    expect(screen.queryByLabelText('Aspect ratio')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Quality')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Warnings')).not.toBeInTheDocument()
    expect(screen.queryByText('None')).not.toBeInTheDocument()
  })
})
