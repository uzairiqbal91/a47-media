/**
 * ENG-126 U5–U9 — the seam helper, the R17 re-entry guard, and the module-graph bound.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { FULL_AGGRESSION_CONFIG } from './config'
import { filterText } from './filter'
import { emptyRecord, hasFilteredMarker, readRecord, withFilterMetadata } from './record'
import { MAX_STRUCTURAL_REWRITES } from './rewrite-span'
import { createFilterBudget, createSeamBudget, filterAtSeam, filterFieldsAtSeam, type SeamContext } from './seam'
import type { SeamId } from './seam-ceilings'
import { SEAM_CEILINGS } from './seam-ceilings'
import {
  STORYBOARD_READER_FACING_PATHS,
  readSpokenScriptFields,
  readStoryboardField,
  writeSpokenScriptField,
  writeStoryboardField,
} from './seam-fields'

const SRC = resolve(__dirname, '../../..')

const context = (over: Partial<SeamContext> = {}): SeamContext => ({
  seam: over.seam ?? 'pipeline-text',
  surface: over.surface ?? 'written',
  workspaceId: over.workspaceId ?? null,
  // ENG-447: the fixture defaults to English so existing cases keep exercising the edit path; the
  // language-gate block below passes its own values explicitly.
  language: over.language === undefined ? 'en' : over.language,
  client: (over.client ?? {}) as SeamContext['client'],
  metadata: over.metadata ?? null,
  disclaimerTexts: over.disclaimerTexts ?? [],
  outletNames: over.outletNames ?? [],
  ...over,
})

const passthroughFilter = vi.fn(async (input: { text: string }) => ({
  text: `${input.text} [filtered]`,
  changed: true,
  record: emptyRecord({ filteredAt: '2026-08-04T00:00:00.000Z', configName: 'shipped', surface: 'written' }),
}))

const markerFor = (seam: SeamId) =>
  withFilterMetadata(
    {},
    emptyRecord({ filteredAt: '2026-08-03T00:00:00.000Z', configName: 'shipped', surface: 'written' }),
    seam,
  )

describe('R17 — re-entry is impossible, proved on the MARKER (AE12)', () => {
  it('returns the body byte-identical when the artifact already carries a marker', async () => {
    const alreadyFiltered = markerFor('pipeline-text')
    const filter = vi.fn()
    const result = await filterAtSeam('The team utilized a tool.', context({ metadata: alreadyFiltered, filter: filter as never }))
    expect(result.text).toBe('The team utilized a tool.')
    expect(result.skipped).toBe('re-entry')
    expect(filter).not.toHaveBeenCalled()
  })

  it('ONE seam’s marker does not disarm another seam on the same row', async () => {
    // `runs.metadata` is written by graphic-storyboard and then read by carousel and pipeline-text
    // in the SAME run. Unscoped, the first seam to run skipped every later one — so the carousel
    // copy a reader actually sees was returned as 're-entry' having never been scanned.
    const storyboardRan = markerFor('graphic-storyboard')
    for (const seam of ['carousel', 'pipeline-text', 'pipeline-audio'] as SeamId[]) {
      const result = await filterAtSeam('body', context({ seam, metadata: storyboardRan, filter: passthroughFilter as never }))
      expect(result.skipped, seam).toBeNull()
      expect(result.text, seam).toContain('[filtered]')
    }
  })

  it('preserves a sibling seam’s marker when writing its own', async () => {
    const storyboardRan = markerFor('graphic-storyboard')
    const result = await filterAtSeam('body', context({ seam: 'carousel', metadata: storyboardRan, filter: passthroughFilter as never }))
    expect(hasFilteredMarker(result.metadata, 'carousel')).toBe(true)
    expect(hasFilteredMarker(result.metadata, 'graphic-storyboard')).toBe(true)
  })

  it('filters a body carrying a model-emitted "Sources:" string but no marker', async () => {
    // Presence of the text is not proof of a prior pass — the bare substring is documented in
    // sources.ts as unsafe as a guard.
    const text = 'Follow us. Sources: link in bio.'
    const result = await filterAtSeam(text, context({ filter: passthroughFilter as never }))
    expect(result.skipped).toBeNull()
    expect(result.text).toContain('[filtered]')
  })

  it('holds at every seam, including the five that never receive a Sources footnote', async () => {
    for (const row of SEAM_CEILINGS) {
      const result = await filterAtSeam('body', context({ seam: row.seam, metadata: markerFor(row.seam) }))
      expect(result.skipped, row.seam).toBe('re-entry')
    }
  })

  it('round-trips at every seam: the marker one pass writes is the marker the next pass reads', async () => {
    // The old loop parameterised over a value `filterAtSeam` never read — the marker check runs
    // before `context.seam` is used — so eight iterations executed byte-identical code and were
    // reported as eight seams' worth of evidence. Writing then re-entering is the real property.
    for (const row of SEAM_CEILINGS) {
      const first = await filterAtSeam('body', context({ seam: row.seam, filter: passthroughFilter as never }))
      expect(hasFilteredMarker(first.metadata, row.seam), row.seam).toBe(true)
      const second = await filterAtSeam('body', context({ seam: row.seam, metadata: first.metadata }))
      expect(second.skipped, row.seam).toBe('re-entry')
    }
  })
})

describe('KTD18 — lensConstraints thread through the seam to the filter (ENG-250)', () => {
  // Driven through the REAL filter, not a spy: the defect this pins is the seam DROPPING the field
  // on the way into its one FilterInput literal, which a spy asserting "was called with" would
  // also catch — but the record assertion below additionally proves the constraints changed what
  // the scan measured, which is the property production needs.
  const ELEVEN_WORDS = 'One two three four five six seven eight nine ten eleven.'
  const constraints = {
    maxSentenceWords: 5,
    maxParagraphSentences: 4,
    forbidBodyQuestions: false,
    forbidBodyExclamations: false,
    questionExemption: null,
    exclamationExemption: null,
    derivedFields: [],
  }

  it('a supplied lens moves the thresholds the seam scans with', async () => {
    // Mutation that kills this: delete the `lensConstraints` forward in seam.ts's FilterInput
    // literal — the scan then runs at house defaults (20 words) and fires nothing.
    const withLens = await filterAtSeam(ELEVEN_WORDS, context({ lensConstraints: constraints }))
    expect(withLens.record?.fired.some((f) => f.patternId === 'lens-sentence-too-long')).toBe(true)
  })

  it('absent, the seam scans at house defaults — other seams pass nothing and stay there', async () => {
    const houseDefaults = await filterAtSeam(ELEVEN_WORDS, context())
    expect(houseDefaults.record?.fired.some((f) => f.patternId === 'lens-sentence-too-long')).toBe(false)
  })

  it('threads through the multi-field entry point too', async () => {
    const result = await filterFieldsAtSeam(
      [{ value: ELEVEN_WORDS }],
      context({ seam: 'carousel', lensConstraints: constraints }),
    )
    expect(result.records.some((r) => r.fired.some((f) => f.patternId === 'lens-sentence-too-long'))).toBe(true)
  })
})

describe('a filter failure does not fail generation', () => {
  it('persists the unfiltered body and records the failure', async () => {
    const result = await filterAtSeam(
      'The team utilized a tool.',
      context({
        filter: (async () => {
          throw new Error('rules module exploded')
        }) as never,
      }),
    )
    expect(result.text).toBe('The team utilized a tool.')
    expect(result.changed).toBe(false)
    // The failure is RECORDED, but NO marker is written.
    //
    // It used to stamp one, which turned a transient fault into a permanent exemption: the retry
    // read the marker, said 're-entry', and that artifact was never filterable again. A filter that
    // failed must leave the door open.
    expect(hasFilteredMarker(result.metadata, 'pipeline-text')).toBe(false)
    const retry = await filterAtSeam('The team utilized a tool.', context({ metadata: result.metadata, filter: passthroughFilter as never }))
    expect(retry.skipped).toBeNull()
    expect(retry.text).toContain('[filtered]')
  })

  it('skips the filter rather than applying a default ruleset when the guideline cannot be read', async () => {
    const filter = vi.fn()
    const result = await filterAtSeam(
      'The team utilized a tool.',
      context({
        workspaceId: 'ws-1',
        loadDeclaration: (async () => {
          throw new Error('guideline read failed')
        }) as never,
        filter: filter as never,
      }),
    )
    expect(result.text).toBe('The team utilized a tool.')
    expect(filter).not.toHaveBeenCalled()
  })
})

describe('the seam passes an in-filter deadline only where no route declares a ceiling (R26)', () => {
  it.each(SEAM_CEILINGS.map((r) => r.seam))('%s', async (seam) => {
    const row = SEAM_CEILINGS.find((r) => r.seam === seam)!
    let seen: { deadlineMs?: number } | undefined
    await filterAtSeam('body', {
      ...context({ seam }),
      filter: (async (input: { deadlineMs?: number }) => {
        seen = input
        return { text: 'body', changed: false, record: emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }) }
      }) as never,
    })
    if (row.inFilterDeadline) expect(seen?.deadlineMs).toBe(row.residualBudgetMs)
    else expect(seen?.deadlineMs).toBeUndefined()
  })
})

describe('field-level filtering (U6, U7)', () => {
  it('filters each field independently — a tell in field 3 does not alter field 1', async () => {
    const seen: string[] = []
    const result = await filterFieldsAtSeam(
      [{ value: 'one', charCap: 10 }, { value: 'two', charCap: 10 }, { value: 'three utilized', charCap: 20 }],
      {
        ...context({ seam: 'carousel' }),
        filter: (async (input: { text: string; charCap?: number }) => {
          seen.push(`${input.text}@${input.charCap}`)
          return {
            text: input.text.replace('utilized', 'used'),
            changed: input.text.includes('utilized'),
            record: emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }),
          }
        }) as never,
      },
    )
    expect(result.values).toEqual(['one', 'two', 'three used'])
    expect(seen).toEqual(['one@10', 'two@10', 'three utilized@20'])
  })

  it('checks the marker once for the whole artifact', async () => {
    const filter = vi.fn()
    const result = await filterFieldsAtSeam([{ value: 'a' }, { value: 'b' }], {
      ...context({ seam: 'carousel', metadata: markerFor('carousel') }),
      filter: filter as never,
    })
    expect(result.skipped).toBe('re-entry')
    expect(result.values).toEqual(['a', 'b'])
    expect(filter).not.toHaveBeenCalled()
  })

  it('keeps EVERY field’s record, not just the last — and an empty final field cannot erase them', async () => {
    // Each iteration used to overwrite `metadata` with that field's result, so a carousel persisted
    // the caption's record and dropped the ten slides'. Worse, an empty final field returns the
    // metadata untouched, so a blank caption erased the marker after ten fields were filtered.
    const result = await filterFieldsAtSeam(
      [{ value: 'one utilized' }, { value: 'two utilized' }, { value: '' }],
      {
        ...context({ seam: 'carousel' }),
        filter: (async (input: { text: string }) => ({
          text: input.text,
          changed: false,
          record: {
            ...emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }),
            fired: [{ patternId: 'banned-vocabulary' as const, instances: 1 }],
          },
        })) as never,
      },
    )
    expect(result.records).toHaveLength(2)
    expect(hasFilteredMarker(result.metadata, 'carousel')).toBe(true)
    const persisted = readRecord(result.metadata, 'carousel')
    const instances = persisted?.fired.find((f) => f.patternId === 'banned-vocabulary')?.instances
    expect(instances).toBe(2)
  })

  it('spends ONE rewrite budget across the artifact, not one per field', async () => {
    // The R26 cap is per PIECE. Per-call, a 21-field carousel re-armed 5 rewrites 21 times.
    let totalRewriteAttempts = 0
    await filterFieldsAtSeam(
      Array.from({ length: 6 }, (_, i) => ({ value: `field ${i} utilized a tool` })),
      {
        ...context({ seam: 'carousel' }),
        filter: (async (input: { budget?: { remainingRewrites: number } }) => {
          // Simulate one rewrite per field, decrementing the shared allowance.
          if (input.budget && input.budget.remainingRewrites > 0) {
            input.budget.remainingRewrites -= 1
            totalRewriteAttempts += 1
          }
          return { text: 'x', changed: false, record: emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }) }
        }) as never,
      },
    )
    expect(totalRewriteAttempts).toBe(MAX_STRUCTURAL_REWRITES)
    expect(totalRewriteAttempts).toBeLessThan(6)
  })

  it('does not let one field’s marker write make the next field look already-filtered', async () => {
    const calls: string[] = []
    await filterFieldsAtSeam([{ value: 'a' }, { value: 'b' }, { value: 'c' }], {
      ...context(),
      filter: (async (input: { text: string }) => {
        calls.push(input.text)
        return {
          text: input.text,
          changed: false,
          record: emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }),
        }
      }) as never,
    })
    expect(calls).toEqual(['a', 'b', 'c'])
  })
})

describe('U5 — the AUDIO branch must be ENTERED, not merely capable of being filtered', () => {
  // The defect this covers shipped past every unit test and was found by smoke test: the audio
  // seam was gated on `resolveArticleBody`, which resolves article shapes only, so a real audio row
  // (`{ script: { segments: [{ script, timing, segment_name }] } }`) resolved to null and the filter
  // never ran. The run completed, the output was fine, and nothing said the seam had been skipped.
  //
  // The old tests passed because they called the filter WITH `surface: 'spoken'`. That proves the
  // spoken rule set works. It says nothing about whether the audio branch ever reaches it.
  const realAudioShape = {
    script: {
      segments: [
        { script: 'Google just announced AI that utilized a new approach.', timing: '0:00–0:12', segment_name: 'Hook' },
        { script: 'They are calling it the agentic era.', timing: '0:12–0:24', segment_name: 'Turn' },
      ],
      sound_design: 'Neutral news bed throughout.',
    },
    quality_checks: { ok: true },
  }

  it('finds the spoken body in the shape production actually stores', () => {
    const fields = readSpokenScriptFields(realAudioShape)
    expect(fields).toHaveLength(2)
    expect(fields[0]!.value).toContain('utilized')
    expect(fields[0]!.path).toEqual(['script', 'segments', '0', 'script'])
  })

  it('reads ONLY the spoken line — timing, segment name and sound design are direction', () => {
    const values = readSpokenScriptFields(realAudioShape).map((f) => f.value)
    expect(values.join(' ')).not.toContain('0:00')
    expect(values.join(' ')).not.toContain('Hook')
    expect(values.join(' ')).not.toContain('Neutral news bed')
  })

  it('writes a filtered line back without disturbing the direction around it', () => {
    const next = writeSpokenScriptField(
      realAudioShape,
      ['script', 'segments', '0', 'script'],
      'Google just announced AI that used a new approach.',
    ) as typeof realAudioShape
    expect(next.script.segments[0]!.script).toContain('used a new approach')
    expect(next.script.segments[0]!.timing).toBe('0:00–0:12')
    expect(next.script.segments[0]!.segment_name).toBe('Hook')
    expect(next.script.sound_design).toBe('Neutral news bed throughout.')
    expect(next.script.segments[1]).toEqual(realAudioShape.script.segments[1])
  })

  it('finds nothing in an ARTICLE shape, so the two readers cannot both claim the same body', () => {
    expect(readSpokenScriptFields({ content: { body: 'An article body.' } })).toEqual([])
    expect(readSpokenScriptFields({ body: 'An article body.' })).toEqual([])
  })

  it('tolerates a malformed script rather than throwing mid-generation', () => {
    expect(readSpokenScriptFields({ script: 'a string' })).toEqual([])
    expect(readSpokenScriptFields({ script: { segments: 'not an array' } })).toEqual([])
    expect(readSpokenScriptFields({ script: { segments: [{ timing: '0:00' }] } })).toEqual([])
    expect(readSpokenScriptFields(null)).toEqual([])
  })
})

describe('R23 — the storyboard allowlist', () => {
  const storyboard = {
    caption: 'The caption delves into it.',
    pacing_notes: 'Delve here, then cut.',
    narrative_framework: 'Delve framing.',
    slides: [
      { headline: 'Delve headline', body: 'Delve body', art_direction: 'Delve direction' },
      { headline: 'Second', body: 'Second body' },
    ],
  }

  it('reads only reader-facing fields', () => {
    const fields = readStoryboardField(storyboard)
    const paths = fields.map((f) => f.path.join('.'))
    expect(paths).toContain('caption')
    expect(paths).toContain('slides.0.headline')
    expect(paths).toContain('slides.0.body')
    expect(paths).not.toContain('pacing_notes')
    expect(paths).not.toContain('narrative_framework')
    expect(paths.some((p) => p.includes('art_direction'))).toBe(false)
  })

  it('leaves a storyboard that gains an unknown key untouched, by construction (allowlist not denylist)', () => {
    const withNewField = { ...storyboard, brand_new_direction_field: 'Delve in the new field' }
    const paths = readStoryboardField(withNewField).map((f) => f.path.join('.'))
    expect(paths).not.toContain('brand_new_direction_field')
    // And the allowlist is a checked-in constant, so adding a path is a visible diff.
    expect(STORYBOARD_READER_FACING_PATHS.length).toBeGreaterThan(0)
  })

  it('returns nothing for a storyboard with no graphic structure', () => {
    expect(readStoryboardField(undefined)).toEqual([])
    expect(readStoryboardField(null)).toEqual([])
    expect(readStoryboardField('a string')).toEqual([])
  })

  it('writes a field back without touching the non-allowlisted subtree', () => {
    const next = writeStoryboardField(storyboard, ['slides', '0', 'headline'], 'Clean headline') as typeof storyboard
    expect(next.slides[0]!.headline).toBe('Clean headline')
    expect(next.pacing_notes).toBe(storyboard.pacing_notes)
    expect(next.slides[0]!.art_direction).toBe('Delve direction')
    expect(next.slides[1]).toEqual(storyboard.slides[1])
    // Byte-compare the non-allowlisted subtree.
    expect(JSON.stringify({ p: next.pacing_notes, n: next.narrative_framework })).toBe(
      JSON.stringify({ p: storyboard.pacing_notes, n: storyboard.narrative_framework }),
    )
  })

  it('creates no key that was not already there', () => {
    const next = writeStoryboardField(storyboard, ['does_not_exist'], 'x') as Record<string, unknown>
    expect('does_not_exist' in next).toBe(false)
    expect(next).toBe(storyboard)
  })

  it('does not mutate the artifact it was given', () => {
    writeStoryboardField(storyboard, ['caption'], 'changed')
    expect(storyboard.caption).toBe('The caption delves into it.')
  })
})

describe('module graph — the filter is imported only by enumerated seam modules', () => {
  /** Walk the real import graph rather than grepping for a helper name. */
  function importersOf(target: string): string[] {
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) {
          if (entry === 'node_modules' || entry === '.next') continue
          walk(full)
          continue
        }
        if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue
        const source = readFileSync(full, 'utf8')
        if (new RegExp(`from ['"][^'"]*${target}['"]`).test(source)) {
          hits.push(full.slice(SRC.length + 1))
        }
      }
    }
    walk(SRC)
    return hits.sort()
  }

  it('only the enumerated seam modules import the seam helper', () => {
    const allowed = [
      'app/api/podcasts/generate/route.ts',
      'lib/agent/video/build-storyboard.ts',
      'lib/ai/reel/write-explainer-script.ts',
      'lib/automation/pipeline.ts',
      'lib/story-studio/generate-narration.ts',
    ]
    const importers = importersOf('slop/seam').filter((f) => !f.startsWith('lib/content/slop/'))
    expect(importers).toEqual(allowed.sort())
  })

  it('nothing outside the slop module and the baseline script imports the filter directly', () => {
    const importers = importersOf('slop/filter').filter((f) => !f.startsWith('lib/content/slop/'))
    expect(importers).toEqual([])
  })
})

