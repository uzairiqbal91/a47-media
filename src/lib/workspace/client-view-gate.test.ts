/**
 * ENG-1073 — the client-view page gates. Client pages are for allowlisted external users only;
 * staff and owners go back to the workspace, and the staff entry pages send clients to Approvals.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  getMcCapabilities: vi.fn(),
  resolveActor: vi.fn(),
  checkGuestWorkspace: vi.fn(),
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
vi.mock('./guest-own-account', async (original) => ({
  ...(await original<typeof import('./guest-own-account')>()),
  checkGuestWorkspace: mocks.checkGuestWorkspace,
}))
vi.mock('./render-workspace-actor', () => ({ resolveWorkspaceActorForRender: mocks.resolveActor }))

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
  mocks.resolveActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
})

/** ENG-2108: the workspace the access check returns for a customer. */
function brand(createdBy: string, isPersonal = false) {
  mocks.resolveActor.mockResolvedValue({ ok: true, via: 'owner', workspace: { id: WS, created_by: createdBy, is_personal: isPersonal, origin: 'chat' } })
}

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

  describe('ENG-2365: an invited client on a brand of their own', () => {
    const check = mocks.checkGuestWorkspace
    beforeEach(() => {
      signedIn('client-2')
      mocks.getMcCapabilities.mockResolvedValue({ kind: 'external', workspaceIds: ['someone-else'] })
      brand('client-2')
      check.mockResolvedValue('clear')
    })
    afterEach(() => vi.unstubAllEnvs())
    it('opens it with the switch on, and 404s with no extra read with it off', async () => {
      await expect(requireClientViewer(WS)).rejects.toThrow('NOT_FOUND')
      expect(mocks.resolveActor).not.toHaveBeenCalled()
      vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true')
      await expect(requireClientViewer(WS)).resolves.toMatchObject({ userId: 'client-2', guestOwnBrand: true })
    })
    it('404s one that is not theirs, not made in chat, refused, or not readable as theirs', async () => {
      vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true')
      check.mockResolvedValue('refused')
      await expect(requireClientViewer(WS)).rejects.toThrow('NOT_FOUND')
      check.mockResolvedValue('clear')
      brand('someone')
      await expect(requireClientViewer(WS)).rejects.toThrow('NOT_FOUND')
      brand('client-2', true)
      await expect(requireClientViewer(WS)).rejects.toThrow('NOT_FOUND')
      mocks.resolveActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
      await expect(requireClientViewer(WS)).rejects.toThrow('NOT_FOUND')
      brand('client-2')
      check.mockResolvedValue('unknown')
      await expect(requireClientViewer(WS)).rejects.toThrow('Unable to verify workspace access')
    })
    it('a brand they review is the reviewer\'s view, never their own', async () => {
      vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true')
      mocks.getMcCapabilities.mockResolvedValue({ kind: 'external', workspaceIds: [WS] })
      expect(await requireClientViewer(WS)).not.toHaveProperty('guestOwnBrand')
    })
  })

  it.each(['staff', 'none'])('sends a %s viewer back to the workspace view', async (kind) => {
    signedIn(`user-${kind}`)
    mocks.getMcCapabilities.mockResolvedValue({ kind, workspaceIds: [] })
    await expect(requireClientViewer(WS)).rejects.toThrow(`REDIRECT:/w/${WS}`)
  })

  it('ENG-2108: lets a customer into a brand they created themselves', async () => {
    signedIn('customer-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    brand('customer-1')
    await expect(requireClientViewer(WS)).resolves.toMatchObject({ userId: 'customer-1' })
  })

  it('ENG-2108: a customer\'s personal workspace, or a brand they cannot open, is not their client view', async () => {
    signedIn('customer-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    brand('customer-1', true)
    await expect(requireClientViewer(WS)).rejects.toThrow(`REDIRECT:/w/${WS}`)
    mocks.resolveActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
    await expect(requireClientViewer(WS)).rejects.toThrow(`REDIRECT:/w/${WS}`)
  })

  it('ENG-2109: an agency workspace whose creator is not staff is not a customer brand', async () => {
    signedIn('customer-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    mocks.resolveActor.mockResolvedValue({ ok: true, via: 'owner', workspace: { id: WS, created_by: 'customer-1', is_personal: false, origin: 'mission_control' } })
    await expect(requireClientViewer(WS)).rejects.toThrow(`REDIRECT:/w/${WS}`)
  })

  it('ENG-2108: a failed access read fails closed for a customer', async () => {
    signedIn('customer-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    mocks.resolveActor.mockResolvedValue({ ok: false, reason: 'infra_error' })
    await expect(requireClientViewer(WS)).rejects.toThrow('Unable to verify workspace access')
  })

  it('ENG-2108: staff on a customer\'s brand keep the staff view (the access read is not consulted)', async () => {
    signedIn('staff-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'staff', workspaceIds: [] })
    brand('customer-1')
    await expect(requireClientViewer(WS)).rejects.toThrow(`REDIRECT:/w/${WS}`)
    expect(mocks.resolveActor).not.toHaveBeenCalled()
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

  it('ENG-2108: sends a customer on their own brand to the client page', async () => {
    signedIn('customer-1')
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    brand('customer-1')
    await expect(redirectClientViewer(WS, 'approvals')).rejects.toThrow(`REDIRECT:/w/${WS}/approvals`)
  })

  it('does nothing for a signed-out visitor (the layout handles login)', async () => {
    signedIn(null)
    await expect(redirectClientViewer(WS, 'approvals')).resolves.toBeUndefined()
    expect(mocks.getMcCapabilities).not.toHaveBeenCalled()
  })
})
