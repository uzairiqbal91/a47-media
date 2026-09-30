import { describe, expect, it } from 'vitest'
import {
  prependOutputRun,
  selectOutputRunPatch,
  type PowerOutputRun,
} from './power-studio-graph'

describe('output run history', () => {
  it('prepends a new Run and selects it as latest', () => {
    const prior: PowerOutputRun[] = [
      {
        id: 'old',
        at: '2026-01-01T00:00:00.000Z',
        versions: [{ generationId: 'v0', url: 'https://cdn/old.mp4' }],
      },
    ]
    const { runs, activeRunId } = prependOutputRun(prior, [
      { generationId: 'v1', url: 'https://cdn/new.mp4' },
    ])
    expect(runs).toHaveLength(2)
    expect(runs[0]?.versions[0]?.generationId).toBe('v1')
    expect(runs[1]?.id).toBe('old')
    expect(activeRunId).toBe(runs[0]?.id)
  })

  it('selectOutputRunPatch restores versions for an older Run', () => {
    const runs: PowerOutputRun[] = [
      {
        id: 'new',
        at: '2026-01-02T00:00:00.000Z',
        versions: [{ generationId: 'a', url: 'https://cdn/a.mp4' }],
      },
      {
        id: 'old',
        at: '2026-01-01T00:00:00.000Z',
        versions: [
          { generationId: 'b', url: 'https://cdn/b.mp4' },
          { generationId: 'c', url: 'https://cdn/c.mp4' },
        ],
      },
    ]
    expect(selectOutputRunPatch(runs, 'old')).toEqual({
      activeOutputRunId: 'old',
      outputVersions: [
        { generationId: 'b', url: 'https://cdn/b.mp4' },
        { generationId: 'c', url: 'https://cdn/c.mp4' },
      ],
      previewUrl: 'https://cdn/b.mp4',
      generationId: 'b',
    })
  })
})