describe('ENG-447 U1 (KTD2) — the seam resolves its configuration from the platform switch', () => {
  const LIVE_WS = '33333333-4444-5555-6666-777777777777'
  const OTHER_WS = '88888888-9999-aaaa-bbbb-cccccccccccc'

  const withSwitch = async <T>(value: string | undefined, run: () => Promise<T>): Promise<T> => {
    const before = process.env.SLOP_FILTER_LIVE_WORKSPACES
    const beforeEnabled = process.env.SLOP_FILTER_LIVE_ENABLED
    if (value === undefined) {
      delete process.env.SLOP_FILTER_LIVE_ENABLED
      delete process.env.SLOP_FILTER_LIVE_WORKSPACES
    } else {
      process.env.SLOP_FILTER_LIVE_ENABLED = 'true'
      process.env.SLOP_FILTER_LIVE_WORKSPACES = value
    }
    try {
      return await run()
    } finally {
      if (beforeEnabled === undefined) delete process.env.SLOP_FILTER_LIVE_ENABLED
      else process.env.SLOP_FILTER_LIVE_ENABLED = beforeEnabled
      if (before === undefined) delete process.env.SLOP_FILTER_LIVE_WORKSPACES
      else process.env.SLOP_FILTER_LIVE_WORKSPACES = before
    }
  }

  /** Captures the config the seam handed the filter. */
  const spyFilter = () =>
    vi.fn(async (input: { text: string; config?: { name: string } }) => ({
      text: input.text,
      changed: false,
      record: emptyRecord({
        filteredAt: '2026-08-29T00:00:00.000Z',
        configName: input.config?.name ?? 'shipped',
        surface: 'written' as const,
      }),
    }))

  it('passes the live config for a listed workspace and the shipped one for everybody else', async () => {
    await withSwitch(LIVE_WS, async () => {
      const filter = spyFilter()
      await filterAtSeam('body', context({ workspaceId: LIVE_WS, declaration: {}, filter: filter as never }))
      expect(filter.mock.calls[0]![0].config?.name).toBe('live')

      const other = spyFilter()
      await filterAtSeam('body', context({ workspaceId: OTHER_WS, declaration: {}, filter: other as never }))
      expect(other.mock.calls[0]![0].config?.name).toBe('shipped')

      // A path that cannot say whose prose it is holding does not edit it.
      const anonymous = spyFilter()
      await filterAtSeam('body', context({ workspaceId: null, declaration: {}, filter: anonymous as never }))
      expect(anonymous.mock.calls[0]![0].config?.name).toBe('shipped')
    })
  })

  it('with the switch unset every workspace gets the shipped config', async () => {
    await withSwitch(undefined, async () => {
      const filter = spyFilter()
      await filterAtSeam('body', context({ workspaceId: LIVE_WS, declaration: {}, filter: filter as never }))
      expect(filter.mock.calls[0]![0].config?.name).toBe('shipped')
    })
  })

  it('a declaration-load failure under the live switch records configName live, not shipped', async () => {
    // The failure records are the operator's only trace when a client complains. Stamping a
    // hard-coded 'shipped' on them would tell whoever reads the record that the piece went through
    // the old, record-only path — the exact opposite of what happened — and the tile, which keeps
    // only live-config records, would drop the failure from its "left in" count entirely.
    await withSwitch(LIVE_WS, async () => {
      const loadDeclaration = vi.fn(async () => {
        throw new Error('guideline read failed')
      })
      const result = await filterAtSeam(
        'body',
        context({ workspaceId: LIVE_WS, loadDeclaration: loadDeclaration as never, filter: vi.fn() as never }),
      )
      const record = readRecord(result.metadata, 'pipeline-text')
      expect(record?.configName).toBe('live')
      expect(record?.refusals[0]?.guard).toBe('declaration-load-failed')
    })
  })

  it('a filter crash under the live switch records configName live', async () => {
    await withSwitch(LIVE_WS, async () => {
      const filter = vi.fn(async () => {
        throw new Error('boom')
      })
      const result = await filterAtSeam(
        'body',
        context({ workspaceId: LIVE_WS, declaration: {}, filter: filter as never }),
      )
      const record = readRecord(result.metadata, 'pipeline-text')
      expect(record?.configName).toBe('live')
      expect(record?.refusals[0]?.guard).toBe('filter-failed')
    })
  })

  it('the multi-field path resolves the config once and stamps its failures too', async () => {
    await withSwitch(LIVE_WS, async () => {
      const filter = spyFilter()
      const result = await filterFieldsAtSeam(
        [{ value: 'slide one' }, { value: 'slide two' }],
        context({ seam: 'carousel', workspaceId: LIVE_WS, declaration: {}, filter: filter as never }),
      )
      expect(result.records.every((r) => r.configName === 'live')).toBe(true)

      const loadDeclaration = vi.fn(async () => {
        throw new Error('guideline read failed')
      })
      const failed = await filterFieldsAtSeam(
        [{ value: 'slide one' }],
        context({ seam: 'carousel', workspaceId: LIVE_WS, loadDeclaration: loadDeclaration as never }),
      )
      expect(readRecord(failed.metadata, 'carousel')?.configName).toBe('live')
    })
  })

  it('a multi-field artifact’s merged record sums words and unions the shipped tells', async () => {
    const perField = vi.fn(async (input: { text: string }) => ({
      text: input.text,
      changed: false,
      record: {
        ...emptyRecord({ filteredAt: '2026-08-29T00:00:00.000Z', configName: 'live', surface: 'written' as const }),
        words: 10,
        shippedFired: [{ patternId: 'em-dash' as const, instances: 1 }],
      },
    }))
    const result = await filterFieldsAtSeam(
      [{ value: 'a' }, { value: 'b' }, { value: 'c' }],
      context({ seam: 'carousel', declaration: {}, filter: perField as never }),
    )
    const merged = readRecord(result.metadata, 'carousel')
    expect(merged?.words).toBe(30)
    expect(merged?.shippedFired).toEqual([{ patternId: 'em-dash', instances: 3 }])
  })
})

