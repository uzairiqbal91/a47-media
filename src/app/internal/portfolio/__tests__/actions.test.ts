/**
 * ENG-1783 — staff edits to the showcase: only staff can make them, each one refreshes /showcase,
 * hiding the star piece unstars it, and a reorder must name real pieces.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  revalidatePath: vi.fn(),
  update: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))

import { reorderPieces, savePieceText, setPieceVisible, setStarPiece } from '../actions'

const ID = '33333333-3333-4333-8333-333333333333'

function staff() {
  return {
    actor: {
      user: { id: 'staff-1' },
      service: {
        from: () => ({
          update: (payload: Record<string, unknown>) => {
            mocks.update(payload)
            return { eq: async () => ({ error: null }) }
          },
        }),
        rpc: async (name: string, args: unknown) => {
          mocks.rpc(name, args)
          return { error: null }
        },
      },
    },
    error: null,
  }
}

describe('portfolio staff actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireStudioStaff.mockResolvedValue(staff())
  })

  it('refuses anyone who is not staff, and changes nothing', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: null, error: { status: 403 } })
    expect(await setPieceVisible(ID, false)).toEqual({ ok: false, error: 'Only the A47 team can change the showcase.' })
    mocks.requireStudioStaff.mockResolvedValue({ actor: null, error: { status: 401 } })
    expect(await setStarPiece(ID)).toEqual({ ok: false, error: 'Please sign in again.' })
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it('saves the wall label, trimmed, and refreshes the showcase', async () => {
    expect(await savePieceText(ID, { title: '  Wild Eyes ', description: ' A launch. ', workType: 'Beauty ad' })).toEqual({ ok: true })
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ title: 'Wild Eyes', description: 'A launch.', work_type: 'Beauty ad' }))
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/showcase')
  })

  it('needs a title', async () => {
    expect(await savePieceText(ID, { title: '   ', description: '', workType: '' })).toEqual({ ok: false, error: 'Give the piece a title.' })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('unstars a piece when it is hidden, so a hidden piece never greets visitors', async () => {
    await setPieceVisible(ID, false)
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ is_visible: false, is_star: false }))
    await setPieceVisible(ID, true)
    expect(mocks.update).toHaveBeenLastCalledWith(expect.not.objectContaining({ is_star: expect.anything() }))
  })

  it('stars one piece, or none, in one step', async () => {
    await setStarPiece(ID)
    expect(mocks.rpc).toHaveBeenCalledWith('portfolio_pieces_set_star', { p_id: ID })
    await setStarPiece(null)
    expect(mocks.rpc).toHaveBeenLastCalledWith('portfolio_pieces_set_star', { p_id: null })
  })

  it('reorders by real ids only', async () => {
    expect((await reorderPieces(['not-an-id'])).ok).toBe(false)
    expect((await reorderPieces([])).ok).toBe(false)
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(await reorderPieces([ID])).toEqual({ ok: true })
    expect(mocks.rpc).toHaveBeenCalledWith('portfolio_pieces_reorder', { p_ids: [ID] })
  })
})
