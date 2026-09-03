import type { SupabaseClient } from '@supabase/supabase-js'

import { getCurrentLensVersion } from './lens-persistence'
import { getCurrentInterview } from './interview-persistence'
import { getLatestRegenRun } from './guideline-regen-runs'
import { listOnboardingChainRuns, type OnboardingChainRun } from './onboarding-chain-runs'
import {
  INTERVIEW_SECTION_KEYS,
  filledInterviewSections,
  listInterviewSections,
  missingInterviewSections,
} from './interview-sections'

/**
 * ENG-421 U6 (R6, R7, R8; KTD7) — the build board's state, derived and never stored.
 *
 * ─── Why derived ───
 *
 * There is no board table. Every row's answer already exists in a table that owns it —
 * `lens_versions`, `client_interviews`, `brand_kit_ingest_runs`, `guideline_regen_runs`, and U2's
 * `onboarding_chain_runs` for the states outcome tables cannot express. A status column of our own
 * would be a second copy of all of that, free to disagree with the thing it describes.
 *
 * ─── The states, and why there are eight ───
 *
 * R8 is a requirement about honesty, and each of these is a distinct fact an operator acts on
 * differently:
 *
 *   done            it happened
 *   working         a robot is on it — carries `startedAt`, so a dead worker becomes `failed`
 *                   after a stated timeout rather than spinning until the hourly reaper notices
 *   waiting_on_you  by design. Exactly one row is ever this: the interview transcript (R7)
 *   needs_input     a human has to supply a specific missing thing. NOT retryable — retrying the
 *                   same extraction produces the same five answers (AE9)
 *   queued          not started yet, and we know that
 *   failed          a robot failed in a way a retry could fix
 *   unknown         WE COULD NOT CHECK. Never collapsed into `queued`, which would claim the step
 *                   has not started when the truth is that we do not know (AE8)
 *   not_applicable  this source is not part of this client's build — either the intake left it
 *                   blank (R2) or the operator chose to go on without it. Terminal, and
 *                   informational rather than a failure
 *
 * A stuck spinner is never an end state. That sentence is the whole unit.
 *
 * ─── And neither is a failure nothing can clear ───
 *
 * `complete` is what renders the receipt, and the receipt is the only surface that promotes a
 * Master Lens to Definitive. So any row that can be permanently non-terminal is a permanent block
 * on go-live, whatever the copy on it says. Two of them shipped: a website the host refuses to
 * serve (retry reproduces the refusal forever) and an Instagram read that finished `partial` (a
 * status this function did not handle, so a finished read rendered as a spinner). The optional
 * sources therefore carry a second affordance — `skippable` — and `partial` is read as done.
 */

export const BOARD_ROW_STATES = [
  'done',
  'working',
  'waiting_on_you',
  'needs_input',
  'queued',
  'failed',
  'unknown',
  'not_applicable',
] as const

export type BoardRowState = (typeof BOARD_ROW_STATES)[number]

export const BOARD_ROW_IDS = [
  'website',
  'instagram',
  'sample_lens',
  'interview_questions',
  'transcript',
  'master_lens',
  'rulebook',
] as const

export type BoardRowId = (typeof BOARD_ROW_IDS)[number]

/**
 * The rows an operator may decide to build WITHOUT.
 *
 * Only the two optional brand sources. Every other row is work this system does for itself, and
 * skipping one would not mean "we will go on without it" — it would mean going live with no voice.
 *
 * Exported because three places must agree on the set, and disagreeing is how the block comes
 * back: the derivation below, `withTimeouts` (which rebuilds a row and would otherwise drop the
 * affordance), and the route that writes the decision.
 */
export const SKIPPABLE_ROW_IDS = ['website', 'instagram'] as const

export type SkippableRowId = (typeof SKIPPABLE_ROW_IDS)[number]

export function isSkippableRow(id: string): id is SkippableRowId {
  return (SKIPPABLE_ROW_IDS as readonly string[]).includes(id)
}