describe('ENG-447 U3 (R14, KTD8) — a non-English piece is recorded and never edited', () => {
  const spyFilter = () =>
    vi.fn(async (input: { text: string; language?: string | null }) => ({
      text: input.text,
      changed: false,
      record: emptyRecord({ filteredAt: '2026-08-29T00:00:00.000Z', configName: 'shipped', surface: 'written' as const }),
    }))

  it('threads the seam’s language through to the filter', async () => {
    const filter = spyFilter()
    await filterAtSeam('body', context({ language: 'ms', declaration: {}, filter: filter as never }))
    expect(filter.mock.calls[0]![0].language).toBe('ms')
  })

  it('AE6: a Malay piece with two em dashes comes back byte-identical, both instances recorded', async () => {
    // Under the LIVE switch, so the byte-identity is the language gate's doing and not the shipped
    // config's. The same text in English would lose both dashes.
    process.env.SLOP_FILTER_LIVE_ENABLED = 'true'
    process.env.SLOP_FILTER_LIVE_WORKSPACES = '*'
    const text = 'Bank Negara menaikkan kadar — satu langkah jarang. Pasaran jatuh — dagangan berhenti.'
    const result = await filterAtSeam(
      text,
      context({ language: 'ms', declaration: {}, workspaceId: 'ws-1' }),
    )
    delete process.env.SLOP_FILTER_LIVE_ENABLED
    delete process.env.SLOP_FILTER_LIVE_WORKSPACES
    expect(result.text).toBe(text)
    expect(result.changed).toBe(false)
    const record = readRecord(result.metadata, 'pipeline-text')
    const dashes = record?.unfiltered.filter((u) => u.patternId === 'em-dash') ?? []
    expect(dashes).toHaveLength(2)
    expect(dashes.every((d) => d.reason === 'non-english')).toBe(true)
  })

  it('an unknown language fails CLOSED: null behaves exactly as a foreign one', async () => {
    // A path that cannot say what language it is holding must not apply English rules to it. The
    // catalogue's lexicons, its sentence splitter and its casing rules are all English-shaped, and
    // "unknown" is the state a new locale arrives in.
    //
    // Run with the LIVE switch on, because that is the only state in which the gate does any work:
    // under the shipped config nothing edits whatever the language is, and a green test there would
    // prove nothing at all.
    process.env.SLOP_FILTER_LIVE_ENABLED = 'true'
    process.env.SLOP_FILTER_LIVE_WORKSPACES = '*'
    try {
      const text = 'The budget passed — a signal to markets.'
      for (const language of [null, 'ms', 'ar', 'zh']) {
        const result = await filterAtSeam(text, context({ language, declaration: {}, workspaceId: 'ws-1' }))
        expect(result.text, String(language)).toBe(text)
      }
      // ...and English DOES edit, so the gate is not vacuous.
      const english = await filterAtSeam(text, context({ language: 'en', declaration: {}, workspaceId: 'ws-1' }))
      expect(english.text).toBe('The budget passed, a signal to markets.')
    } finally {
      delete process.env.SLOP_FILTER_LIVE_ENABLED
      delete process.env.SLOP_FILTER_LIVE_WORKSPACES
    }
  })
})

