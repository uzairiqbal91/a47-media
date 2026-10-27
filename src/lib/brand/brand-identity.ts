/**
 * The unified client Brand Identity — ONE read layer both the agent's system prompt and the
 * generation paths consume, so "what the agent thinks the brand is" and "what the renderer thinks the
 * brand is" come from the same place instead of scattered, inconsistently-keyed queries.
 *
 * Consolidates (read once, in parallel): the House Lens, the brand kit (colours/guidelines/visual
 * identity), the current APPROVED editorial guideline, the masthead name/credit, and — only when
 * `withImageBranding` is requested — the client's image branding (palette directive + signed,
 * quality-ranked reference photos). Image generation asks for it; the agent prompt does not, so its
 * hot path never signs reference URLs it would discard.
 *
 * Each field is read from the SAME source the pre-consolidation callers used, so the agent prompt it
 * feeds is byte-for-byte identical. #343: voice now lives here too — BOTH families (the DashScope TTS
 * clone for automation audio, and the ElevenLabs narration slug for agent video/avatars), resolved
 * from the WORKSPACE kit, so "what the client sounds like" comes from one workspace-keyed read instead
 * of the old `publisher_id` (triggerer) key.
 *
 * Never throws. Default callers retain the historical null-defaulted fallback; strict canonical
 * callers receive explicit failed-read outcomes so the agent prompt can retry instead of silently
 * generating without its workspace context.
 */

