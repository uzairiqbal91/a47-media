import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreatorOnboarding } from '../CreatorOnboarding'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }) }))

beforeEach(() => {
  replace.mockReset()
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('CreatorOnboarding', () => {
  it('picks a mode from the choice cards, then hands the prompt to that studio', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding />)

    expect(screen.getByRole('heading', { level: 1, name: 'Welcome to A47' })).toBeInTheDocument()
    expect(screen.getByText('Free usage every week')).toBeInTheDocument()
    expect(screen.getByText('1 of 2')).toBeInTheDocument()
    const continueButton = screen.getByRole('button', { name: 'Continue' })
    expect(continueButton).toBeDisabled()

    const group = screen.getByRole('radiogroup', { name: /What do you want to make first/ })
    expect(group).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /Image/ }))
    expect(screen.getByRole('radio', { name: /Image/ })).toHaveAttribute('aria-checked', 'true')
    await user.click(continueButton)

    await user.type(screen.getByLabelText('Describe your image'), 'Aurora serum on travertine')
    await user.click(screen.getByRole('button', { name: 'Continue to Image Studio' }))

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard/ai-images'))
    expect(fetch).toHaveBeenCalledWith('/api/onboarding/complete', expect.objectContaining({ method: 'POST', body: JSON.stringify({ mode: 'image' }) }))
    expect(consumeCreationPrefill('image')).toMatchObject({ mode: 'image', prompt: 'Aurora serum on travertine' })
  })

  it('opens the studio with a starter idea in one tap (ENG-2250)', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding />)
    await user.click(screen.getByRole('radio', { name: /Video/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    const ideas = screen.getByRole('list', { name: 'Starter ideas' })
    await user.click(within(ideas).getByRole('button', { name: 'Café ad' }))
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard/ai-videos'))
    expect(consumeCreationPrefill('video')).toMatchObject({ mode: 'video', prompt: expect.stringContaining('Teh tarik') })
  })

  it('shows no sound-scene ideas when Audio is a voiceover script', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding />)
    await user.click(screen.getByRole('radio', { name: /Audio/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.queryByRole('list', { name: 'Starter ideas' })).toBeNull()
  })

  it('hands an Audio idea to the sound scene brief when sound scenes are on', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding soundSceneEnabled />)
    await user.click(screen.getByRole('radio', { name: /Audio/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByLabelText('Describe your sound scene'), 'Rain over the city')
    await user.click(screen.getByRole('button', { name: 'Continue to Audio Studio' }))
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard/ai-audio'))
    expect(consumeCreationPrefill('sound-scene')).toMatchObject({ mode: 'sound-scene', prompt: 'Rain over the city' })
  })

  it('skips to Home without a preferred mode', async () => {
    render(<CreatorOnboarding />)
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'))
    expect(fetch).toHaveBeenCalledWith('/api/onboarding/complete', expect.objectContaining({ method: 'POST', body: JSON.stringify({ mode: null }) }))
  })
})
