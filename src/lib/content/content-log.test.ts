import { describe, expect, it } from 'vitest'

import {
  buildContentLog,
  creatorLabel,
  parseContentLog,
  splitRejectionReason,
  versionsInWorkspace,
  versionVariantIds,
  withVersionImages,
  withNextVersion,
  withRejection,
  type PieceLogSnapshot,
} from './content-log'

const previous: PieceLogSnapshot = {
  id: 'piece-1',
  runId: 'run-1',
  workspaceId: 'ws-1',
  versionNumber: 1,
  generatedAt: '2026-10-13T09:00:00.000Z',
  reviewStatus: 'rejected',
  rejectionReason: 'This is too long: cut the last line',
  regenerationFeedback: null,
  contentLog: null,
}

describe('content log', () => {
  it('is empty when there are no versions', () => {
    expect(buildContentLog([])).toEqual([])
  })

  it('reads one version', () => {
    expect(buildContentLog([{
      version: 1,
      generatedAt: '2026-10-13T09:00:00.000Z',
      createdBy: 'The agent',
      createdByKind: 'agent',
      reviewStatus: 'pending_review',
      rejectionReason: null,
      changed: null,
    }])).toEqual([{
      version: 1,
      generatedAt: '2026-10-13T09:00:00.000Z',
      createdBy: 'The agent',
      createdByKind: 'agent',
      rejection: null,
      changed: null,
    }])
  })

  it('splits a rejected version into the issue and the feedback', () => {
    expect(splitRejectionReason('This is too long: cut the last line')).toEqual({
      issue: 'Too long',
      feedback: 'cut the last line',
    })
    expect(splitRejectionReason('Wrong angle — the photo is the story')).toEqual({
      issue: 'Wrong angle',
      feedback: 'the photo is the story',
    })
    expect(splitRejectionReason('Show the can, not a glass')).toEqual({
      issue: null,
      feedback: 'Show the can, not a glass',
    })
    const [version] = buildContentLog([{
      version: 1,
      generatedAt: previous.generatedAt,
      createdBy: 'Ada',
      createdByKind: 'staff',
      reviewStatus: 'rejected',
      rejectionReason: 'This is too long: cut the last line',
      changed: null,
    }])
    expect(version.rejection).toEqual({ issue: 'Too long', feedback: 'cut the last line' })
  })

  it('appends a second version and keeps the first version’s reject', () => {
    const log = withNextVersion([], previous, creatorLabel({ unattended: true }), {
      createdBy: 'Sam',
      createdByKind: 'person',
      changed: 'Cut the last line.',
      generatedAt: '2026-10-14T09:00:00.000Z',
      key: 'variant:v-2',
    })
    expect(log).toHaveLength(2)
    expect(log[0]).toMatchObject({
      version: 1,
      createdBy: 'The agent',
      rejection: { issue: 'Too long', feedback: 'cut the last line' },
    })
    expect(log[0]).toMatchObject({ nextVersion: 2 })
    expect(log[1]).toMatchObject({
      version: 2,
      createdBy: 'Sam',
      createdByKind: 'person',
      rejection: null,
      changed: 'Cut the last line.',
      previousVersion: 1,
      key: 'variant:v-2',
    })
    expect(parseContentLog(log)).toEqual(log)
    expect(log[1].variantId).toBe('v-2')
    expect(versionVariantIds(log, [{ id: 'v-2' }, { id: 'original' }])).toEqual({ 1: 'original', 2: 'v-2' })
    expect(withVersionImages(log, [
      { id: 'v-2', imageUrls: ['https://img/new-1.png', 'https://img/new-2.png'] },
      { id: 'original', imageUrls: ['https://img/old-1.png'] },
    ])).toMatchObject([
      { version: 1, variantId: 'original', imageUrls: ['https://img/old-1.png'] },
      { version: 2, variantId: 'v-2', imageUrls: ['https://img/new-1.png', 'https://img/new-2.png'] },
    ])
    const again = withNextVersion(log, { ...previous, versionNumber: 2, contentLog: log }, creatorLabel({ name: 'Sam' }), {
      createdBy: 'Sam',
      createdByKind: 'person',
      changed: 'Cut the last line.',
      generatedAt: '2026-10-14T09:05:00.000Z',
      key: 'variant:v-2',
    })
    expect(again).toBe(log)
  })

  it('stores a reject on the current version instead of opening another one', () => {
    const log = withRejection([], { ...previous, reviewStatus: 'pending_review', rejectionReason: null }, creatorLabel({ name: 'Ada', isStaff: true }), 'Too long — cut the last line')
    expect(log).toHaveLength(1)
    expect(log[0].rejection).toEqual({ issue: 'Too long', feedback: 'cut the last line' })
    expect(log[0].createdBy).toBe('Ada')
  })

  it('names staff, the agent, or the person', () => {
    expect(creatorLabel({ unattended: true })).toEqual({ createdBy: 'The agent', createdByKind: 'agent' })
    expect(creatorLabel({ isStaff: true })).toEqual({ createdBy: 'Staff', createdByKind: 'staff' })
    expect(creatorLabel({ name: 'Ada', isStaff: true })).toEqual({ createdBy: 'Ada', createdByKind: 'staff' })
    expect(creatorLabel({ name: 'Sam' })).toEqual({ createdBy: 'Sam', createdByKind: 'person' })
  })

  it('drops a version from another workspace or another run', () => {
    const rows = [
      { id: 'a', client_workspace_id: 'ws-1', run_id: 'run-1' },
      { id: 'b', client_workspace_id: 'ws-2', run_id: 'run-1' },
      { id: 'c', client_workspace_id: 'ws-1', run_id: 'run-2' },
    ]
    expect(versionsInWorkspace(rows, 'ws-1', 'run-1').map((row) => row.id)).toEqual(['a'])
  })
})
