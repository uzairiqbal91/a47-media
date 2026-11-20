/**
 * Pure markdown renderer for an Editorial Guideline payload (U3).
 *
 * Consumed at Approve time — `rendered_markdown` is persisted on the version
 * row, then surfaced by the export endpoint. The output format mirrors
 * `the renderer tests`:
 *
 *   ## §<n> <Section title>
 *
 *   - **<Field label>:** <inline value>
 *   - **<Field label>:**
 *     - <list value>
 *     - <list value>
 *
 * Rules:
 *   - Status markers are omitted — the export is consumer-facing.
 *   - `read_only_static` fields with an empty value are skipped (they would
 *     otherwise emit a label with no body).
 *   - `needs_tech_only` fields are skipped entirely — distribution is handled
 *     offline; emitting an empty placeholder would confuse the downstream
 *     newsroom.
 *   - Section headings carry the `§` prefix to match the samples doc.
 *   - Appendices use the bare letter ("Appendix A") to match the samples.
 */
import { readFacts, FACT_CONFIRMED } from './company-facts'
import type {
  EditorialGuidelinePayload,
  EditorialGuidelineFieldValueWithMarker,
} from './editorial-guideline-types'
import type {
  FieldDescriptor,
  SectionDescriptor,
} from './editorial-guideline-schema'
import { rulesSpecForPayload } from './product-brand-rules'

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (Array.isArray(value)) return value.length === 0
  return false
}

/**
 * Format a field's value into the markdown body that follows the `- **Label:**`
 * prefix. Returns `null` if there is nothing to render.
 *
 * - String / number values render inline after the label.
 * - List values render as nested bullets one level in.
 * - Select values render the option's `label` if available, otherwise the
 *   raw `value` string (so unknown enum values don't disappear silently).
 */
function renderFieldBody(
  value: unknown,
  field: FieldDescriptor,
): { inline: string | null; nested: string[] } {
  if (isEmpty(value)) return { inline: null, nested: [] }

  switch (field.control) {
    case 'single_line_text':
    case 'multi_line_text':
    case 'free_text':
    case 'read_only_static':
    case 'needs_tech_only':
      return { inline: String(value), nested: [] }

    case 'number':
      return { inline: String(value), nested: [] }

    case 'select': {
      const v = String(value)
      const opt = field.selectOptions?.find(o => o.value === v)
      return { inline: opt?.label ?? v, nested: [] }
    }

    case 'multi_select': {
      const arr = Array.isArray(value) ? value : []
      const labels = arr.map(raw => {
        const v = String(raw)
        const opt = field.selectOptions?.find(o => o.value === v)
        return opt?.label ?? v
      })
      return { inline: null, nested: labels }
    }

    case 'multi_string_list': {
      const arr = Array.isArray(value) ? value.map(v => String(v)) : []
      return { inline: null, nested: arr }
    }

    case 'fact_list': {
      // ENG-404 U10 — every fact renders WITH its citation and its confirmation state, because this
      // markdown is what a human reads when reviewing the document. A fact stripped of its source
      // is unreviewable, and an unconfirmed one shown as plain prose reads as established.
      //
      // This render never reaches the writer: §20 is excluded from `GENERATION_VIEW_FIELD_KEYS`,
      // and facts get to prompts through `resolveConfirmedFacts` instead.
      const facts = readFacts(value)
      return {
        inline: null,
        nested: facts.map(f =>
          `${f.value} — source: ${f.sourceUrl}${f.marker === FACT_CONFIRMED ? '' : ' [NEEDS CONFIRMATION]'}`,
        ),
      }
    }

    default: {
      const _exhaustive: never = field.control
      void _exhaustive
      return { inline: String(value), nested: [] }
    }
  }
}

function renderSectionHeading(section: SectionDescriptor): string {
  if (section.kind === 'appendix') {
    return `## Appendix ${section.number}: ${section.title}`
  }
  return `## §${section.number} ${section.title}`
}

function renderFieldLine(
  field: FieldDescriptor,
  fv: EditorialGuidelineFieldValueWithMarker | undefined,
): string | null {
  // §13 fields and any field flagged needs_tech_only are skipped entirely.
  if (field.control === 'needs_tech_only') return null

  const value = fv?.value
  // read_only_static fields with empty values would emit just a label — skip.
  if (field.control === 'read_only_static' && isEmpty(value)) return null

  const body = renderFieldBody(value, field)
  const lines: string[] = []

  if (body.inline !== null && body.nested.length === 0) {
    lines.push(`- **${field.label}:** ${body.inline}`)
  } else if (body.inline === null && body.nested.length === 0) {
    // No data to render — skip silently.
    return null
  } else if (body.nested.length > 0) {
    lines.push(`- **${field.label}:**`)
    for (const item of body.nested) {
      lines.push(`  - ${item}`)
    }
  }

  return lines.join('\n')
}

/**
 * Render an EditorialGuidelinePayload into markdown.
 *
 * @param payload The structured payload (typically `json_payload`).
 * @param sections Optional override — defaults to the payload's own list: the product rules for a
 *                 rulebook tagged `rules_template: 'product'` (ENG-2209), otherwise
 *                 EDITORIAL_GUIDELINE_SECTION_SPEC.
 */
export function renderGuidelineMarkdown(
  payload: EditorialGuidelinePayload,
  sections: ReadonlyArray<SectionDescriptor> = rulesSpecForPayload(payload),
): string {
  const out: string[] = []

  for (const section of sections) {
    const sectionPayload = payload.sections[section.id] as
      | { fields?: Record<string, EditorialGuidelineFieldValueWithMarker> }
      | undefined
    const fieldLines: string[] = []

    for (const field of section.fields) {
      const fv = sectionPayload?.fields?.[field.key]
      const line = renderFieldLine(field, fv)
      if (line) fieldLines.push(line)
    }

    // Sections that would emit a heading with zero fields are skipped — this
    // keeps the §13 distribution block out of the export (every field is
    // needs_tech_only) and prevents empty appendix headings on early drafts.
    if (fieldLines.length === 0) continue

    out.push(renderSectionHeading(section))
    out.push('')
    out.push(fieldLines.join('\n'))
    out.push('')
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}
