import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSocialConnections } from './use-social-connections'

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), personal: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { getUser: mocks.getUser }, from: mocks.from }) }))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'creator-1' } } })
  mocks.from.mockReturnValue({ select: mocks.select })
  mocks.select.mockReturnValue({ eq: mocks.eq })
  mocks.eq.mockReturnValue({ is: mocks.personal })
  mocks.personal.mockResolvedValue({ data: [{ platform: 'instagram', connected: true, connected_at: null, platform_username: 'creator' }], error: null })
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ reconnect: [] }) })))
})

describe('personal social connections', () => {
  it('loads only the creator’s personal account scope without provider identifiers', async () => {
    const { result } = renderHook(() => useSocialConnections())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isConnected('instagram')).toBe(true)
    expect(mocks.eq).toHaveBeenCalledWith('publisher_id', 'creator-1')
    expect(mocks.personal).toHaveBeenCalledWith('client_workspace_id', null)
    expect(mocks.select).toHaveBeenCalledWith('platform, connected, connected_at, platform_username')
  })

  it('settles loading when there is no authenticated creator', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const { result } = renderHook(() => useSocialConnections())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.connections).toEqual({})
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('fails closed and can refresh an account observation after a connection error', async () => {
    mocks.personal.mockResolvedValueOnce({ data: null, error: new Error('Unavailable') })
    const { result } = renderHook(() => useSocialConnections())
    await waitFor(() => expect(result.current.error).toMatch(/Could not load connected accounts/))
    expect(result.current.isConnected('instagram')).toBe(false)
    await act(async () => { await result.current.refresh() })
    expect(result.current.error).toBeNull()
    expect(result.current.isConnected('instagram')).toBe(true)
  })

  it('shows saved accounts before the provider health check finishes', async () => {
    let release: ((value: unknown) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { release = resolve })))
    const { result } = renderHook(() => useSocialConnections())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isConnected('instagram')).toBe(true)
    expect(result.current.needsReconnect('youtube')).toBe(false)
    await act(async () => { release?.({ ok: true, json: async () => ({ reconnect: ['youtube'] }) }) })
    await waitFor(() => expect(result.current.needsReconnect('youtube')).toBe(true))
    expect(result.current.loading).toBe(false)
  })

  it('marks a platform for reconnect when the provider list says that account is gone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ reconnect: ['youtube'] }) })))
    const { result } = renderHook(() => useSocialConnections())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.isConnected('instagram')).toBe(true)
    expect(result.current.needsReconnect('youtube')).toBe(true)
    expect(result.current.needsReconnect('instagram')).toBe(false)
    expect(JSON.stringify(result.current.connections)).not.toContain('postforme')
  })

  it('ignores an old observation when a newer refresh has disconnected the account', async () => {
    let resolveFirst: ((result: unknown) => void) | undefined
    mocks.personal.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
    const { result } = renderHook(() => useSocialConnections())
    await waitFor(() => expect(mocks.personal).toHaveBeenCalledOnce())
    mocks.personal.mockResolvedValueOnce({ data: [], error: null })
    await act(async () => { await result.current.refresh() })
    await act(async () => { resolveFirst?.({ data: [{ platform: 'instagram', connected: true }], error: null }) })
    expect(result.current.loading).toBe(false)
    expect(result.current.isConnected('instagram')).toBe(false)
  })
})
