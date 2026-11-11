import { describe, expect, it } from 'vitest'
import { recoverProjectSave } from './project-save-recovery'

const seen = '2026-11-09T07:00:00.000000+00:00'
const graph = { version: 1, nodes: [], edges: [] }

describe('recoverProjectSave', () => {
  it('retries when the row did not change', () => {
    expect(
      recoverProjectSave(seen, { graphState: graph }, { updatedAt: seen, name: 'Canvas', graphState: graph }),
    ).toEqual({ kind: 'retry' })
  })

  it('keeps the new time when this tab’s graph landed', () => {
    expect(
      recoverProjectSave(
        seen,
        { graphState: graph },
        { updatedAt: '2026-11-09T07:00:02.000000+00:00', name: 'Canvas', graphState: graph },
      ),
    ).toEqual({ kind: 'landed', updatedAt: '2026-11-09T07:00:02.000000+00:00' })
  })

  it('keeps the new time when this tab’s name landed', () => {
    expect(
      recoverProjectSave(
        seen,
        { name: 'Renamed' },
        { updatedAt: '2026-11-09T07:00:02.000000+00:00', name: 'Renamed', graphState: { version: 1 } },
      ),
    ).toEqual({ kind: 'landed', updatedAt: '2026-11-09T07:00:02.000000+00:00' })
  })

  it('treats a different graph as another tab', () => {
    expect(
      recoverProjectSave(
        seen,
        { graphState: graph },
        { updatedAt: '2026-11-09T07:00:02.000000+00:00', name: 'Canvas', graphState: { version: 1, nodes: [{ id: 'a' }] } },
      ),
    ).toEqual({ kind: 'conflict' })
  })
})
