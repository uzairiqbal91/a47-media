/**
 * ENG-1943 — save one finished test video to Ad review (`ad_test_videos`), with its AI check and cost.
 *
 * The flow is here with its database and model calls passed in, so the tests can prove the row
 * mapping and that a video already saved is never checked (paid) twice. The runner is
 * `save-test-video.ts`.
 */
import type { AdReview } from '../../src/lib/ads/ad-review'

/** The categories `ad_test_videos.brand_category` accepts (its check constraint). */
export const BRAND_CATEGORIES = ['coffee', 'sneakers', 'skincare'] as const

export type BrandCategory = (typeof BRAND_CATEGORIES)[number]

export function brandCategoryOf(value: string | undefined): BrandCategory {
  const category = BRAND_CATEGORIES.find((name) => name === value?.trim().toLowerCase())
  if (!category) throw new Error(`Pass --category ${BRAND_CATEGORIES.join(' | ')}.`)
  return category
}

/**
 * ENG-1943: on production a test video may only be saved to a workspace staff marked as test data
 * (`client_workspaces.is_test`, the flag that exists for exactly this; a name can say "test" by
 * accident) and that staff own, so a real client's Ad review page never shows one.
 */
export function assertProductionTestWorkspace(workspace: { name: string | null; isTest: boolean; staffOwned: boolean }): string {
  const name = workspace.name?.trim() || 'unnamed workspace'
  if (!workspace.isTest) {
    throw new Error(`Refusing to save to "${name}" on production: it is not marked as a test workspace.`)
  }
  if (!workspace.staffOwned) {
    throw new Error(`Refusing to save to "${name}" on production: it is not owned by staff.`)
  }
  return name
}

/** What the person types to let `--production --apply` write. */
export const PRODUCTION_CONFIRM_WORD = 'production'

export function productionConfirmed(answer: string | null | undefined): boolean {
  return answer?.trim() === PRODUCTION_CONFIRM_WORD
}

/**
 * ENG-1943: the confirmation is a person typing, never a pipe. `echo production | …` would otherwise
 * let a script or an agent pass the gate, so a non-interactive stdin is a no before anything is asked.
 */
export function productionConfirmationAllowed(stdinIsTty: boolean | undefined): boolean {
  return stdinIsTty === true
}

export type SaveTestVideoInput = {
  videoGenerationId: string
  workspaceId: string
  brandCategory: BrandCategory
  sourceAdItemId: string | null
  /** The `ad-templates.ts` name, e.g. "Reveal". */
  template: string
  hook: string
  /**
   * The captions step: `undefined` when there was none, a number when it cost that much,
   * `null` when it ran but its cost is unknown.
   */
  captionCostUsd?: number | null
  /**
   * ENG-1959 — the generation that carries the vendor cost. A captioned file has no ledger row of its
   * own; its cost sits on the clean clip (`parent_video_id`). Defaults to `videoGenerationId`.
   */
  costVideoGenerationId?: string
  /** ENG-1959 — the `plan_ad` output (brief, shots, captions, spoken lines, both prompts). */
  plan?: Record<string, unknown> | null
}

export type AdTestVideoRow = {
  video_generation_id: string
  client_workspace_id: string
  brand_category: BrandCategory
  source_ad_item_id: string | null
  template: string
  hook: string
  ai_check: AdReview | null
  cost_usd: number | null
  plan: Record<string, unknown> | null
}

export type SavedTestVideo = { id: string; ai_check: unknown; cost_usd: number | string | null }

export type SaveTestVideoDeps = {
  findSaved: (videoGenerationId: string) => Promise<SavedTestVideo | null>
  /** The generation's vendor cost (`workspace_cost_ledger`); null when not recorded. */
  generationCostUsd: (videoGenerationId: string) => Promise<number | null>
  /** Runs the paid AI check (`reviewAdVideo`). */
  runCheck: () => Promise<AdReview>
  /** Inserts the row unless one exists for this video; returns the saved row's id. */
  insert: (row: AdTestVideoRow) => Promise<{ id: string; inserted: boolean }>
  /**
   * Fills in the check on a row that still has none. Returns false when no row changed
   * (another run stored a check first, or the row is gone).
   */
  updateCheck: (id: string, patch: Partial<Pick<AdTestVideoRow, 'ai_check' | 'cost_usd' | 'plan'>>) => Promise<boolean>
}

export type SaveTestVideoResult =
  | { outcome: 'already_saved'; id: string }
  | { outcome: 'saved' | 'check_added'; id: string; row: AdTestVideoRow }
  | { outcome: 'race_lost'; id: string; row: AdTestVideoRow }
  | { outcome: 'check_not_stored'; id: string }