import { safeLogoPlacement, type LogoPlacement } from '@/lib/brand/logo-placement'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  assembleLensForDisplay,
  assembleLensText,
  LensBudgetExceededError,
} from '@/lib/lens/lens-assembly'
import { buildLensVoiceBrief } from '@/lib/lens/lens-brief'
import {
  findWorkspaceMasterLensId,
  resolveApprovedLensVersion,
  type ApprovedLensVersion,
} from '@/lib/lens/approved-lens'
import { renderGuidelineGenerationMarkdown } from '@/lib/clients/editorial-guideline-generation-view'
import { reportBrandVoiceFailure } from '@/lib/ops/report-brand-voice-failure'
import { reportGuidelineNeverApproved } from '@/lib/ops/report-guideline-never-approved'
import { firstOrSelf, type LensWithVersions, type BrandKitRow } from '@/lib/supabase/utils'
import { loadClientImageBranding } from '@/lib/content/client-image-branding'
import type { OwnStorageReference } from '@/lib/workspace/workspace-references'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import { voiceCloneConfigFromStoredRow, type VoiceConfig } from '@/lib/ai/tts-provider'
import type { QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import { ILMU_TTS_MODEL, isValidVoiceForModel } from '@/lib/ai/ai-voice-models'
import { resolveVideoConfig, defaultVideoConfig, type VideoConfig } from './video-config'
import {
  parseBrandColorOverrides,
  type BrandColorOverrides,
} from './brand-color-overrides'

/**
 * The client's voice, both provider families in one resolved shape (#343 KTD2):
 *   - `tts`: the DashScope clone (automation audio / podcast), resolved from the workspace kit's
 *     `cloned_voice_id` → a READY `cloned_voices` row. `null` → stock default.
 *   - `narrationSlug`: the ElevenLabs narration voice SLUG (agent video / avatars). Mirrors
 *     `video.voiceSlug` — the raw `elevenlabs_voice_id` stays server-only (voice-id security).
 * Both are keyed on the WORKSPACE, never the triggerer.
 */
export interface BrandVoice {
  tts: VoiceConfig | null
  narrationSlug: string | null
}

export interface EditorialGuidelineSnapshot {
  versionId: string
  markdown: string
  /**
   * ENG-404 U11 — the version's structured payload, carried so the CONFIRMED COMPANY FACTS can be
   * resolved from the SAME version whose markdown this is.
   *
   * Read here rather than fetched again by each consumer. A second read is a second version: the
   * chat prompt and the writer would be able to serve a guideline and a fact sheet from different
   * versions of the same document, which is precisely the drift the writer-inputs panel exists to
   * expose. `null` for a row whose payload could not be read — never an empty object, which would
   * be indistinguishable from a guideline with no facts.
   */
  payload: unknown | null
}

export type MasterLensLoadResult =
  | { outcome: 'resolved' | 'none' }
  | { outcome: 'error' }

/**
 * ENG-404 U9 — `resolved`, not `approved`.
 *
 * This member used to be called `approved`, and after KD7 that name would be a lie: the writer now
 * reads the latest SAVED version, so a resolved guideline may never have been signed off by anyone.
 * The approval fact lives in `state` (`'approved'` vs `'never_approved'`), which is where a caller
 * that genuinely cares about sign-off must look. A predicate reading `outcome === 'approved'` to
 * mean "a human approved this" would have been quietly wrong from the day liveness shipped — the
 * exact class of bug this codebase keeps paying for.
 */
export type EditorialGuidelineLoadResult =
  | { outcome: 'resolved'; guideline: EditorialGuidelineSnapshot }
  | { outcome: 'none'; guideline: null }
  | { outcome: 'error'; guideline: null }

/**
 * ENG-316 (R1) — the three states the loader's `none` answer used to collapse, plus the two it
 * cannot answer. Only `never_approved` is alertable.
 *
 *  - `approved`            — a current approved version resolved to real markdown.
 *  - `never_seeded`        — nothing was ever drafted here: no guideline parent at all, or a parent
 *                            whose current draft carries no written content. An ORDINARY state.
 *  - `never_approved`      — ALERTABLE. A current, unarchived draft with real content and no
 *                            current approved version. Covers re-drafted-after-approval too: an old
 *                            approved version may exist, but what the client wrote last is not live.
 *  - `approved_empty_view` — an approved current version whose generation view renders blank. A
 *                            DELIBERATE assertion of no rules (U16 · ENG-258), never a fault.
 *  - `unknown`             — we could not find out: the guideline read failed, or the extra
 *                            classification query failed. Consumers must go ABSENT here rather than
 *                            assert health — an observability query that fell over is not evidence
 *                            that a client's guideline is fine.
 */
export type EditorialGuidelineApprovalState =
  | 'approved'
  | 'never_seeded'
  | 'never_approved'
  | 'approved_empty_view'
  | 'unknown'

/** A superset of {@link EditorialGuidelineLoadResult}: the three-way state PLUS the approved
 *  guideline when there is one, so a UI surface makes ONE read for both its banner and whatever it
 *  already did with the approved markdown. */
export interface EditorialGuidelineApprovalClassification {
  state: EditorialGuidelineApprovalState
  /** Non-null only when `state === 'approved'`. */
  guideline: EditorialGuidelineSnapshot | null
}

export interface BrandIdentity {
  workspaceId: string
  /** client_workspaces.name — the masthead, used as the credit line on generated graphics. */
  name: string
  lensName: string | null
  /** Canonical Master Lens lookup outcome when strict generation/prompt resolution was requested. */
  masterLensResult: MasterLensLoadResult
  /** Raw House Lens json (image prompts read tone_style / brand_voice / etc. off this). */
  lensPayload: Record<string, unknown> | null
  /** Rendered House Lens markdown (the agent system prompt). MODEL-FACING: carries the U6a
   *  Voice Fidelity Sample containment. Never render this to a person — use
   *  {@link BrandIdentity.lensMarkdownForDisplay}. */
  lensMarkdown: string | null
  /** The same lens as the client authored it — no containment wrapper, no model-directed
   *  instruction. This is what the workspace Brand tab renders. */
  lensMarkdownForDisplay: string | null
  /** A BOUNDED brand-voice brief for small prompt slots (the video storyboard's `<BRAND_VOICE>`
   *  block) — assembly-derived via `buildLensVoiceBrief`, bounded by the derived
   *  `LENS_BRIEF_MAX_CHARS`, never a flat slice (U13 · ENG-257). Null when the workspace has no
   *  voice source at all; callers omit their block on null. */
  lensVoiceBrief: string | null
  /** True when a brand_kit ROW is linked (even if its fields are empty) — the agent prompt renders a
   *  "Brand Kit" section on row presence, not on field content. */
  hasBrandKit: boolean
  visualIdentity: VisualIdentity | null
  colors: Record<string, string> | null
  /** Explicit workspace operator corrections; detected visual evidence remains in visualIdentity. */
  colorOverrides?: BrandColorOverrides | null
  /** ENG-803 — the brand's logo position and size; null = follow the style reference. */
  logoPlacement?: LogoPlacement | null
  guidelines: string | null
  /** The CURRENT + APPROVED editorial guideline markdown, or null. */
  editorialGuideline: string | null
  /** Distinguishes an ordinary no-guideline state from a failed read and carries approved-version
   *  provenance for generation snapshots. */
  editorialGuidelineResult: EditorialGuidelineLoadResult
  /** Seedream prompt fragment (palette + photography style + mood). Populated only when
   *  `withImageBranding` is requested — image gen needs it, the agent prompt does not. */
  paletteDirective: string
  /** Quality-ranked signed reference-image URLs (uploads preferred). Populated only when
   *  `withImageBranding` is requested (signing is wasted work for the agent prompt). */
  referenceImageUrls: string[]
  /** Provenance of `referenceImageUrls` (R10 metadata): 'uploaded' | 'scraped' | 'none'. */
  referenceTier: 'uploaded' | 'scraped' | 'none'
  /**
   * How many LEADING entries of `referenceImageUrls` are the operator's chat attachments.
   *
   * REQUIRED, not optional, and that is the point. `ClientImageBranding` always carried this and
   * `BrandIdentity` silently dropped it, so a caller reading `brand.adHocCount` got `undefined`
   * forever — and because the reader typed its parameter as optional, TypeScript accepted it and
   * the carousel's whole reference-led path was dead while its tests passed. Declared here so the
   * compiler, not a smoke test, catches the next caller that forgets it.
   */
  adHocReferenceCount: number
  /** Brand palette hexes (the graphic text-layer accent). */
  palette: string[]
  /** Per-workspace video defaults (presenter · voice · style · aspect · model). ALWAYS present:
   *  unset fields resolve to native tooling defaults via {@link resolveVideoConfig}, never null. */
  video: VideoConfig
  /** The client's voice, both families, resolved from the WORKSPACE kit (#343). ALWAYS present;
   *  `{ tts: null, narrationSlug: null }` when nothing is configured. */
  voice: BrandVoice
  /**
   * ENG-404 U6 (KTD5) — WHICH versioned rows this identity was assembled from.
   *
   * References only, never copies. The resolution already happens above; without this the writer-
   * inputs manifest would have to re-derive it, and a second derivation of "which lens version fed
   * this piece" is exactly the drift the panel exists to expose. ALWAYS present; its fields are
   * null when the corresponding source is absent.
   */
  provenance: BrandIdentityProvenance
}

/** ENG-404 U6 — the versioned identities behind a {@link BrandIdentity}. */
export interface BrandIdentityProvenance {
  lensVersionId: string | null
  lensVersionNumber: number | null
  /** The lens version row's creation time — what the panel shows as "saved at". */
  lensVersionSavedAt: string | null
  /** The guideline version the prompt used. Its row mutates in place, so the panel pairs this with
   *  a content hash rather than treating the id as a content anchor. */
  guidelineVersionId: string | null
}

function emptyIdentity(workspaceId: string): BrandIdentity {
  return {
    workspaceId,
    name: '',
    lensName: null,
    masterLensResult: { outcome: 'none' },
    lensPayload: null,
    lensMarkdown: null,
    lensMarkdownForDisplay: null,
    lensVoiceBrief: null,
    hasBrandKit: false,
    visualIdentity: null,
    colors: null,
    colorOverrides: null,
    logoPlacement: null,
    guidelines: null,
    editorialGuideline: null,
    editorialGuidelineResult: { outcome: 'none', guideline: null },
    provenance: { lensVersionId: null, lensVersionNumber: null, lensVersionSavedAt: null, guidelineVersionId: null },
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    adHocReferenceCount: 0,
    palette: [],
    video: defaultVideoConfig(),
    voice: { tts: null, narrationSlug: null },
  }
}

/**
 * Resolve a READY DashScope `cloned_voices` row into a TTS {@link VoiceConfig}, or null. Never throws
 * — a voice-read error yields null (stock), never a thrown identity. The raw dashscope id stays
 * server-side (this returns it only inside a VoiceConfig consumed by the TTS provider).
 */
export async function resolveClonedVoiceConfig(
  clonedVoiceId: string,
  client: SupabaseClient,
): Promise<VoiceConfig | null> {
  try {
    const { data: voice } = await client
      .from('cloned_voices')
      .select('dashscope_voice_id, dashscope_model, provider_adapter, status')
      .eq('id', clonedVoiceId)
      .eq('status', 'ready')
      .maybeSingle()
    return voiceCloneConfigFromStoredRow(voice)
  } catch {
    return null
  }
}

/**
 * THE workspace's brand voice — the one voice every narrated output uses.
 *
 * ─── Why this exists ───
 *
 * Until ENG-481 PR 2 a workspace had two unrelated voice settings on two unrelated code paths:
 * `brand_kits.cloned_voice_id` (a DashScope clone) reached AUDIO pieces only, and
 * `video_config.voiceSlug` (an ElevenLabs stock voice) reached VIDEO narration only. They were
 * disjoint — neither path ever consulted the other — so a client could hear one voice in a
 * podcast and a different one in a video, with nothing on any screen explaining why.
 *
 * Andre's decision: one brand voice, and whatever is chosen narrates everything. The two columns
 * survive as STORAGE for the two provider shapes; this resolver is the single answer, and the
 * brand-kit write keeps them mutually exclusive so there is only ever one to give.
 *
 * ─── The clone wins a state the UI cannot produce ───
 *
 * Picking a stock voice clears the clone link and vice versa, so at most one is set. If a row
 * somehow carries both — a hand-edited kit, a partial write — the clone is served, because it is
 * the client's own voice and the more specific claim. That is a defensive tiebreak, not a
 * precedence rule anyone should design against.
 *
 * ─── What null means ───
 *
 * "This workspace has not chosen a brand voice", NOT "be silent". Each caller keeps the fallback
 * it already documented: video drops to the default `video_voices` row, audio to its stock voice.
 * A read failure also yields null, so a bad minute at the database costs the house voice rather
 * than the piece.
 *
 * ─── ILMU (ENG-1642, Andre 24 Oct: audio pieces only) ───
 *
 * An ILMU narrator is returned only to a caller that asks for it (`allowIlmu`: the audio pipeline).
 * Every other caller gets null for it — the house voice — so a video never narrates through a
 * provider it does not use.
 */
export async function resolveWorkspaceBrandVoice(
  workspaceId: string,
  client: SupabaseClient,
  options: { allowIlmu?: boolean } = {},
): Promise<VoiceConfig | null> {
  try {
    const { data: ws } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .maybeSingle()
    const kitId = (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id
    if (!kitId) return null

    // One read for both shapes: two reads could serve a clone and a slug from different moments.
    const { data: kit } = await client
      .from('brand_kits')
      .select('cloned_voice_id, video_config')
      .eq('id', kitId)
      .maybeSingle()
    const row = kit as { cloned_voice_id?: string | null; video_config?: unknown } | null
    if (!row) return null

    if (row.cloned_voice_id) {
      const clone = await resolveClonedVoiceConfig(row.cloned_voice_id, client)
      // A clone that is not READY yet is not a voice. Fall through rather than fail the piece.
      if (clone) return clone
    }

    const { voiceSlug, voiceSource } = resolveVideoConfig(row.video_config)
    if (!voiceSlug) return null
    return voiceSource === 'voice_samples'
      ? await resolveStudioCatalogueVoice(voiceSlug, client, options.allowIlmu === true)
      : null
  } catch {
    return null
  }
}

/**
 * The studio catalogue (`voice_samples`) — what Brand Setup offers, because every row has a
 * playable preview.
 *
 * The provider decides the shape. DashScope rows carry the voice NAME ("Cherry", "Aiden"), which
 * is the `QwenTTSVoice` id the renderer looks its model up by, so `{type:'stock'}` is complete
 * without carrying `voice_samples.model` — and must be, since the code's own table is the
 * authority on which qwen model a voice needs.
 *
 * ILMU rows (ENG-1642) are `{type:'ilmu'}`, returned only when `allowIlmu` (audio pieces); a voice
 * id the ILMU model does not offer is null.
 */
/**
 * The `voice_samples` providers a brand voice may use — the closed set
 * {@link resolveStudioCatalogueVoice} can turn into a `VoiceConfig`.
 *
 * Exported so the WRITE gate admits exactly what this resolver can serve. If the gate merely
 * excluded the providers it knew were bad, any provider added to the catalogue later would store
 * happily, show as "in use", and resolve to null — every piece falling back to the house narrator
 * with nothing reporting it.
 */
export const RESOLVABLE_VOICE_PROVIDERS = ['dashscope', 'ilmu'] as const

async function resolveStudioCatalogueVoice(
  slug: string,
  client: SupabaseClient,
  allowIlmu: boolean,
): Promise<VoiceConfig | null> {
  const { data } = await client
    .from('voice_samples')
    .select('voice_id, provider')
    .eq('slug', slug)
    .maybeSingle()
  const row = data as { voice_id?: string | null; provider?: string | null } | null
  const voiceId = row?.voice_id
  if (!voiceId) return null
  if (row?.provider === 'dashscope') return { type: 'stock', voiceId: voiceId as QwenTTSVoice }
  if (row?.provider === 'ilmu') return allowIlmu && isValidVoiceForModel(ILMU_TTS_MODEL, voiceId) ? { type: 'ilmu', voiceId } : null
  // Anything else is a provider this function has not learned to shape. Null, not a guess: the
  // write gate admits only RESOLVABLE_VOICE_PROVIDERS, so reaching here means the catalogue grew
  // and both halves need widening together.
  return null
}

/**
 * The lens version the agent prompt must read — deterministic, and the SAME version every other
 * reader resolves (#349b / R1, then U3 / R26).
 *
 * This used to filter `is_current = true` and prefer a definitive row *among the results*. That is
 * correct right up until a re-generate, after which the promoted version is no longer current, drops
 * out of the result set, and the agent's brand document silently becomes the newest UNAPPROVED
 * draft — while `orchestrator.prepareRun`, reading the same data through a stricter filter, refused
 * to load at all. `resolveApprovedLensVersion` is now the one definition both use; see its module
 * header for why the currency filter has to come off and why the fallback is keyed on the lens's
 * TYPE rather than on whether it happens to hold a promoted version today.
 *
 * `lens_versions` is NOT soft-deleted (no `archived_at`) — filtering on it 400s. Never throws.
 */
async function loadCurrentLensVersion(
  lensId: string,
  client: SupabaseClient,
): Promise<{
  outcome: 'resolved' | 'none' | 'error'
  version: ApprovedLensVersion | null
}> {
  // Returns `ApprovedLensVersion`, NOT `LensVersionRow`. The two differ in exactly the field that
  // matters here: `LensVersionRow` does not declare `lens_type`, and `assembleLens` THROWS on a row
  // whose `lens_type` key is absent (the full-document key is `<lens_type>_lens_md`). Casting down
  // to it compiled only because the cast erased the one guarantee the caller depends on, leaving
  // the code correct by accident of what the resolver happens to SELECT today.
  const resolved = await resolveApprovedLensVersion(client, lensId)

  // A read FAILURE does not throw — the resolver is never-throwing by contract — so it would not
  // reach `loadBrandIdentity`'s catch, and the workspace would lose its voice with nothing but a
  // debug line to say so. Alert here instead. `awaiting_promotion` and `none` are deliberately
  // NOT alerted: those are ordinary states, not failures.
  if (resolved.outcome === 'error') {
    await reportBrandVoiceFailure(client, {
      dedupeKey: lensId,
      message: 'Lens version lookup failed; the agent brand document has NO voice',
      context: { lensId, surface: 'loadCurrentLensVersion' },
    }).catch(() => {})
    return { outcome: 'error', version: null }
  }

  return resolved.version
    ? { outcome: 'resolved', version: resolved.version }
    : { outcome: 'none', version: null }
}

/** Internal read result: the historical outcome plus ENG-316's three-way state. The state is
 *  stripped by {@link loadApprovedEditorialGuideline} so its contract is unchanged, and kept whole
 *  by {@link classifyEditorialGuidelineApproval}. */
interface EditorialGuidelineApprovalRead {
  outcome: EditorialGuidelineLoadResult['outcome']
  guideline: EditorialGuidelineSnapshot | null
  state: EditorialGuidelineApprovalState
}

/**
 * Did a person actually write anything into this field value?
 *
 * The predicate is deliberately explicit rather than a truthiness check, because the thing it has
 * to reject is NOT null: `json_payload` is `NOT NULL` and a seeded-but-unanswered guideline is a
 * full structural skeleton of sections and fields whose values are all empty. Truthiness on the
 * payload object would call that skeleton "content" and alert on a client who has drafted nothing.
 *
 * `0` and `false` count — they are answers someone gave to a countable limit or a yes/no rule.
 */
function hasWrittenValue(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.some(hasWrittenValue)
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some(hasWrittenValue)
  return true
}

/** Real drafted content = at least one section field in `json_payload` carries a written value.
 *  See {@link hasWrittenValue} for why the empty skeleton must not count. */
function payloadHasDraftedContent(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return false
  return Object.values(sections as Record<string, unknown>).some((section) => {
    const fields = (section as { fields?: unknown } | null)?.fields
    if (!fields || typeof fields !== 'object') return false
    return Object.values(fields as Record<string, unknown>).some((field) =>
      hasWrittenValue((field as { value?: unknown } | null)?.value),
    )
  })
}

/**
 * KTD3 — the one extra query, run only from the never-approved exit, on a guideline parent that
 * has NO current approved version.
 *
 * It answers exactly one question: is there a current, unarchived draft with real content? Yes is
 * the alertable state (including re-drafted-after-approval — an older approved version may exist,
 * but what the client wrote last is not what the agent reads). No means nothing was ever really
 * drafted here, which is the ordinary never-seeded state.
 *
 * DETECTION CAN NEVER HURT. A failure here reports through the EXISTING read-failure kind with a
 * distinct `step` marker (so an operator can tell this query apart from the two real ones) and
 * answers `unknown` — it never raises the new kind, and its caller never turns it into `error`.
 */
async function classifyUnapprovedGuideline(
  workspaceId: string,
  client: SupabaseClient,
  guidelineId: string,
): Promise<{ state: 'never_approved' | 'never_seeded' | 'unknown'; versionId: string | null }> {
  const draft = await client
    .from('editorial_guideline_versions')
    .select('id, json_payload')
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)
    .is('archived_at', null)
    .maybeSingle()
  if (draft.error) {
    console.error('[brand-identity] guideline approval classification failed', {
      workspaceId,
      error: draft.error,
    })
    await reportBrandVoiceFailure(client, {
      dedupeKey: `${workspaceId}:editorial-guideline`,
      message: 'Editorial guideline approval-state classification failed; approval visibility is blind for this workspace',
      context: {
        workspaceId,
        surface: 'loadApprovedEditorialGuideline',
        step: 'approval-classification',
        guidelineId,
        error: draft.error.message,
      },
    }).catch(() => {})
    return { state: 'unknown', versionId: null }
  }
  const row = draft.data as { id?: string; json_payload?: unknown } | null
  if (!row || !payloadHasDraftedContent(row.json_payload)) {
    return { state: 'never_seeded', versionId: null }
  }
  return { state: 'never_approved', versionId: row.id ?? null }
}

/**
 * The CURRENT + APPROVED editorial guideline markdown, replicating the exact query
 * `buildAgentSystemPrompt` used inline (NOT `getCurrentApprovedVersion`, which relaxes the version's
 * `archived_at` filter and adds a most-recent-approved fallback — that would change the prompt).
 *
 * U16 (ENG-258 · R46/KTD19): prefers the approval-time GENERATION VIEW
 * (`rendered_generation_markdown` — the asserted business rules) over the full
 * `rendered_markdown`, whose §6 voice/style entries contradicted the lens constraints block inside
 * one system prompt. Three cases, deliberately distinct:
 *   - column NON-NULL and non-blank → serve the view (every approval after the U16 deploy);
 *   - column NULL → fall back to `rendered_markdown` (a PRE-EXISTING approval — the compatibility
 *     path, not a quality judgement; the next re-approval writes the view);
 *   - column NON-NULL but blank → NULL, never the full document. A post-U16 approval whose view
 *     fields are all empty asserts no business rules; falling back would put the full render
 *     (§6 included) straight back into the prompt on exactly those workspaces — the fail-open this
 *     unit exists to close.
 */
async function readApprovedEditorialGuideline(
  workspaceId: string,
  client: SupabaseClient,
  opts: { alertNeverApproved: boolean },
): Promise<EditorialGuidelineApprovalRead> {
  const eg = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()
  // A read FAILURE is not "no guideline" (U16 review finding 2). Both queries here previously
  // swallowed their error objects, so an outage on an approved workspace served a guideline-less
  // brand document with nothing anywhere to say so — the same quiet fail-open the lens loader
  // already alerts on. Mirror it: log + ONE deduplicated ops_alerts row (distinct dedupe key so a
  // guideline outage cannot suppress a later whole-identity alert for the same workspace), then
  // return null — the contract stays never-throwing, but the outage now leaves a loud trace.
  if (eg.error) {
    console.error('[brand-identity] editorial_guidelines read failed', { workspaceId, error: eg.error })
    await reportBrandVoiceFailure(client, {
      dedupeKey: `${workspaceId}:editorial-guideline`,
      message: 'Editorial guideline lookup failed; the agent brand document has NO guideline',
      context: { workspaceId, surface: 'loadApprovedEditorialGuideline', step: 'guideline', error: eg.error.message },
    }).catch(() => {})
    return { outcome: 'error', guideline: null, state: 'unknown' }
  }
  const id = (eg.data as { id?: string } | null)?.id
  // No guideline PARENT — nothing was ever drafted for this client. An ordinary state (R4): no
  // banner, no alert, and no extra query (KTD3: never-seeded workspaces pay nothing new either).
  if (!id) return { outcome: 'none', guideline: null, state: 'never_seeded' }

  // ONE unbroken select literal — supabase-js parses select strings at the TYPE level.
  // NOTE: `rendered_generation_markdown` ships in
  // `supabase/migrations/20260807_guideline_rendered_generation_markdown.sql` — hand-run on prod
  // BEFORE this deploys, or this select 400s and every brand document loses its guideline.
  // ENG-404 U9 (R13, R14; KD7, KTD7) — the CURRENT SAVED version, approved or not.
  //
  // The `.eq('is_approved', true)` that used to sit here is the line that made an operator's edit
  // reach no model until somebody re-approved it. Approval is now a recorded milestone, not a
  // precondition for being read; the publish-time compliance gate is the backstop it was standing
  // in for. Every current version's rendered columns were recomputed from `json_payload` before
  // this shipped, so what is served here is the payload as it stands, not an approval-time snapshot.
  const v = await client
    .from('editorial_guideline_versions')
    // `json_payload` joins the ONE select literal (ENG-404 U11) — the confirmed company facts are
    // resolved from it, and resolving them from a second read would let the facts and the markdown
    // come from different versions of the same guideline.
    .select('id, rendered_markdown, rendered_generation_markdown, is_approved, json_payload')
    .eq('editorial_guideline_id', id)
    .eq('is_current', true)
    .is('archived_at', null)
    .maybeSingle()
  if (v.error) {
    // The failure mode the migration header warns about lands EXACTLY here (a select naming a
    // column prod doesn't have yet 400s) — this alert is what makes that misdeploy visible.
    console.error('[brand-identity] editorial_guideline_versions read failed', { workspaceId, error: v.error })
    await reportBrandVoiceFailure(client, {
      dedupeKey: `${workspaceId}:editorial-guideline`,
      message: 'Editorial guideline version read failed; the agent brand document has NO guideline',
      context: { workspaceId, surface: 'loadApprovedEditorialGuideline', step: 'version', error: v.error.message },
    }).catch(() => {})
    return { outcome: 'error', guideline: null, state: 'unknown' }
  }
  const row = v.data as
    | {
        id?: string
        rendered_markdown?: string | null
        rendered_generation_markdown?: string | null
        is_approved?: boolean | null
        json_payload?: unknown
      }
    | null
  if (!row) {
    // No CURRENT version at all — nothing was ever drafted, or every version is archived. After
    // ENG-404 U9 this is the only way to reach here: an unapproved current version now RESOLVES
    // (see below), where before it fell through to this branch.
    //
    // The extra query runs ONLY here, after the two existing lookups have already answered "no
    // version": a healthy workspace pays nothing new on any of its several reads per run. And it
    // can never hurt — its own failure leaves `outcome` at `none` (never `error`, which would
    // escalate an observability query into a run-blocking outcome), raises no alert, and reports
    // `unknown` so every banner goes ABSENT instead of asserting health.
    const classified = await classifyUnapprovedGuideline(workspaceId, client, id)
    return { outcome: 'none', guideline: null, state: classified.state }
  }
  const generation = row.rendered_generation_markdown
  // A post-U16 approval whose view is blank asserts no rules; it must never fall back to the full
  // render. NULL is the compatibility path for approvals created before the generation view — and
  // it now COMPUTES the generation view from `json_payload` rather than serving
  // `rendered_markdown`.
  //
  // ─── Why the raw-column fallback had to go (ENG-404 R18) ───
  //
  // `rendered_markdown` is the HUMAN review document. It renders every company fact, confirmed or
  // not, with nothing but a ` [NEEDS CONFIRMATION]` suffix to mark the difference — correct for a
  // person reading the document, catastrophic in a writer's prompt, where a suffix is not a filter.
  // R18's whole point is that an unvalidated claim about a real client cannot reach the writer, and
  // resting that on "no current row has a NULL generation render" made it an untested coupling: one
  // row restored from a backup, one missed by the census, one future write path that sets only
  // `rendered_markdown`, and unconfirmed claims are in the prompt. Recomputing the view instead
  // makes the exclusion structural — §20 is not in `GENERATION_VIEW_FIELD_KEYS`, so it cannot
  // appear. It also drops the §6 voice/style entries the same fallback used to smuggle in, which
  // the paragraph above already calls a contradiction of the lens constraints block.
  let markdown: string | undefined
  if (generation != null) {
    markdown = generation.trim()
  } else {
    try {
      markdown = renderGuidelineGenerationMarkdown(
        (row.json_payload ?? {}) as Parameters<typeof renderGuidelineGenerationMarkdown>[0],
      ).trim()
    } catch (err) {
      // Falling back to `rendered_markdown` on a throw would reopen the hole this closes. No
      // guideline is the safe answer; the alert makes it visible rather than quiet.
      console.error('[brand-identity] generation view could not be computed for a legacy row', {
        workspaceId,
        versionId: row.id,
        error: err instanceof Error ? err.message : String(err),
      })
      return { outcome: 'error', guideline: null, state: 'unknown' }
    }
  }
  if (!markdown) {
    // Nothing renders. WHY that is depends on approval, and the two answers are not the same fact:
    //
    //   - APPROVED and blank — a deliberate assertion of no rules (U16). Silent everywhere (R4).
    //   - UNAPPROVED and blank — an untouched skeleton, or a draft nobody has written yet. Calling
    //     that `approved_empty_view` would report a deliberate editorial choice where there was
    //     none, so the classifier answers instead (it distinguishes never_seeded from a real draft).
    //
    // Either way there is no content steering anything, so neither raises the never-approved
    // signal: that signal is about rules governing output, and blank rules govern nothing.
    if (row.is_approved === true) {
      return { outcome: 'none', guideline: null, state: 'approved_empty_view' }
    }
    const classified = await classifyUnapprovedGuideline(workspaceId, client, id)
    return { outcome: 'none', guideline: null, state: classified.state }
  }
  if (!row.id) {
    console.error('[brand-identity] current editorial guideline version is missing its id', { workspaceId })
    return { outcome: 'error', guideline: null, state: 'unknown' }
  }

  // ─── ENG-404 U9 — the alert changes MEANING, and keeping it unchanged would have been worse ───
  //
  // ENG-316 raised this when a drafted, unapproved guideline meant the agent ran with NO guideline
  // at all — `south asian desk` sat for eight days with 21,053 characters of its own policy one
  // click from live and nothing said so.
  //
  // After KD7 that is no longer what the state means: the guideline IS live and IS steering
  // content. What is missing is the SIGN-OFF, not the guideline. So the signal stays — a client's
  // rules governing its output with nobody having approved them is worth a staff member knowing —
  // but it now fires on the RESOLVED row rather than on the absence of one. Left where it was, it
  // would have gone silent on the day liveness shipped, which is the quietest kind of regression:
  // an alert that stops firing looks exactly like a problem that stopped happening.
  //
  // ─── ENG-421 U4 / KTD9 narrows it again, and this narrowing is not optional ───
  //
  // Under U3 every Master Lens save inserts a fresh, unapproved guideline version. So `!isApproved`
  // became the STEADY STATE for every actively-maintained client: the alert would fire on every
  // generation, for every workspace whose operator edits their voice, forever. An alert that fires
  // for everyone is an alert nobody reads, and it would have buried the one client it exists for.
  //
  // What is genuinely worth waking someone for is unchanged: a client whose rules NO HUMAN HAS
  // EVER reviewed. A client who reviewed last month and has since regenerated has a person in the
  // loop; that state is the Rules chapter's re-confirm notice (R15), which is on the screen of the
  // person who can act on it, not an ops row.
  const isApproved = row.is_approved === true
  if (!isApproved && opts.alertNeverApproved && !(await hasEverBeenApproved(client, id))) {
    await reportGuidelineNeverApproved(client, {
      workspaceId,
      context: {
        surface: 'loadApprovedEditorialGuideline',
        guidelineId: id,
        draftVersionId: row.id,
      },
    }).catch(() => {})
  }

  return {
    outcome: 'resolved',
    guideline: { versionId: row.id, markdown, payload: row.json_payload ?? null },
    state: isApproved ? 'approved' : 'never_approved',
  }
}

/**
 * Has ANY version of this guideline ever been approved?
 *
 * Deliberately a question about the version LOG, not about the current row. The current row is
 * unapproved after every regeneration; the log is what says whether a human has ever been in the
 * loop at all. Fails CLOSED — a read we could not complete answers "yes, someone has", so a
 * transient database error cannot manufacture a "nobody has ever reviewed this client" alarm.
 */
async function hasEverBeenApproved(client: SupabaseClient, guidelineId: string): Promise<boolean> {
  // Its own try/catch, and that is not belt-and-braces. This lookup exists ONLY to decide whether
  // to raise an ops alert; the caller is in the middle of resolving the guideline a writer is about
  // to be handed. Letting a throw here reach the caller's outer catch would turn "we could not
  // decide whether to page someone" into "this client has no editorial guideline" — a decoration
  // taking down the thing it decorates.
  try {
    const { data, error } = await client
      .from('editorial_guideline_versions')
      .select('id')
      .eq('editorial_guideline_id', guidelineId)
      .eq('is_approved', true)
      .limit(1)
      .maybeSingle()

    if (error) {
      console.error('[brand-identity] ever-approved lookup failed', {
        guidelineId,
        error: error.message,
      })
      return true
    }
    return data != null
  } catch (err) {
    console.error('[brand-identity] ever-approved lookup threw', {
      guidelineId,
      error: err instanceof Error ? err.message : String(err),
    })
    return true
  }
}

async function runEditorialGuidelineApprovalRead(
  workspaceId: string,
  client: SupabaseClient,
  opts: { alertNeverApproved: boolean },
): Promise<EditorialGuidelineApprovalRead> {
  try {
    return await readApprovedEditorialGuideline(workspaceId, client, opts)
  } catch (error) {
    console.error('[brand-identity] editorial guideline read threw', { workspaceId, error })
    await reportBrandVoiceFailure(client, {
      dedupeKey: `${workspaceId}:editorial-guideline`,
      message: 'Editorial guideline read failed; the agent brand document has NO guideline',
      context: {
        workspaceId,
        surface: 'loadApprovedEditorialGuideline',
        step: 'query',
        error: error instanceof Error ? error.message : String(error),
      },
    }).catch(() => {})
    return { outcome: 'error', guideline: null, state: 'unknown' }
  }
}

/**
 * The generation-path reader. ALERTS BY DEFAULT (ENG-316 · KTD1).
 *
 * Every generation path reaches the guideline through here — the pipeline's `prepareRun`, the agent
 * prompt and every per-format render via {@link loadBrandIdentity} — so the never-approved alert
 * lives at this single seam and none of those files change. Callers that are NOT generation
 * (the Brand tab, the operator pages) must pass `alertNeverApproved: false`, or reach the state
 * through {@link classifyEditorialGuidelineApproval}: a page view must never claim a run happened.
 *
 * The returned shape is unchanged from before ENG-316 — the state is stripped here on purpose so
 * no existing caller has to care about it.
 */
export async function loadApprovedEditorialGuideline(
  workspaceId: string,
  client: SupabaseClient,
  opts?: { alertNeverApproved?: boolean },
): Promise<EditorialGuidelineLoadResult> {
  const read = await runEditorialGuidelineApprovalRead(workspaceId, client, {
    alertNeverApproved: opts?.alertNeverApproved ?? true,
  })
  return read.outcome === 'resolved' && read.guideline
    ? { outcome: 'resolved', guideline: read.guideline }
    : { outcome: read.outcome === 'error' ? 'error' : 'none', guideline: null }
}

/**
 * The SILENT read for UI surfaces (ENG-316 · KTD1). Same work, same queries, one difference: it
 * never raises the never-approved alert, because rendering a page is not a generation run.
 *
 * It returns a superset of {@link loadApprovedEditorialGuideline}'s answer — the three-way state
 * plus the approved guideline when there is one — so a surface that already needed the approved
 * markdown makes ONE read for both that and its banner.
 *
 * Read FAILURES still report through the existing `brand_voice_failure` kind, exactly as they did
 * from these same call sites before ENG-316: only the new kind is suppressed here.
 */
export async function classifyEditorialGuidelineApproval(
  workspaceId: string,
  client: SupabaseClient,
): Promise<EditorialGuidelineApprovalClassification> {
  const read = await runEditorialGuidelineApprovalRead(workspaceId, client, {
    alertNeverApproved: false,
  })
  return { state: read.state, guideline: read.guideline }
}

export async function loadBrandIdentity(
  workspaceId: string | null | undefined,
  serviceClient: SupabaseClient,
  /** `withImageBranding` signs the client's reference photos + builds the palette directive — needed
   *  by image generation, NOT by the agent prompt (which discards them). Default OFF so the agent's
   *  hot path never signs URLs it won't use.
   *  `adHocReferences` (plan 2026-07-22-004, R8): guard-validated own-storage refs from the run's
   *  `metadata.ad_hoc_references` — they take the priority slots while ≥1 brand image is kept. */
  opts?: {
    withImageBranding?: boolean
    adHocReferences?: OwnStorageReference[]
    canonicalMasterLens?: boolean
    /** ENG-316 · KTD1 — turn OFF the never-approved ops alert for a NON-generation read. Set by the
     *  Brand tab route, the one non-generation caller that reaches the guideline loader through
     *  here: viewing a client's brand document must not raise "generation ran without the
     *  guideline". Every generation caller leaves it alone, so alerting stays the default. */
    suppressGuidelineApprovalAlert?: boolean
  },
): Promise<BrandIdentity> {
  if (!workspaceId) return emptyIdentity('')
  try {
    const withImageBranding = opts?.withImageBranding ?? false
    const [wsRes, editorialGuidelineResult, imageBranding, masterLensRef] = await Promise.all([
      serviceClient
        .from('client_workspaces')
        .select(`
          name,
          lenses!client_workspaces_lens_id_fkey (
            id, name
          ),
          brand_kits!client_workspaces_brand_kit_id_fkey (
            id, colors, color_overrides, logo_placement, guidelines, avatar_url, visual_identity, video_config, cloned_voice_id
          )
        `)
        .eq('id', workspaceId)
        .is('archived_at', null)
        .maybeSingle(),
      loadApprovedEditorialGuideline(workspaceId, serviceClient, {
        alertNeverApproved: !opts?.suppressGuidelineApprovalAlert,
      }),
      withImageBranding
        ? loadClientImageBranding(workspaceId, serviceClient, {
            adHocReferences: opts?.adHocReferences,
          })
        : Promise.resolve({
            paletteDirective: '',
            referenceImageUrls: [] as string[],
            refTier: 'none' as const,
            adHocCount: 0,
          }),
      opts?.canonicalMasterLens
        ? findWorkspaceMasterLensId(serviceClient, workspaceId)
        : Promise.resolve(null),
    ])

    // The prompt's strict path must distinguish a missing/archived workspace row from a failed
    // workspace read. Supabase query errors do not reject the Promise, so the outer catch cannot
    // preserve the failure unless we promote it here. Non-strict image/UI consumers retain the
    // historical best-effort fallback.
    if (opts?.canonicalMasterLens && wsRes.error) {
      throw new Error(`Workspace brand-context lookup failed: ${wsRes.error.message}`)
    }

    const ws = wsRes.data as
      | { name?: string; lenses?: LensWithVersions | LensWithVersions[] | null; brand_kits?: unknown }
      | null

    const pointerLens = firstOrSelf(ws?.lenses ?? null)
    const lens = masterLensRef === null
      ? pointerLens
      : masterLensRef.ok && masterLensRef.lensId
        ? { id: masterLensRef.lensId, name: masterLensRef.lensName ?? '' }
        : null
    // #349b/R1: pick the lens version deterministically (definitive-current for client/master, newest
    // current for personal) so the agent prompt reads the SAME version the render pipeline selects —
    // not whatever `firstOrSelf` returned arbitrarily.
    const versionResult = lens
      ? await loadCurrentLensVersion(lens.id, serviceClient)
      : { outcome: 'none' as const, version: null }
    const version = versionResult.version
    const masterLensResult: MasterLensLoadResult = masterLensRef === null
      ? { outcome: versionResult.outcome }
      : !masterLensRef.ok || versionResult.outcome === 'error'
        ? { outcome: 'error' }
        : { outcome: masterLensRef.lensId ? 'resolved' : 'none' }
    const lensPayload = (version?.json_payload as Record<string, unknown> | null) ?? null
    // U2 / R9, R25: the agent's brand document now carries the whole approved lens rather than a
    // six-field reconstruction of it, through the same helper the automation paths use — so
    // "what the agent thinks the brand is" and "what the writer reads" cannot drift apart.
    const lensMarkdown = assembleLensText(version, null)
    // U6a / R13: the model-facing copy above carries the fidelity-sample wrapper. The Brand tab
    // shows the client their own document, so it reads this uncontained copy instead — same
    // version, same budget check, same reconstruction fallback, minus the prompt scaffolding.
    const lensMarkdownForDisplay = assembleLensForDisplay(version, null)

    const kit = firstOrSelf(
      (ws?.brand_kits ?? null) as
        | (BrandKitRow & { visual_identity?: VisualIdentity | null; video_config?: unknown; cloned_voice_id?: string | null; logo_placement?: unknown })
        | null,
    )
    const visualIdentity = kit?.visual_identity ?? null
    const palette = (visualIdentity?.palette ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))
    let colorOverrides: BrandColorOverrides | null = null
    try {
      colorOverrides = parseBrandColorOverrides(kit?.color_overrides)
    } catch {
      // Invalid historical JSON must not break brand resolution. Ignore it and preserve evidence.
    }

    const video = resolveVideoConfig(kit?.video_config)
    // Voice, both families, keyed on THIS workspace's kit (#343). The tts read is the only extra query
    // and only fires when a clone is linked; a read error yields tts: null (loadBrandIdentity stays
    // never-throwing). narrationSlug mirrors video.voiceSlug — its sibling, surfaced so the shape is
    // complete.
    const tts = kit?.cloned_voice_id ? await resolveClonedVoiceConfig(kit.cloned_voice_id, serviceClient) : null

    // U13 (ENG-257): the small-slot voice brief, built from the SAME resolved version as
    // `lensMarkdown` above — so the storyboard's `<BRAND_VOICE>` and the writer's lens prose
    // cannot come from two different versions of the same lens. `buildLensVoiceBrief` runs the
    // shared assembly internally (budget throw included; caught by this function's catch like
    // every other assembly throw), prefers the synthesiser's compact `card_summary`, and keeps
    // the legacy `guidelines` free-text as the last resort. This is the THIRD assembly run in
    // this function — deliberate, not overlooked; the perf note in `lens-brief.ts` owns the
    // reasoning (pure bounded string work vs. weakening the builder's unconditional checks).
    const lensVoiceBrief = buildLensVoiceBrief(version, { legacyGuidelines: kit?.guidelines })

    return {
      workspaceId,
      name: ws?.name ?? '',
      lensName: lens?.name ?? null,
      masterLensResult,
      lensPayload,
      lensMarkdown,
      lensMarkdownForDisplay,
      lensVoiceBrief,
      hasBrandKit: Boolean(kit),
      visualIdentity,
      colors: kit?.colors ?? null,
      colorOverrides,
      logoPlacement: safeLogoPlacement(kit?.logo_placement),
      guidelines: kit?.guidelines ?? null,
      editorialGuideline: editorialGuidelineResult.guideline?.markdown ?? null,
      editorialGuidelineResult,
      // ENG-404 U6 — taken from the SAME `version` the markdown above was assembled from, not a
      // second lookup: that is the whole point of recording it here rather than in the recorder.
      provenance: {
        lensVersionId: version?.id ?? null,
        lensVersionNumber: version?.version_number ?? null,
        lensVersionSavedAt: version?.created_at ?? null,
        guidelineVersionId: editorialGuidelineResult.guideline?.versionId ?? null,
      },
      paletteDirective: imageBranding.paletteDirective,
      referenceImageUrls: imageBranding.referenceImageUrls,
      referenceTier: imageBranding.refTier,
      adHocReferenceCount: imageBranding.adHocCount,
      palette,
      video,
      voice: { tts, narrationSlug: video.voiceSlug },
    }
  } catch (err) {
    // Still never throws. But it must not be SILENT either: since U2 the lens assembly throws above its
    // derived budget (AE7), and an empty brand identity is exactly the "voice never reached the
    // model" failure this plan exists to close. Swallowing that without a trace would make the
    // loud budget check quiet again, one layer up.
    //
    // A log alone is not a trace anyone sees, so this also raises ONE deduplicated `ops_alerts`
    // row. The budget breach is named separately because its response differs: every other error
    // here is "retry / investigate", while an over-budget lens is a document that must be
    // shortened or a cap that must be raised, and it will fail identically on every subsequent
    // generation for this workspace until someone does one of those.
    const overBudget = err instanceof LensBudgetExceededError
    console.error('[brand-identity] falling back to an EMPTY identity', {
      workspaceId,
      overBudget,
      err,
    })
    await reportBrandVoiceFailure(serviceClient, {
      dedupeKey: workspaceId,
      message: overBudget
        ? 'Lens document is over budget; the agent and image generation ran with NO brand identity'
        : 'Brand identity load failed; the agent and image generation ran with NO brand identity',
      context: {
        workspaceId,
        surface: 'loadBrandIdentity',
        overBudget,
        error: err instanceof Error ? err.message : String(err),
      },
    }).catch(() => {})
    const fallback = emptyIdentity(workspaceId)
    return opts?.canonicalMasterLens
      ? {
          ...fallback,
          masterLensResult: { outcome: 'error' },
          editorialGuidelineResult: { outcome: 'error', guideline: null },
          provenance: { lensVersionId: null, lensVersionNumber: null, lensVersionSavedAt: null, guidelineVersionId: null },
        }
      : fallback
  }
}

