import type { CarouselAssetType, CarouselSlideAssetDecision } from '@/lib/content/carousel-render-contract'
import type { CarouselSubjectKind } from '@/lib/content/carousel-subject-requirement'

/**
 * The durable record of WHICH photo illustrates WHICH slide, and why (ENG-409).
 *
 * Before this existed, the export paths (`stored_only` → PPTX and Canva) re-derived their imagery by
 * walking the verified-source array in order and pairing element N with slide N. That pairing has no
 * relationship to the semantic assignment the render actually made: a story whose matcher gave slide
 * 3 the second source's photo exported with slide 1 wearing it. Persisting the assignment makes the
 * export a REPLAY of a decision rather than a second, dumber decision.
 *
 * Stored on `content_outputs.carousel_copy.render_metadata.semantic_image_assignments`.
 */

export const CAROUSEL_SEMANTIC_ASSIGNMENT_VERSION = 1
/**
 * A replay with no stored manifest pairs source photo N with slide N: a positional GUESS, not a photo anyone chose
 * for that slide (ENG-2231: a Graphic replayed this way got the story's first photo, unrelated to its picture).
 */
export const LEGACY_SOURCE_ORDER_ASSIGNMENT_CODE = 'legacy_source_order_assignment'

export interface CarouselSemanticAssignmentRecord {
  position: number
  assetType: CarouselAssetType
  reasonCode: CarouselSlideAssetDecision['reasonCode']
  /** Subject/event contract this slide was held to. */
  requirement: {
    kind: CarouselSubjectKind
    protectedEntities: string[]
    requiresExactEvent: boolean
    eventLabel?: string
  }
  /** The candidate's own image URL — what the export must re-fetch, not the article page. */
  imageUrl?: string
  /** Provenance of the page the photo came from, kept with its credit for attribution. */
  sourceUrl?: string
  credit?: string
  outlet?: string
  candidateId?: string
  matchScore?: number
  /** Subject-gate verdict for the assigned candidate. Absent when no photo was assigned. */
  gate?: { passed: boolean; reasonCodes: string[] }
  /** References actually carried into an image model, sanitized (role + host + status only). */
  contentReferencesSent?: Array<{
    role: string
    host?: string
    status: string
    reason?: string
  }>
  /** Why no verified photo runs here, when none does. */
  fallbackReason?: string
  /**
   * ENG-1893 — a several-panel slide's further photos (panels 2..n), in order. A reader that ignores
   * this still places the slide's main photo, as before.
   */
  extraPhotos?: Array<{ imageUrl: string; sourceUrl: string; credit?: string; candidateId: string }>
}

