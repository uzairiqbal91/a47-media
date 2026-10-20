import type { createServiceClient } from '@/lib/supabase/server'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

export type IdempotencyGeneration = { id: string; status: string }

export type IdempotencyLookup = {
  requestId: string
  generations: IdempotencyGeneration[]
} | null

const REPLAY_WAITS_MS = [0, 40, 80, 120, 160]

export function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === '23505') return true
  return /duplicate key|unique constraint/i.test(error.message ?? '')
}

export function replayFromLookup(
  found: IdempotencyLookup,
): { kind: 'replay'; ids: string[]; status: string } | null {
  if (!found || found.generations.length === 0) return null
  const statuses = found.generations.map((row) => row.status)
  const status = statuses.every((value) => value === 'completed')
    ? 'completed'
    : statuses.some((value) => value === 'failed' || value === 'cancelled')
      ? 'failed'
      : 'pending'
  return { kind: 'replay', ids: found.generations.map((row) => row.id), status }
}

/**
 * Claims `(publisher, idempotency key)` before the caller may deduct.
 * A second call with the same key replays the generation ids and must not deduct.
 */
export async function coordinateVideoIdempotency<T extends { id: string }>(args: {
  key: string | null
  lookup: () => Promise<IdempotencyLookup>
  insert: () => Promise<{ row: T | null; error: { code?: string; message?: string } | null }>
  sleep?: (ms: number) => Promise<void>
}): Promise<
  | { kind: 'inserted'; row: T }
  | { kind: 'replay'; ids: string[]; status: string }
  | { kind: 'busy' }
  | { kind: 'failed' }
> {
  if (!args.key) {
    const inserted = await args.insert()
    if (!inserted.row || inserted.error) return { kind: 'failed' }
    return { kind: 'inserted', row: inserted.row }
  }
  const first = replayFromLookup(await args.lookup())
  if (first) return first
  const inserted = await args.insert()
  if (inserted.row && !inserted.error) return { kind: 'inserted', row: inserted.row }
  if (!isUniqueViolation(inserted.error)) return { kind: 'failed' }
  const sleep = args.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  for (const wait of REPLAY_WAITS_MS) {
    if (wait > 0) await sleep(wait)
    const again = replayFromLookup(await args.lookup())
    if (again) return again
  }
  return { kind: 'busy' }
}

export async function lookupVideoIdempotency(
  client: ServiceClient,
  publisherId: string,
  key: string,
): Promise<IdempotencyLookup> {
  const { data, error } = await client
    .from('media_generation_requests')
    .select('id')
    .eq('publisher_id', publisherId)
    .eq('kind', 'video')
    .eq('idempotency_key', key)
    .maybeSingle()
  if (error || !data) return null
  const generations = await client
    .from('ai_video_generations')
    .select('id, status')
    .eq('publisher_id', publisherId)
    .eq('media_request_id', data.id)
  if (generations.error || !generations.data?.length) {
    return { requestId: data.id, generations: [] }
  }
  return {
    requestId: data.id,
    generations: generations.data.flatMap((row) => (
      typeof row.id === 'string' && typeof row.status === 'string'
        ? [{ id: row.id, status: row.status }]
        : []
    )),
  }
}

export async function releaseVideoIdempotencyClaim(
  client: ServiceClient,
  publisherId: string,
  requestId: string,
): Promise<void> {
  await client
    .from('media_generation_requests')
    .delete()
    .eq('id', requestId)
    .eq('publisher_id', publisherId)
}
