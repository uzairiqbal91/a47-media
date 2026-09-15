import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioStudio, type SoundSceneStudioSlotProps } from '../AudioStudio'
import { AudioModeSwitcher } from '../AudioModeSwitcher'

const navigation = vi.hoisted(() => ({ mode: null as string | null, replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => new URLSearchParams(navigation.mode ? { mode: navigation.mode } : {}),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 100, refresh: vi.fn() }),
}))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))

// Task 8 supplies this component. The shell must preserve the slot's local state.
function SceneDraft({ active, mode, onModeChange }: SoundSceneStudioSlotProps) {
  const [draft, setDraft] = useState('')
  return <div>
    <AudioModeSwitcher mode={mode} onChange={onModeChange} />
    <input aria-label="Sound Scene draft" value={draft} onChange={event => setDraft(event.target.value)} />
    <span data-testid="scene-active">{String(active)}</span>
  </div>
}

const props = {
  feature: { soundScene: true, imageMode: false, timing: false },
  voiceover: { stockVoices: [], initialClones: [], initialGenerations: [] },
  soundScene: { initialGenerations: [] },
  SoundSceneComponent: SceneDraft,
}

describe('AudioStudio', () => {
  beforeEach(() => { navigation.mode = null; navigation.replace.mockClear() })

  it('defaults enabled users to Sound Scene and honors explicit Voiceover mode', () => {
    const view = render(<AudioStudio {...props} />)
    expect(screen.getByRole('textbox', { name: 'Sound Scene draft' })).toBeVisible()
    expect(screen.getByPlaceholderText(/paste or write the script/i)).not.toBeVisible()
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...props} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toBeVisible()
    expect(screen.getByTestId('scene-active')).toHaveTextContent('false')
  })

  it('shows only Voiceover to a user outside the enabled cohort', () => {
    navigation.mode = 'sound-scene'
    render(<AudioStudio {...props} feature={{ soundScene: false, imageMode: false, timing: false }} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toBeVisible()
    expect(screen.queryByLabelText('Sound Scene draft')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /audio mode/i })).not.toBeInTheDocument()
  })

  it('replaces the canonical URL without scrolling and preserves both unsent drafts', async () => {
    const view = render(<AudioStudio {...props} />)
    fireEvent.change(screen.getByLabelText('Sound Scene draft'), { target: { value: 'Rain over a city' } })
    await userEvent.click(screen.getByRole('button', { name: /sound scene/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Voiceover' }))
    expect(navigation.replace).toHaveBeenCalledWith('/dashboard/ai-audio?mode=voiceover', { scroll: false })
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...props} />)
    fireEvent.change(screen.getByPlaceholderText(/paste or write the script/i), { target: { value: 'Tonight’s report' } })
    await userEvent.click(screen.getByRole('button', { name: /audio mode: voiceover/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Sound Scene' }))
    expect(navigation.replace).toHaveBeenLastCalledWith('/dashboard/ai-audio?mode=sound-scene', { scroll: false })
    navigation.mode = 'sound-scene'
    view.rerender(<AudioStudio {...props} />)
    expect(screen.getByLabelText('Sound Scene draft')).toHaveValue('Rain over a city')
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...props} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toHaveValue('Tonight’s report')
  })
})
