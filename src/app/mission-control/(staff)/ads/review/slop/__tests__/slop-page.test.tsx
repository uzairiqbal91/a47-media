import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: { value: { id: 'staff-1' } as null | { id: string } },
  isStaff: { value: true as boolean | null },
  runs: { value: [] as Record<string, unknown>[] },
  runsError: { value: null as null | { message: string; code?: string } },
  videos: { value: [] as Record<string, unknown>[] },
  gens: { value: [] as Record<string, unknown>[] },
  serviceCreated: vi.fn(),
  runFilters: [] as Array<[string, string, unknown]>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))

function query(table: string) {
  const ins: Array<[string, unknown[]]> = []
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'limit']) q[m] = () => q
  for (const op of ['gte', 'lt']) {
    q[op] = (k: string, v: unknown) => {
      if (table === 'ad_check_runs') mocks.runFilters.push([op, k, v])
      return q
    }
  }
  q.in = (k: string, v: unknown[]) => {
    ins.push([k, v])
    return q
  }
  q.then = (resolve: (v: unknown) => unknown) => {
    if (table === 'ad_check_runs') return resolve({ data: mocks.runsError.value ? null : mocks.runs.value, error: mocks.runsError.value })
    const all = table === 'ad_test_videos' ? mocks.videos.value : table === 'ai_video_generations' ? mocks.gens.value : []
    return resolve({ data: all.filter((r) => ins.every(([k, v]) => v.includes(r[k]))), error: null })
  }
  return q
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user.value } }) },
    rpc: async () => ({ data: mocks.isStaff.value, error: null }),
  }),
  createServiceClient: async () => {
    mocks.serviceCreated()
    return { from: query }
  },
}))

import SlopPage from '../page'

const ok = { pass: true, reason: 'r' }
const result = (captions: { pass: boolean; reason: string }) => ({
  v: 2,
  overall: captions.pass ? 'pass' : 'fail',
  checks: { brand: ok, hook: ok, offer: ok, cta: ok, length: ok, captions, payoff: ok, audio: ok },
})

describe('/mission-control/ads/review/slop (ENG-2266)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user.value = { id: 'staff-1' }
    mocks.isStaff.value = true
    mocks.runs.value = []
    mocks.runsError.value = null
    mocks.videos.value = []
    mocks.gens.value = []
    mocks.runFilters.length = 0
  })

  it('is staff only: logged out goes to login, non-staff to /dashboard, before any service read', async () => {
    mocks.user.value = null
    await expect(SlopPage()).rejects.toThrow('REDIRECT:/auth/login')
    mocks.user.value = { id: 'u' }
    mocks.isStaff.value = false
    await expect(SlopPage()).rejects.toThrow('REDIRECT:/dashboard')
    expect(mocks.serviceCreated).not.toHaveBeenCalled()
  })

  it('loads with no runs and says so', async () => {
    render(await SlopPage())
    expect(screen.getByTestId('slop-line')).toHaveTextContent('no check runs in this range.')
    expect(screen.queryByTestId('slop-checks')).toBeNull()
  })

  it('says when the runs table is not set up yet', async () => {
    mocks.runsError.value = { message: 'relation "public.ad_check_runs" does not exist', code: '42P01' }
    render(await SlopPage())
    expect(screen.getByTestId('slop-line')).toHaveTextContent("check runs aren't set up here yet.")
  })

  it('shows the fail rate per check, per video AI (from the clean clip) and per template, for the chosen days', async () => {
    mocks.runs.value = [
      { ad_test_video_id: 'v1', result: result({ pass: false, reason: 'no text' }) },
      { ad_test_video_id: 'v2', result: result(ok) },
    ]
    mocks.videos.value = [
      { id: 'v1', template: 'Texture', video_generation_id: 'g1' },
      { id: 'v2', template: 'POV', video_generation_id: 'g2' },
    ]
    mocks.gens.value = [
      { id: 'g1', model: 'captioned', parent_video_id: 'p1' },
      { id: 'p1', model: 'seedance-2-5', parent_video_id: null },
      { id: 'g2', model: 'kling-3', parent_video_id: null },
    ]
    render(await SlopPage({ searchParams: Promise.resolve({ from: '2026-11-01', to: '2026-11-10' }) }))
    expect(mocks.runFilters).toEqual([
      ['gte', 'created_at', '2026-11-01T00:00:00Z'],
      ['lt', 'created_at', '2026-11-11T00:00:00Z'],
    ])
    expect(screen.getByTestId('slop-line')).toHaveTextContent('2026-11-01 to 2026-11-10 (UTC): 2 runs, 50% failed at least one check.')
    const captions = within(screen.getByTestId('slop-check-captions'))
    expect(captions.getAllByRole('cell').map((c) => c.textContent)).toEqual(['2', '1', '50%', '0%'])
    expect(within(screen.getByTestId('slop-models-seedance-2-5')).getAllByRole('cell')[1]).toHaveTextContent('100%')
    expect(within(screen.getByTestId('slop-models-kling-3')).getAllByRole('cell')[1]).toHaveTextContent('0%')
    expect(screen.getByTestId('slop-templates-Texture')).toBeInTheDocument()
  })
})
