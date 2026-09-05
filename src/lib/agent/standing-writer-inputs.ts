/**
 * ENG-404 U7 (R9, R10, R11, R12; KTD5, KTD6) — the ONE resolver behind the writer-inputs panel.
 *
 * ─── Why this assembles the real prompt instead of describing it ───
 *
 * The panel exists to answer one question an operator cannot currently answer: **"did my edit reach
 * the writer?"** An instrumented trace found zero guideline fields in any generation prompt, and
 * guideline edits after approval reached no model until re-approved — so "my change did nothing" was
 * frequently true and always invisible.
 *
 * A panel that DESCRIBES what the writer probably reads would be a second implementation of prompt
 * assembly, free to disagree with the first. Then the panel becomes a new way to be confidently
 * wrong. So this calls `buildAgentSystemPromptWithManifest` and reports its manifest: whatever the
 * panel shows, the writer would genuinely read right now, because it is the same assembly.
 *
 * ─── One resolver, three consumers (KTD6) ───
 *
 * The panel API route, the agent's `get_writer_inputs` tool (U8), and any writer-side read all come
 * through here. The six-publish-surfaces incident is the precedent for why: per-call-site logic gets
 * missed, and a panel that disagrees with the agent about what the agent reads is worse than having
 * neither.
 *
 * ─── The two kinds of warning, kept apart ───
 *
 * They are not the same problem and must not render the same:
 *
 *   - `not_live` — the operator saved something the writer will NOT read. Today that means a Master
 *     Lens draft newer than the promoted version: the writer serves the promoted one, so the edit is
 *     sitting there doing nothing. This is the loud case; it is the invisible-dead-edit bug itself.
 *   - `awaiting_first_use` — the operator saved something the writer WILL read, but nothing has been
 *     generated since. Nothing is wrong; it just has not been exercised yet. Reporting this as
 *     "not live" would cry wolf on the normal case and teach operators to ignore the loud one.
 *   - `rebuilding` (ENG-421 U3 / KTD10) — the rulebook is mid-regeneration after a lens save, or
 *     the version the writer is reading was derived from an OLDER lens than the current one. The
 *     writer is not blocked and is reading something real; it is simply not yet the consequence of
 *     the edit the operator just made. Without this axis the agent would answer "yes, that's live"
 *     during the 60-90 seconds when it demonstrably is not.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildAgentSystemPromptWithManifest } from './workspace-context'
import type { WriterInputEntry, WriterInputManifest } from './writer-input-manifest'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { getCurrentLiveVersion } from '@/lib/clients/editorial-guideline-persistence'
import { getLatestRegenRun } from '@/lib/clients/guideline-regen-runs'
import { resolveConfirmedFacts } from '@/lib/clients/confirmed-facts-resolver'

export type StandingInputState =
  | 'live'
  | 'not_live'
  /**
   * ENG-481 round 2 — a newer voice draft is saved above the promoted version BY DESIGN: on a
   * live workspace an edit waits for the lens review. Nothing is wrong and nothing is stuck, so
   * this is its own state rather than `not_live`'s red — which is reserved for the case where
   * the writer has no voice at all.
   */
  | 'held_for_review'
  | 'awaiting_first_use'
  | 'rebuilding'
  | 'absent'

export interface StandingWriterInput extends WriterInputEntry {
  state: StandingInputState
  /** Operator-facing sentence. Present only when `state` is not `live`. */
  stateReason?: string
}

export interface LastGenerationRecord {
  runId: string
  contentOutputId: string | null
  surface: WriterInputManifest['surface']
  recordedAt: string
  entries: WriterInputEntry[]
}

export interface StandingWriterInputs {
  workspaceId: string
  /** What the writer reads RIGHT NOW, from the same assembly the writer uses. */
  inputs: StandingWriterInput[]
  /** The most recent recorded generation, or null when nothing has been recorded for this client. */
  lastGeneration: LastGenerationRecord | null
  /** True when at least one input is `not_live` — the panel's loud state. */
  hasNotLiveInput: boolean
  /**
   * ENG-404 U11 (R30) — researched company facts awaiting a human confirmation.
   *
   * Surfaced here so the panel and the agent report the same number from the same read. The agent
   * may LIST them; it can never confirm one, and no tool exists that would let it.
   */
  pendingFactsCount: number
}

/** How many of a workspace's recorded generations to consider. One: only the newest matters here. */
const LAST_GENERATION_LIMIT = 1

