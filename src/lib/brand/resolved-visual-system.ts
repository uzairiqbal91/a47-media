/**
 * ENG-194 — canonical visual-system contract.
 *
 * This module deliberately contains no database or model calls. It is the
 * deterministic boundary between brand evidence and every later renderer.
 * Keeping it pure makes routing and regeneration decisions reproducible and
 * gives the offline harness a stable seam.
 *
 * ⚠️ NOT WIRED, AND ITS INPUT NO LONGER EXISTS (ENG-241, 2026-08-09)
 * ------------------------------------------------------------------
 * `loadResolvedVisualSystem` has NO production caller — only its own test. That is why ENG-241
 * was able to delete the editorial guideline's §16: `resolveApprovedVisualSystem` below reads
 * `section_16` and throws without it, which looks exactly like a live dependency in a grep, but
 * nothing ever calls it. The guideline was carrying a duplicate of the vision pass for an
 * audience of zero.
 *
 * **§16 is gone. This function will now throw for every guideline written after that change.**
 *
 * Whoever finally wires ENG-194 up: the client's visual identity lives in
 * `brand_kits.visual_identity` — written by `store-visual-identity.ts`, and already what
 * `client-image-branding.ts` and `brand-brief.ts` generate from. Repoint
 * `resolveApprovedVisualSystem` and `load-resolved-visual-system.ts` at the brand kit; do not
 * reintroduce a §16. CLAUDE.md and the adjacent code and CLAUDE.md used to assert that generation "must
 * consume `loadResolvedVisualSystem()`"; both now carry this correction instead, so the rule no
 * longer points at an entry point that throws.
 *
 * This module's own tests do NOT catch the breakage, and that is expected rather than a gap to
 * close here: they construct §16 payloads by hand, so they exercise the resolver's logic against
 * an input the spec can no longer produce. They are a unit test of a contract, not evidence that
 * the contract has a supplier.
 */

export const MAX_VISUAL_SYSTEM_ASSETS = 12

export type VisualEvidenceKind =
  | 'website_css'
  | 'uploaded_guideline'
  | 'uploaded_font'
  | 'figma_metadata'
  | 'operator_input'
  | 'image_pixels'
  | 'image_analysis'
  | 'approved_guideline'

export type Confidence = 'high' | 'medium' | 'low'

export interface VisualEvidence {
  kind: VisualEvidenceKind
  sourceId: string
  confidence: Confidence
}

export interface ResolvedColourToken {
  role: 'primary' | 'secondary' | 'accent' | 'background' | 'text'
  hex: string
  evidence: VisualEvidence[]
}

export interface TypographyCharacteristics {
  classification?: 'serif' | 'sans_serif' | 'slab_serif' | 'monospace' | 'display' | 'mixed'
  weight?: 'light' | 'regular' | 'medium' | 'semibold' | 'bold' | 'black' | 'mixed'
  casing?: 'sentence' | 'title' | 'uppercase' | 'lowercase' | 'mixed'
  geometry?: 'geometric' | 'humanist' | 'grotesque' | 'transitional' | 'unknown'
  spacing?: 'tight' | 'normal' | 'wide' | 'mixed'
}

export interface ResolvedTypographyToken {
  role: 'heading' | 'body'
  /**
   * A family may be called exact only when it came from machine-readable
   * metadata or an operator. Flattened pixels can describe a typeface, but
   * cannot identify it reliably.
   */
  family: string
  familyMatch: 'exact' | 'mapped'
  characteristics: TypographyCharacteristics
  evidence: VisualEvidence[]
}

export interface ResolvedVisualSystem {
  schemaVersion: 1
  workspaceId: string
  guidelineVersionId: string
  resolvedAt: string
  supportingAssetIds: string[]
  colours: ResolvedColourToken[]
  typography: ResolvedTypographyToken[]
  composition: string
  photographyStyle: string
  mood: string
  recurringSubjects: string[]
}

export interface ApprovedGuidelineSnapshot {
  id: string
  isApproved: boolean
  jsonPayload: {
    sections?: Record<string, unknown>
  }
}

export interface BrandAssetCandidate {
  id: string
  createdAt: string
  kind: 'image' | 'logo' | 'video_thumbnail'
  ingestRunId: string | null
  isUsable?: boolean | null
  textDensity?: number | null
}

/**
 * Stable, recent-first selection for analysis. Text-heavy images remain
 * eligible because they are valuable evidence for typography and layout even
 * though they are unsuitable as image-generation references.
 */
export function selectVisualSystemAssets(
  assets: readonly BrandAssetCandidate[],
  limit = MAX_VISUAL_SYSTEM_ASSETS,
): BrandAssetCandidate[] {
  if (!Number.isInteger(limit) || limit < 0) {
    throw new Error('Visual-system asset limit must be a non-negative integer')
  }

  return assets
    .filter((asset) => asset.kind === 'image' && asset.isUsable !== false)
    .slice()
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, Math.min(limit, MAX_VISUAL_SYSTEM_ASSETS))
}

