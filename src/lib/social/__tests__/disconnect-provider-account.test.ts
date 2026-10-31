import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  postiz: false,
  postforme: false,
  findIntegration: vi.fn(),
  deleteIntegration: vi.fn(),
  disconnectAccount: vi.fn(),
}))

vi.mock('@/lib/social/social-vendor', () => ({
  isPostizConfigured: () => mocks.postiz,
  isPostformeConfigured: () => mocks.postforme,
}))
vi.mock('@/lib/social/postiz-client', () => ({
  findIntegration: mocks.findIntegration,
  deleteIntegration: mocks.deleteIntegration,
}))
vi.mock('@/lib/social/postforme-client', () => ({ disconnectAccount: mocks.disconnectAccount }))

import { disconnectProviderAccount } from '../disconnect-provider-account'

describe('disconnectProviderAccount (ENG-1523 / ENG-1728)', () => {
  beforeEach(() => {
    mocks.postiz = false
    mocks.postforme = false
    mocks.findIntegration.mockReset()
    mocks.deleteIntegration.mockReset()
    mocks.disconnectAccount.mockReset()
  })

  it('revokes on Post for Me when Postiz is off', async () => {
    mocks.postforme = true
    await disconnectProviderAccount('spc_1')
    expect(mocks.disconnectAccount).toHaveBeenCalledWith('spc_1')
    expect(mocks.findIntegration).not.toHaveBeenCalled()
    expect(mocks.deleteIntegration).not.toHaveBeenCalled()
  })

  it('revokes a Postiz-owned id on Postiz only', async () => {
    mocks.postiz = true
    mocks.postforme = true
    mocks.findIntegration.mockResolvedValue({ id: 'pz_1' })
    await disconnectProviderAccount('pz_1')
    expect(mocks.deleteIntegration).toHaveBeenCalledWith('pz_1')
    expect(mocks.disconnectAccount).not.toHaveBeenCalled()
  })

  it('never sends a Post for Me id to Postiz delete while both vendors are on', async () => {
    mocks.postiz = true
    mocks.postforme = true
    mocks.findIntegration.mockResolvedValue(null)
    await disconnectProviderAccount('spc_1')
    expect(mocks.deleteIntegration).not.toHaveBeenCalled()
    expect(mocks.disconnectAccount).toHaveBeenCalledWith('spc_1')
  })

  it('does nothing when no vendor is configured', async () => {
    await disconnectProviderAccount('spc_1')
    expect(mocks.disconnectAccount).not.toHaveBeenCalled()
    expect(mocks.deleteIntegration).not.toHaveBeenCalled()
  })
})
