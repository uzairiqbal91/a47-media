/**
 * ENG-1073 — the client-view page gates. Client pages are for allowlisted external users only;
 * staff and owners go back to the workspace, and the staff entry pages send clients to Approvals.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  getMcCapabilities: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`)
  },
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./mc-capabilities', () => ({ getMcCapabilities: mocks.getMcCapabilities }))

import { redirectClientViewer, requireClientViewer } from './client-view-gate'

const WS = '04cc1ba2-822d-4435-91e5-c1bec04dcf87'

function signedIn(id: string | null) {
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: id ? { id } : null } }) },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createServiceClient.mockResolvedValue({})
})

describe('requireClientViewer', () => {
  it('sends a signed-out visitor to login', async () => {
    signedIn(null)
    await expect(requireClientViewer(WS)).rejects.toThrow('REDIRECT:/auth/login')
  })

  it('lets an allowlisted client through on their own workspace', async () => {
    signedIn('client-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'external', workspaceIds: [WS] })
    await expect(requireClientViewer(WS)).resolves.toMatchObject({ userId: 'client-1' })
  })

  it('404s a client on another company’s workspace', async () => {
    signedIn('client-2')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'external', workspaceIds: ['someone-else'] })
    await expect(requireClientViewer(WS)).rejects.toThrow('NOT_FOUND')
  })

  it.each(['staff', 'none'])('sends a %s viewer back to the workspace view', async (kind) => {
    signedIn(`user-${kind}`)
    mocks.getMcCapabilities.mockResolvedValue({ kind, workspaceIds: [] })
    await expect(requireClientViewer(WS)).rejects.toThrow(`REDIRECT:/w/${WS}`)
  })

  it('fails closed when the capability lookup is unavailable', async () => {
    signedIn('user-unknown')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'unknown', workspaceIds: [] })
    await expect(requireClientViewer(WS)).rejects.toThrow('Unable to verify workspace access')
  })
})

describe('redirectClientViewer', () => {
  it('sends a client to the client page, keeping the query', async () => {
    signedIn('client-3')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'external', workspaceIds: [WS] })
    await expect(redirectClientViewer(WS, 'channels', '?instagram=connected')).rejects.toThrow(
      `REDIRECT:/w/${WS}/channels?instagram=connected`,
    )
  })

  it.each(['staff', 'none', 'unknown'])('leaves a %s viewer on the existing page', async (kind) => {
    signedIn(`user-${kind}-2`)
    mocks.getMcCapabilities.mockResolvedValue({ kind, workspaceIds: [] })
    await expect(redirectClientViewer(WS, 'approvals')).resolves.toBeUndefined()
  })

  it('does nothing for a signed-out visitor (the layout handles login)', async () => {
    signedIn(null)
    await expect(redirectClientViewer(WS, 'approvals')).resolves.toBeUndefined()
    expect(mocks.getMcCapabilities).not.toHaveBeenCalled()
  })
})
