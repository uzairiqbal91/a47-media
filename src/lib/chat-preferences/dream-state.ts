import { createHash } from 'crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { passiveNapIsRecent } from './detect'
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

export function preferenceWindowHash(messageIds: string[]): string {
  return createHash('md5').update(messageIds.join(',')).digest('hex')
}

export function samePreferenceWindow(stored: string | null, next: string): boolean {
  return stored !== null && stored === next
}

export function isSchemaGap(error: unknown, hint: string): boolean {
  if (!error || typeof error !== 'object') return false
  const record = error as { code?: unknown; message?: unknown }
  const message = typeof record.message === 'string' ? record.message : ''
  if (!message.toLowerCase().includes(hint.toLowerCase())) return false
  const code = typeof record.code === 'string' ? record.code : ''
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    /schema cache|does not exist/i.test(message)
  )
}

function parseChatHashes(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, hash] of Object.entries(value as Record<string, unknown>)) {
    if (typeof hash === 'string' && /^[a-f0-9]{32}$/.test(hash)) out[key] = hash
  }
  return out
}

/**
 * Per-chat memory for the dream. `persist: false` means the column is not
 * applied yet: distill every chat on a due desk, and do not write the column.
 */
export async function loadPreferenceDreamChatMemory(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ hashes: Record<string, string>; persist: boolean }> {
  const { data, error } = await client
    .from('workspace_preference_dreams')
    .select('chat_hashes')
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) {
    if (isSchemaGap(error, 'chat_hashes')) return { hashes: {}, persist: false }
    throw error
  }
  return { hashes: parseChatHashes(data?.chat_hashes), persist: true }
}

export async function finishPreferenceDream(
  client: SupabaseClient,
  params: {
    workspaceId: string
    inputHash: string
    status: 'dreamed' | 'failed'
    chatHashes?: Record<string, string> | null
  },
): Promise<void> {
  const now = new Date().toISOString()
  const row: Record<string, unknown> = {
    workspace_id: params.workspaceId,
    input_hash: params.inputHash,
    status: params.status,
    dreamed_at: params.status === 'dreamed' ? now : null,
    updated_at: now,
  }
  if (params.chatHashes) row.chat_hashes = params.chatHashes
  let { error } = await client.from('workspace_preference_dreams').upsert(row, { onConflict: 'workspace_id' })
  if (error && params.chatHashes && isSchemaGap(error, 'chat_hashes')) {
    delete row.chat_hashes
    const retry = await client.from('workspace_preference_dreams').upsert(row, { onConflict: 'workspace_id' })
    error = retry.error
  }
  if (error) throw error
}

export async function passiveNapRanRecently(
  client: SupabaseClient,
  conversationId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const { data, error } = await client
    .from('conversation_preference_naps')
    .select('napped_at')
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    if (isSchemaGap(error, 'conversation_preference_naps')) return false
    throw error
  }
  const nappedAt = data && typeof data.napped_at === 'string' ? data.napped_at : null
  return passiveNapIsRecent(nappedAt, nowMs)
}

export async function stampPassiveNap(
  client: SupabaseClient,
  workspaceId: string,
  conversationId: string,
): Promise<void> {
  const { error } = await client.from('conversation_preference_naps').upsert(
    {
      conversation_id: conversationId,
      workspace_id: workspaceId,
      napped_at: new Date().toISOString(),
    },
    { onConflict: 'conversation_id' },
  )
  if (error && !isSchemaGap(error, 'conversation_preference_naps')) throw error
}

export async function clearPassiveNapStamp(
  client: SupabaseClient,
  conversationId: string,
): Promise<void> {
  const { error } = await client
    .from('conversation_preference_naps')
    .delete()
    .eq('conversation_id', conversationId)
  if (error && !isSchemaGap(error, 'conversation_preference_naps')) throw error
}
