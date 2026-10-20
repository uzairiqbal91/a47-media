import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  appendPieceVersion,
  buildContentLog,
  creatorLabel,
  parseContentLog,
  readPieceLogSnapshot,
  recordVersionRejection,
  splitRejectionReason,
  storedFeedbackConversationId,
  versionsInWorkspace,
  versionVariantIds,
  withVersionImages,
  withFeedbackConversation,
  withNextVersion,
  withRejection,
  type PieceLogSnapshot,
} from './content-log'

function memoryPiece(over: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id: 'piece-1',
    run_id: null,
    client_workspace_id: 'ws-1',
    version_number: 1,
    created_at: '2026-10-13T09:00:00.000Z',
    review_status: 'pending_review',
    rejection_reason: null,
    regeneration_feedback: null,
    content_log: null,
    ...over,
  }
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = []
    let patch: Record<string, unknown> | null = null
    const matches = () => (table === 'content_outputs' && filters.every(([column, value]) => row[column] === value) ? [row] : [])
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value])
        return query
      },
      update: (next: Record<string, unknown>) => {
        patch = next
        return query
      },
      maybeSingle: async () => ({ data: matches()[0] ?? null, error: null }),
      then: (resolve: (value: { error: null }) => void) => {
        if (patch && matches()[0]) Object.assign(row, patch)
        resolve({ error: null })
      },
    }
    return query
  }
  return { client: { from } as unknown as SupabaseClient, row }
}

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

  it('keeps a feedback conversation id through a later parse, a new version, and a reject', () => {
    const conversationId = '11111111-1111-4111-8111-111111111111'
    const stored = [{
      version: 1,
      generatedAt: previous.generatedAt,
      createdBy: 'The agent',
      createdByKind: 'agent' as const,
      rejection: { issue: 'Too long', feedback: 'cut the last line' },
      changed: null,
      feedbackConversationId: conversationId,
    }]
    expect(parseContentLog(stored)).toEqual(stored)
    expect(parseContentLog([{ ...stored[0], feedbackConversationId: 'not-a-chat' }])[0].feedbackConversationId).toBeUndefined()

    const next = withNextVersion(parseContentLog(stored), previous, creatorLabel({ unattended: true }), {
      createdBy: 'Ada',
      createdByKind: 'staff',
      changed: 'Cut the last line.',
      generatedAt: '2026-10-14T09:00:00.000Z',
      key: 'variant:v-2',
    })
    expect(next[0].feedbackConversationId).toBe(conversationId)
    expect(next[1].feedbackConversationId).toBeUndefined()
    const rejected = withRejection(next, { ...previous, versionNumber: 2, contentLog: next }, creatorLabel({ name: 'Ada', isStaff: true }), 'Show the can')
    expect(rejected[0].feedbackConversationId).toBe(conversationId)
    const attached = withFeedbackConversation(rejected, conversationId)
    expect(attached[1].feedbackConversationId).toBe(conversationId)
    expect(parseContentLog(attached)).toEqual(attached)
    expect(storedFeedbackConversationId(parseContentLog(attached))).toBe(conversationId)
  })

  it('a reject writes the reason onto the stored content_log', async () => {
    const { client, row } = memoryPiece()
    await recordVersionRejection(client, 'piece-1', 'This is too long: cut the last line')
    expect(row.content_log).toMatchObject([
      {
        version: 1,
        createdBy: 'The agent',
        rejection: { issue: 'Too long', feedback: 'cut the last line' },
      },
    ])
  })

  it('a change request keeps v1 and the next generation is v2', async () => {
    const { client, row } = memoryPiece()
    await recordVersionRejection(client, 'piece-1', 'This is too long: cut the last line')
    const afterReject = await readPieceLogSnapshot(client, 'piece-1')
    await appendPieceVersion(client, afterReject, {
      createdBy: 'Ada',
      createdByKind: 'staff',
      changed: 'Cut the last line.',
      key: 'variant:v-2',
      generatedAt: '2026-10-14T09:00:00.000Z',
    })
    expect(row.content_log).toMatchObject([
      {
        version: 1,
        createdBy: 'The agent',
        rejection: { issue: 'Too long', feedback: 'cut the last line' },
        nextVersion: 2,
      },
      {
        version: 2,
        createdBy: 'Ada',
        createdByKind: 'staff',
        rejection: null,
        changed: 'Cut the last line.',
        previousVersion: 1,
        key: 'variant:v-2',
      },
    ])
    expect(row.version_number).toBe(2)
    expect(row.rejection_reason).toBeNull()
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