export interface BoardRow {
  id: BoardRowId
  /** What the row is called, in language a client could read (R27). */
  label: string
  /** One sentence on what this step is for. Constant — it does not change with state. */
  description: string
  state: BoardRowState
  /**
   * What to say about THIS state, when the state alone is not enough: the failure message, the
   * named missing section, why a source is not applicable. Null when the state speaks for itself.
   */
  detail: string | null
  /** When a `working` row started. The client flips it to `failed` past the timeout (R8). */
  startedAt: string | null
  /**
   * Whether the operator can start or re-start this row.
   *
   * False for `needs_input` (AE9: retrying reproduces the same gaps) and for anything already
   * terminal-and-successful. True for a failure a retry could fix, AND for a `queued` source that
   * nothing is going to start on its own.
   */
  retryable: boolean
  /**
   * Whether the operator can decide to build WITHOUT this source — and, on an already-skipped row,
   * take that decision back.
   *
   * Only the two optional brand sources ever carry it. `retryable` answers "can this be made to
   * work?"; this answers "can we go on if it never does?", and a row that cannot answer the second
   * is the one that blocks go-live forever (see `skipped_brand_sources`' migration).
   */
  skippable: boolean
  /** True when this row is `not_applicable` BECAUSE the operator skipped it, not because the client has no such source. */
  skipped: boolean
}

export interface OnboardingBoard {
  rows: BoardRow[]
  /**
   * Every row is terminal-and-successful, so the board becomes the receipt (R18).
   *
   * `not_applicable` counts as complete — a client with no website is finished with that row.
   * `unknown` does NOT: we cannot claim a step succeeded when we could not read it.
   */
  complete: boolean
  /** Whether anything is still moving. The client polls only while this is true. */
  anyInFlight: boolean
}

/**
 * How long a `working` row may sit before the board calls it a retryable failure (R8).
 *
 * Longer than the slowest step (the Master Lens's 300s ceiling) and much shorter than the hourly
 * reaper. The board's job here is to stop an operator waiting on something that already died; the
 * reaper's is to free the database row.
 */
export const BOARD_WORKING_TIMEOUT_MS = 10 * 60 * 1000

const ROW_COPY: Record<BoardRowId, { label: string; description: string }> = {
  website: {
    label: 'Reading their website',
    description: 'Their colours, typefaces and logo, and facts about the company.',
  },
  instagram: {
    label: 'Learning their look',
    description: 'Recent posts, read for the visual style their audience already knows.',
  },
  sample_lens: {
    label: 'Hearing their voice',
    description: 'A first draft of how they write, from the samples you pasted.',
  },
  interview_questions: {
    label: 'Writing the interview questions',
    description: 'Six sections of questions for the call, written from their voice.',
  },
  transcript: {
    label: 'Your interview',
    description: 'Hold the call, then paste the transcript here. Nothing else waits on you.',
  },
  master_lens: {
    label: 'Building their voice guide',
    description: 'The interview and the samples, combined into the voice everything is written in.',
  },
  rulebook: {
    label: 'Writing their rules',
    description: 'The editorial rules the writer follows, built from their voice guide.',
  },
}

interface IngestRunRow {
  source_type: string
  status: string
  failure_reason: string | null
  created_at: string
}

/**
 * Assemble the board.
 *
 * Each source is read independently and each failure is contained to ITS row. A workspace whose
 * ingest-run table is unreadable must still be able to show that its Master Lens is done —
 * collapsing the whole board to an error because one read failed is the shape of outage this
 * screen exists to make legible.
 */
export async function resolveOnboardingBoard(
  client: SupabaseClient,
  workspaceId: string,
): Promise<OnboardingBoard> {
  const [chainRuns, sampleLens, masterLens, interview, regenRun, ingestRuns, workspace] =
    await Promise.all([
      settled(() => listOnboardingChainRuns(client, workspaceId)),
      settled(() => getCurrentLensVersion(client, { workspaceId, lensType: 'sample' })),
      settled(() => getCurrentLensVersion(client, { workspaceId, lensType: 'master' })),
      settled(() => getCurrentInterview(client, workspaceId)),
      settled(() => getLatestRegenRun(client, workspaceId)),
      settled(() => readIngestRuns(client, workspaceId)),
      settled(() => readWorkspaceSources(client, workspaceId)),
    ])

  // A workspace read that FAILED must not be read as "nothing was skipped": that would restore the
  // permanent block for exactly the clients whose skip we could not see. `hasSource === null`
  // already renders those rows `unknown`, which is the honest answer, and `unknown` never claims
  // the step is unfinished — it claims we could not check.
  const skipped = workspace.ok ? workspace.value.skippedSources : new Set<string>()

  const rows: BoardRow[] = [
    ingestRow(
      'website',
      ingestRuns,
      workspace.ok ? workspace.value.hasWebsite : null,
      skipped.has('website'),
    ),
    ingestRow(
      'instagram',
      ingestRuns,
      workspace.ok ? workspace.value.hasInstagram : null,
      skipped.has('instagram'),
    ),
    sampleLensRow(chainRuns, sampleLens),
    interviewQuestionsRow(chainRuns, interview),
    transcriptRow(interview),
    masterLensRow(chainRuns, masterLens),
    rulebookRow(regenRun, chainRuns, masterLens),
  ]

  const complete = rows.every((r) => r.state === 'done' || r.state === 'not_applicable')
  const anyInFlight = rows.some((r) => r.state === 'working' || r.state === 'queued')

  return { rows, complete, anyInFlight }
}

