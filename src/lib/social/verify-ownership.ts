import { SupabaseClient } from '@supabase/supabase-js'
import type { ContentOutputDetails } from '@/types/content-output'

export type { ContentOutputDetails }

/**
 * ⚠ BOTH SELECTS BELOW ARE HAND-WRITTEN COLUMN LISTS BEHIND A DOUBLE CAST
 * (`rest as unknown as ContentOutputDetails`). A gate column absent from a select arrives as
 * `undefined`, reads as null, and PUBLISHES — with no type error and no failing test. The
 * codebase already carries this warning on `content_class`; `guideline_verdict`,
 * `guideline_verdict_body_hash` and `created_at` are on the same footing. If you add a publish
 * gate that reads a column, add the column to BOTH lists here and to
 * `src/app/api/content-feed/[id]/publish/route.ts`, and pin it in
 * `__tests__/lib/content/gate-read-select-coverage.test.ts`.
 */

/**
 * Shared IDOR guard for social posting routes.
 *
 * Verifies that the given content_output row exists and belongs to the user
 * (via runs.publisher_id) and returns a minimal, reusable shape for downstream
 * posting logic. Returns null instead of throwing on "not owned" to allow
 * callers to respond with a 404 and avoid id enumeration.
 */
/**
 * Editorial approval gate for any route that publishes a content_output to a
 * real social account.
 *
 * Client-workspace content must be `approved` or `published` before it can ship
 * — `/api/content-feed/[id]/publish` has always enforced this, and every live
 * posting surface has to agree or the check is not a boundary at all: the run's
 * publisher is normally the workspace owner, so an operator blocked on one route
 * could simply use another.
 *
 * Keys on the SERVER-owned `client_workspace_id` of the output, never on a
 * request field a caller could omit. Self-serve content (NULL workspace) has no
 * review workflow and is exempt.
 *
 * Regulated workspaces are exempt from THIS check only: their approval is
 * recorded through the compliance gate, which never writes `review_status`.
 * `assertPublishAllowed` is their real chokepoint, and callers must run it.
 *
 * Returns null when publishing is allowed, or a reason string to refuse with.
 */
export const APPROVAL_REQUIRED_MESSAGE =
  'This piece must be approved in the client workspace before it can be published.'

export interface ApprovalGateResult {
  /** Refusal message, or null when publishing may proceed. */
  blocked: string | null
  /**
   * True only when the piece was let through SOLELY because its workspace is
   * regulated. The caller must then confirm the compliance chokepoint agrees
   * (`clearance.regulated`) and refuse if it does not — the two read the
   * workspace id from different columns (`content_outputs` vs `runs`) and
   * nothing in the schema enforces that they match, so a divergence would
   * otherwise pass a piece that neither gate approved.
   */
  exemptedAsRegulated: boolean
}

export async function blockedByApprovalGate(
  output: Pick<ContentOutputDetails, 'client_workspace_id' | 'review_status'>,
  isRegulated: (workspaceId: string) => Promise<boolean>,
): Promise<ApprovalGateResult> {
  const workspaceId = output.client_workspace_id
  if (!workspaceId) return { blocked: null, exemptedAsRegulated: false }
  if (output.review_status === 'approved' || output.review_status === 'published') {
    return { blocked: null, exemptedAsRegulated: false }
  }
  if (await isRegulated(workspaceId)) return { blocked: null, exemptedAsRegulated: true }
  return { blocked: APPROVAL_REQUIRED_MESSAGE, exemptedAsRegulated: false }
}

export async function verifyContentOutputOwnership(
  supabase: SupabaseClient,
  contentOutputId: string,
  userId: string
): Promise<ContentOutputDetails | null> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select(
      `
        id,
        run_id,
        client_workspace_id,
        video_url,
        video_status,
        content,
        carousel_copy,
        infographic_image,
        generated_image_urls,
        hero_image,
        audio_file,
        sources,
        research_derived,
        content_class,
        guideline_verdict,
        guideline_verdict_body_hash,
        review_status,
        created_at,
        runs!inner(publisher_id)
      `
    )
    .eq('id', contentOutputId)
    .eq('runs.publisher_id', userId)
    .single()

  if (error || !data) {
    return null
  }

  // Strip joined run metadata before returning to callers.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { runs, ...rest } = data as Record<string, unknown> & { runs: unknown }
  return rest as unknown as ContentOutputDetails
}

/**
 * Workspace equivalent of verifyContentOutputOwnership.
 *
 * This helper BINDS the output to that exact workspace, preventing a valid staff session from
 * publishing an output belonging to a different client.
 *
 * ORDER (ENG-244): the caller loads the output FIRST, derives the workspace from the returned
 * `output.client_workspace_id`, and authorizes with `resolveWorkspaceActor` on that server-owned
 * value. This docstring used to say authorize first — which is what made the gate optional, since
 * a caller that omitted `workspaceId` had nothing to authorize against and skipped it entirely.
 * Authorizing after the load is what makes it unconditional. See `/api/social/post`.
 */
export async function verifyContentOutputWorkspace(
  supabase: SupabaseClient,
  contentOutputId: string,
  workspaceId: string,
): Promise<ContentOutputDetails | null> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select(
      `
        id,
        run_id,
        client_workspace_id,
        video_url,
        video_status,
        content,
        carousel_copy,
        infographic_image,
        generated_image_urls,
        hero_image,
        audio_file,
        sources,
        research_derived,
        content_class,
        guideline_verdict,
        guideline_verdict_body_hash,
        review_status,
        created_at
      `,
    )
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .single()

  if (error || !data) return null
  return data as unknown as ContentOutputDetails
}
