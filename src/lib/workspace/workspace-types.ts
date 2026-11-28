import { z } from 'zod'

export const WORKSPACE_KINDS = ['standard', 'mission_control_preview'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]

// ─── Agent Config (stored as JSONB on client_workspaces) ───

export const agentConfigSchema = z.object({
  // `autoApproveEnabled` / `autoApproveThreshold` were here and are DELETED (ENG-267). They fed
  // `determineReviewStatus`, which could write `review_status: 'approved'` with no human — the
  // value `blockedByApprovalGate` clears on across all six publish surfaces. A human always
  // approves, so there is nothing for a threshold to mean. Do not reintroduce them; the reasoning
  // in full lives in the docblock of `src/lib/agent/__tests__/auto-approve-removed.test.ts` — the
  // surviving guard over this very schema, and now the only place that record exists.
  //
  // Removing them from the schema is safe for stored blobs: this is a non-strict zod object, so a
  // workspace whose `agent_config` still carries the keys parses fine and the keys are dropped.
  // One live workspace of nine did, at the default 90; none had the switch on.
  //
  // `reviewThreshold` went with them. It had ZERO readers anywhere — it configured nothing — and
  // once auto-approve was gone its own UI copy ("content scoring below this value will be flagged
  // for human review") became a false promise sitting directly under "every piece waits for a
  // person". Removing the bypass is what made it contradict itself, so it goes in the same change
  // rather than being left as a control that lies.
  preferredFormats: z
    .array(z.enum(['carousel', 'video', 'text', 'audio', 'graphic']))
    .default([]),
  maxDailyTokenBudget: z.number().default(100000),
  enabledTools: z.array(z.string()).default([]),
  customInstructions: z.string().max(2000).optional(),
  // ENG-2444 phase 2c — "Allow game and film violence in carousel photos". Missing (every workspace saved before it)
  // is OFF: the photo desk refuses a found photo showing a weapon aimed or fired, blood, a fight or an explosion with
  // people. A news brand covering games or films may switch it on. The operator's own photos are never refused for it.
  carouselPhotoViolence: z.boolean().optional(),
})

export type AgentConfig = z.infer<typeof agentConfigSchema>

/**
 * ENG-2444 phase 2c — the brand allows game and film violence in carousel photos. Andre (27 Nov): allowed for every
 * workspace unless it says otherwise, so only an explicit `false` turns it off; missing, unreadable or malformed: yes.
 */
export function allowsCarouselPhotoViolence(agentConfig: unknown): boolean {
  if (!agentConfig || typeof agentConfig !== 'object') return true
  return (agentConfig as { carouselPhotoViolence?: unknown }).carouselPhotoViolence !== false
}

// ─── Onboarding lifecycle (O1) ───

/**
 * The client lifecycle states, mirroring the `onboarding_status` CHECK constraint.
 *
 * The one source for this union — the literal was hand-spelled at six sites (WorkspaceRow, both
 * actor resolvers, the roster, the Brand tab), which is five chances for a future third state to
 * be added in one place and silently missed in the others.
 */
export const ONBOARDING_STATUSES = ['onboarding', 'onboarded'] as const
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number]

/**
 * Is this workspace's full surface open? (U9a — the execution note's "both must move together".)
 *
 * The server and the UI disagreed on this, in opposite directions, and the disagreement was invisible
 * because both read the same column. The server failed CLOSED (`!== 'onboarded'` → locked), while the
 * three UI reads failed OPEN (`=== 'onboarding'` → locked, so any other value rendered as unlocked).
 * A gate rewritten on the server alone would have left the looser half silently preserving the old
 * behaviour — the change would look done and one half of it would not be.
 *
 * So both go through here, and this one fails CLOSED: anything that is not exactly `onboarded` is
 * locked. Measured safe before the flip — the column is NOT NULL with a CHECK constraint admitting
 * exactly the two values above, across all 33 live rows, so no third value exists to be re-classified.
 *
 * Takes a plain string rather than `OnboardingStatus` on purpose: the callers read it off untyped
 * row objects, and a cast at the call site would defeat the point.
 */
