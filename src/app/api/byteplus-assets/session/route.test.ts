import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  createVisualValidateSession: vi.fn(),
}))

vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/ai/byteplus-openapi', () => ({
  BytePlusArkError: class BytePlusArkError extends Error {
    constructor(readonly code: string, message: string) { super(message) }
  },
  createVisualValidateSession: mocks.createVisualValidateSession,
}))

import { POST } from './route'

describe('POST /api/byteplus-assets/session', () => {
  beforeEach(() => {
    mocks.requireStudioStaff.mockReset()
    mocks.createVisualValidateSession.mockReset()
  })

  it('rejects a non-staff caller before any portrait call', async () => {
    mocks.requireStudioStaff.mockResolvedValue({
      actor: null,
      error: NextResponse.json({ error: 'Studio is for the A47 team only.' }, { status: 403 }),
    })
    const response = await POST()
    expect(response.status).toBe(403)
    expect(mocks.createVisualValidateSession).not.toHaveBeenCalled()
  })

  it('does not open a real-person scan for staff', async () => {
    mocks.requireStudioStaff.mockResolvedValue({
      actor: { user: { id: 'staff-1' }, service: { from: vi.fn() } },
      error: null,
    })
    const response = await POST()
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'Real-person verification is closed. Add a virtual portrait instead.',
    })
    expect(mocks.createVisualValidateSession).not.toHaveBeenCalled()
  })
})
