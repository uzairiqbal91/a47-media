import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/service'
import { isUniqueViolation } from '@/lib/supabase/pg-errors'
import { slugify, toPieceView, type PortfolioPieceRow, type PortfolioPieceView, type SuiteStatus } from './pieces'

const COLUMNS =
  'id, slug, title, description, work_type, kind, media_path, loop_path, poster_path, width, height, duration_seconds, position, is_visible, is_star, created_at, source_intake_id, source_video_url'

/**
 * The video each of these Creative Suite rows has approved right now (published rows only). Null when
 * that can't be read (an environment without showcase_intake, or a hiccup).
 */
async function approvedSuiteVideos(service: SupabaseClient, ids: string[]): Promise<Map<string, string> | null> {
  if (ids.length === 0) return new Map()
  const { data, error } = await service.from('showcase_intake').select('id, owned_video_url').in('id', ids).eq('status', 'published')
  if (error) {
    console.error('[portfolio] Creative Suite approvals could not be read:', error.message)
    return null
  }
  return new Map(((data ?? []) as { id: string; owned_video_url: string | null }[]).flatMap((r) => (r.owned_video_url ? [[r.id, r.owned_video_url] as [string, string]] : [])))
}

function suiteStatus(row: PortfolioPieceRow, approved: Map<string, string> | null): SuiteStatus {
  if (!row.source_intake_id) return null
  if (!approved) return 'unknown'
  // The same video it copied: a regenerated one is a different file until the cron replaces the copy.
  return approved.get(row.source_intake_id) === row.source_video_url ? 'approved' : 'not_approved'
}

/**
 * The pieces in wall order. The table is service-role only (ENG-1783 migration), so the public page
 * reads it here with `visibleOnly`, and the filters are what keep pieces off the page: hidden by
 * staff, or a Creative Suite copy whose video is not (or can't be confirmed) approved on Showcase review.
 */
export async function listPortfolioPieces(opts: { visibleOnly: boolean }): Promise<PortfolioPieceView[]> {
  const service = await createServiceClient()
  let query = service.from('portfolio_pieces').select(COLUMNS)
  if (opts.visibleOnly) query = query.eq('is_visible', true)
  const { data, error } = await query.order('position', { ascending: true }).order('created_at', { ascending: true })
  if (error) throw new Error(`portfolio pieces could not be read: ${error.message}`)
  const rows = (data ?? []) as PortfolioPieceRow[]
  const approved = await approvedSuiteVideos(service as unknown as SupabaseClient, rows.flatMap((r) => (r.source_intake_id ? [r.source_intake_id] : [])))
  const pieces = rows.map((row) => toPieceView(row, suiteStatus(row, approved)))
  return opts.visibleOnly ? pieces.filter((p) => p.suiteStatus === null || p.suiteStatus === 'approved') : pieces
}

export type NewPortfolioPiece = Omit<PortfolioPieceRow, 'slug' | 'position' | 'is_visible' | 'is_star' | 'created_at' | 'source_intake_id' | 'source_video_url'> & {
  source_intake_id?: string | null
  source_video_url?: string | null
  created_by?: string | null
}

/**
 * Add a piece at the end of the wall. A taken name gets the id's first characters, so two pieces
 * called "Launch" both get a link. 'exists' when this id, or this Creative Suite video, is already
 * a piece (a repeated finalize or sync).
 */
export async function insertPortfolioPiece(service: SupabaseClient, piece: NewPortfolioPiece): Promise<'inserted' | 'exists'> {
  const exists = async () => {
    const byId = await service.from('portfolio_pieces').select('id').eq('id', piece.id).maybeSingle()
    if (byId.data) return true
    if (!piece.source_intake_id) return false
    const bySource = await service.from('portfolio_pieces').select('id').eq('source_intake_id', piece.source_intake_id).maybeSingle()
    return Boolean(bySource.data)
  }
  const { count } = await service.from('portfolio_pieces').select('id', { count: 'exact', head: true })
  const row = { ...piece, position: count ?? 0 }
  let { error } = await service.from('portfolio_pieces').insert({ ...row, slug: slugify(piece.title) })
  if (isUniqueViolation(error)) {
    if (await exists()) return 'exists'
    ;({ error } = await service.from('portfolio_pieces').insert({ ...row, slug: `${slugify(piece.title)}-${piece.id.slice(0, 6)}` }))
  }
  if (error) {
    if (isUniqueViolation(error) && (await exists())) return 'exists'
    throw new Error(`portfolio piece could not be saved: ${error.message}`)
  }
  return 'inserted'
}
