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
 * Never throws — image generation and the agent prompt must never be blocked on branding. Returns a
 * fully null-defaulted object on any error.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { assembleLensText } from '@/lib/lens/lens-assembly'
import { firstOrSelf, type LensWithVersions, type LensVersionRow, type BrandKitRow } from '@/lib/supabase/utils'
import { loadClientImageBranding } from '@/lib/content/client-image-branding'
import type { OwnStorageReference } from '@/lib/workspace/workspace-references'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { VoiceConfig } from '@/lib/ai/tts-provider'
import { resolveVideoConfig, defaultVideoConfig, type VideoConfig } from './video-config'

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

export interface BrandIdentity {
  workspaceId: string
  /** client_workspaces.name — the masthead, used as the credit line on generated graphics. */
  name: string
  lensName: string | null
  /** Raw House Lens json (image prompts read tone_style / brand_voice / etc. off this). */
  lensPayload: Record<string, unknown> | null
  /** Rendered House Lens markdown (the agent system prompt). */
  lensMarkdown: string | null
  /** True when a brand_kit ROW is linked (even if its fields are empty) — the agent prompt renders a
   *  "Brand Kit" section on row presence, not on field content. */
  hasBrandKit: boolean
  visualIdentity: VisualIdentity | null
  colors: Record<string, string> | null
  guidelines: string | null
  /** The CURRENT + APPROVED editorial guideline markdown, or null. */
  editorialGuideline: string | null
  /** Seedream prompt fragment (palette + photography style + mood). Populated only when
   *  `withImageBranding` is requested — image gen needs it, the agent prompt does not. */
  paletteDirective: string
  /** Quality-ranked signed reference-image URLs (uploads preferred). Populated only when
   *  `withImageBranding` is requested (signing is wasted work for the agent prompt). */
  referenceImageUrls: string[]
  /** Provenance of `referenceImageUrls` (R10 metadata): 'uploaded' | 'scraped' | 'none'. */
  referenceTier: 'uploaded' | 'scraped' | 'none'
  /** Brand palette hexes (the graphic text-layer accent). */
  palette: string[]
  /** Per-workspace video defaults (presenter · voice · style · aspect · model). ALWAYS present:
   *  unset fields resolve to native tooling defaults via {@link resolveVideoConfig}, never null. */
  video: VideoConfig
  /** The client's voice, both families, resolved from the WORKSPACE kit (#343). ALWAYS present;
   *  `{ tts: null, narrationSlug: null }` when nothing is configured. */
  voice: BrandVoice
}

function emptyIdentity(workspaceId: string): BrandIdentity {
  return {
    workspaceId,
    name: '',
    lensName: null,
    lensPayload: null,
    lensMarkdown: null,
    hasBrandKit: false,
    visualIdentity: null,
    colors: null,
    guidelines: null,
    editorialGuideline: null,
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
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
      .select('dashscope_voice_id, dashscope_model, status')
      .eq('id', clonedVoiceId)
      .eq('status', 'ready')
      .maybeSingle()
    const v = voice as { dashscope_voice_id?: string; dashscope_model?: string } | null
    return v?.dashscope_voice_id
      ? { type: 'clone', dashscopeVoiceId: v.dashscope_voice_id, model: v.dashscope_model }
      : null
  } catch {
    return null
  }
}

/**
 * The WORKSPACE's linked TTS clone voice, or null. HARD-FENCED to the workspace kit
 * (`client_workspaces.brand_kit_id → brand_kits.cloned_voice_id`) — it NEVER reads a publisher-keyed
 * personal kit, which is the whole point of #343 (a client run must not use the triggerer's clone).
 * Never throws.
 */
