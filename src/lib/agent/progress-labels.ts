/**
 * ENG-213 — operator-facing progress phrases for Mission Control chat.
 *
 * Two surfaces read the same mapping so the header badge and the task status rail can never
 * disagree about what a stage means:
 *   - ChatPanel header badge (live turn)
 *   - AgentTaskStatus (durable task snapshot, including waits / cancel / reconcile)
 *
 * Internal enums (`dispatching`, `effect_claimed`, `approval:publish_content`) stay on the wire;
 * only this module turns them into English.
 */

import type { AgentTaskStatus, AgentWaitReason } from './durable/contracts'
import { TOOL_LABELS } from './tool-labels'
import { EXPECTED_AGENT_TOOLS, type AgentToolName } from './tool-registry-types'

const TOOL_NAME_SET = new Set<string>(EXPECTED_AGENT_TOOLS)

/** Stages the durable runtime writes that are not tool names. */
const INTERNAL_STAGE_LABELS: Record<string, string> = {
  queued: 'Queued',
  dispatching: 'Starting',
  running: 'Working',
  waiting: 'Waiting',
  cancelling: 'Stopping',
  cancelled: 'Cancelled',
  completed: 'Done',
  failed: 'Failed',
  needs_reconciliation: 'Needs attention',
  resuming: 'Resuming',
  clarify: 'Waiting for your reply',
  approval_requested: 'Waiting for approval',
  effect_claimed: 'Running a long step',
  effect_submitted: 'Waiting on a long step',
  effect_reclaimed: 'Retrying a long step',
  agent_loop: 'Working',
}

const STATUS_LABELS: Record<AgentTaskStatus, string> = {
  queued: 'Queued',
  dispatching: 'Starting',
  running: 'Working',
  waiting: 'Waiting',
  cancelling: 'Stopping',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  needs_reconciliation: 'Needs attention',
}

const WAIT_REASON_LABELS: Record<AgentWaitReason, string> = {
  approval: 'Waiting for approval',
  user_input: 'Waiting for your reply',
  external_job: 'Waiting on a long step',
}

export function isAgentToolName(value: string): value is AgentToolName {
  return TOOL_NAME_SET.has(value)
}

/** Tool name → `TOOL_LABELS` phrase; unknown names fall through unchanged. */
export function labelForAgentTool(toolName: string): string {
  if (isAgentToolName(toolName)) return TOOL_LABELS[toolName]
  return toolName
}

/**
 * Turn a durable `current_stage` into an operator phrase.
 *
 * Stages arrive as:
 *   - bare tool names (`research_topic`)
 *   - `approval:<tool>` while an approval card is up
 *   - `<tool>:<operationKey>` while an async effect runs
 *   - internal tokens (`dispatching`, `effect_claimed`, `clarify`, …)
 */
export function labelForAgentStage(stage: string | null | undefined): string | null {
  if (!stage) return null
  const trimmed = stage.trim()
  if (!trimmed) return null

  if (trimmed.startsWith('approval:')) {
    const tool = trimmed.slice('approval:'.length)
    const toolLabel = isAgentToolName(tool) ? TOOL_LABELS[tool] : null
    return toolLabel ? `Waiting to approve — ${toolLabel}` : 'Waiting for approval'
  }

  const colon = trimmed.indexOf(':')
  if (colon > 0) {
    const tool = trimmed.slice(0, colon)
    if (isAgentToolName(tool)) return TOOL_LABELS[tool]
  }

  if (isAgentToolName(trimmed)) return TOOL_LABELS[trimmed]

  return INTERNAL_STAGE_LABELS[trimmed] ?? humanizeToken(trimmed)
}

export function labelForAgentTaskStatus(status: AgentTaskStatus): string {
  return STATUS_LABELS[status]
}

export function labelForWaitReason(reason: AgentWaitReason | null | undefined): string | null {
  if (!reason) return null
  return WAIT_REASON_LABELS[reason]
}

export type AgentProgressSnapshot = {
  status: AgentTaskStatus
  currentStage?: string | null
  statusReason?: AgentWaitReason | null
}

export type AgentProgressLabels = {
  /** Primary line — what the operator should read first. */
  primary: string
  /**
   * Optional secondary detail when it adds information the primary does not already carry
   * (e.g. status "Working" + stage "Researching the topic").
   */
  secondary: string | null
}

/**
 * Compact, readable copy for `AgentTaskStatus`. Prefer the most specific signal:
 * wait reason → mapped stage → status enum.
 */
export function formatAgentTaskProgress(task: AgentProgressSnapshot): AgentProgressLabels {
  const waitLabel = labelForWaitReason(task.statusReason)
  if (task.status === 'waiting' && waitLabel) {
    const stageLabel = labelForAgentStage(task.currentStage)
    // Avoid "Waiting for approval / Waiting for approval" when stage echoes the wait reason.
    const secondary =
      stageLabel && stageLabel !== waitLabel && !stageLabel.startsWith('Waiting')
        ? stageLabel
        : null
    return { primary: waitLabel, secondary }
  }

  if (task.status === 'needs_reconciliation') {
    return {
      primary: labelForAgentTaskStatus(task.status),
      secondary: task.statusReason ? labelForWaitReason(task.statusReason) : null,
    }
  }

  const stageLabel = labelForAgentStage(task.currentStage)
  const statusLabel = labelForAgentTaskStatus(task.status)

  // A tool/effect stage is the useful signal while the task is in flight — prefer it over the
  // generic status word so operators never have to decode `running` / `publish_content`.
  if (
    stageLabel
    && (task.status === 'running' || task.status === 'dispatching' || task.status === 'cancelling')
  ) {
    return { primary: stageLabel, secondary: null }
  }

  if (stageLabel && stageLabel !== statusLabel) {
    return { primary: statusLabel, secondary: stageLabel }
  }

  return { primary: statusLabel, secondary: null }
}

/**
 * Header badge copy while `useChat` reports streaming.
 *
 * - No tool group yet → Thinking (model pre-text)
 * - A step still running → that step's `TOOL_LABELS` phrase
 * - Tools settled, tokens still flowing → Writing
 */
export function streamingHeaderActivityLabel(args: {
  streaming: boolean
  /** Newest-first scan already done by the caller; pass the running step label or null. */
  runningToolLabel: string | null
  /** True when the composed message list has at least one tool_group in this turn. */
  sawToolGroup: boolean
}): string | null {
  if (!args.streaming) return null
  if (args.runningToolLabel) return args.runningToolLabel
  if (args.sawToolGroup) return 'Writing'
  return 'Thinking'
}

/** `snake_case` / `kebab-case` → Title case words for unknown future stages. */
function humanizeToken(value: string): string {
  const words = value
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return value
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
}