async function loadLastGeneration(
  client: SupabaseClient,
  workspaceId: string,
): Promise<LastGenerationRecord | null> {
  const { data, error } = await client
    .from('writer_input_records')
    .select('run_id, content_output_id, surface, entries, recorded_at')
    .eq('workspace_id', workspaceId)
    .order('recorded_at', { ascending: false })
    .limit(LAST_GENERATION_LIMIT)
    .maybeSingle()

  // A failed read is NOT the same as "nothing recorded", but the panel's honest answer for both is
  // "we cannot show you a last generation". Log the difference; do not invent a record.
  if (error) {
    console.error('[standing-writer-inputs] last-generation read failed', {
      workspaceId,
      error: error.message,
    })
    return null
  }
  if (!data) return null

  const row = data as {
    run_id: string
    content_output_id: string | null
    surface: WriterInputManifest['surface']
    entries: WriterInputEntry[] | null
    recorded_at: string
  }
  return {
    runId: row.run_id,
    contentOutputId: row.content_output_id,
    surface: row.surface,
    recordedAt: row.recorded_at,
    entries: Array.isArray(row.entries) ? row.entries : [],
  }
}

/**
 * Is there a Master Lens draft the writer is NOT reading?
 *
 * The generation reader keys on the PROMOTED version. A regenerated-but-unpromoted draft is a real,
 * common state — and from an operator's chair it looks exactly like an edit that vanished.
 */
async function resolveLensLiveness(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ notLive: boolean; held?: boolean; reason?: string }> {
  const lens = await findWorkspaceMasterLensId(client, workspaceId)
  if (!lens.ok || !lens.lensId) return { notLive: false }

  const resolution = await resolveApprovedLensVersion(client, lens.lensId)

  if (resolution.outcome === 'awaiting_promotion') {
    return {
      notLive: true,
      reason:
        'This client has a Master Lens draft that has never been promoted. The writer has no lens '
        + 'voice at all until an account manager marks it Definitive.',
    }
  }
  if (resolution.outcome !== 'definitive') return { notLive: false }

  // A promoted version exists. Is there a NEWER current master draft sitting above it?
  const { data, error } = await client
    .from('lens_versions')
    .select('id, version_number, is_definitive')
    .eq('lens_id', lens.lensId)
    .eq('lens_type', 'master')
    .eq('is_current', true)
  if (error || !data) return { notLive: false }

  const promoted = resolution.version.version_number
  const newerDraft = (data as Array<{ version_number: number; is_definitive: boolean | null }>).find(
    (row) => !row.is_definitive && row.version_number > promoted,
  )
  if (!newerDraft) return { notLive: false }

  return {
    notLive: true,
    held: true,
    reason:
      `Version ${newerDraft.version_number} is saved as a draft, held for the lens review. The `
      + `writer reads version ${promoted} until the review is applied, or a staffer applies without one.`,
  }
}

/** Did this input's last save happen after the last recorded generation read it? */
function savedSinceLastGeneration(
  entry: WriterInputEntry,
  last: LastGenerationRecord | null,
): boolean {
  if (!last) return false
  if (!entry.savedAt) return false
  const saved = Date.parse(entry.savedAt)
  const generated = Date.parse(last.recordedAt)
  if (Number.isNaN(saved) || Number.isNaN(generated)) return false
  return saved > generated
}

/**
 * What the writer reads for this workspace right now, with liveness for each input.
 *
 * Never throws for a liveness lookup failure: the panel showing inputs without a warning beats the
 * panel showing nothing. It DOES propagate an assembly failure, because "we could not build the
 * prompt" is the answer, not a detail — an operator must not read an empty panel as "no inputs".
 */
