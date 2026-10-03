/**
 * ENG-213 — operator-facing progress phrases for Mission Control chat.
 * Header badge + AgentTaskStatus share this map so they never disagree;
 * wire enums stay as-is, only this module turns them into English.
 */

import { WAITING_FOR_SLOT_STAGE, type AgentTaskStatus, type AgentWaitReason } from './durable/contracts'
import { TOOL_LABELS } from './tool-labels'
import { EXPECTED_AGENT_TOOLS, type AgentToolName } from './tool-registry-types'

const TOOL_NAME_SET = new Set<string>(EXPECTED_AGENT_TOOLS)

/** Durable `current_stage` tokens that are not tool names. */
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
  [WAITING_FOR_SLOT_STAGE]: 'Waiting for a free slot',
}

/** ENG-1001 — the second line under "Waiting for a free slot": why, and that nothing is needed. */
export const WAITING_FOR_SLOT_DETAIL =
  '3 requests are already running in this workspace. This one starts by itself when one finishes.'

/**
 * ENG-1001 — the turn is queued for one of its workspace's compute slots, not working and not
 * waiting on a person. Every surface that would otherwise hide a `waiting` task or label it from
 * the open stream ("Thinking") asks this first.
 */
export function isWaitingForComputeSlot(
  task: { status: AgentTaskStatus; currentStage?: string | null } | null | undefined,
): boolean {
  return task?.status === 'waiting' && task.currentStage === WAITING_FOR_SLOT_STAGE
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

function isAgentToolName(value: string): value is AgentToolName {
  return TOOL_NAME_SET.has(value)
}

/**
 * Map a durable `current_stage` (`research_topic`, `approval:<tool>`,
 * `<tool>:<op>`, or an internal token) to an operator phrase.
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

function labelForAgentTaskStatus(status: AgentTaskStatus): string {
  return STATUS_LABELS[status]
}

function labelForWaitReason(reason: AgentWaitReason | null | undefined): string | null {
  if (!reason) return null
  return WAIT_REASON_LABELS[reason]
}

export type AgentProgressSnapshot = {
  status: AgentTaskStatus
  currentStage?: string | null
  statusReason?: AgentWaitReason | null
}

export type AgentProgressLabels = {
  primary: string
  secondary: string | null
}

/** Prefer wait reason → stage → status for the in-thread progress bubble. */
export function formatAgentTaskProgress(task: AgentProgressSnapshot): AgentProgressLabels {
  if (isWaitingForComputeSlot(task)) {
    return { primary: INTERNAL_STAGE_LABELS[WAITING_FOR_SLOT_STAGE], secondary: WAITING_FOR_SLOT_DETAIL }
  }
  const waitLabel = labelForWaitReason(task.statusReason)
  if (task.status === 'waiting' && waitLabel) {
    const stageLabel = labelForAgentStage(task.currentStage)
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

/** Header badge while streaming: Thinking → tool phrase → Writing. */
export function streamingHeaderActivityLabel(args: {
  streaming: boolean
  runningToolLabel: string | null
  sawToolGroup: boolean
}): string | null {
  if (!args.streaming) return null
  if (args.runningToolLabel) return args.runningToolLabel
  if (args.sawToolGroup) return 'Writing'
  return 'Thinking'
}

/**
 * ENG-495 — header / stop-square / idle badge share one decision.
 *
 * `cancelling` is a server settlement, not a live turn. Treating it as live left the chip on
 * "Stopping" while the header fell through to "Online" and the composer kept the stop square.
 */
export function isChatChromeIdleStatus(status: AgentTaskStatus | null | undefined): boolean {
  return status == null
    || status === 'completed'
    || status === 'failed'
    || status === 'cancelled'
    || status === 'cancelling'
}

export function resolveChatStopChrome(input: {
  streaming: boolean
  activityLabel: string | null
  taskStatus: AgentTaskStatus | null
  headerTaskLabel: string | null
  stopRequested: boolean
}): { headerBadge: string; showStopControl: boolean } {
  if (input.stopRequested || input.taskStatus === 'cancelling') {
    return { headerBadge: 'Online', showStopControl: false }
  }
  if (input.streaming && input.activityLabel) {
    return { headerBadge: `${input.activityLabel}...`, showStopControl: true }
  }
  return {
    headerBadge: input.headerTaskLabel ?? 'Online',
    showStopControl: input.streaming || !isChatChromeIdleStatus(input.taskStatus),
  }
}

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