// ─── Row derivations ───

function ingestRow(
  id: 'website' | 'instagram',
  runs: Settled<IngestRunRow[]>,
  hasSource: boolean | null,
  skipped: boolean,
): BoardRow {
  const sourceType = id
  if (!runs.ok) return unknownRow(id)

  const latest = runs.value.find((r) => r.source_type === sourceType)

  // ─── A read that WORKED outranks everything, including a skip ───
  //
  // Checked before the skip on purpose: an operator who skips a source and later gets a read to
  // succeed must see the success. The other order would leave the board reporting `not_applicable`
  // over signal the brand kit is already using, and the only way out would be finding the undo.
  //
  // `partial` is terminal-and-successful and belongs here too. The Instagram path writes it
  // whenever some images were skipped or truncated (`mirrorRunUpdate`), and it used to fall through
  // to the `working` branch below — so a finished read rendered as a spinner until the ten-minute
  // timeout called it failed, and a retry produced the same `partial` again. That is the same
  // permanent block on go-live as the unreadable website, reached from the opposite direction.
  if (latest && (latest.status === 'completed' || latest.status === 'partial')) {
    return row(id, 'done', {
      detail: latest.status === 'partial' ? 'Read, but some images could not be copied.' : null,
    })
  }

  // ─── The operator decided to build without it (see `skipped_brand_sources`) ───
  //
  // Terminal and informational, exactly like a source the client never had — the difference is
  // that this one is a decision, so it says so and it can be taken back.
  if (skipped) {
    return row(id, 'not_applicable', {
      detail: 'Skipped — you chose to build without it.',
      skippable: true,
      skipped: true,
    })
  }

  // No run AND no source on file: the intake left it blank on purpose (R2). Terminal, and
  // informational — never a failure, and never a spinner waiting for a fetch nobody asked for.
  if (!latest) {
    if (hasSource === false) {
      return row(id, 'not_applicable', {
        detail: 'Not provided — this client does not have one.',
      })
    }
    if (hasSource === null) return unknownRow(id)
    // A source on file with NO run is not "about to start" — nothing is going to start it. The
    // intake kicks these from the browser, so a failed brand-kit lookup, a navigation away
    // mid-request, or a refusal before the run row was inserted all land here. Left as plain
    // `queued` it had no button, `anyInFlight` stayed true so the board polled forever, and
    // `complete` could never become true — a permanent, silent block on going live.
    return row(id, 'queued', {
      detail: 'Not started yet. Start it when you are ready.',
      retryable: true,
      skippable: true,
    })
  }

  if (latest.status === 'failed') {
    // Skippable as well as retryable, and that pairing is the unit. A retry is the right first
    // move when the read failed for a reason a retry can fix; when it cannot — a URL the host
    // refuses to serve at all — the retry is a dead end, and without the second button the client
    // never goes live.
    return row(id, 'failed', {
      detail: ingestFailureText(latest.failure_reason),
      retryable: true,
      skippable: true,
    })
  }
  // 'running' | 'ingesting'
  return row(id, 'working', { startedAt: latest.created_at })
}

const INGEST_FAILURE_TEXT: Record<string, string> = {
  website_extract_failed: 'We could not read that website. Check the address and try again.',
  private_or_unavailable: 'That account is private or no longer available.',
  actor_error: 'The reader failed part-way through. Trying again usually works.',
}

