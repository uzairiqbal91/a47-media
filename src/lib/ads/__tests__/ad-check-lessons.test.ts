/**
 * ENG-2267: a check that fails on 3 of one staff brand's ads is proposed as a brand ad lesson, once,
 * waiting for a person to approve it. Run against a small fake of the three reads and the insert.
 */
import { describe, expect, it } from 'vitest'

import {
  AD_CHECK_LESSONS,
  LESSON_MIN_ADS,
  adCheckSignature,
  adsFailingEachCheck,
  lessonsToPropose,
  proposeRepeatFailLessons,
} from '@/lib/ads/ad-check-lessons'
import { buildFixLoopView } from '@/lib/ads/ad-fix-loop-view'
import { lessonKey, normalizeFailureSignature } from '@/lib/learning/propose-rule'

const WS = 'brand-1'
const run = (failed: string[], action = 'flagged') => ({ text: 't', data: { overall: 'fail' }, generationId: 'g', attempt: 0, checkedAt: '', failed, action })

function fakeClient(options: { workspace?: string | null; known?: string[]; ads?: { generation_id: string; results: unknown[] }[] }) {
  const inserts: Record<string, unknown>[] = []
  const client = {
    inserts,
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'in', 'order', 'limit']) chain[name] = self
      chain.maybeSingle = async () => ({ data: { client_workspace_id: options.workspace === undefined ? WS : options.workspace }, error: null })
      chain.insert = async (row: Record<string, unknown>) => {
        inserts.push(row)
        return { error: null }
      }
      chain.then = (resolve: (value: unknown) => void) => {
        if (table === 'workspace_learning_rules') return resolve({ data: (options.known ?? []).map((failure_signature) => ({ failure_signature })), error: null })
        return resolve({ data: options.ads ?? [], error: null })
      }
      return chain
    },
  }
  return client
}

const ads = (n: number, failed: string[]) => Array.from({ length: n }, (_, i) => ({ generation_id: `ad-${i}`, results: [run(failed)] }))

describe('repeat fails become proposed brand ad lessons', () => {
  it('counts each ad once per check, however many runs failed it', () => {
    const byCheck = adsFailingEachCheck([
      { generation_id: 'a', results: [run(['captions']), run(['captions', 'hook'])] },
      { generation_id: 'b', results: [run(['captions'])] },
      { generation_id: 'c', results: [{ text: 'old result, no failed list' }] },
    ])
    expect(byCheck.get('captions')).toEqual(['a', 'b'])
    expect(byCheck.get('hook')).toEqual(['a'])
  })

  it('proposes at 3 ads, not at 2, and never one the brand already has in any status', () => {
    expect(LESSON_MIN_ADS).toBe(3)
    const byCheck = new Map([['captions', ['a', 'b', 'c']], ['hook', ['a', 'b']]] as const)
    expect(lessonsToPropose(byCheck as never, ['captions', 'hook'], new Set())).toEqual([{ check: 'captions', ads: ['a', 'b', 'c'] }])
    expect(lessonsToPropose(byCheck as never, ['captions'], new Set([adCheckSignature('captions')]))).toEqual([])
    // Warnings have no lesson.
    expect(lessonsToPropose(new Map([['payoff', ['a', 'b', 'c']]]) as never, ['payoff'], new Set())).toEqual([])
  })

  it('writes a waiting ad lesson with every lesson column, so approving it makes a whole lesson', async () => {
    const client = fakeClient({ ads: ads(3, ['captions']) })
    const at = new Date('2026-11-23T10:00:00Z')
    await expect(proposeRepeatFailLessons(client as never, { generationId: 'ad-2', publisherId: 'p', failed: ['captions'] }, () => at))
      .resolves.toEqual({ proposed: ['captions'] })
    expect(client.inserts).toEqual([expect.objectContaining({
      client_workspace_id: WS,
      status: 'proposed',
      scope: 'ads',
      rule_text: AD_CHECK_LESSONS.captions!.text,
      rule_key: lessonKey(AD_CHECK_LESSONS.captions!.text),
      failure_signature: 'ad_check_captions',
      targets: ['caption'],
      check_spec: { bans: [] },
      hit_count: 3,
    })])
    // The signature is already in the distiller's own form.
    expect(normalizeFailureSignature('ad_check_captions')).toBe('ad_check_captions')
  })

  it('does nothing for an ad with no brand, a brand that has the lesson, or only 2 ads', async () => {
    for (const options of [
      { workspace: null, ads: ads(3, ['captions']) },
      { known: ['ad_check_captions'], ads: ads(5, ['captions']) },
      { ads: ads(2, ['captions']) },
    ]) {
      const client = fakeClient(options)
      await proposeRepeatFailLessons(client as never, { generationId: 'ad-1', publisherId: 'p', failed: ['captions'] })
      expect(client.inserts).toEqual([])
    }
  })
})

describe('Fails and fixes on Ad review', () => {
  it('shows each run, where each fail goes and what was done', () => {
    const view = buildFixLoopView({
      status: 'flagged',
      flag_reason: 'captions still failing after the captions were burned again',
      remakes: 0,
      reburns: 1,
      results: [run(['captions'], 'reburn'), run(['captions'], 'flagged'), { text: 'older result' }],
    }, [{ attempt: 1, reason: [{ check: 'hook', fix: 'x' }] }])
    expect(view?.runs.map((r) => [r.fails.map((f) => `${f.check}:${f.route}`), r.action])).toEqual([
      [['captions:caption'], 'reburn'],
      [['captions:caption'], 'flagged'],
      [[], null],
    ])
    expect(view?.reburns).toBe(1)
    expect(view?.remakeReasons).toEqual([{ attempt: 1, checks: ['Hook'] }])
    expect(buildFixLoopView(null, [])).toBeNull()
  })
})
