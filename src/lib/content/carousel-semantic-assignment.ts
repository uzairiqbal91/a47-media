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

/**
 * Read the persisted manifest back. Returns [] for anything it does not recognize — a legacy variant
 * rendered before this shipped has no manifest, and the caller must fall back rather than throw.
 */
export function readCarouselSemanticAssignments(
  renderMetadata: unknown,
): CarouselSemanticAssignmentRecord[] {
  const metadata = asRecord(renderMetadata)
  const manifest = asRecord(metadata?.semantic_image_assignments)
  if (!manifest || manifest.version !== CAROUSEL_SEMANTIC_ASSIGNMENT_VERSION) return []
  const rows = Array.isArray(manifest.assignments) ? manifest.assignments : []
  const out: CarouselSemanticAssignmentRecord[] = []
  for (const row of rows) {
    const entry = asRecord(row)
    const position = Number(entry?.position)
    if (!entry || !Number.isInteger(position) || position < 1) continue
    const requirement = asRecord(entry.requirement)
    const gate = asRecord(entry.gate)
    out.push({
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
      fallbackReason: stringOrUndefined(entry.fallbackReason),
    })
  }
  return out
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
  if (record.gate && !record.gate.passed) return undefined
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
}

/**
 * The photo an export must place on one slide.
 *
 * With a manifest present this REPLAYS the render's decision — including deciding that a slide gets
 * no photo, which positional pairing could never express. Without one (a variant rendered before
 * this shipped) it falls back to the old index pairing so existing outputs stay exportable, and says
 * so in its reason codes rather than passing the guess off as a semantic match.
 */
export function replayAssignedPhoto(params: {
  position: number
  index: number
  persistedAssignments: CarouselSemanticAssignmentRecord[]
  legacyRows: Array<{ imageUrl: string; sourceUrl?: string; sourceName?: string }>
}): ReplayedCarouselPhoto | undefined {
  if (params.persistedAssignments.length > 0) {
    const record = assignedPhotoForPosition(params.persistedAssignments, params.position)
    if (!record) return undefined
    return {
      imageUrl: record.imageUrl!,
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
    }
  }

  const legacy = params.legacyRows[params.index]
  if (!legacy) return undefined
  return {
    imageUrl: legacy.imageUrl,
    sourceUrl: legacy.sourceUrl,
    credit: legacy.sourceName,
    reasonCode: 'verified_source_relevant_image',
    reasonCodes: ['legacy_source_order_assignment'],
  }
}
