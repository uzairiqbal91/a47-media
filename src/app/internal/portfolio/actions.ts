'use server'

import { revalidatePath } from 'next/cache'
import { PORTFOLIO_LIMITS } from '@/lib/portfolio/pieces'
import { requireStudioStaff } from '@/lib/studio/auth'

/**
 * ENG-1783 — staff edits to the showcase pieces. Each one checks the person is staff first (an
 * external Mission Control user never is), then writes with the service role, and refreshes
 * /showcase so the change is on the page straight away.
 */

export type PortfolioActionResult = { ok: true } | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function staffService() {
  const { actor, error } = await requireStudioStaff()
  if (actor) return { service: actor.service, error: null }
  return { service: null, error: error.status === 401 ? 'Please sign in again.' : 'Only the A47 team can change the showcase.' }
}

function refreshed(): PortfolioActionResult {
  revalidatePath('/showcase')
  revalidatePath('/internal/portfolio')
  return { ok: true }
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

export async function savePieceText(
  id: string,
  fields: { title: string; description: string; workType: string },
): Promise<PortfolioActionResult> {
  if (!UUID.test(id)) return { ok: false, error: 'That piece could not be found.' }
  const title = clean(fields.title, PORTFOLIO_LIMITS.title)
  if (!title) return { ok: false, error: 'Give the piece a title.' }
  const { service, error } = await staffService()
  if (!service) return { ok: false, error }
  const { error: updateError } = await service
    .from('portfolio_pieces')
    .update({
      title,
      description: clean(fields.description, PORTFOLIO_LIMITS.description),
      work_type: clean(fields.workType, PORTFOLIO_LIMITS.workType),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (updateError) return { ok: false, error: 'That change could not be saved. Try again.' }
  return refreshed()
}

export async function setPieceVisible(id: string, visible: boolean): Promise<PortfolioActionResult> {
  if (!UUID.test(id)) return { ok: false, error: 'That piece could not be found.' }
  const { service, error } = await staffService()
  if (!service) return { ok: false, error }
  // A hidden piece cannot greet visitors, so hiding the star piece also unstars it.
  const { error: updateError } = await service
    .from('portfolio_pieces')
    .update({ is_visible: visible, ...(visible ? {} : { is_star: false }), updated_at: new Date().toISOString() })
    .eq('id', id)
  if (updateError) return { ok: false, error: 'That change could not be saved. Try again.' }
  return refreshed()
}

/** Make this piece the one that greets visitors (null: no star, the wall opens on the first piece). */
export async function setStarPiece(id: string | null): Promise<PortfolioActionResult> {
  if (id !== null && !UUID.test(id)) return { ok: false, error: 'That piece could not be found.' }
  const { service, error } = await staffService()
  if (!service) return { ok: false, error }
  const { error: rpcError } = await service.rpc('portfolio_pieces_set_star', { p_id: id })
  if (rpcError) return { ok: false, error: 'The star piece could not be changed. Try again.' }
  return refreshed()
}

/** The whole list in its new order. */
export async function reorderPieces(ids: string[]): Promise<PortfolioActionResult> {
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
    return { ok: false, error: 'That order could not be read. Reload and try again.' }
  }
  const { service, error } = await staffService()
  if (!service) return { ok: false, error }
  const { error: rpcError } = await service.rpc('portfolio_pieces_reorder', { p_ids: ids })
  // The list changed under this person (someone added a piece): a reload shows the current order.
  if (rpcError) return { ok: false, error: 'The order changed while you were editing. Reload and try again.' }
  return refreshed()
}
