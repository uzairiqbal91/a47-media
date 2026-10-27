import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import DashboardPage from '../dashboard/page'
import OnboardingPage from '../onboarding/page'

const { getUser, push, replace } = vi.hoisted(() => ({ getUser: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
    data: { dashboard_how_it_works_dismissed_at: '2026-10-26T00:00:00Z' }, error: null,
  }) }) }) }),
}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace }), redirect: vi.fn() }))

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
  it('opens a reachable draft from Home using the authenticated account feature', async () => {
    const user = userEvent.setup()
    render(await DashboardPage())
    await user.click(screen.getByRole('button', { name: 'Audio' }))
    expect(screen.getByLabelText('What do you want to make?')).toHaveAttribute('placeholder',
      'Describe your sound scene...')
    await user.type(screen.getByLabelText('What do you want to make?'), 'Morning rain')
    await user.click(screen.getByRole('button', { name: 'Create audio' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-audio')
    expect(consumeCreationPrefill(draftMode)).toEqual({ mode: 'sound-scene', prompt: 'Morning rain' })
  })

  it('opens a reachable draft from onboarding using the authenticated account feature', async () => {
    const user = userEvent.setup()
    render(await OnboardingPage())
    await user.click(screen.getByRole('button', { name: 'Audio' }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your sound scene' }), 'Morning rain')
    await user.click(screen.getByRole('button', { name: 'Start creating' }))
    expect(replace).toHaveBeenCalledWith('/dashboard/ai-audio')
    expect(consumeCreationPrefill(draftMode)).toEqual({ mode: 'sound-scene', prompt: 'Morning rain' })
  })
})