export type GenerationCostRow = {
  cost_usd: number | string | null
  /** `reported` is the settled vendor figure. `rate_table` is the estimate it replaces. */
  basis?: string | null
  provider?: string | null
  created_at?: string | null
}

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000

/** Generation + AI check + captions (when there was a captions step). Any unknown part → null, never 0. */
export function totalCostUsd(parts: {
  generationUsd: number | null
  checkUsd: number | null
  captionUsd?: number | null
}): number | null {
  const known = [parts.generationUsd, parts.checkUsd, ...(parts.captionUsd === undefined ? [] : [parts.captionUsd])]
  if (known.some((part) => part == null || !Number.isFinite(part) || part < 0)) return null
  return round6((known as number[]).reduce((sum, part) => sum + part, 0))
}

/**
 * One generation is one vendor cost. A `reported` row replaces that provider's `rate_table`
 * estimate, so the two are never added. Two providers for the same id are a retry, not two bills.
 */
export function generationCostFromLedger(rows: GenerationCostRow[]): number | null {
  if (rows.length === 0) return null
  const groups = new Map<string, GenerationCostRow[]>()
  for (const row of rows) {
    const key = row.provider ?? ''
    const list = groups.get(key) ?? []
    list.push(row)
    groups.set(key, list)
  }
  const picked: GenerationCostRow[] = []
  for (const list of groups.values()) {
    const reported = list.filter((row) => row.basis === 'reported')
    const pool = reported.length > 0 ? reported : list
    const latest = [...pool].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]
    if (latest) picked.push(latest)
  }
  const latest = [...picked].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]
  if (!latest || latest.cost_usd == null || latest.cost_usd === '') return null
  const cost = Number(latest.cost_usd)
  return Number.isFinite(cost) && cost >= 0 ? cost : null
}

/** The `ad_test_videos` insert, as PR #2328 describes it. */
export function adTestVideoRow(input: SaveTestVideoInput, check: AdReview | null, costUsd: number | null): AdTestVideoRow {
  const template = input.template.trim()
  const hook = input.hook.trim()
  if (template.length < 1 || template.length > 100) throw new Error('The template must be 1 to 100 characters.')
  if (hook.length < 1 || hook.length > 500) throw new Error('The hook must be 1 to 500 characters.')
  return {
    video_generation_id: input.videoGenerationId,
    client_workspace_id: input.workspaceId,
    brand_category: input.brandCategory,
    source_ad_item_id: input.sourceAdItemId,
    template,
    hook,
    ai_check: check,
    cost_usd: costUsd,
    plan: input.plan ?? null,
  }
}

/** The generation whose ledger row holds the vendor cost: the parent (clean clip) when there is one. */
export function costGenerationId(generation: { id: string; parent_video_id?: string | null }): string {
  return generation.parent_video_id || generation.id
}

const PLAN_MAX_BYTES = 256 * 1024

/** `--plan <plan.json>`: one JSON object, at most 256 KB. */
export function parsePlanJson(text: string): Record<string, unknown> {
  if (Buffer.byteLength(text, 'utf8') > PLAN_MAX_BYTES) throw new Error('The plan file is over 256 KB.')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('The plan file is not valid JSON.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The plan file must hold one JSON object.')
  return value as Record<string, unknown>
}

export async function saveTestVideo(deps: SaveTestVideoDeps, input: SaveTestVideoInput): Promise<SaveTestVideoResult> {
  const saved = await deps.findSaved(input.videoGenerationId)
  // Saved with its check: nothing to do, and nothing paid.
  if (saved && saved.ai_check != null) return { outcome: 'already_saved', id: saved.id }

  // The check is the paid call. A cost-lookup failure must not throw that result away.
  const [costResult, checkResult] = await Promise.allSettled([
    deps.generationCostUsd(input.costVideoGenerationId ?? input.videoGenerationId),
    deps.runCheck(),
  ])
  if (checkResult.status === 'rejected') throw checkResult.reason
  const generationUsd = costResult.status === 'fulfilled' ? costResult.value : null
  const check = checkResult.value
  const cost = totalCostUsd({ generationUsd, checkUsd: check.costUsd, captionUsd: input.captionCostUsd })
  const row = adTestVideoRow(input, check, cost)

  if (saved) {
    const updated = await deps.updateCheck(saved.id, {
      ai_check: row.ai_check,
      cost_usd: row.cost_usd,
      ...(input.plan ? { plan: input.plan } : {}),
    })
    if (!updated) return { outcome: 'check_not_stored', id: saved.id }
    return { outcome: 'check_added', id: saved.id, row }
  }
  const result = await deps.insert(row)
  return { outcome: result.inserted ? 'saved' : 'race_lost', id: result.id, row }
}
