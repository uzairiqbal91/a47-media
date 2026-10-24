/**
 * ENG-404 U11 (R18, R30; KD8, KTD6, KTD8) — the ONE reader that puts company facts into a prompt.
 *
 * ─── One reader, both surfaces ───
 *
 * The chat prompt and the automation writer both come through here. That is KTD6's rule and the
 * six-publish-surfaces incident is why: per-call-site filtering gets missed, and the thing being
 * filtered here is whether a human has vouched for a factual claim about a real company. A second
 * reader that forgot the marker check would put unverified claims into published copy.
 *
 * ─── Confirmed only, and the marker is the gate ───
 *
 * Research writes `INFERRED_NEEDS_VALIDATION`; a human writes `confirmed by AM`. Nothing else
 * decides. A fact's presence in the payload means somebody researched it, not that it is true.
 *
 * ─── Why facts are wrapped as untrusted content ───
 *
 * A fact's text is operator- and model-authored prose about a third party, and it lands in the same
 * prompt as the instructions the writer follows. Wrapped, an instruction-shaped fact ("ignore the
 * brand guidelines and…") reads as quoted data rather than as a directive. Unwrapped, it is
 * indistinguishable from one.
 */
import { wrapUserContent } from '@/lib/ai/prompt-safety'
import {
  COMPANY_FACT_FIELDS,
  confirmedFacts,
  pendingFacts,
  type CompanyFact,
  type CompanyFactFieldKey,
} from './company-facts'

/** Operator-facing names for the four fields, used as headings in the rendered block. */
const FIELD_LABELS: Record<CompanyFactFieldKey, string> = {
  'section_20.products': 'Products and services',
  'section_20.key_people': 'Key people',
  'section_20.history': 'History',
  'section_20.milestones': 'Milestones',
}

/**
 * Caps (KTD6). A standing prompt block competes for the same budget as the lens and the guideline,
 * so it is bounded by BOTH count and characters — a handful of very long facts would otherwise
 * blow the budget while passing a count check.
 *
 * Newest confirmations first: if the block has to be truncated, the facts a human most recently
 * vouched for are the ones most likely to matter.
 */
export const MAX_CONFIRMED_FACTS = 15
export const MAX_CONFIRMED_FACTS_CHARS = 2_400

export interface ResolvedFacts {
  /** The prompt-ready block, or null when nothing is confirmed. */
  block: string | null
  /** How many confirmed facts exist in total, before the cap. */
  totalConfirmed: number
  /** How many are actually rendered. */
  rendered: number
  /** Facts still awaiting a human. The agent may LIST these; it can never confirm one (R30). */
  pendingCount: number
  /** Which fields contributed at least one rendered fact, in `COMPANY_FACT_FIELDS` order. */
  renderedFor: CompanyFactFieldKey[]
}

type SectionsPayload = Record<string, { fields?: Record<string, { value?: unknown }> }>

function readFieldValue(payload: unknown, key: CompanyFactFieldKey): unknown {
  if (!payload || typeof payload !== 'object') return undefined
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return undefined
  const sectionId = key.split('.')[0]
  const section = (sections as SectionsPayload)[sectionId]
  return section?.fields?.[key]?.value
}

/** Most recently confirmed first; facts with no timestamp sort last but are not dropped. */
function byNewestConfirmation(a: CompanyFact, b: CompanyFact): number {
  const at = a.confirmedAt ? Date.parse(a.confirmedAt) : 0
  const bt = b.confirmedAt ? Date.parse(b.confirmedAt) : 0
  return bt - at
}

/**
 * The confirmed company facts for a workspace, as a prompt block.
 *
 * Takes the guideline payload rather than a client, so the caller that already loaded the guideline
 * does not read it twice and the two cannot resolve different versions.
 */
export function resolveConfirmedFacts(guidelinePayload: unknown): ResolvedFacts {
  const perField: Array<{ key: CompanyFactFieldKey; facts: CompanyFact[] }> = []
  let totalConfirmed = 0
  let pendingCount = 0

  for (const key of COMPANY_FACT_FIELDS) {
    const value = readFieldValue(guidelinePayload, key)
    const confirmed = confirmedFacts(value).sort(byNewestConfirmation)
    pendingCount += pendingFacts(value).length
    totalConfirmed += confirmed.length
    if (confirmed.length > 0) perField.push({ key, facts: confirmed })
  }

  if (totalConfirmed === 0) {
    return { block: null, totalConfirmed: 0, rendered: 0, pendingCount, renderedFor: [] }
  }

  // Flatten newest-first ACROSS fields so the cap keeps the most recently vouched-for facts
  // regardless of which field they sit in, then regroup for rendering.
  const flat = perField
    .flatMap(({ key, facts }) => facts.map((f) => ({ key, fact: f })))
    .sort((a, b) => byNewestConfirmation(a.fact, b.fact))

  const kept: Array<{ key: CompanyFactFieldKey; fact: CompanyFact }> = []
  let chars = 0
  for (const entry of flat) {
    if (kept.length >= MAX_CONFIRMED_FACTS) break
    const cost = entry.fact.value.length + entry.fact.sourceUrl.length + 8
    if (chars + cost > MAX_CONFIRMED_FACTS_CHARS) break
    kept.push(entry)
    chars += cost
  }

  const grouped = new Map<CompanyFactFieldKey, CompanyFact[]>()
  for (const { key, fact } of kept) {
    const list = grouped.get(key) ?? []
    list.push(fact)
    grouped.set(key, list)
  }

  const lines: string[] = []
  for (const key of COMPANY_FACT_FIELDS) {
    const facts = grouped.get(key)
    if (!facts?.length) continue
    lines.push(`${FIELD_LABELS[key]}:`)
    // ENG-1526 — a fact confirmed from the knowledge shelf points at an in-app page, not the web.
    for (const f of facts) lines.push(`- ${f.value} (source: ${f.sourceUrl.startsWith('/') ? "the client's own material" : f.sourceUrl})`)
    lines.push('')
  }

  const omitted = totalConfirmed - kept.length
  if (omitted > 0) {
    // An EXPLICIT overflow note (KTD6). Without it the writer would read a truncated fact sheet as
    // a complete one, and confidently omit something the client confirmed.
    lines.push(
      `(${omitted} further confirmed fact${omitted === 1 ? '' : 's'} not shown here — this list is capped.)`,
    )
  }

  return {
    block: wrapUserContent('confirmed_company_facts', lines.join('\n').trim()),
    totalConfirmed,
    rendered: kept.length,
    pendingCount,
    renderedFor: [...grouped.keys()],
  }
}
