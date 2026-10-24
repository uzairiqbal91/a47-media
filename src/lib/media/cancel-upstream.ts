import 'server-only'
import { cancelQueuedSeedanceJob } from '@/lib/ai/ai-video-providers'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import { cancelPendingWanJob } from '@/lib/ai/dashscope-video-provider'
import {
  cancelFalKlingJob,
  falKlingEndpointFromStored,
  readFalQueuePhase,
  type FalEndpointId,
  type FalQueuePhase,
} from '@/lib/ai/fal-kling-video-provider'
import { cancelGeneration as cancelHiggsfieldGeneration } from '@/lib/studio/higgsfield-client'
import type { CancelPhase } from '@/lib/media/cancel-rule'

export type VideoStopRow = {
  provider: unknown
  external_task_id: unknown
  options: unknown
  account_index?: unknown
}

export type UpstreamPorts = {
  falPhase: (taskId: string, endpointId?: FalEndpointId) => Promise<FalQueuePhase>
  falCancel: (taskId: string, endpointId?: FalEndpointId) => Promise<'cancelled' | 'already-terminal'>
  dashscope: (taskId: string) => Promise<CancelPhase>
  byteplus: (taskId: string, apiKey?: string) => Promise<CancelPhase>
  higgsfield: (taskId: string) => Promise<boolean>
}

/** One interface for every provider. `stopIfQueued` refunds only on `not_started`. */
export type UpstreamCancel = {
  stopIfQueued(row: VideoStopRow): Promise<CancelPhase>
  stopBestEffort(row: VideoStopRow): Promise<void>
}

type AdapterName = 'fal' | 'dashscope' | 'byteplus' | 'higgsfield' | 'none'

export const defaultUpstreamPorts: UpstreamPorts = {
  falPhase: readFalQueuePhase,
  falCancel: cancelFalKlingJob,
  dashscope: cancelPendingWanJob,
  byteplus: cancelQueuedSeedanceJob,
  higgsfield: cancelHiggsfieldGeneration,
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function endpointOf(options: unknown): FalEndpointId | undefined {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return undefined
  try {
    return falKlingEndpointFromStored(options as Record<string, unknown>)
  } catch {
    return undefined
  }
}

function usesFal(row: VideoStopRow): boolean {
  if (row.provider === 'fal' || row.provider === 'minimax') return true
  const options = row.options
  return Boolean(options && typeof options === 'object' && (options as { transport?: unknown }).transport === 'fal')
}

function adapterName(row: VideoStopRow): AdapterName {
  if (usesFal(row)) return 'fal'
  switch (row.provider) {
    case 'dashscope':
    case 'byteplus':
    case 'higgsfield':
      return row.provider
    default:
      return 'none'
  }
}

function falPhaseOf(phase: FalQueuePhase): CancelPhase {
  switch (phase) {
    case 'queued':
      return 'not_started'
    case 'running':
      return 'running'
    case 'done':
      return 'finished'
    case 'missing':
    case 'unknown':
      return 'unknown'
    default: {
      const neverPhase: never = phase
      return neverPhase
    }
  }
}

function falAdapter(ports: UpstreamPorts): UpstreamCancel {
  return {
    async stopIfQueued(row) {
      const taskId = text(row.external_task_id)
      const endpoint = endpointOf(row.options)
      const phase = await ports.falPhase(taskId, endpoint).catch(() => 'unknown' as const)
      if (phase === 'done') return 'finished'
      if (phase !== 'queued') return falPhaseOf(phase)
      const cancelled = await ports.falCancel(taskId, endpoint).catch(() => 'unknown' as const)
      if (cancelled === 'already-terminal') return 'finished'
      const again = await ports.falPhase(taskId, endpoint).catch(() => 'unknown' as const)
      if (again === 'queued' || again === 'missing') return 'not_started'
      return falPhaseOf(again)
    },
    async stopBestEffort(row) {
      await ports.falCancel(text(row.external_task_id), endpointOf(row.options)).catch(() => undefined)
    },
  }
}

function dashscopeAdapter(ports: UpstreamPorts): UpstreamCancel {
  return {
    stopIfQueued(row) {
      return ports.dashscope(text(row.external_task_id)).catch(() => 'unknown' as const)
    },
    async stopBestEffort(row) {
      await ports.dashscope(text(row.external_task_id)).catch(() => undefined)
    },
  }
}

function byteplusAdapter(ports: UpstreamPorts): UpstreamCancel {
  return {
    async stopIfQueued(row) {
      let apiKey: string | undefined
      try {
        apiKey = getKeyForAccount(typeof row.account_index === 'number' ? row.account_index : null)
      } catch {
        apiKey = undefined
      }
      return ports.byteplus(text(row.external_task_id), apiKey).catch(() => 'unknown' as const)
    },
    async stopBestEffort(row) {
      let apiKey: string | undefined
      try {
        apiKey = getKeyForAccount(typeof row.account_index === 'number' ? row.account_index : null)
      } catch {
        apiKey = undefined
      }
      await ports.byteplus(text(row.external_task_id), apiKey).catch(() => undefined)
    },
  }
}

function higgsfieldAdapter(ports: UpstreamPorts): UpstreamCancel {
  return {
    async stopIfQueued(row) {
      try {
        return (await ports.higgsfield(text(row.external_task_id))) ? 'not_started' : 'running'
      } catch {
        return 'unknown'
      }
    },
    async stopBestEffort(row) {
      await ports.higgsfield(text(row.external_task_id)).catch(() => undefined)
    },
  }
}

const noneAdapter: UpstreamCancel = {
  async stopIfQueued() {
    return 'running'
  },
  async stopBestEffort() {
    return undefined
  },
}

export function videoUpstream(ports: Partial<UpstreamPorts> = {}): UpstreamCancel {
  const ready = { ...defaultUpstreamPorts, ...ports }
  return {
    stopIfQueued(row) {
      return adapterFor(row, ready).stopIfQueued(row)
    },
    stopBestEffort(row) {
      return adapterFor(row, ready).stopBestEffort(row)
    },
  }
}

function adapterFor(row: VideoStopRow, ports: UpstreamPorts): UpstreamCancel {
  const name = adapterName(row)
  switch (name) {
    case 'fal':
      return falAdapter(ports)
    case 'dashscope':
      return dashscopeAdapter(ports)
    case 'byteplus':
      return byteplusAdapter(ports)
    case 'higgsfield':
      return higgsfieldAdapter(ports)
    case 'none':
      return noneAdapter
    default: {
      const neverName: never = name
      return neverName
    }
  }
}
