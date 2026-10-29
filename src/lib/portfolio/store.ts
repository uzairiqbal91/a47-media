import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { toPieceView, type PortfolioPieceRow, type PortfolioPieceView } from './pieces'

const COLUMNS =
  'id, slug, title, description, work_type, kind, media_path, loop_path, poster_path, width, height, duration_seconds, position, is_visible, is_star, created_at'

/**
 * The pieces in wall order. The table is service-role only (ENG-1783 migration), so the public page
 * reads it here with `visibleOnly` and the filter is what keeps hidden pieces off the page.
 */
export async function listPortfolioPieces(opts: { visibleOnly: boolean }): Promise<PortfolioPieceView[]> {
  const service = await createServiceClient()
  let query = service.from('portfolio_pieces').select(COLUMNS)
  if (opts.visibleOnly) query = query.eq('is_visible', true)
  const { data, error } = await query.order('position', { ascending: true }).order('created_at', { ascending: true })
  if (error) throw new Error(`portfolio pieces could not be read: ${error.message}`)
  return ((data ?? []) as PortfolioPieceRow[]).map(toPieceView)
}