const EXACT_FONT_EVIDENCE = new Set<VisualEvidenceKind>([
  'website_css',
  'uploaded_guideline',
  'uploaded_font',
  'figma_metadata',
  'operator_input',
])

export function resolveTypographyToken(input: {
  role: ResolvedTypographyToken['role']
  claimedFamily?: string | null
  mappedFamily: string
  characteristics?: TypographyCharacteristics
  evidence: VisualEvidence[]
}): ResolvedTypographyToken {
  const exactEvidence = input.evidence.filter((item) => EXACT_FONT_EVIDENCE.has(item.kind))
  const claimedFamily = input.claimedFamily?.trim()
  const mappedFamily = input.mappedFamily.trim()

  if (!mappedFamily) {
    throw new Error('A licensed renderer font mapping is required')
  }

  return {
    role: input.role,
    family: claimedFamily && exactEvidence.length > 0 ? claimedFamily : mappedFamily,
    familyMatch: claimedFamily && exactEvidence.length > 0 ? 'exact' : 'mapped',
    characteristics: input.characteristics ?? {},
    evidence: claimedFamily && exactEvidence.length > 0 ? exactEvidence : input.evidence,
  }
}

export function resolveColourTokens(
  candidates: ReadonlyArray<{ hex: string; evidence: VisualEvidence[] }>,
): ResolvedColourToken[] {
  const unique = new Map<string, VisualEvidence[]>()

  for (const candidate of candidates) {
    const hex = normaliseHex(candidate.hex)
    if (!hex) continue
    unique.set(hex, mergeEvidence(unique.get(hex) ?? [], candidate.evidence))
  }

  const colours = [...unique.entries()].slice(0, 5)
  const roles: ResolvedColourToken['role'][] = [
    'primary',
    'secondary',
    'accent',
    'background',
    'text',
  ]

  return colours.map(([hex, evidence], index) => ({
    role: roles[index],
    hex,
    evidence,
  }))
}

/**
 * Resolve the renderer-facing snapshot from an approved §16 version.
 *
 * The guideline may order or omit colours, but it may not introduce a hex
 * value absent from deterministic CSS/pixel evidence. This prevents an
 * approved free-text edit from silently becoming untraceable render input.
 */
export function resolveApprovedVisualSystem(input: {
  workspaceId: string
  guideline: ApprovedGuidelineSnapshot
  resolvedAt: string
  selectedAssets: readonly BrandAssetCandidate[]
  colourCandidates: ReadonlyArray<{ hex: string; evidence: VisualEvidence[] }>
  typography: ResolvedTypographyToken[]
}): ResolvedVisualSystem {
  if (!input.guideline.isApproved) {
    throw new Error('A ResolvedVisualSystem requires an approved guideline version')
  }

  const section16 = input.guideline.jsonPayload.sections?.section_16 as
    | { fields?: Record<string, { value?: unknown; marker?: string }> }
    | undefined
  const fields = section16?.fields
  if (!fields) {
    throw new Error('Approved guideline is missing section_16')
  }

  const approvedPalette = stringList(fields['section_16.palette']?.value)
    .map(normaliseHex)
    .filter((hex): hex is string => Boolean(hex))
  const approvedOrder = new Map(approvedPalette.map((hex, index) => [hex, index]))
  const evidencedColours = input.colourCandidates
    .map((candidate, index) => ({ ...candidate, hex: normaliseHex(candidate.hex), index }))
    .filter((candidate): candidate is typeof candidate & { hex: string } => Boolean(candidate.hex))
    .sort(
      (a, b) =>
        (approvedOrder.get(a.hex) ?? Number.MAX_SAFE_INTEGER) -
          (approvedOrder.get(b.hex) ?? Number.MAX_SAFE_INTEGER) ||
        a.index - b.index,
    )

  return {
    schemaVersion: 1,
    workspaceId: input.workspaceId,
    guidelineVersionId: input.guideline.id,
    resolvedAt: input.resolvedAt,
    supportingAssetIds: input.selectedAssets.map((asset) => asset.id),
    colours: resolveColourTokens(evidencedColours),
    typography: input.typography,
    composition: stringValue(fields['section_16.composition']?.value),
    photographyStyle: stringValue(fields['section_16.photography_style']?.value),
    mood: stringValue(fields['section_16.mood']?.value),
    recurringSubjects: stringList(fields['section_16.recurring_subjects']?.value),
  }
}

function normaliseHex(value: string): string | null {
  const trimmed = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed
  if (!/^#[0-9a-f]{3}$/.test(trimmed)) return null
  return `#${trimmed
    .slice(1)
    .split('')
    .map((character) => character.repeat(2))
    .join('')}`
}

function mergeEvidence(current: VisualEvidence[], incoming: VisualEvidence[]): VisualEvidence[] {
  const byKey = new Map(
    [...current, ...incoming].map((item) => [`${item.kind}:${item.sourceId}`, item]),
  )
  return [...byKey.values()]
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim())
    : []
}
