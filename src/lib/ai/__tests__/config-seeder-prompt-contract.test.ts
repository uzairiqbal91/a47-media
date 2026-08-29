/**
 * The Config Seeder's OUTPUT_OVERRIDE must describe EVERY control kind the spec declares.
 *
 * A control kind the spec has and the prompt does not is a silent, total block on generating a
 * rulebook, and it fails at the far end of a 30-second model call: the model invents a shape for
 * the kind nobody described, the validator rejects it, and the run row records a refusal. That is
 * exactly how `fact_list` shipped — §20 was added to the spec, rule 2's list of kinds was not
 * touched, and the model answered with `{ fact, source }` where the code requires
 * `{ id, value, sourceUrl, marker }`.
 *
 * It stayed invisible for eleven days because the two clients seeded in that window both got away
 * with it — one where the model emitted empty fact lists (an empty list is trivially valid) and
 * one where it skipped §20 entirely (the section is `optionalInLegacyPayloads`). The first client
 * whose inputs were rich enough for the model to actually WRITE facts was blocked for an hour
 * across eight identical retries.
 *
 * So the assertion is set-level, not a spot check for `fact_list`: the next control kind added to
 * the spec fails here, at `npm test`, instead of on a live client.
 */
import { describe, expect, it } from 'vitest'

import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { COMPANY_FACT_FIELDS } from '@/lib/clients/company-facts'

const CONTRACT = CONFIG_SEEDER_PROMPT.slice(
  CONFIG_SEEDER_PROMPT.indexOf('## OUTPUT_OVERRIDE — RUNTIME CONTRACT'),
)

describe('Config Seeder output contract', () => {
  it('is appended to the doc-authored prompt', () => {
    expect(CONTRACT.length).toBeGreaterThan(0)
  })

  it('describes the value shape of every control kind the spec declares', () => {
    const declared = new Set(
      EDITORIAL_GUIDELINE_SECTION_SPEC.flatMap((s) => s.fields.map((f) => f.control)),
    )
    expect(declared.size).toBeGreaterThan(0)

    const undescribed = [...declared].filter((kind) => !CONTRACT.includes(kind))
    expect(undescribed).toEqual([])
  })

  it('names the four keys a company fact must carry', () => {
    // The names themselves are the contract — the model got `fact`/`source` wrong precisely
    // because the prompt never wrote `value`/`sourceUrl` down.
    for (const key of ['"id"', '"value"', '"sourceUrl"', '"marker"']) {
      expect(CONTRACT).toContain(key)
    }
  })

  it('tells the seeder to leave fact lists empty for the cited research pass to fill', () => {
    expect(CONTRACT).toMatch(/fact_list[^]*EMPTY array|EMPTY array[^]*fact_list/)
    // Guards the reason, not just the instruction: without it, a future editor reads "emit []" as
    // an arbitrary rule and deletes it.
    expect(CONTRACT).toContain('sourceUrl')
    expect(CONTRACT).toMatch(/research pass|web-research pass/)
  })

  it('still declares the company-fact fields as spec fields the seeder must emit', () => {
    // Empty is not absent. The merge patches `section_20.<field>` in place, so the fields have to
    // exist in the seeded payload for a later research sweep to write into.
    const specKeys = new Set(
      EDITORIAL_GUIDELINE_SECTION_SPEC.flatMap((s) => s.fields.map((f) => f.key)),
    )
    for (const key of COMPANY_FACT_FIELDS) expect(specKeys.has(key)).toBe(true)
  })
})
