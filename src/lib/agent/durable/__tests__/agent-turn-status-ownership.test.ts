import { describe, expect, it } from 'vitest'

import {
  AGENT_TASK_STATUSES,
  TERMINAL_AGENT_TASK_STATUSES,
  isTerminalAgentTaskStatus,
  isUnattendedAgentTrigger,
  type AgentTaskStatus,
} from '@/lib/agent/durable/contracts'
import { RECONCILER_CANDIDATE_STATUSES } from '@/lib/agent/durable/reconciler'

/**
 * ENG-427 — every non-terminal agent-task status must have something that settles it.
 *
 * The rot this exists to catch is silent by construction. `reap-stranded-tasks` filtered
 * `agent_tasks` on `['pending', 'processing', 'executing']`, three statuses left behind by the
 * request-bound `runAgentLoop` that the durable runtime replaced. Nothing wrote them, so the sweep
 * matched zero rows; a query matching zero rows does not error, so the cron's `ok` flag — computed
 * from that sweep — read `true` forever; and the docblock above it went on describing a backstop
 * that had stopped existing. Nothing failed, because nothing was checking. It went unnoticed from
 * 2026-07-26 until a production incident sent someone reading the file.
 *
 * A status is only safe if it has an owner. These tests make "no owner" a red build.
 */
describe('agent task status ownership', () => {
  const nonTerminal = AGENT_TASK_STATUSES.filter((status) => !isTerminalAgentTaskStatus(status))

  it('the reconciler picks up every non-terminal status', () => {
    const unowned = nonTerminal.filter(
      (status) => !(RECONCILER_CANDIDATE_STATUSES as readonly AgentTaskStatus[]).includes(status),
    )
    expect(unowned).toEqual([])
  })

  /**
   * The other direction. A terminal status in the candidate list would put finished tasks back
   * through the settle path every minute, re-bumping `updated_at` and displacing live work from the
   * head of the batch — the shape of the wedge this subsystem already suffered once.
   */
  it('the reconciler picks up no terminal status', () => {
    const terminal = (RECONCILER_CANDIDATE_STATUSES as readonly AgentTaskStatus[])
      .filter(isTerminalAgentTaskStatus)
    expect(terminal).toEqual([])
  })

  /**
   * `AGENT_TASK_STATUSES` is the value the `AgentTaskStatus` type is derived from, so the two cannot
   * disagree. What CAN drift is this file's idea of which members are terminal — a new terminal
   * status added to the union alone would be classified non-terminal by default and silently
   * enrolled as reconciler work.
   */
  it('every terminal status is a real member of the status union', () => {
    const strays = (TERMINAL_AGENT_TASK_STATUSES as readonly string[])
      .filter((status) => !(AGENT_TASK_STATUSES as readonly string[]).includes(status))
    expect(strays).toEqual([])
  })

  it('the union is partitioned — every status is terminal or reconciled, never neither', () => {
    const orphans = AGENT_TASK_STATUSES.filter(
      (status) =>
        !isTerminalAgentTaskStatus(status)
        && !(RECONCILER_CANDIDATE_STATUSES as readonly AgentTaskStatus[]).includes(status),
    )
    expect(orphans).toEqual([])
  })

  /**
   * The specific regression. These three were the reaper's filter; none is a member of the union,
   * and a census of 658 production rows on 2026-08-27 found zero carrying any of them. If one ever
   * reappears in the union it needs an owner like anything else, so this asserts the shape of the
   * mistake rather than merely re-listing the current members.
   */
  it.each(['pending', 'processing', 'executing'])(
    'the retired request-bound status %s is not silently back in the union',
    (retired) => {
      expect((AGENT_TASK_STATUSES as readonly string[]).includes(retired)).toBe(false)
    },
  )
})

describe('isUnattendedAgentTrigger', () => {
  it('treats automation and cron as unattended, and everything else as chat', () => {
    expect(isUnattendedAgentTrigger('automation')).toBe(true)
    expect(isUnattendedAgentTrigger('cron')).toBe(true)
    expect(isUnattendedAgentTrigger('chat')).toBe(false)
    expect(isUnattendedAgentTrigger(undefined)).toBe(false)
    expect(isUnattendedAgentTrigger(null)).toBe(false)
  })
})
