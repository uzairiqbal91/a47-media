/**
 * Read models for the Studio UI (ENG-721): rows → views with signed links, creator names, queue
 * positions and an ETA measured from the last finished jobs of the same model.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/database'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { inputAssetFromRow, jobMedia, promptForPeople } from './inputs'
import { isJoinedVideoPath } from './extend-join'
import { findFeaturedModel, jobEtaSeconds, type StudioOptions } from './models'
import { higgsfieldBalance, loadSettings, slotSnapshot } from './queue'
import { signPaths } from './storage'
import { parseInputRole, type StudioAssetKind, type StudioAssetView, type StudioInput, type StudioJobView, type StudioKind, type StudioOverview, type StudioStatus } from './types'

type Service = SupabaseClient<Database>
type GenerationRow = Database['public']['Tables']['studio_generations']['Row']
type AssetRow = Database['public']['Tables']['studio_assets']['Row']

const JOB_COLUMNS =
  'id, created_by, kind, model_id, endpoint, prompt, prompt_original, options, inputs, status, error_message, cost_estimate_usd, created_at, submitted_at, completed_at, viewed_at'

type JobRow = Pick<
  GenerationRow,
  | 'id' | 'created_by' | 'kind' | 'model_id' | 'endpoint' | 'prompt' | 'prompt_original' | 'options' | 'inputs'
  | 'status' | 'error_message' | 'cost_estimate_usd' | 'created_at' | 'submitted_at' | 'completed_at' | 'viewed_at'
>

function inputsOf(raw: Json): StudioInput[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const o = item as { assetId?: unknown; role?: unknown }
    if (typeof o.assetId !== 'string') return []
    const role = parseInputRole(o.role) ?? 'reference'
    return [{ assetId: o.assetId, role }]
  })
}

function optionsOf(raw: Json): StudioOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: StudioOptions = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v
  }
  return out
}

function modelTitle(modelId: string, endpoint: string): string {
  return findFeaturedModel(modelId)?.title ?? endpoint.split('/').slice(0, 2).join(' / ')
}

/** The database's CHECK allows exactly these; anything else is shown as a picture, never passed on unnamed. */
function assetKind(kind: string): StudioAssetKind {
  return kind === 'video' || kind === 'audio' ? kind : 'image'
}

export function assetView(row: AssetRow, signed: Map<string, string | null>): StudioAssetView {
  const link = row.source === 'link' && row.link_meta && typeof row.link_meta === 'object' ? (row.link_meta as { title?: unknown }) : null
  return {
    id: row.id,
    kind: assetKind(row.kind),
    source: row.source as StudioAssetView['source'],
    sourceUrl: row.source === 'link' ? row.provider_url : null,
    linkTitle: typeof link?.title === 'string' ? link.title : null,
    url: signed.get(row.storage_path) ?? '',
    thumbnailUrl: row.thumbnail_path ? signed.get(row.thumbnail_path) ?? null : null,
    width: row.width,
    height: row.height,
    durationSeconds: row.duration_seconds === null ? null : Number(row.duration_seconds),
    bytes: row.bytes === null ? null : Number(row.bytes),
    mimeType: row.mime_type,
  }
}

/**
 * A job's results, and an extension's new-part-only file (ENG-844). When a Seedance extension was
 * joined onto its original, the joined video is the one result and the new part is kept aside as a
 * secondary download; otherwise every output is a result, in the order it was saved.
 */
export function splitOutputs(rows: AssetRow[]): { results: AssetRow[]; extensionPart: AssetRow | null } {
  const joined = rows.find((a) => isJoinedVideoPath(a.storage_path))
  if (!joined) return { results: rows, extensionPart: null }
  return { results: [joined], extensionPart: rows.find((a) => a !== joined) ?? null }
}

async function creatorNames(client: Service, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(ids)]
  if (unique.length === 0) return out
  const { data } = await client.from('publishers').select('id, display_name, name').in('id', unique)
  for (const p of data ?? []) out.set(p.id, formatPublisherDisplayName(p) ?? 'A teammate')
  return out
}

/** Average render seconds over the last 20 ready jobs per model, keyed by model_id. */
async function measuredEtas(client: Service, modelIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const unique = [...new Set(modelIds)]
  if (unique.length === 0) return out
  const { data } = await client
    .from('studio_generations')
    .select('model_id, submitted_at, completed_at')
    .in('model_id', unique)
    .eq('status', 'ready')
    .not('submitted_at', 'is', null)
    .order('completed_at', { ascending: false })
    .limit(20 * unique.length)
  const samples = new Map<string, number[]>()
  for (const row of data ?? []) {
    if (!row.submitted_at || !row.completed_at) continue
    const seconds = (new Date(row.completed_at).getTime() - new Date(row.submitted_at).getTime()) / 1000
    if (!Number.isFinite(seconds) || seconds <= 0) continue
    const list = samples.get(row.model_id) ?? []
    if (list.length < 20) list.push(seconds)
    samples.set(row.model_id, list)
  }
  for (const [modelId, list] of samples) {
    out.set(modelId, Math.round(list.reduce((a, b) => a + b, 0) / list.length))
  }
  return out
}