export function isWorkspaceUnlocked(status: string | null | undefined): boolean {
  return status === 'onboarded'
}

/**
 * Mission Control's "live client" rule — the grid, the health-check count, and the staff sidebar
 * all use this. Unlocked, not a personal scratch workspace, and not a Test client.
 *
 * Personal and test workspaces stay reachable from the Test / Onboarding folds; they are not live.
 */
export function isLiveClientWorkspace(row: {
  onboarding_status?: string | null
  is_personal?: boolean | null
  is_test?: boolean | null
}): boolean {
  return (
    row.is_personal !== true &&
    row.is_test !== true &&
    isWorkspaceUnlocked(row.onboarding_status)
  )
}

// ─── Workspace Row (matches DB schema) ───

export interface WorkspaceRow {
  id: string
  name: string
  slug: string
  lens_id: string | null
  brand_kit_id: string | null
  agent_config: AgentConfig
  created_by: string
  created_at: string
  updated_at: string
  archived_at: string | null
  // ─── New (Clients section, U2) ───
  am_user_id: string | null
  editorial_owner_name: string | null
  interview_date: string | null
  primary_beats: string[]
  next_refresh_due: string | null
  updated_by: string | null
  version: number
  // Draft writing samples for SampleStep — persisted so the AM does not
  // lose pasted content on page reload (2026-05-12).
  sample_inputs: string[]
  // ─── Onboarding lifecycle (O1, 2026-07-16 · gate moved U9a, 2026-08-05) ───
  // 'onboarding' = locked to the onboarding flow; 'onboarded' = full surface unlocked.
  // PROMOTING THE MASTER LENS TO DEFINITIVE is the CAS that flips this (R15) — it used to be
  // approving the editorial guideline, which no longer touches this column (R3). The write lives in
  // `markMasterDefinitive`, which both promotion routes pass through (KTD14).
  // Read it through `isWorkspaceUnlocked` rather than comparing literals — see that function.
  // Existing clients (incl. berita ks) are grandfathered 'onboarded' by the migration.
  onboarding_status: OnboardingStatus
  onboarded_at: string | null
  onboarded_by: string | null
  // Content language (ISO code, e.g. 'ms', 'en'); captured in the onboarding basics step and
  // injected into the agent prompt (O7). Grandfathered rows stay null (agent unchanged).
  content_language: string | null
  // ENG-404 — the MENU of languages this workspace's pieces may be written in (R1/R2). NULL for a
  // workspace whose language was never set: that is directive-free, NOT English. `content_language`
  // above keeps its meaning as the MAIN language and must be a member of this menu.
  content_languages: string[] | null
  // ENG-404 R16/KD9 — the client's website, owned by the Basics step. Read by the brand-kit colours
  // ingest and the company-fact research. Server-managed, like the two columns above it.
  website_url: string | null
  // ENG-436 — the staff-set "test client" switch. NOT server-managed, unlike the three columns
  // above: it carries no authority, so it is deliberately outside client_workspaces_block_client_writes.
  is_test: boolean
}

// ─── API Input Types ───

export interface CreateWorkspaceInput {
  name: string
  slug: string
  lens_id?: string
  brand_kit_id?: string
  agent_config?: Partial<AgentConfig>
}

export interface UpdateWorkspaceInput {
  name?: string
  slug?: string
  lens_id?: string | null
  brand_kit_id?: string | null
  agent_config?: Partial<AgentConfig>
}

// ─── Workspace with Relations (for detail views) ───

export interface WorkspaceWithRelations extends WorkspaceRow {
  lenses?: { id: string; name: string; description: string | null } | null
  brand_kits?: { id: string; name: string } | null
}

// ─── Workspace Content Stats (materialized stats table) ───

export interface WorkspaceContentStats {
  workspace_id: string
  draft_count: number
  pending_review_count: number
  approved_count: number
  published_count: number
  updated_at: string
}

// ─── Review Status ───

export const REVIEW_STATUSES = [
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'published',
] as const

export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

// ─── Slug Validation ───

export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 60)
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug)
}
