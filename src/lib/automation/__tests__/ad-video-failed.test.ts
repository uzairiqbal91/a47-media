import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { adAutomationUsageDedupeKey, automationUsageDedupeKeys } from '@/lib/usage/workspace-billing'
import {
  adFailureBellMessage,
  adFailurePlainLine,
  noteAdAutomationVideoFailed,
} from '@/lib/automation/ad-video-failed'

const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'
const REQUEST = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const STAMP = '2026-11-22T12:07:00.123Z'
const KEY = `ad-auto.${AUTO}.${STAMP}.0123456789abcdef`
const COPYRIGHT = 'output audio may be related to copyright restrictions'

function client(claimKey: string = KEY) {
  const reversedKeys: unknown[] = []
  const bells: Array<Record<string, unknown>> = []
  const notes: string[] = []
  let reversed = false
  let reversals = 0
  const from = (table: string) => {
    let op: 'select' | 'update' | 'insert' = 'select'
    let payload: Record<string, unknown> = {}
    const finish = async () => {
      if (table === 'automations' && op === 'select') {
        return {
          data: [{ id: AUTO, publisher_id: 'owner-1', client_workspace_id: WS }],
          error: null,
        }
      }
      if (table === 'automations' && op === 'update') {
        notes.push(String(payload.last_run_note ?? ''))
        return { data: null, error: null }
      }
      if (table === 'notifications' && op === 'select') {
        return { data: bells.map((row) => ({ id: 'bell' })), error: null }
      }
      if (table === 'notifications' && op === 'insert') {
        bells.push(payload)
        return { data: null, error: null }
      }
      if (table === 'ai_video_generations') {
        return { data: { media_request_id: REQUEST }, error: null }
      }
      if (table === 'media_generation_requests') {
        return { data: { idempotency_key: claimKey }, error: null }
      }
      if (table === 'workspace_usage_events' && op === 'update') {
        if (reversed) return { data: [], error: null }
        reversed = true
        reversals += 1
        return { data: [{ id: 'event-1' }], error: null }
      }
      return { data: null, error: null }
    }
    const builder = {
      select() { return builder },
      eq() { return builder },
      contains() { return builder },
      is() { return builder },
      in(_column: string, values: unknown[]) { reversedKeys.push(values); return builder },
      limit() { return builder },
      update(next: Record<string, unknown>) { op = 'update'; payload = next; return builder },
      insert(next: Record<string, unknown>) { op = 'insert'; payload = next; return finish() },
      maybeSingle: () => finish(),
      then(resolve: (value: unknown) => void, reject?: (error: unknown) => void) {
        finish().then(resolve, reject)
      },
    }
    return builder
  }
  return { client: { from } as never, bells, notes, reversals: () => reversals, reversedKeys }
}

describe('ad automation video failure', () => {
  it('turns the copyright sentence into the plain line', () => {
    expect(adFailurePlainLine(COPYRIGHT)).toBe("The video's sound was blocked for copyright")
    expect(adFailureBellMessage(COPYRIGHT)).toBe(
      "The video's sound was blocked for copyright. The usage was returned. Nothing was posted.",
    )
  })

  it('recovers the A47 ledger key from the video claim', () => {
    expect(adAutomationUsageDedupeKey(KEY)).toBe(`ad-auto.${AUTO}.${STAMP}`)
    expect(adAutomationUsageDedupeKey(`${KEY}:1`)).toBe(`ad-auto.${AUTO}.${STAMP}`)
    expect(adAutomationUsageDedupeKey('make-ad.abcdef')).toBeNull()
  })

  it('ENG-2470: a story run key is its own ledger key (a stamp ending in :00 is tried both ways)', () => {
    const story = `story-auto.${AUTO}.${STAMP}`
    expect(automationUsageDedupeKeys(story)).toEqual([story])
    expect(automationUsageDedupeKeys(`${story}:0`)).toEqual([`${story}:0`, story])
    expect(automationUsageDedupeKeys(KEY)).toEqual([`ad-auto.${AUTO}.${STAMP}`])
    expect(automationUsageDedupeKeys('story-auto.not-a-uuid.x')).toEqual([])
    expect(automationUsageDedupeKeys('make-ad.abcdef')).toEqual([])
    expect(automationUsageDedupeKeys(null)).toEqual([])
  })

  it('ENG-2470: a failed A47-paid story video reverses its record by the story key', async () => {
    const story = `story-auto.${AUTO}.${STAMP}`
    const db = client(story)
    await noteAdAutomationVideoFailed(db.client, { generationId: GEN, errorMessage: COPYRIGHT })
    expect(db.reversals()).toBe(1)
    expect(db.reversedKeys).toEqual([[story]])
  })

  it('writes one bell and reverses the ledger once', async () => {
    const db = client()
    await noteAdAutomationVideoFailed(db.client, { generationId: GEN, errorMessage: COPYRIGHT })
    await noteAdAutomationVideoFailed(db.client, { generationId: GEN, errorMessage: COPYRIGHT })
    expect(db.bells).toHaveLength(1)
    expect(db.bells[0]).toMatchObject({
      publisher_id: 'owner-1',
      type: 'automation_failed',
      title: 'Ad failed',
      related_automation_id: AUTO,
      preview_data: {
        generationId: GEN,
        href: `/w/${WS}/automations?automation=${AUTO}`,
      },
    })
    expect(db.bells[0].message).toContain('copyright')
    expect(db.bells[0].message).toContain('The usage was returned. Nothing was posted.')
    expect(db.reversals()).toBe(1)
    expect(db.notes[0]).toBe("The video's sound was blocked for copyright")
  })

  it('does not refund from the failure note', () => {
    const source = readFileSync(new URL('../ad-video-failed.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('refundVideoCredits')
  })
})