/**
 * ENG-1547 — the style set chosen for THIS piece, laid over the brand identity the renderer
 * already reads. The brand kit is not written: the next piece still starts from the kit.
 */
export function applyPieceStyleOverride(
  identity: BrandIdentity,
  override: {
    setId: string
    setName: string
    assetIds: string[]
    assignments: Array<{ asset_id: string; slide_class: 'cover' | 'content' | 'closing' }>
    slideCount: number
    /** ENG-1727 — the set's own analysed profile, when it has one (`style_profile`). */
    styleProfile?: unknown
  },
): BrandIdentity {
  const base: VisualIdentity = identity.visualIdentity ?? {
    palette: [],
    typography: '',
    composition: '',
    mood: '',
    subjects: [],
    photography_style: '',
  }
  // ENG-1727 — the kit's profile describes the kit's set, never this one: the set's own, or none
  // (the reader then analyses the set, and keeps the result on the set).
  const { carousel_style_profile: _kitProfile, ...withoutKitProfile } = base as VisualIdentity & { carousel_style_profile?: unknown }
  return {
    ...identity,
    visualIdentity: {
      ...withoutKitProfile,
      ...(override.styleProfile ? { carousel_style_profile: override.styleProfile as VisualIdentity['carousel_style_profile'] } : {}),
      style_reference_kind: 'reference_set',
      style_reference_asset_ids: [...override.assetIds],
      style_reference_slide_count: override.slideCount,
      style_reference_complete: true,
      style_reference_assignments: override.assignments.map((item) => ({ ...item })),
      style_reference_set_id: override.setId,
      style_reference_set_name: override.setName,
    },
  }
}