function ingestFailureText(reason: string | null): string {
  if (!reason) return 'It did not finish. Trying again usually works.'
  return INGEST_FAILURE_TEXT[reason] ?? `It did not finish (${reason}). You can try again.`
}

function sampleLensRow(
  chain: Settled<OnboardingChainRun[]>,
  lens: Settled<{ versionId: string } | null>,
): BoardRow {
  // The OUTCOME first: a lens on file is done, whatever the run rows say. A completed step whose
  // run row was never closed must not read as still working.
  if (lens.ok && lens.value) return row('sample_lens', 'done')
  return chainRow('sample_lens', chain, 'sample_lens')
}

function interviewQuestionsRow(
  chain: Settled<OnboardingChainRun[]>,
  interview: Settled<{ interview_question_set?: Record<string, unknown> | null } | null>,
): BoardRow {
  if (interview.ok && hasQuestionSet(interview.value)) return row('interview_questions', 'done')
  return chainRow('interview_questions', chain, 'interview_questions')
}

/**
 * The one row that waits on a human by design (R7).
 *
 * It holds its place across days: the state is derived from the interview row, so a returning
 * operator lands on the board exactly as they left it (AE2). Nothing here is time-sensitive and
 * nothing times out — waiting for a call to happen is not a stalled robot.
 */
function transcriptRow(
  interview: Settled<{ captured_answers?: Record<string, unknown> | null } | null>,
): BoardRow {
  if (!interview.ok) return unknownRow('transcript')

  const answers = (interview.value?.captured_answers ?? {}) as Record<string, unknown>
  // ENG-485 — the "filled" predicate is shared, not restated. It was written out longhand here, in
  // the Q&A generator's completeness gate and in the receipt summary, and the gap-fill would have
  // been a fourth. Three copies of "a non-empty string after trimming" is three chances for one of
  // them to start counting `''` as an answer.
  const filled = filledInterviewSections(answers)
  if (filled.length === INTERVIEW_SECTION_KEYS.length) return row('transcript', 'done')
  if (filled.length === 0) return row('transcript', 'waiting_on_you')

  // Some sections filled, some not. This is AE9's shape from the board's side: it is not a robot
  // failure and there is nothing to retry — a person has to supply the missing answers.
  const missing = missingInterviewSections(answers)
  return row('transcript', 'needs_input', {
    detail: `Still missing an answer for ${listInterviewSections(missing)}.`,
  })
}

function masterLensRow(
  chain: Settled<OnboardingChainRun[]>,
  lens: Settled<{ versionId: string } | null>,
): BoardRow {
  if (lens.ok && lens.value) return row('master_lens', 'done')
  if (!chain.ok) return unknownRow('master_lens')

  // Two chain steps back this one row, because an operator does not care that the Q&A lens is a
  // separate artifact — it is an intermediate the chain produces on its way. Whichever step is
  // furthest along is what the row reports.
  const master = latestRun(chain.value, 'master_lens')
  const qa = latestRun(chain.value, 'qa_lens')
  const active = master ?? qa
  if (!active) return row('master_lens', 'queued')
  return fromChainRun('master_lens', active)
}

function rulebookRow(
  regen: Settled<{ status: string; failureReason: string | null; startedAt: string } | null>,
  chain: Settled<OnboardingChainRun[]>,
  masterLens: Settled<{ versionId: string } | null>,
): BoardRow {
  if (!regen.ok) return unknownRow('rulebook')

  if (regen.value?.status === 'running') {
    return row('rulebook', 'working', { startedAt: regen.value.startedAt })
  }
  if (regen.value?.status === 'completed') return row('rulebook', 'done')
  if (regen.value?.status === 'failed') {
    return row('rulebook', 'failed', {
      detail: regen.value.failureReason ?? 'It did not finish. You can try again.',
      retryable: true,
    })
  }

  // No regeneration has ever run. Whether that is a problem depends entirely on whether there is a
  // voice guide to build from: before that, this row has correctly not started.
  const hasMaster = masterLens.ok && masterLens.value !== null
  if (!hasMaster) return row('rulebook', 'queued')
  if (!chain.ok) return unknownRow('rulebook')
  return row('rulebook', 'queued')
}

// ─── Shared shapes ───

function chainRow(
  id: BoardRowId,
  chain: Settled<OnboardingChainRun[]>,
  step: OnboardingChainRun['step'],
): BoardRow {
  if (!chain.ok) return unknownRow(id)
  const run = latestRun(chain.value, step)
  if (!run) return row(id, 'queued')
  return fromChainRun(id, run)
}

