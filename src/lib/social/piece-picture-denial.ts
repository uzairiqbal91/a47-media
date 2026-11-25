import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { foreignPieceFiles } from '@/lib/storage/piece-file-owner'

/**
 * ENG-2375 — the refusal for a post whose pictures are not the piece's own, or null to go on. Call it before the
 * compliance chokepoint: refusing after `beginPublishing` would strand a regulated piece in flight.
 *
 * @param owned - The piece, from `verifyContentOutputOwnership` (its run's publisher is `userId`).
 */
export async function piecePictureDenial(
  client: SupabaseClient,
  owned: { id: string; run_id?: string | null; client_workspace_id?: string | null },
  userId: string,
  urls: readonly string[],
): Promise<NextResponse | null> {
  const foreign = await foreignPieceFiles(client, {
    outputId: owned.id,
    runId: owned.run_id ?? null,
    makerId: userId,
    workspaceId: owned.client_workspace_id ?? null,
  }, urls)
  if (foreign === 'unknown') {
    return NextResponse.json(
      { error: 'We could not check these pictures just now. Please try again in a moment.' },
      { status: 503, headers: { 'Retry-After': '5' } },
    )
  }
  return foreign.length > 0
    ? NextResponse.json({ error: 'A picture on this content is not its own, so it was not posted.' }, { status: 422 })
    : null
}