describe('ENG-447 U6 (KTD3, KTD5) — stages, and one clock for the seam', () => {
  const withLive = async <T,>(run: () => Promise<T>): Promise<T> => {
    process.env.SLOP_FILTER_LIVE_ENABLED = 'true'
    process.env.SLOP_FILTER_LIVE_WORKSPACES = '*'
    try {
      return await run()
    } finally {
      delete process.env.SLOP_FILTER_LIVE_ENABLED
      delete process.env.SLOP_FILTER_LIVE_WORKSPACES
    }
  }

  it("stages: 'deterministic' applies the swaps and makes NO model call", async () => {
    await withLive(async () => {
      const rewrite = vi.fn(async () => {
        throw new Error('the sentence rewriter must not run on an article')
      })
      const text = 'It arrived \u2014 finally. Talks collapsed \u2014 the company withdrew.'
      const result = await filterAtSeam(
        text,
        context({ workspaceId: 'ws-1', declaration: {}, stages: 'deterministic' }),
      )
      // The free swap landed…
      expect(result.text).toContain('It arrived, finally.')
      // …and the structural dash is still there, recorded, waiting for the loop.
      expect(result.text).toContain('—')
      expect(rewrite).not.toHaveBeenCalled()
      const record = readRecord(result.metadata, 'pipeline-text')
      expect(record?.rewrites.attempted).toBe(0)
      expect(record?.unfiltered.some((u) => u.patternId === 'em-dash')).toBe(true)
    })
  })

  it('ENG-457: the LIVE config makes no model call on any surface, whatever `stages` says', async () => {
    // ENG-447 ran the sentence rewriter on short pieces. The R16 voice measurement returned
    // NO-DIRECTION overall, and splitting the pairs put the harm on the model-rewrite side
    // (q = 0.667) while swaps alone were a coin flip (q = 0.500). `structuralStage: false` on the
    // live config is that result expressed as data.
    await withLive(async () => {
      const rewrite = vi.fn(async () => {
        throw new Error('the live config must not reach a model')
      })
      const text = 'It arrived \u2014 finally. Talks collapsed \u2014 the company withdrew.'
      const result = await filterAtSeam(
        text,
        context({ workspaceId: 'ws-1', declaration: {}, filter: undefined, stages: 'both' }),
      )
      const record = readRecord(result.metadata, 'pipeline-text')
      expect(record?.rewrites.attempted).toBe(0)
      expect(rewrite).not.toHaveBeenCalled()
      // …and the swap still landed, so this is not "nothing happens".
      expect(result.text).toContain('It arrived, finally.')
    })
  })

  it('the rewriter is still REACHABLE under a config that permits it — the flag is not vacuous', async () => {
    // Without this, `structuralStage: false` would be indistinguishable from a rewriter that is
    // broken or unwired everywhere.
    const result = await filterText({
      text: 'Analysts say the market will move in every ministry across the country today.',
      surface: 'written',
      config: FULL_AGGRESSION_CONFIG,
      language: 'en',
      disclaimerTexts: [],
      outletNames: [],
      rewrite: (async (r: { sentence: string }) => ({
        outcome: { status: 'rewritten' as const, sentence: r.sentence.replace('Analysts say ', '') },
        recorded: [],
      })) as never,
    })
    expect(result.record.rewrites.attempted).toBeGreaterThan(0)
  })

  it('one budget shared across two calls decrements ONCE, not twice', async () => {
    // KTD5's claim, at the level the seam can prove: a budget threaded through two calls carries
    // its spend between them. Two budgets would hand the second call a full allowance.
    // Uses FULL_AGGRESSION, because the LIVE config no longer makes a model call at all (ENG-457)
    // and a budget that is never spent cannot demonstrate that it is shared.
    const budget = createFilterBudget(45_000)
    const before = budget.remainingRewrites
    const flagged = 'Analysts say the market will move in every ministry across the country. '
    const stub = (async (r: { sentence: string }) => ({
      outcome: { status: 'rewritten' as const, sentence: r.sentence },
      recorded: [],
    })) as never
    for (let i = 0; i < 2; i += 1) {
      await filterText({
        text: flagged.repeat(2),
        surface: 'written',
        config: FULL_AGGRESSION_CONFIG,
        language: 'en',
        disclaimerTexts: [],
        outletNames: [],
        budget,
        rewrite: stub,
      })
    }
    expect(budget.remainingRewrites).toBeLessThan(before)
    // Both calls spent from the SAME allowance: four flagged sentences against a cap of five means
    // the second call must have found less than a full allowance waiting for it.
    expect(before - budget.remainingRewrites).toBeGreaterThan(2)
  })
})

describe('ENG-447 U6 — createSeamBudget', () => {
  it('gives a seam with an in-filter deadline a real clock, and one without none', () => {
    const budget = createSeamBudget('pipeline-text')
    expect(budget.deadlineAt).toBeGreaterThan(Date.now())
    expect(budget.remainingRewrites).toBeGreaterThan(0)
  })

  it('throws for a seam with no ceiling row rather than defaulting to a budget', () => {
    // `ceilingFor`'s own discipline, carried through: a seam nobody sized is a seam nobody may
    // spend against, and a default budget here would be a number with no evidence behind it.
    expect(() => createSeamBudget('not-a-seam' as SeamId)).toThrow(/no ceiling-table row/)
  })
})
