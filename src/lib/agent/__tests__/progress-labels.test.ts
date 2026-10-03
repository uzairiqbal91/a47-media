import { describe, expect, it } from 'vitest'

import {
  formatAgentTaskProgress,
  isChatChromeIdleStatus,
  labelForAgentStage,
  resolveChatStopChrome,
  streamingHeaderActivityLabel,
  isWaitingForComputeSlot,
  WAITING_FOR_SLOT_DETAIL,
} from '@/lib/agent/progress-labels'

describe('waiting for a compute slot (ENG-1001)', () => {
  it('says "Waiting for a free slot" and why, not "Waiting on a long step"', () => {
    expect(formatAgentTaskProgress({
      status: 'waiting',
      statusReason: 'external_job',
      currentStage: 'waiting_for_slot',
    })).toEqual({ primary: 'Waiting for a free slot', secondary: WAITING_FOR_SLOT_DETAIL })
  })

  it('is only the slot queue, never a real long step or a person', () => {
    expect(isWaitingForComputeSlot({ status: 'waiting', currentStage: 'waiting_for_slot' })).toBe(true)
    expect(isWaitingForComputeSlot({ status: 'waiting', currentStage: 'render_video:submit_render' })).toBe(false)
    expect(isWaitingForComputeSlot({ status: 'running', currentStage: 'waiting_for_slot' })).toBe(false)
    expect(isWaitingForComputeSlot(null)).toBe(false)
    expect(formatAgentTaskProgress({
      status: 'waiting',
      statusReason: 'external_job',
      currentStage: 'render_video:submit_render',
    }).primary).toBe('Waiting on a long step')
  })
})

describe('labelForAgentStage', () => {
  it('maps tool names through TOOL_LABELS', () => {
    expect(labelForAgentStage('research_topic')).toBe('Researching the topic')
    expect(labelForAgentStage('generate_full_pipeline')).toBe('Creating the content')
  })

  it('maps approval and effect stages without leaking enums', () => {
    expect(labelForAgentStage('approval:publish_content')).toBe('Waiting to approve — Publishing')
    expect(labelForAgentStage('render_video:submit_render')).toBe('Rendering the video')
    expect(labelForAgentStage('effect_claimed')).toBe('Running a long step')
    expect(labelForAgentStage('clarify')).toBe('Waiting for your reply')
  })

  it('humanizes unknown future stages instead of showing raw snake_case', () => {
    expect(labelForAgentStage('some_new_stage')).toBe('Some New Stage')
  })
})

describe('formatAgentTaskProgress', () => {
  it('prefers wait-reason copy while waiting', () => {
    expect(formatAgentTaskProgress({
      status: 'waiting',
      currentStage: 'approval:publish_content',
      statusReason: 'approval',
    })).toEqual({
      primary: 'Waiting for approval',
      secondary: null,
    })

    expect(formatAgentTaskProgress({
      status: 'waiting',
      currentStage: 'clarify',
      statusReason: 'user_input',
    })).toEqual({
      primary: 'Waiting for your reply',
      secondary: null,
    })
  })

  it('surfaces the tool phrase while running instead of raw status enums', () => {
    expect(formatAgentTaskProgress({
      status: 'running',
      currentStage: 'publish_content',
      statusReason: null,
    })).toEqual({
      primary: 'Publishing',
      secondary: null,
    })

    expect(formatAgentTaskProgress({
      status: 'dispatching',
      currentStage: 'dispatching',
      statusReason: null,
    })).toEqual({
      primary: 'Starting',
      secondary: null,
    })

    expect(formatAgentTaskProgress({
      status: 'cancelling',
      currentStage: 'cancelling',
      statusReason: null,
    })).toEqual({
      primary: 'Stopping',
      secondary: null,
    })
  })

  it('labels reconciliation without internal jargon', () => {
    expect(formatAgentTaskProgress({
      status: 'needs_reconciliation',
      currentStage: null,
      statusReason: null,
    })).toEqual({
      primary: 'Needs attention',
      secondary: null,
    })
  })
})

describe('resolveChatStopChrome', () => {
  it('treats a user stop and a cancelling task as idle Online, never a live stop square', () => {
    expect(isChatChromeIdleStatus('cancelling')).toBe(true)
    expect(isChatChromeIdleStatus('cancelled')).toBe(true)
    expect(isChatChromeIdleStatus('running')).toBe(false)

    expect(resolveChatStopChrome({
      streaming: true,
      activityLabel: 'Asking you',
      taskStatus: 'cancelling',
      headerTaskLabel: 'Stopping...',
      stopRequested: true,
    })).toEqual({ headerBadge: 'Online', showStopControl: false })

    expect(resolveChatStopChrome({
      streaming: false,
      activityLabel: null,
      taskStatus: 'cancelling',
      headerTaskLabel: 'Stopping...',
      stopRequested: false,
    })).toEqual({ headerBadge: 'Online', showStopControl: false })
  })

  it('keeps the live badge and stop square while a turn is actually running', () => {
    expect(resolveChatStopChrome({
      streaming: true,
      activityLabel: 'Asking you',
      taskStatus: 'running',
      headerTaskLabel: null,
      stopRequested: false,
    })).toEqual({ headerBadge: 'Asking you...', showStopControl: true })
  })
})

describe('streamingHeaderActivityLabel', () => {
  it('says Thinking before any tool, the tool label while running, Writing after', () => {
    expect(streamingHeaderActivityLabel({
      streaming: true,
      runningToolLabel: null,
      sawToolGroup: false,
    })).toBe('Thinking')

    expect(streamingHeaderActivityLabel({
      streaming: true,
      runningToolLabel: 'Researching the topic',
      sawToolGroup: true,
    })).toBe('Researching the topic')

    expect(streamingHeaderActivityLabel({
      streaming: true,
      runningToolLabel: null,
      sawToolGroup: true,
    })).toBe('Writing')
  })

  it('returns null when not streaming', () => {
    expect(streamingHeaderActivityLabel({
      streaming: false,
      runningToolLabel: null,
      sawToolGroup: false,
    })).toBeNull()
  })
})