export async function resolveWorkspaceTtsVoice(
  workspaceId: string,
  client: SupabaseClient,
): Promise<VoiceConfig | null> {
  try {
    const { data: ws } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .maybeSingle()
    const kitId = (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id
    if (!kitId) return null
    const { data: kit } = await client
      .from('brand_kits')
      .select('cloned_voice_id')
      .eq('id', kitId)
      .maybeSingle()
    const clonedVoiceId = (kit as { cloned_voice_id?: string | null } | null)?.cloned_voice_id
    return clonedVoiceId ? resolveClonedVoiceConfig(clonedVoiceId, client) : null
  } catch {
    return null
  }
}

/**
 * The WORKSPACE's configured narration voice SLUG (`brand_kits.video_config.voiceSlug`), or null.
 * Used to validate per-request slugs (avatar tool calls) + build the agent's voice menu against the
 * workspace, not the triggerer (#343 R4/R6). Never throws.
 */
export async function resolveWorkspaceVoiceSlug(
  workspaceId: string,
  client: SupabaseClient,
): Promise<string | null> {
  try {
    const { data: ws } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .maybeSingle()
    const kitId = (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id
    if (!kitId) return null
    const { data: kit } = await client
      .from('brand_kits')
      .select('video_config')
      .eq('id', kitId)
      .maybeSingle()
    return resolveVideoConfig((kit as { video_config?: unknown } | null)?.video_config).voiceSlug
  } catch {
    return null
  }
}

/**
 * The lens version the agent prompt must read — deterministic, matching what the generation pipeline
 * renders (#349b / R1). `is_current` is scoped per `(lens_id, lens_type)`, so a single lens can carry
 * up to three `is_current = true` rows (`qa`/`sample`/`master`); a bare `is_current` filter is
 * non-unique and picking the first row is arbitrary. So: fetch every current version, then pick in JS —
 * prefer the `is_definitive = true` row (only master lenses ever have one → this is the definitive
 * version the `orchestrator.prepareRun` render selects for client/master workspaces), else the max
 * `version_number` (the newest current version, for personal `qa`/`sample` lenses that have no
 * definitive). A blind `is_definitive = true` filter would return zero rows for personal lenses.
 * `lens_versions` is NOT soft-deleted (no `archived_at`) — filtering on it 400s. Never throws.
 */
async function loadCurrentLensVersion(
  lensId: string,
  client: SupabaseClient,
): Promise<LensVersionRow | null> {
  const { data, error } = await client
    .from('lens_versions')
    // `lens_type` (U2): the full-document key is `<lens_type>_lens_md`, and `assembleLens` throws
    // on a row that omits the column rather than degrading to the reconstruction unnoticed.
    .select('id, version_number, is_definitive, json_payload, lens_type')
    .eq('lens_id', lensId)
    .eq('is_current', true)
  if (error) return null
  const rows = (data ?? []) as LensVersionRow[]
  if (rows.length === 0) return null
  const definitive = rows.find((r) => r.is_definitive === true)
  if (definitive) return definitive
  return rows.reduce((best, r) => (r.version_number > best.version_number ? r : best), rows[0])
}

/**
 * The CURRENT + APPROVED editorial guideline markdown, replicating the exact query
 * `buildAgentSystemPrompt` used inline (NOT `getCurrentApprovedVersion`, which relaxes the version's
 * `archived_at` filter and adds a most-recent-approved fallback — that would change the prompt).
 */
async function loadApprovedEditorialGuideline(
  workspaceId: string,
  client: SupabaseClient,
): Promise<string | null> {
  const eg = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()
  const id = (eg.data as { id?: string } | null)?.id
  if (!id) return null

  const v = await client
    .from('editorial_guideline_versions')
    .select('rendered_markdown')
    .eq('editorial_guideline_id', id)
    .eq('is_current', true)
    .eq('is_approved', true)
    .is('archived_at', null)
    .maybeSingle()
  const md = (v.data as { rendered_markdown?: string | null } | null)?.rendered_markdown?.trim()
  return md || null
}

export async function loadBrandIdentity(
  workspaceId: string | null | undefined,
  serviceClient: SupabaseClient,
  /** `withImageBranding` signs the client's reference photos + builds the palette directive — needed
   *  by image generation, NOT by the agent prompt (which discards them). Default OFF so the agent's
   *  hot path never signs URLs it won't use.
   *  `adHocReferences` (plan 2026-07-22-004, R8): guard-validated own-storage refs from the run's
   *  `metadata.ad_hoc_references` — they take the priority slots while ≥1 brand image is kept. */
  opts?: { withImageBranding?: boolean; adHocReferences?: OwnStorageReference[] },
): Promise<BrandIdentity> {
  if (!workspaceId) return emptyIdentity('')
  try {
    const withImageBranding = opts?.withImageBranding ?? false
    const [wsRes, editorialGuideline, imageBranding] = await Promise.all([
      serviceClient
        .from('client_workspaces')
        .select(`
          name,
          lenses!client_workspaces_lens_id_fkey (
            id, name
          ),
          brand_kits!client_workspaces_brand_kit_id_fkey (
            id, colors, guidelines, avatar_url, visual_identity, video_config, cloned_voice_id
          )
        `)
        .eq('id', workspaceId)
        .is('archived_at', null)
        .maybeSingle(),
      loadApprovedEditorialGuideline(workspaceId, serviceClient),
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
    ])

    const ws = wsRes.data as
      | { name?: string; lenses?: LensWithVersions | LensWithVersions[] | null; brand_kits?: unknown }
      | null

    const lens = firstOrSelf(ws?.lenses ?? null)
    // #349b/R1: pick the lens version deterministically (definitive-current for client/master, newest
    // current for personal) so the agent prompt reads the SAME version the render pipeline selects —
    // not whatever `firstOrSelf` returned arbitrarily.
    const version = lens ? await loadCurrentLensVersion(lens.id, serviceClient) : null
    const lensPayload = (version?.json_payload as Record<string, unknown> | null) ?? null
    // U2 / R9, R25: the agent's brand document now carries the whole approved lens rather than a
    // six-field reconstruction of it, through the same helper the automation paths use — so
    // "what the agent thinks the brand is" and "what the writer reads" cannot drift apart.
    const lensMarkdown = assembleLensText(version, null)

    const kit = firstOrSelf(
      (ws?.brand_kits ?? null) as
        | (BrandKitRow & { visual_identity?: VisualIdentity | null; video_config?: unknown; cloned_voice_id?: string | null })
        | null,
    )
    const visualIdentity = kit?.visual_identity ?? null
    const palette = (visualIdentity?.palette ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))

    const video = resolveVideoConfig(kit?.video_config)
    // Voice, both families, keyed on THIS workspace's kit (#343). The tts read is the only extra query
    // and only fires when a clone is linked; a read error yields tts: null (loadBrandIdentity stays
    // never-throwing). narrationSlug mirrors video.voiceSlug — its sibling, surfaced so the shape is
    // complete.
    const tts = kit?.cloned_voice_id ? await resolveClonedVoiceConfig(kit.cloned_voice_id, serviceClient) : null

    return {
      workspaceId,
      name: ws?.name ?? '',
      lensName: lens?.name ?? null,
      lensPayload,
      lensMarkdown,
      hasBrandKit: Boolean(kit),
      visualIdentity,
      colors: kit?.colors ?? null,
      guidelines: kit?.guidelines ?? null,
      editorialGuideline,
      paletteDirective: imageBranding.paletteDirective,
      referenceImageUrls: imageBranding.referenceImageUrls,
      referenceTier: imageBranding.refTier,
      palette,
      video,
      voice: { tts, narrationSlug: video.voiceSlug },
    }
  } catch (err) {
    // Still never throws — image generation and the agent prompt must never be blocked on
    // branding. But it must not be SILENT either: since U2 the lens assembly throws above its
    // derived budget (AE7), and an empty brand identity is exactly the "voice never reached the
    // model" failure this plan exists to close. Swallowing that without a trace would make the
    // loud budget check quiet again, one layer up.
    console.error('[brand-identity] falling back to an EMPTY identity', { workspaceId, err })
    return emptyIdentity(workspaceId)
  }
}
