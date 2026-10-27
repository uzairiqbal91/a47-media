import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getUser, maybeSingle, newDirection } = vi.hoisted(() => ({ getUser: vi.fn(), maybeSingle: vi.fn(), newDirection: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
}) }))
vi.mock('@/lib/dashboard/creator-new-direction', () => ({ isCreatorNewDirectionEnabled: newDirection }))
vi.mock('@/lib/ai/audio-scene-feature', () => ({ getAudioSceneFeature: () => ({ soundScene: false, timing: false }) }))
vi.mock('@/lib/dashboard/showcase-intake-store', () => ({ loadPublishedShowcaseCards: async () => [] }))
vi.mock('@/components/dashboard/DashboardCreatorHome', () => ({ DashboardCreatorHome: () => <h1>Legacy Home</h1> }))
vi.mock('@/components/dashboard/CreatorNewDirectionHome', () => ({ CreatorNewDirectionHome: () => <h1>Creator Home</h1> }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`) },
  useRouter: () => ({ refresh: vi.fn() }),
}))
import DashboardPage from './page'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getUser.mockResolvedValue({ data: { user: { id: 'account-a' } }, error: null })
  maybeSingle.mockResolvedValue({ data: { dashboard_how_it_works_dismissed_at: null }, error: null })
})

describe('dashboard guide account state', () => {
  it.each([false, true])('opens unseen accounts in either home design (%s)', async (enabled) => {
    newDirection.mockReturnValue(enabled)
    render(await DashboardPage())
    expect(screen.getByRole('dialog', { name: 'How it works' })).toBeInTheDocument()
  })

  it.each([false, true])('stays closed after a saved account dismissal (%s)', async (enabled) => {
    newDirection.mockReturnValue(enabled)
    maybeSingle.mockResolvedValue({ data: { dashboard_how_it_works_dismissed_at: '2026-10-26T00:00:00Z' }, error: null })
    render(await DashboardPage())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  })

  it.each(['error', 'missing'])('keeps Home usable when preference is unavailable (%s)', async (kind) => {
    maybeSingle.mockResolvedValue({ data: null, error: kind === 'error' ? { message: 'unavailable' } : null })
    render(await DashboardPage())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(console.error).toHaveBeenCalled()
  })

  it('requires sign-in', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null })
    await expect(DashboardPage()).rejects.toThrow('redirect:/auth/login')
    expect(maybeSingle).not.toHaveBeenCalled()
  })

  it('does not carry one account’s closed dialog into another account', async () => {
    const view = render(await DashboardPage())
    for (let i = 0; i < 3; i++) await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await userEvent.click(screen.getByRole('button', { name: 'Start creating' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    getUser.mockResolvedValue({ data: { user: { id: 'account-b' } }, error: null })
    view.rerender(await DashboardPage())
    expect(screen.getByRole('dialog', { name: 'How it works' })).toBeInTheDocument()
  })
})