export async function resolveStandingWriterInputs(
  client: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
): Promise<StandingWriterInputs> {
  const [{ manifest }, lastGeneration, lensLiveness, guidelineFreshness, pendingFactsCount] = await Promise.all([
    buildAgentSystemPromptWithManifest(workspaceId, actorUserId, client),
    loadLastGeneration(client, workspaceId),
    resolveLensLiveness(client, workspaceId).catch((err) => {
      console.error('[standing-writer-inputs] lens liveness lookup failed', {
        workspaceId,
        error: err instanceof Error ? err.message : String(err),
      })
      return { notLive: false as const }
    }),
    resolveGuidelineFreshness(client, workspaceId).catch((err) => {
      // A freshness lookup that fails reports nothing rather than guessing. Claiming "rebuilding"
      // on a read failure would be as wrong as claiming "live" — and the latter is the state this
      // axis exists to stop the agent asserting.
      console.error('[standing-writer-inputs] guideline freshness lookup failed', {
        workspaceId,
        error: err instanceof Error ? err.message : String(err),
      })
      return { rebuilding: false as const }
    }),
    countPendingFacts(client, workspaceId).catch((err) => {
      // A count that cannot be read is reported as zero rather than failing the panel, and the log
      // carries the difference. The count is informational; the confirm UI is the authority on what
      // is actually pending.
      console.error('[standing-writer-inputs] pending-facts count failed', {
        workspaceId,
        error: err instanceof Error ? err.message : String(err),
      })
      return 0
    }),
  ])

  const inputs: StandingWriterInput[] = manifest.entries.map((entry) => {
    if (!entry.present) {
      return { ...entry, state: 'absent' as const }
    }
    if (entry.section === 'house_lens' && lensLiveness.notLive) {
      return {
        ...entry,
        state: lensLiveness.held ? ('held_for_review' as const) : ('not_live' as const),
        stateReason: lensLiveness.reason,
      }
    }
    // KTD10. Checked BEFORE `awaiting_first_use`: a rulebook that is mid-rebuild is not merely
    // unexercised, and "the writer will read it on the next piece" would be a claim about a
    // document that is being replaced as the operator reads the sentence.
    if (entry.section === 'editorial_guideline' && guidelineFreshness.rebuilding) {
      return {
        ...entry,
        state: 'rebuilding' as const,
        stateReason: guidelineFreshness.reason,
      }
    }
    if (savedSinceLastGeneration(entry, lastGeneration)) {
      return {
        ...entry,
        state: 'awaiting_first_use' as const,
        stateReason:
          'Saved since the last recorded generation. The writer will read it on the next piece.',
      }
    }
    return { ...entry, state: 'live' as const }
  })

  // The lens can be not-live while its section is ABSENT from the prompt — an unpromoted first draft
  // produces no House Lens block at all. That is the single most important warning this panel can
  // show (the writer has no voice), so it must not be swallowed by the absence.
  if (lensLiveness.notLive) {
    const lensEntry = inputs.find((i) => i.section === 'house_lens')
    if (lensEntry && lensEntry.state === 'absent') {
      lensEntry.state = lensLiveness.held ? 'held_for_review' : 'not_live'
      lensEntry.stateReason = lensLiveness.reason
    }
  }

  return {
    workspaceId,
    inputs,
    lastGeneration,
    hasNotLiveInput: inputs.some((i) => i.state === 'not_live'),
    pendingFactsCount,
  }
}

/**
 * ENG-421 U3 / KTD10 — is the rulebook the writer reads the consequence of the current lens?
 *
 * Two ways it is not:
 *   1. a regeneration is RUNNING — the version on the row is the previous one, for another minute;
 *   2. the newest regeneration seeded from a lens version that is no longer current — the operator
 *      saved again after it started, and that save's own workflow has not caught up yet.
 *
 * Both are honest, temporary and not blocking: the writer reads the latest SAVED guideline either
 * way (ENG-404), so nothing is stuck. What must not happen is the agent answering "yes, your edit
 * is live" during the window when it demonstrably is not.
 */
async function resolveGuidelineFreshness(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ rebuilding: false } | { rebuilding: true; reason: string }> {
  const run = await getLatestRegenRun(client, workspaceId)
  if (!run) return { rebuilding: false }

  if (run.status === 'running') {
    return {
      rebuilding: true,
      reason:
        'The rules are being rebuilt from the voice that was just saved. Until that finishes, the '
        + 'writer is reading the previous version.',
    }
  }

  const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
  if (!lensRef.ok || !lensRef.lensId) return { rebuilding: false }
  const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
  if (resolution.outcome !== 'definitive') return { rebuilding: false }

  if (run.lensVersionId && run.lensVersionId !== resolution.version.id) {
    return {
      rebuilding: true,
      reason:
        'These rules were built from an earlier version of the voice. The most recent voice edit '
        + 'has not reached them yet.',
    }
  }

  return { rebuilding: false }
}

