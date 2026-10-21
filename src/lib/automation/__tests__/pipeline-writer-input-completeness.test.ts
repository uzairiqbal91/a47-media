import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  WRITER_INPUT_SECTIONS,
  WriterInputCollector,
  type WriterInputSection,
} from '@/lib/agent/writer-input-manifest'

/**
 * ENG-459 — the pipeline writer decides about EVERY declared section, and says so.
 *
 * The defect this pins: `writer-input-manifest.ts` declared ten sections and the pipeline path
 * instrumented four, so six were recorded neither present nor absent. Across all 249 production
 * records ENG-408 examined, those six appeared in zero. The verdicts were right — none of them
 * reaches the article writer's prompt — but the record could not say so, and "not read by this
 * surface" and "never measured" rendered identically. That is the invisible-dead-edit problem the
 * manifest's own docblock says recorded absence exists to prevent, one level up.
 *
 * Why this is a SOURCE-TEXT test. The collector lives inside `generateContentForRun`, several
 * hundred lines into a function that needs a run, a workspace, a lens, a guideline and a live
 * model call before it reaches the block. A behavioural test would mock all of that and then
 * assert on the mock's shape rather than the pipeline's. The thing that actually rots here is
 * someone adding an eleventh section to WRITER_INPUT_SECTIONS and never touching the pipeline —
 * and reading the source is what catches that, at the moment it happens, for free.
 *
 * Precedent for the idiom: `pipeline-content-class.test.ts`, which reads the real write sites and
 * gate-read selects for the same reason.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

/**
 * The pipeline's collector block, sliced from its construction to the insert that follows it.
 * Slicing rather than searching the whole file matters: `pipeline.ts` mentions several of these
 * section names elsewhere (the carousel path reads a brand kit), so a whole-file grep would pass
 * on a mention that has nothing to do with the manifest.
 */
function pipelineCollectorBlock(): string {
  const src = read('src/lib/automation/pipeline.ts')
  const start = src.indexOf("new WriterInputCollector('pipeline_writer')")
  expect(start, 'pipeline no longer constructs a pipeline_writer collector').toBeGreaterThan(-1)
  const end = src.indexOf('// Insert content output.', start)
  expect(end, 'the collector block no longer ends at the content_outputs insert').toBeGreaterThan(
    start,
  )
  return src.slice(start, end)
}

/**
 * The sections this surface genuinely assembles. The rest it deliberately does not read.
 * ENG-892 added `learned_rules`: the client's lessons ride `brand_context_cache` into every writer.
 */
const READ_BY_PIPELINE_WRITER: WriterInputSection[] = [
  'language',
  'house_lens',
  'editorial_guideline',
  'confirmed_facts',
  'learned_rules',
  // ENG-1504 — the approval notes ride `brand_context_cache` with the lessons.
  'approval_notes',
  // ENG-1527 — and so do the knowledge brief and the desk's instructions and habits.
  'knowledge_brief',
  'custom_instructions',
  'desk_habits',
]

describe('the pipeline writer accounts for every declared writer-input section', () => {
  it('names all ten sections in its collector block', () => {
    const block = pipelineCollectorBlock()
    const missing = WRITER_INPUT_SECTIONS.filter((s) => !block.includes(`'${s}'`))

    expect(
      missing,
      `pipeline.ts's collector never mentions: ${missing.join(', ')}. Every section in `
        + 'WRITER_INPUT_SECTIONS must be recorded or explicitly marked absent here, or a reader of '
        + 'the record cannot tell "this surface does not use it" from "nobody measured it".',
    ).toEqual([])
  })

  /**
   * The guard above is only worth having if it can fail. A test that greps for ten strings in a
   * 3,000-line file would pass on almost any text, so prove the slice is tight enough to notice a
   * real omission before trusting it.
   */
  it('would fail if a section were dropped from the block (non-vacuity)', () => {
    const block = pipelineCollectorBlock()
    for (const section of WRITER_INPUT_SECTIONS) {
      const withoutIt = block.split(`'${section}'`).join("'__removed__'")
      const missing = WRITER_INPUT_SECTIONS.filter((s) => !withoutIt.includes(`'${s}'`))
      expect(
        missing,
        `removing ${section} from the block did not make the completeness check fail — the check `
          + 'is matching something other than this section id',
      ).toEqual([section])
    }
  })

  /**
   * The six are absent for a DIFFERENT REASON than `confirmed_facts`, and the entry shape has only
   * a boolean, so the label is the only place that difference can live. `get_writer_inputs` hands
   * these entries to a model that answers "did my edit reach that piece?" — a bare "Brand kit /
   * not set" would have it send an operator to fill in a field that changes nothing here.
   */
  it('marks the sections it does not read as not read, rather than merely unset', () => {
    const block = pipelineCollectorBlock()
    const notRead = WRITER_INPUT_SECTIONS.filter((s) => !READ_BY_PIPELINE_WRITER.includes(s))

    for (const section of notRead) {
      const call = block.match(
        new RegExp(`absent\\(\\s*'${section}',\\s*(?:\\n\\s*)?'([^']*)'`),
      )
      expect(call, `${section} is named in the block but not via a writerInputs.absent(...) call`)
        .not.toBeNull()
      expect(
        call?.[1],
        `${section}'s label must say this surface does not read it, not just that it is unset`,
      ).toContain('not read by the article writer')
    }
  })

  it('does not label a section the pipeline genuinely reads as "not read"', () => {
    const block = pipelineCollectorBlock()
    for (const section of READ_BY_PIPELINE_WRITER) {
      const absentCall = block.match(
        new RegExp(`absent\\(\\s*'${section}',\\s*(?:\\n\\s*)?'([^']*)'`),
      )
      // These four DO have absent() arms — an empty guideline, a run with no lens. Those arms are
      // correct and must not be relabelled: they mean "read, and there was nothing", which is the
      // opposite claim to the six above.
      if (absentCall) {
        expect(
          absentCall[1],
          `${section} is read by this surface — its absence means "nothing to send", so it must `
            + 'not claim the writer never reads it',
        ).not.toContain('not read by the article writer')
      }
    }
  })
})

describe('WriterInputCollector', () => {
  it('emits an entry for every declared section once all ten are accounted for', () => {
    const c = new WriterInputCollector('pipeline_writer')
    for (const section of WRITER_INPUT_SECTIONS) c.absent(section, `${section} label`)

    const manifest = c.build()
    expect(manifest.entries).toHaveLength(WRITER_INPUT_SECTIONS.length)
    // Canonical order, not insertion order — two assemblies of the same workspace must produce
    // byte-identical manifests so that a diff means a real change.
    expect(manifest.entries.map((e) => e.section)).toEqual([...WRITER_INPUT_SECTIONS])
    expect(manifest.entries.every((e) => e.present === false)).toBe(true)
  })

  it('keeps a recorded presence when a later absent() names the same section', () => {
    // The pipeline's six absent() calls run AFTER its record() calls. If absent() could overwrite,
    // adding them would have silently blanked the four inputs that do reach the writer — the fix
    // would have caused the very blindness it was written to remove.
    const c = new WriterInputCollector('pipeline_writer')
    c.record({ section: 'house_lens', label: 'House Lens', version: 3 })
    c.absent('house_lens', 'House Lens (not read by the article writer)')

    const entry = c.build().entries.find((e) => e.section === 'house_lens')
    expect(entry?.present).toBe(true)
    expect(entry?.version).toBe(3)
  })
})