async function hydrate(client: Service, rows: JobRow[]): Promise<StudioJobView[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const inputIds = [...new Set(rows.flatMap((r) => inputsOf(r.inputs).map((i) => i.assetId)))]

  const [{ data: outputs }, { data: inputAssets }, names, etas, waiting] = await Promise.all([
    client.from('studio_assets').select('*').in('generation_id', ids).order('created_at', { ascending: true }),
    inputIds.length > 0
      ? client.from('studio_assets').select('*').in('id', inputIds)
      : Promise.resolve({ data: [] as AssetRow[] }),
    creatorNames(client, rows.map((r) => r.created_by)),
    measuredEtas(client, rows.map((r) => r.model_id)),
    client.from('studio_generations').select('id').eq('status', 'waiting').order('created_at', { ascending: true }),
  ])

  const allAssets = [...(outputs ?? []), ...(inputAssets ?? [])]
  const signed = await signPaths(
    client,
    allAssets.flatMap((a) => [a.storage_path, ...(a.thumbnail_path ? [a.thumbnail_path] : [])]),
  )
  const outputsByJob = new Map<string, AssetRow[]>()
  for (const a of outputs ?? []) {
    if (!a.generation_id) continue
    outputsByJob.set(a.generation_id, [...(outputsByJob.get(a.generation_id) ?? []), a])
  }
  const inputById = new Map((inputAssets ?? []).map((a) => [a.id, a]))
  const inputFacts = new Map((inputAssets ?? []).map((a) => [a.id, inputAssetFromRow(a)]))
  const position = new Map((waiting?.data ?? []).map((w, i) => [w.id, i + 1]))

  return rows.map((row) => {
    const options = optionsOf(row.options)
    const inputs = inputsOf(row.inputs)
    const model = findFeaturedModel(row.model_id)
    const status = row.status as StudioStatus
    const active = status === 'waiting' || status === 'rendering' || status === 'saving'
    const { results, extensionPart } = splitOutputs(outputsByJob.get(row.id) ?? [])
    return {
      id: row.id,
      createdBy: row.created_by,
      creatorName: names.get(row.created_by) ?? 'A teammate',
      kind: row.kind as StudioKind,
      modelId: row.model_id,
      modelTitle: modelTitle(row.model_id, row.endpoint),
      endpoint: row.endpoint,
      // Stored as sent; shown with Grok's picture tags as the pictures' names (a Remix sends them back).
      prompt: promptForPeople(row.prompt, model),
      promptOriginal: row.prompt_original,
      options,
      inputs,
      status,
      errorMessage: row.error_message,
      costEstimateUsd: Number(row.cost_estimate_usd),
      createdAt: row.created_at,
      submittedAt: row.submitted_at,
      completedAt: row.completed_at,
      viewedAt: row.viewed_at,
      queuePosition: status === 'waiting' ? position.get(row.id) ?? null : null,
      etaSeconds: active ? jobEtaSeconds(model, options, jobMedia(inputs, inputFacts), etas.get(row.model_id)) : null,
      assets: results.map((a) => assetView(a, signed)),
      extensionPart: extensionPart ? assetView(extensionPart, signed) : null,
      inputAssets: inputs
        .map((i) => inputById.get(i.assetId))
        .filter((a): a is AssetRow => !!a)
        .map((a) => assetView(a, signed)),
    }
  })
}

export interface ListJobsArgs {
  viewerId: string
  scope: 'all' | 'mine' | 'active'
  kind?: StudioKind | null
  limit?: number
  before?: string | null
}

export async function listJobs(client: Service, args: ListJobsArgs): Promise<StudioJobView[]> {
  let query = client.from('studio_generations').select(JOB_COLUMNS).order('created_at', { ascending: false }).limit(args.limit ?? 60)
  if (args.scope === 'mine') query = query.eq('created_by', args.viewerId)
  if (args.scope === 'active') query = query.in('status', ['waiting', 'rendering', 'saving'])
  if (args.kind) query = query.eq('kind', args.kind)
  if (args.before) query = query.lt('created_at', args.before)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return hydrate(client, (data ?? []) as JobRow[])
}

export async function getJob(client: Service, id: string): Promise<StudioJobView | null> {
  const { data } = await client.from('studio_generations').select(JOB_COLUMNS).eq('id', id).maybeSingle()
  if (!data) return null
  const [view] = await hydrate(client, [data as JobRow])
  return view ?? null
}

export async function buildOverview(client: Service, viewerId: string, isAdmin: boolean, configured: boolean): Promise<StudioOverview> {
  const settings = await loadSettings(client)
  const [balance, slots, { count: newReady }] = await Promise.all([
    higgsfieldBalance(client, settings),
    slotSnapshot(client),
    client
      .from('studio_generations')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', viewerId)
      .eq('status', 'ready')
      .is('viewed_at', null),
  ])
  return {
    balance,
    slots: {
      max: settings.maxConcurrent,
      busy: slots.busy,
      waiting: slots.waiting,
      perPersonMax: settings.perPersonMaxActive,
      mineActive: slots.perPerson.get(viewerId) ?? 0,
    },
    newReadyCount: newReady ?? 0,
    isAdmin,
    configured,
  }
}