/**
 * How many researched company facts are still awaiting a human (R30).
 *
 * Reads the CURRENT guideline version's payload — the same version the prompt assembly above reads,
 * so the panel's "3 facts awaiting you" and the writer's silence about those 3 describe one document.
 */
async function countPendingFacts(client: SupabaseClient, workspaceId: string): Promise<number> {
  const version = await getCurrentLiveVersion(client, { workspaceId })
  if (!version) return 0
  return resolveConfirmedFacts(version.json_payload).pendingCount
}

/**
 * Why a piece has no writer-input record. Never guessed — see `resolvePieceWriterInputs`.
 *
 *   - `pre_recorder`      — the run predates the recorder's first record for this workspace
 *   - `recording_failed`  — the recorder was already recording here when this run happened, so a
 *                           missing row means the write failed
 *   - `unknown`           — nothing has ever been recorded for this workspace, or the run's own age
 *                           could not be read. There is no evidence either way, and saying so is
 *                           the honest answer
 */
export type MissingRecordReason = 'pre_recorder' | 'recording_failed' | 'unknown'

/**
 * The per-piece view: what a given piece's generation actually recorded (R10).
 *
 * Four distinct answers, and collapsing any two of them is a lie the panel must not tell:
 *
 *   - a record exists   → the inputs that fed it
 *   - the read FAILED   → say the read failed. This is not "nothing was recorded"
 *   - no record, and the piece predates the recorder → "generated before this feature"
 *   - no record, and the recorder was live → "the recording failed for this piece"
 *
 * The reason is DERIVED, from the run's age against this workspace's earliest record — it is not
 * assumed. Answering `pre_recorder` for every absence (which is what the route used to do) tells an
 * operator a false story about the feature's history for a piece generated yesterday, and hides a
 * recorder that has silently stopped working.
 */
export type PieceWriterInputsLookup =
  | { outcome: 'found'; record: LastGenerationRecord }
  | { outcome: 'absent'; reason: MissingRecordReason }
  | { outcome: 'read_failed'; error: string }

export async function resolvePieceWriterInputs(
  client: SupabaseClient,
  workspaceId: string,
  runId: string,
): Promise<PieceWriterInputsLookup> {
  const { data, error } = await client
    .from('writer_input_records')
    .select('run_id, content_output_id, surface, entries, recorded_at')
    .eq('run_id', runId)
    .maybeSingle()

  // A failed read and an absent row used to return the same `null`, and the route turned that null
  // into "this piece was generated before we started recording inputs" — a claim about the
  // feature's history made on the strength of a query that errored.
  if (error) return { outcome: 'read_failed', error: error.message }

  if (!data) {
    return { outcome: 'absent', reason: await classifyMissingRecord(client, workspaceId, runId) }
  }

  const row = data as {
    run_id: string
    content_output_id: string | null
    surface: WriterInputManifest['surface']
    entries: WriterInputEntry[] | null
    recorded_at: string
  }
  return {
    outcome: 'found',
    record: {
      runId: row.run_id,
      contentOutputId: row.content_output_id,
      surface: row.surface,
      recordedAt: row.recorded_at,
      entries: Array.isArray(row.entries) ? row.entries : [],
    },
  }
}

/**
 * Was the recorder already recording for this workspace when this run happened?
 *
 * The comparison is against this workspace's OWN earliest record, not a global feature date: the
 * recorder reached workspaces as their first piece was generated, and a hardcoded epoch would
 * misreport every client onboarded after it. Any leg that cannot be read answers `unknown` rather
 * than picking the reassuring branch.
 */
async function classifyMissingRecord(
  client: SupabaseClient,
  workspaceId: string,
  runId: string,
): Promise<MissingRecordReason> {
  const [earliest, run] = await Promise.all([
    client
      .from('writer_input_records')
      .select('recorded_at')
      .eq('workspace_id', workspaceId)
      .order('recorded_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    client.from('runs').select('created_at').eq('id', runId).maybeSingle(),
  ])

  const firstRecordedAt = (earliest.data as { recorded_at?: string } | null)?.recorded_at
  const runCreatedAt = (run.data as { created_at?: string } | null)?.created_at
  if (earliest.error || run.error || !firstRecordedAt || !runCreatedAt) return 'unknown'

  const first = Date.parse(firstRecordedAt)
  const created = Date.parse(runCreatedAt)
  if (Number.isNaN(first) || Number.isNaN(created)) return 'unknown'

  return created < first ? 'pre_recorder' : 'recording_failed'
}
