/**
 * ENG-267 — the auto-approve path stays deleted.
 *
 * WHAT IT WAS. `agent_config.autoApproveEnabled` / `autoApproveThreshold` fed
 * `determineReviewStatus`, which returned `'approved'` when a score cleared the threshold. That is
 * the exact value `blockedByApprovalGate` (`src/lib/social/verify-ownership.ts`) clears on, so the
 * function satisfied the approval gate across all six publish surfaces with no human involved. The
 * gate was never holed — it was handed the value it checks for, from upstream.
 *
 * And the threshold was decorative: `scoreContent` was a field-presence check returning 92 on pass
 * and 45 on fail, so against the default of 90 any setting ≤ 92 admitted every non-empty output.
 *
 * WHY THESE TESTS AND NOT A SOURCE GREP. The obvious guard — "no `'approved'` literal in the
 * scorer" — could not be written honestly, because the deleted file's own docblock explained the
 * deleted behaviour and contained the word. A matcher that has to dodge its own subject is the
 * failure mode written up in `a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`.
 * These assert the things that would actually have to change for the bypass to come back: whether
 * the module exists at all, whether the config schema will carry the knobs, and — the one that does
 * not depend on any particular module — what the durable writer actually puts on the row.
 *
 * NOT ASSERTED HERE, deliberately: that no agent code path ever writes `'approved'`. One
 * legitimately does — `effects/approval-actions.ts`, when an operator tells the agent to approve a
 * piece. That is a human decision the agent executes, which is the opposite of the defect.
 *
 * ─── THE ENG-267 RECORD, migrated here from `src/lib/agent/confidence-scorer.ts` (ENG-365) ───
 *
 * The scorer file is deleted, and this docblock is now the only place its reasoning lives.
 *
 * `determineReviewStatus` read `agent_config.autoApproveEnabled` / `autoApproveThreshold` and
 * returned `'approved'` when a score cleared the threshold. Three facts made that a gate bypass
 * rather than a queue state:
 *
 *   1. `blockedByApprovalGate` (`src/lib/social/verify-ownership.ts`) clears on
 *      `review_status === 'approved'`. So this function's return value satisfied the approval gate
 *      on all six publish surfaces. The gate was not defeated by a hole in the gate — it was
 *      defeated upstream, by a writer handing it the value it checks for.
 *   2. `scoreContent` was a field-presence check, not a quality score: 92 on pass, 45 on fail,
 *      nothing in between. Against the default threshold of 90 the operator's slider was
 *      decorative — any value ≤ 92 admitted everything non-empty, any value > 92 admitted nothing.
 *   3. Product direction, confirmed 2026-08-08: A HUMAN ALWAYS APPROVES. There is no unattended
 *      approver, so there is nothing for a threshold to mean.
 *
 * Deleted rather than disabled, and NOT replaced with a better scorer: a better scorer is still an
 * unattended approver. The defect was that the branch existed, not that it scored badly. That rule
 * is what forbids the deferred quality-signal work from gating anything on a score.
 *
 * Measured before removal — the blast radius was nil, which is why this was a deletion and not an
 * incident: 0 of 9 live workspaces had `autoApproveEnabled` true (1 carried the key at all), and
 * all 47 approved-or-published outputs carry a `reviewed_by`. The path never fired in production.
 *
 * ENG-365 then deleted `scoreContent` itself: it scored 45 on 238 of 238 production outputs and 92
 * on zero — it read a top-level `content.title` that lives one level deeper — and the agent was
 * narrating that number to operators as if it meant quality.
 */
import { describe, expect, it } from 'vitest'

import { agentConfigSchema } from '@/lib/workspace/workspace-types'
import { createDefaultContentEffectCapabilities } from '@/lib/agent/effects/handlers/content'
import type { AgentEffectHandlerContext } from '@/lib/agent/effects/executor'

describe('the auto-approve bypass stays deleted (ENG-267)', () => {
  it('the scorer module is gone, not dormant', async () => {
    // Mutation that kills this: recreating `src/lib/agent/confidence-scorer.ts` with any export at
    // all — verified by doing exactly that during ENG-365 and watching this red. The rejection is
    // asserted, not swallowed: a `try {} catch {}` would pass whether the module resolved or not.
    //
    // The specifier is held in a variable ON PURPOSE. A literal `import('@/lib/agent/…')` is
    // resolved by vite's import-analysis at TRANSFORM time, so a missing file fails the whole
    // file's collection and takes the two sibling tests below down with it, red for a reason that
    // reads like a broken suite rather than a passing guard.
    //
    // And a rejection alone proves nothing — a mistyped specifier rejects forever, green forever.
    // The control below resolves a module that DOES exist through the same machinery, so the
    // rejection above is known to mean "absent", not "this probe never resolves anything".
    const control = '@/lib/agent/graphic-queued-honesty'
    await expect(import(control)).resolves.toBeDefined()

    const specifier = '@/lib/agent/confidence-scorer'
    await expect(import(specifier)).rejects.toThrow()
  })

  it('a stored agent_config cannot smuggle the knobs back in', () => {
    // The live blast radius was nil (0 of 9 workspaces had the switch on) but ONE workspace still
    // carries `autoApproveThreshold: 90` in its stored blob. This proves that row cannot reanimate
    // anything: the schema is non-strict, so the keys parse without error and are dropped.
    const parsed = agentConfigSchema.parse({
      autoApproveEnabled: true,
      autoApproveThreshold: 0,
    })

    // Mutation that kills this: re-adding either field to `agentConfigSchema`.
    expect(parsed).not.toHaveProperty('autoApproveEnabled')
    expect(parsed).not.toHaveProperty('autoApproveThreshold')
    // …and the rest of the config still parses, so this is a removal and not a broken schema.
    expect(parsed.enabledTools).toEqual([])
    expect(parsed.maxDailyTokenBudget).toBe(100000)
  })

  it('the durable writer puts review_status on the row and NOTHING else', async () => {
    // This is the guard that does not depend on which module a future scorer lives in. The old
    // 92/45 pin sat on `scoreContent` and died with it; a replacement scorer in a new file would
    // have sailed past a module-absence check. What must never come back is a SECOND key on this
    // payload — that is the shape "score decides the status" always takes.
    //
    // Mutation that kills this: any additional column on the finalize update, `confidence_score`
    // or otherwise, and any value other than `'pending_review'`.
    const updates: Array<Record<string, unknown>> = []
    const row = {
      content: { headline: 'Port fees' },
      review_status: 'draft',
      runs: {
        status: 'completed',
        news: { title: 'Port fees rise' },
        format_specs: { spec_name: 'Text' },
      },
    }
    const builder: Record<string, unknown> = {
      eq: () => builder,
      single: async () => ({ data: row, error: null }),
      then: async (resolve: (value: { data: null; error: null }) => unknown) =>
        resolve({ data: null, error: null }),
    }
    const client = {
      from: (table: string) => {
        if (table !== 'content_outputs') throw new Error(`unexpected table ${table}`)
        return {
          select: () => builder,
          update: (payload: Record<string, unknown>) => {
            updates.push(payload)
            return builder
          },
        }
      },
    }

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: '30000000-0000-4000-8000-000000000003',
      contentOutputId: '40000000-0000-4000-8000-000000000004',
      client: client as never,
      context: { actorUserId: '60000000-0000-4000-8000-000000000006' } as unknown as AgentEffectHandlerContext,
    })

    expect(updates).toEqual([{ review_status: 'pending_review' }])
    expect(finalized.result).toMatchObject({ success: true, data: { reviewStatus: 'pending_review' } })
  })
})
