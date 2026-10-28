import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import OnboardingPage from '../onboarding/page'

const { getUser, push, replace } = vi.hoisted(() => ({ getUser: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser },
}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace }), redirect: vi.fn() }))
// ENG-1716: Home no longer hands drafts to the Audio studio (the A47 Home generates in place), so only
// onboarding is checked here.

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  getUser.mockResolvedValue({ data: { user: { id: 'current-user' } } })
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('Audio entry when Sound Scene is globally enabled', () => {
  const draftMode = 'sound-scene'
  it('opens a reachable draft from onboarding using the authenticated account feature', async () => {
    const user = userEvent.setup()
    render(await OnboardingPage())
    await user.click(screen.getByRole('radio', { name: /Audio/ }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByLabelText('Describe your sound scene'), 'Morning rain')
    await user.click(screen.getByRole('button', { name: 'Continue to Audio Studio' }))
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard/ai-audio'))
    expect(consumeCreationPrefill(draftMode)).toEqual({ mode: 'sound-scene', prompt: 'Morning rain' })
  })
})
