/**
 * ENG-2419 — a style round's unsaved letters are removed 30 days after its last activity, by the locked
 * `clean_up_style_round` (migration 20261127_01). These two calls keep that removal from racing anything:
 * both wait for the round's row lock, which the removal holds for its whole step.
 *
 * Kept apart from `style-generation-store` (which re-exports `touchStyleRound`) so the ingest code can use
 * `claimDedupedStylePicture` without pulling in the style round modules.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A painted slide's own folder: `<workspace>/<kit>/style-sets/<round>/…` (style-generation-run.ts). */
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PAINTED_SLIDE_FOLDER = new RegExp(`^(${ID})/[^/]+/style-sets/(${ID})/`, 'i')
/**
 * A round touched this recently is nowhere near its 30 days, so the removal cannot be running on it and
 * the write (and its lock) is skipped: the Styles screen polls a round every few seconds.
 */
const FRESH_MS = 60 * 60 * 1000

/**
 * Records activity on a round (any kind) before anything reads it to act on it or show it. The write
 * needs the round's row lock, so an action either goes first (the round is then fresh and the removal
 * skips it) or waits for the removal and then reads its letters as removed. Leaves `updated_at` alone
 * (the round's own writes compare it).
 *
 * Throws on a failed write, as an action must not go on unrecorded. `quiet` (a view, which changes
 * nothing) logs it instead. A database without the column yet (code deployed before 20261127_01) has no
 * removal to guard against, so that one error is let through.
 */
export async function touchStyleRound(
  client: SupabaseClient,
  workspaceId: string,
  generationId: string,
  options: { quiet?: boolean } = {},
): Promise<void> {
  if (!UUID.test(workspaceId) || !UUID.test(generationId)) return
  const { error } = await client
    .from('brand_style_generations')
    .update({ last_touched_at: new Date().toISOString() })
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
    // A round 30 days quiet still matches after waiting out a removal (which never writes the round row).
    .lt('last_touched_at', new Date(Date.now() - FRESH_MS).toISOString())
  if (!error) return
  const code = (error as { code?: string }).code
  if (code === '42703' || code === 'PGRST204') return
  if (options.quiet) {
    console.warn('[style-round-touch] could not record activity on a round:', error.message)
    return
  }
  throw new Error(`style generations: could not record activity on the round: ${error.message}`)
}

/**
 * A new picture's bytes matched one already in the kit (the sha1 dedupe), and the caller is about to name
 * that row. When the row is a slide in a style round's own folder, the removal of that round could be
 * deleting it at this moment, before the caller's reference is written. So the owning round is touched
 * first (waiting out a removal in progress, and keeping it off for 30 days), then the row is read again.
 *
 * Returns false when the row is gone: its bytes are free again, so the caller stores its own row. Throws
 * on a failed read or touch. `ownRoundId`: the painting round itself is running, so it is never removed.
 */
export async function claimDedupedStylePicture(
  client: SupabaseClient,
  picture: { id: string; storagePath: string | null | undefined },
  ownRoundId?: string,
): Promise<boolean> {
  // The folder names the round and its workspace (the caller's workspace may be unknown).
  const [, workspaceId, owner] = PAINTED_SLIDE_FOLDER.exec(picture.storagePath ?? '') ?? []
  if (!workspaceId || !owner || owner === ownRoundId) return true
  await touchStyleRound(client, workspaceId, owner)
  const { data, error } = await client.from('brand_kit_assets').select('id').eq('id', picture.id).maybeSingle()
  if (error) throw new Error(`could not check a matching picture: ${error.message}`)
  return Boolean(data)
}