export interface CarouselSemanticAssignmentManifest {
  version: typeof CAROUSEL_SEMANTIC_ASSIGNMENT_VERSION
  assignments: CarouselSemanticAssignmentRecord[]
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

export function serializeCarouselSemanticAssignments(
  assignments: CarouselSemanticAssignmentRecord[],
): CarouselSemanticAssignmentManifest {
  return { version: CAROUSEL_SEMANTIC_ASSIGNMENT_VERSION, assignments }
}

export type CarouselSemanticAssignmentInspection =
  | { status: 'absent'; assignments: [] }
  | { status: 'unreadable'; assignments: [] }
  | { status: 'present'; assignments: CarouselSemanticAssignmentRecord[] }

function parseContentReferencesSent(value: unknown): CarouselSemanticAssignmentRecord['contentReferencesSent'] {
  if (!Array.isArray(value)) return undefined
  const rows = value.flatMap((entry) => {
    const row = asRecord(entry)
    if (!row) return []
    const role = stringOrUndefined(row.role)
    const status = stringOrUndefined(row.status)
    if (!role || !status) return []
    return [{
      role,
      host: stringOrUndefined(row.host),
      status,
      reason: stringOrUndefined(row.reason),
    }]
  })
  return rows.length ? rows : undefined
}

function parseExtraPhotos(value: unknown): CarouselSemanticAssignmentRecord['extraPhotos'] {
  if (!Array.isArray(value)) return undefined
  const rows = value.flatMap((entry) => {
    const row = asRecord(entry)
    const imageUrl = stringOrUndefined(row?.imageUrl)
    const sourceUrl = stringOrUndefined(row?.sourceUrl)
    const candidateId = stringOrUndefined(row?.candidateId)
    if (!imageUrl || !sourceUrl || !candidateId) return []
    const credit = stringOrUndefined(row?.credit)
    return [{ imageUrl, sourceUrl, ...(credit ? { credit } : {}), candidateId }]
  })
  return rows.length ? rows : undefined
}

function parseAssignmentRow(row: unknown): CarouselSemanticAssignmentRecord | undefined {
  const entry = asRecord(row)
  const position = Number(entry?.position)
  if (!entry || !Number.isInteger(position) || position < 1) return undefined
  const requirement = asRecord(entry.requirement)
  const gate = asRecord(entry.gate)
  return {
    position,
    assetType: (entry.assetType as CarouselAssetType) ?? 'typographic_fallback',
    reasonCode: entry.reasonCode as CarouselSlideAssetDecision['reasonCode'],
    requirement: {
      kind: (requirement?.kind as CarouselSubjectKind) ?? 'generic',
      protectedEntities: stringArray(requirement?.protectedEntities),
      requiresExactEvent: requirement?.requiresExactEvent === true,
      eventLabel: stringOrUndefined(requirement?.eventLabel),
    },
    imageUrl: stringOrUndefined(entry.imageUrl),
    sourceUrl: stringOrUndefined(entry.sourceUrl),
    credit: stringOrUndefined(entry.credit),
    outlet: stringOrUndefined(entry.outlet),
    candidateId: stringOrUndefined(entry.candidateId),
    matchScore: typeof entry.matchScore === 'number' ? entry.matchScore : undefined,
    gate: gate ? { passed: gate.passed === true, reasonCodes: stringArray(gate.reasonCodes) } : undefined,
    contentReferencesSent: parseContentReferencesSent(entry.contentReferencesSent),
    fallbackReason: stringOrUndefined(entry.fallbackReason),
    ...(parseExtraPhotos(entry.extraPhotos) ? { extraPhotos: parseExtraPhotos(entry.extraPhotos) } : {}),
  }
}

/**
 * Inspect the persisted manifest. `absent` is a pre-ENG-409 variant (legacy positional pairing
 * is allowed). `unreadable` is a corrupt or foreign-version blob — that must NOT fall back to
 * pairing source N with slide N. `present` replays the stored decisions, including "no photo".
 */
export function inspectCarouselSemanticAssignments(
  renderMetadata: unknown,
): CarouselSemanticAssignmentInspection {
  if (renderMetadata == null) return { status: 'absent', assignments: [] }
  const metadata = asRecord(renderMetadata)
  if (!metadata) return { status: 'unreadable', assignments: [] }
  if (!Object.prototype.hasOwnProperty.call(metadata, 'semantic_image_assignments')
    || metadata.semantic_image_assignments == null) {
    return { status: 'absent', assignments: [] }
  }
  const manifest = asRecord(metadata.semantic_image_assignments)
  if (!manifest || manifest.version !== CAROUSEL_SEMANTIC_ASSIGNMENT_VERSION) {
    return { status: 'unreadable', assignments: [] }
  }
  if (!Array.isArray(manifest.assignments)) return { status: 'unreadable', assignments: [] }
  const assignments = manifest.assignments.flatMap((row) => {
    const parsed = parseAssignmentRow(row)
    return parsed ? [parsed] : []
  })
  return { status: 'present', assignments }
}

/**
 * Read the persisted assignments. Returns [] for absent AND unreadable — callers that need to
 * distinguish those (the export replay) must use `inspectCarouselSemanticAssignments`.
 */
export function readCarouselSemanticAssignments(
  renderMetadata: unknown,
): CarouselSemanticAssignmentRecord[] {
  const inspected = inspectCarouselSemanticAssignments(renderMetadata)
  return inspected.status === 'present' ? inspected.assignments : []
}

/**
 * The photo an export should place on a slide: only a real photo that actually PASSED its gate, and
 * only one that persisted a re-fetchable image URL. An AI or typographic slide resolves to nothing
 * here on purpose — the export has its own artwork fallbacks for those.
 */
export function assignedPhotoForPosition(
  assignments: CarouselSemanticAssignmentRecord[],
  position: number,
): CarouselSemanticAssignmentRecord | undefined {
  const record = assignments.find((entry) => entry.position === position)
  if (!record || record.assetType !== 'real_photo' || !record.imageUrl) return undefined
  if (record.gate?.passed !== true) return undefined
  return record
}

export interface ReplayedCarouselPhoto {
  imageUrl: string
  sourceUrl?: string
  credit?: string
  candidateId?: string
  matchScore?: number
  reasonCode: CarouselSlideAssetDecision['reasonCode']
  reasonCodes: string[]
  subjectGate?: { kind: string; passed: boolean; reasonCodes: string[] }
  /** ENG-1893 — the slide's further panel photos, when the render stored any. */
  extraPhotos?: Array<{ imageUrl: string; sourceUrl: string; credit?: string; candidateId: string }>
}

/**
 * The photo an export must place on one slide.
 *
 * `present` replays the render's decision — including deciding that a slide gets no photo.
 * `absent` (a variant rendered before this shipped) falls back to the old index pairing and says
 * so in its reason codes. `unreadable` withholds the photo rather than guessing by array position.
 */
export function replayAssignedPhoto(params: {
  position: number
  index: number
  manifest: CarouselSemanticAssignmentInspection
  legacyRows: Array<{ imageUrl: string; sourceUrl?: string; sourceName?: string }>
}): ReplayedCarouselPhoto | undefined {
  if (params.manifest.status === 'present') {
    const record = assignedPhotoForPosition(params.manifest.assignments, params.position)
    if (!record?.imageUrl) return undefined
    return {
      imageUrl: record.imageUrl,
      sourceUrl: record.sourceUrl,
      credit: record.credit,
      candidateId: record.candidateId,
      matchScore: record.matchScore,
      reasonCode: record.reasonCode ?? 'verified_source_relevant_image',
      reasonCodes: ['persisted_semantic_assignment_replayed'],
      subjectGate: record.gate
        ? {
            kind: record.requirement.kind,
            passed: record.gate.passed,
            reasonCodes: record.gate.reasonCodes,
          }
        : undefined,
      ...(record.extraPhotos?.length ? { extraPhotos: record.extraPhotos } : {}),
    }
  }

  // Corrupt / foreign-version manifests must not resurrect positional pairing.
  if (params.manifest.status === 'unreadable') return undefined

  const legacy = params.legacyRows[params.index]
  if (!legacy) return undefined
  return {
    imageUrl: legacy.imageUrl,
    sourceUrl: legacy.sourceUrl,
    credit: legacy.sourceName,
    reasonCode: 'verified_source_relevant_image',
    reasonCodes: [LEGACY_SOURCE_ORDER_ASSIGNMENT_CODE],
  }
}
