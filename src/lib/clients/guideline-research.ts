import type {
  EditorialGuidelinePayload,
  EditorialGuidelineSectionValue,
} from './editorial-guideline-types'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { WebsiteBrandSignal } from '@/lib/ingest/website'

/**
 * Brand research → the guideline's §16–§19.
 *
 * ─── Why this is deterministic, and not a prompt ───
 *
 * The obvious move is to hand the research to the seeder's LLM and ask it to fill §16–§19 in
 * its JSON. Don't. We already HAVE this as structured data — we extracted the palette from the
 * brand's own CSS and the visual identity from a schema-validated, scrubbed vision call. Asking
 * a model to copy structured data into JSON is a lossy round trip whose only possible outcomes
 * are "identical" and "hallucinated".
 *
 * So the research still goes INTO the prompt — §1–§15 should be informed by it, and a voice
 * section written in ignorance of the brand's actual tone is worse than useless — but §16–§19
 * are WRITTEN here, from the data, after the model has had its say.
 *
 * ─── Every seeded field is marked ───
 *
 * `INFERRED` (or `INFERRED_NEEDS_VALIDATION` where a human really must confirm — competitors,
 * differentiation, audience). `transitionMarkerOnEdit()` flips a field to `confirmed by AM` the
 * instant an operator touches it. That is the whole "every AI-guessed field is marked and
 * confirmable" requirement, and it needed no new machinery: the marker was already there.
 */

export interface BrandResearch {
  visualIdentity?: VisualIdentity | null
  website?: WebsiteBrandSignal | null
  /** Every account, channel and URL this research was drawn from. */
  sources?: string[]
  /** How many reference images we mirrored into our own storage. */
  assetCount?: number
  ingestedAt?: string
}

/** Human-readable research context for the seeder's prompt. UNTRUSTED — the caller wraps it. */
export function researchPromptBlock(research: BrandResearch): string {
  const parts: string[] = []

  if (research.website) {
    const w = research.website
    parts.push(
      `WEBSITE (${w.url})`,
      w.title ? `  Name: ${w.title}` : '',
      w.description ? `  Description: ${w.description}` : '',
      w.colors.length ? `  Declared colours: ${w.colors.join(', ')}` : '',
      w.fonts.length ? `  Declared typefaces: ${w.fonts.join(', ')}` : '',
    )
  }

  if (research.visualIdentity) {
    const v = research.visualIdentity
    parts.push(
      'VISUAL IDENTITY (from the brand’s own posts)',
      v.palette.length ? `  Palette: ${v.palette.join(', ')}` : '',
      v.typography ? `  Typography: ${v.typography}` : '',
      v.composition ? `  Composition: ${v.composition}` : '',
      v.photography_style ? `  Photography: ${v.photography_style}` : '',
      v.mood ? `  Mood: ${v.mood}` : '',
      v.subjects.length ? `  Recurring subjects: ${v.subjects.join(', ')}` : '',
    )
  }

  if (research.sources?.length) {
    parts.push(`SOURCES: ${research.sources.join(', ')}`)
  }

  return parts.filter(Boolean).join('\n')
}

/**
 * Overlay §16–§19 onto a seeded payload, from the research.
 *
 * Runs AFTER the model and BEFORE validation, so the validator sees a complete payload and the
 * model never gets to invent a palette it was shown.
 */
export function applyResearchSections(
  payload: EditorialGuidelinePayload,
  research: BrandResearch,
): EditorialGuidelinePayload {
  const v = research.visualIdentity
  const w = research.website

  // The website's palette is ours — we parsed the CSS. Prefer it, and top up from vision.
  const palette = dedupe([...(w?.colors ?? []), ...(v?.palette ?? [])]).slice(0, 8)
  const fonts = w?.fonts ?? []

  const typography = [v?.typography, fonts.length ? `Declared typefaces: ${fonts.join(', ')}` : '']
    .filter(Boolean)
    .join(' ')

  const sections: Record<string, EditorialGuidelineSectionValue> = {
    ...payload.sections,

    section_16: {
      fields: {
        'section_16.palette': inferred(palette),
        'section_16.typography': inferred(typography),
        'section_16.composition': inferred(v?.composition ?? ''),
        'section_16.photography_style': inferred(v?.photography_style ?? ''),
        'section_16.mood': inferred(v?.mood ?? ''),
        'section_16.recurring_subjects': inferred(v?.subjects ?? []),
      },
    },

    // §17 and §18 are NOT seeded from ingestion — nothing we scrape tells us who a brand's
    // competitors are, or who its audience really is. The agent's own research fills these
    // later; until then they are empty and flagged as needing a human, which is honest.
    // Inventing them from a vision call would be the single most plausible-looking lie in
    // this document.
    section_17: {
      fields: {
        'section_17.competitors': needsValidation(existingList(payload, 'section_17.competitors')),
        'section_17.differentiation': needsValidation(existingText(payload, 'section_17.differentiation')),
        'section_17.category_conventions': inferred(existingList(payload, 'section_17.category_conventions')),
      },
    },

    section_18: {
      fields: {
        'section_18.primary_audience': needsValidation(existingText(payload, 'section_18.primary_audience')),
        'section_18.audience_signals': inferred(existingList(payload, 'section_18.audience_signals')),
        'section_18.platform_mix': inferred(existingList(payload, 'section_18.platform_mix')),
      },
    },

    // §19 is not inferred at all — it is a fact about what we did.
    section_19: {
      fields: {
        'section_19.sources': applied(research.sources ?? []),
        'section_19.ingested_at': applied(research.ingestedAt ?? new Date().toISOString()),
        'section_19.asset_count': applied(research.assetCount ?? 0),
      },
    },
  }

  return { ...payload, sections }
}

// ─── field builders ───

function inferred(value: unknown) {
  return { value, marker: 'INFERRED' as const }
}

/**
 * A human must confirm this one.
 *
 * Competitors, differentiation and audience are where a confidently-wrong brand kit does the
 * most damage: they read as research and they steer everything downstream. `INFERRED` invites a
 * skim; `INFERRED_NEEDS_VALIDATION` does not.
 */
function needsValidation(value: unknown) {
  return { value, marker: 'INFERRED_NEEDS_VALIDATION' as const }
}

function applied(value: unknown) {
  return { value, marker: 'DEFAULT_APPLIED' as const }
}

/** Keep whatever the seeder's model managed to say, rather than blanking it. */
function existingText(payload: EditorialGuidelinePayload, key: string): string {
  const value = payload.sections?.[sectionOf(key)]?.fields?.[key]?.value
  return typeof value === 'string' ? value : ''
}

function existingList(payload: EditorialGuidelinePayload, key: string): string[] {
  const value = payload.sections?.[sectionOf(key)]?.fields?.[key]?.value
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function sectionOf(fieldKey: string): string {
  return fieldKey.split('.')[0]
}

function dedupe(items: string[]): string[] {
  return Array.from(new Set(items.map((i) => i.toLowerCase())))
}
