/**
 * ENG-404 U6 (R9, R10, R12; KTD5) — what the writer actually read, recorded as a byproduct of
 * assembling the prompt.
 *
 * ─── References, never value copies ───
 *
 * Every entry names a SOURCE ROW and its version. It never copies the text. Two reasons, and the
 * second is the one that has already cost this codebase:
 *
 *   1. A JSONB copy of the prompt would be a second, silently diverging record of the same thing.
 *      This repo's caches drift within a day — the Definitive-flag incident is the precedent.
 *   2. The panel's job is to answer "did my edit reach the writer?", and a value copy answers a
 *      different question ("what did the text say then?"). A version id can be compared against
 *      what is current; a blob cannot.
 *
 * ─── Why some entries carry a content hash instead of a version ───
 *
 * Not every standing input is a row. The recent-production block is COMPUTED from a query at
 * assembly time and has no version of its own, so it stamps a hash of what it rendered. Without
 * that it would be the one input the panel could say nothing about — and an input the panel cannot
 * describe is indistinguishable, to an operator, from one that is not being read at all.
 *
 * ─── Why the guideline entry is identity-plus-hash ───
 *
 * The editorial guideline row MUTATES IN PLACE: an edit changes the text under a stable version id.
 * So its id alone cannot tell you whether the text that fed a piece is the text there now. The hash
 * is the only durable content anchor, and the panel must render it as identity-plus-hash rather
 * than as a link implying today's text is what the writer read.
 */
import { createHash } from 'node:crypto'

/** The standing inputs an operator can ask about (R9). One key per prompt section. */
export const WRITER_INPUT_SECTIONS = [
  'language',
  'house_lens',
  'brand_kit',
  'visual_identity',
  /** ENG-1547 — the brand's style sets and the topics they are for. */
  'style_sets',
  'editorial_guideline',
  'learned_rules',
  'recent_production',
  'custom_instructions',
  'desk_habits',
  'confirmed_facts',
  /** ENG-1504 — the notes reviewers left when approving ("keep doing"). */
  'approval_notes',
  /** ENG-1527 — what the client knows, from their knowledge shelf (background, never a source). */
  'knowledge_brief',
] as const

export type WriterInputSection = (typeof WRITER_INPUT_SECTIONS)[number]

export interface WriterInputEntry {
  /** Which prompt section this is. */
  section: WriterInputSection
  /** Operator-facing name — the panel renders this, not the key. */
  label: string
  /** Did this section reach the prompt at all? A recorded absence is information (AE9 relies on it). */
  present: boolean
  /** The row this section came from, when it has one. */
  sourceTable?: string | null
  sourceId?: string | null
  /** The row's version, when it is versioned. */
  version?: number | null
  /** When that row was last saved. The panel compares this against the last generation. */
  savedAt?: string | null
  /**
   * A hash of the rendered text, for a section whose source MUTATES IN PLACE (the guideline) or has
   * no row at all (the recent-production block). Never a substitute for an id where an id exists.
   */
  contentHash?: string | null
}

export interface WriterInputManifest {
  /** Which surface assembled this prompt. The panel says so, because the two read different things. */
  surface: 'chat_turn' | 'pipeline_writer'
  /** Bumped when the manifest's own shape changes, so an old record is never read as a new one. */
  manifestVersion: 1
  entries: WriterInputEntry[]
}

/** Stable content hash for a computed or in-place-mutating block. */
export function hashPromptBlock(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)
}

/**
 * Collects entries while a prompt is being assembled.
 *
 * Deliberately a collector rather than a second pass over the finished prompt: a second pass would
 * have to re-derive which row produced which section, which is exactly the kind of parallel
 * reconstruction that drifts from the thing it describes. The assembler records what it used, as it
 * uses it.
 */
export class WriterInputCollector {
  private readonly entries = new Map<WriterInputSection, WriterInputEntry>()

  constructor(private readonly surface: WriterInputManifest['surface']) {}

  /** Record a section that reached the prompt. */
  record(entry: Omit<WriterInputEntry, 'present'> & { present?: boolean }): void {
    this.entries.set(entry.section, { present: true, ...entry })
  }

  /**
   * Record a section that did NOT reach the prompt.
   *
   * Absence is recorded on purpose. "The guideline is not in this piece's manifest" and "this piece
   * predates recording" are different answers, and a panel that cannot tell them apart is the
   * invisible-dead-edit problem again, one level up.
   */
  absent(section: WriterInputSection, label: string): void {
    if (this.entries.has(section)) return
    this.entries.set(section, { section, label, present: false })
  }

  build(): WriterInputManifest {
    // Ordered by the canonical section list, not by insertion, so two assemblies of the same
    // workspace produce byte-identical manifests and a diff means a real change.
    const ordered = WRITER_INPUT_SECTIONS.map((s) => this.entries.get(s)).filter(
      (e): e is WriterInputEntry => e !== undefined,
    )
    return { surface: this.surface, manifestVersion: 1, entries: ordered }
  }
}

/** The entry for one section, or undefined. Used by the panel and by the agent's read tool. */
export function findEntry(
  manifest: WriterInputManifest | null | undefined,
  section: WriterInputSection,
): WriterInputEntry | undefined {
  return manifest?.entries.find((e) => e.section === section)
}
