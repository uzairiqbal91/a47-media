import type { SupabaseClient } from '@supabase/supabase-js'

import { DREAM_CONVERSATION_HARD_CAP, DREAM_MESSAGE_WINDOW } from './store'

/** md5('') — the fingerprint SQL returns this when a desk has no user-message windows. */
export const EMPTY_PREFERENCE_DREAM_HASH = 'd41d8cd98f00b204e9800998ecf8427e'

/**
 * A claim left `running` is skipped only this long. After that the next tick
 * treats the desk as due again, so a workflow that never finished is retried.
 */
export const PREFERENCE_DREAM_RUNNING_CLAIM_MS = 6 * 60 * 60 * 1000

export type PreferenceDreamStatus = 'running' | 'dreamed' | 'failed'

export interface PreferenceDreamFingerprint {
  workspaceId: string
  inputHash: string
  windows: number
}

export interface PreferenceDreamState {
  workspaceId: string
  inputHash: string
  status: PreferenceDreamStatus
  startedAt: string | null
}

const STATE_PAGE = 1000

function parseStatus(value: unknown): PreferenceDreamStatus | null {
  switch (value) {
    case 'running':
    case 'dreamed':
    case 'failed':
      return value
    default:
      return null
  }
}

export function preferenceDreamShouldSkip(
  stored: PreferenceDreamState | null,
  inputHash: string,
  nowMs: number,
): boolean {
  if (!stored || stored.inputHash !== inputHash) return false
  switch (stored.status) {
    case 'dreamed':
      return true
    case 'failed':
      return false
    case 'running': {
      if (!stored.startedAt) return false
      const started = Date.parse(stored.startedAt)
      if (Number.isNaN(started)) return false
      const age = nowMs - started
      return age >= 0 && age < PREFERENCE_DREAM_RUNNING_CLAIM_MS
    }
    default: {
      const _exhaustive: never = stored.status
      return _exhaustive
    }
  }
}

export async function loadPreferenceDreamFingerprints(
  client: SupabaseClient,
): Promise<PreferenceDreamFingerprint[]> {
  const { data, error } = await client.rpc('preference_dream_fingerprints', {
    p_conversation_cap: DREAM_CONVERSATION_HARD_CAP,
    p_message_cap: DREAM_MESSAGE_WINDOW,
  })
  if (error) throw error
  if (!Array.isArray(data)) return []
  const out: PreferenceDreamFingerprint[] = []
  for (const row of data) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const workspaceId = typeof record.workspace_id === 'string' ? record.workspace_id : ''
    const inputHash = typeof record.input_hash === 'string' ? record.input_hash : ''
    const windows = typeof record.windows === 'number' ? record.windows : 0
    if (!workspaceId || !inputHash) continue
    out.push({ workspaceId, inputHash, windows })
  }
  return out
}

export async function loadPreferenceDreamStates(
  client: SupabaseClient,
): Promise<PreferenceDreamState[]> {
  const out: PreferenceDreamState[] = []
  let offset = 0
  while (out.length < 20_000) {
    const { data, error } = await client
      .from('workspace_preference_dreams')
      .select('workspace_id, input_hash, status, started_at')
      .order('workspace_id', { ascending: true })
      .range(offset, offset + STATE_PAGE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    for (const row of data) {
      const status = parseStatus(row.status)
      if (!status) continue
      out.push({
        workspaceId: String(row.workspace_id),
        inputHash: String(row.input_hash),
        status,
        startedAt: row.started_at ? String(row.started_at) : null,
      })
    }
    if (data.length < STATE_PAGE) break
    offset += STATE_PAGE
  }
  return out
}

export async function claimPreferenceDream(
  client: SupabaseClient,
  params: { workspaceId: string; inputHash: string; windows: number },
): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await client.from('workspace_preference_dreams').upsert(
    {
      workspace_id: params.workspaceId,
      input_hash: params.inputHash,
      status: 'running',
      windows: params.windows,
      started_at: now,
      updated_at: now,
    },
    { onConflict: 'workspace_id' },
  )
  if (error) throw error
}

export async function finishPreferenceDream(
  client: SupabaseClient,
  params: { workspaceId: string; inputHash: string; status: 'dreamed' | 'failed' },
): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await client.from('workspace_preference_dreams').upsert(
    {
      workspace_id: params.workspaceId,
      input_hash: params.inputHash,
      status: params.status,
      dreamed_at: params.status === 'dreamed' ? now : null,
      updated_at: now,
    },
    { onConflict: 'workspace_id' },
  )
  if (error) throw error
}
