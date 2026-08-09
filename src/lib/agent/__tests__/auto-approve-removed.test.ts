/**
 * ENG-267 — the auto-approve path stays deleted.
 *
 * WHAT IT WAS. `agent_config.autoApproveEnabled` / `autoApproveThreshold` fed
 * `determineReviewStatus`, which returned `'approved'` when a score cleared the threshold. That is
 * the exact value `blockedByApprovalGate` (`src/lib/social/verify-ownership.ts`) clears on, so the
 * function satisfied the approval gate across all six publish surfaces with no human involved. The
 * gate was never holed — it was handed the value it checks for, from upstream.
 *
 * And the threshold was decorative: `scoreContent` is a field-presence check returning 92 on pass
 * and 45 on fail, so against the default of 90 any setting ≤ 92 admitted every non-empty output.
 *
 * WHY THESE TESTS AND NOT A SOURCE GREP. The obvious guard — "no `'approved'` literal in the
 * scorer" — cannot be written honestly here, because the file's own docblock explains the deleted
 * behaviour and contains the word. A matcher that has to dodge its own subject is the failure mode
 * written up in `a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`. These assert
 * the two things that would actually have to change for the bypass to come back: the module's
 * export surface, and whether the config schema will carry the knobs.
 *
 * NOT ASSERTED HERE, deliberately: that no agent code path ever writes `'approved'`. One
 * legitimately does — `effects/approval-actions.ts`, when an operator tells the agent to approve a
 * piece. That is a human decision the agent executes, which is the opposite of the defect.
 */
import { describe, expect, it } from 'vitest'

import { scoreContent } from '@/lib/agent/confidence-scorer'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'

describe('the auto-approve bypass stays deleted (ENG-267)', () => {
  it('the scorer module exposes no review-status decider — only the display score', async () => {
    const mod = await import('@/lib/agent/confidence-scorer')
    // Mutation that kills this: re-exporting `determineReviewStatus`, under any name that decides
    // a status. The surface is small on purpose so an addition has to be deliberate.
    expect(Object.keys(mod).sort()).toEqual(['scoreContent'])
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

  it('scoreContent is a field-presence check, which is why it was never fit to gate on', () => {
    // Pinned so the docblock's claim is checkable rather than asserted. If someone later makes this
    // a real quality score, this test goes red and they must come and read why that still would not
    // license auto-approval: a better scorer is still an unattended approver.
    expect(scoreContent({ content: { title: 'anything non-empty' } }).score).toBe(92)
    expect(scoreContent({ content: {} }).score).toBe(45)
  })
})