function fromChainRun(id: BoardRowId, run: OnboardingChainRun): BoardRow {
  switch (run.status) {
    case 'completed':
      return row(id, 'done')
    case 'running':
      return row(id, 'working', { startedAt: run.startedAt })
    case 'needs_input':
      // NOT retryable, deliberately (AE9). A retry button here spends the operator's afternoon
      // proving the same refusal.
      return row(id, 'needs_input', { detail: run.needsInputDetail })
    case 'failed':
      return row(id, 'failed', { detail: run.failureReason, retryable: true })
  }
}

function latestRun(
  runs: OnboardingChainRun[],
  step: OnboardingChainRun['step'],
): OnboardingChainRun | null {
  // `listOnboardingChainRuns` returns newest first, so the first match is the current answer.
  return runs.find((r) => r.step === step) ?? null
}

function row(
  id: BoardRowId,
  state: BoardRowState,
  extras: {
    detail?: string | null
    startedAt?: string | null
    retryable?: boolean
    skippable?: boolean
    skipped?: boolean
  } = {},
): BoardRow {
  return {
    id,
    ...ROW_COPY[id],
    state,
    detail: extras.detail ?? null,
    startedAt: extras.startedAt ?? null,
    retryable: extras.retryable ?? false,
    skippable: extras.skippable ?? false,
    skipped: extras.skipped ?? false,
  }
}

/**
 * We could not check (AE8).
 *
 * Distinct from `queued` in the one way that matters: `queued` asserts the step has not started,
 * and this asserts nothing at all. The board renders it with a refresh, never a spinner.
 */
function unknownRow(id: BoardRowId): BoardRow {
  return row(id, 'unknown', { detail: 'We could not check this just now.' })
}

function hasQuestionSet(
  interview: { interview_question_set?: Record<string, unknown> | null } | null,
): boolean {
  const set = interview?.interview_question_set
  if (!set || typeof set !== 'object') return false
  const sections = (set as { sections?: unknown }).sections
  return Array.isArray(sections) && sections.length > 0
}

async function readIngestRuns(
  client: SupabaseClient,
  workspaceId: string,
): Promise<IngestRunRow[]> {
  const { data, error } = await client
    .from('brand_kit_ingest_runs')
    .select('source_type, status, failure_reason, created_at')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })

  if (error) throw new Error(`brand_kit_ingest_runs read failed: ${error.message}`)
  return (data ?? []) as IngestRunRow[]
}

async function readWorkspaceSources(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ hasWebsite: boolean; hasInstagram: boolean; skippedSources: Set<string> }> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('website_url, skipped_brand_sources')
    .eq('id', workspaceId)
    .maybeSingle()

  if (error) throw new Error(`client_workspaces read failed: ${error.message}`)
  const workspace = data as {
    website_url?: string | null
    skipped_brand_sources?: unknown
  } | null
  const website = workspace?.website_url ?? null

  // Tolerant of the shape, not of the values: the column is `text[] NOT NULL DEFAULT '{}'`, but a
  // row written before the migration reaches a replica, or a client that selected it away, hands
  // back undefined. An empty set is the safe reading — it skips nothing.
  const raw = workspace?.skipped_brand_sources
  const skippedSources = new Set(
    Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [],
  )

  // There is no Instagram COLUMN — the handle has only ever been an ingest input. So "the operator
  // provided one" is answerable only by whether a run exists, which `ingestRow` already checks.
  // Reporting `false` here means: no run, and no other evidence of a handle → not applicable.
  return { hasWebsite: Boolean(website && website.trim()), hasInstagram: false, skippedSources }
}

// ─── Containment ───

type Settled<T> = { ok: true; value: T } | { ok: false }

/**
 * Run a read, and turn a failure into a row-scoped `unknown` rather than a board-wide error.
 *
 * The alternative — letting one failed read reject the whole board — is what turns "we could not
 * read the ingest runs" into "this client has no onboarding at all".
 */
async function settled<T>(read: () => Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await read() }
  } catch (err) {
    console.error('[onboarding-board] a row source could not be read', {
      error: err instanceof Error ? err.message : String(err),
    })
    return { ok: false }
  }
}
