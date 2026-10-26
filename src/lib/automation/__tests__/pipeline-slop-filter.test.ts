/**
 * ENG-126 U5/U6/U7 — the pipeline seams' WIRING (R14, R15, R17, KTD5).
 *
 * WHY THIS ASSERTS ON SOURCE STRUCTURE
 * ------------------------------------
 * The filter's behaviour is tested where it lives — `filter.test.ts`, `seam.test.ts`,
 * `deterministic.test.ts`. What those cannot see is the one thing that makes the seams correct:
 * WHERE the call sits relative to the other body-mutating passes. `generateContentForRun` needs a
 * run row, a storyboard artifact, a lens version, a format spec and an OpenRouter response before
 * it reaches the insertion point, and a harness that mocks all five would be asserting its own
 * mocks' ordering rather than the pipeline's.
 *
 * So these assert the ORDER in the module, which is the fact at issue, and they are deliberately
 * structural rather than comment-matching: each looks for the call expression, not for the prose
 * next to it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const PIPELINE = readFileSync(resolve(__dirname, '../pipeline.ts'), 'utf8')

const indexOfAll = (needle: string): number[] => {
  const out: number[] = []
  let at = PIPELINE.indexOf(needle)
  while (at !== -1) {
    out.push(at)
    at = PIPELINE.indexOf(needle, at + 1)
  }
  return out
}

const firstIndex = (needle: string): number => {
  const at = PIPELINE.indexOf(needle)
  expect(at, `pipeline.ts no longer contains ${needle}`).toBeGreaterThan(-1)
  return at
}

describe('U5 — the text/audio seam sits between the placeholder strip and the Sources append (KTD5)', () => {
  it('filters AFTER the inline-image placeholder strip', () => {
    // Anchored on the CALL, not the identifier: `firstIndex('stripInlineImagePlaceholders')` matched
    // the IMPORT at the top of the file, which is before everything, so this could only fail if the
    // import were deleted.
    expect(firstIndex('stripInlineImagePlaceholders(resolvedBody.body)')).toBeLessThan(firstIndex('const seamContext = {'))
  })

  it('filters BEFORE the Sources footnote is appended', () => {
    // R7's footnote clause has nothing to protect at this seam precisely because the footnote does
    // not exist yet — and the claim check judges the string that actually ships.
    expect(firstIndex('const seamContext = {')).toBeLessThan(firstIndex('appendFootnoteToTextContent(parsed'))
  })

  it('filters BEFORE the content_outputs insert, so the persisted body is the filtered one', () => {
    expect(firstIndex('const seamContext = {')).toBeLessThan(firstIndex(".from('content_outputs')"))
  })

  it('reaches the SPOKEN body shape too, not only the article one', () => {
    // The seam was gated on `resolveArticleBody` alone, which resolves article shapes only, so an
    // audio row never entered the filter at all — caught by smoke test, not by a unit test.
    expect(PIPELINE).toContain('readSpokenScriptFields(parsed)')
    expect(PIPELINE).toContain('writeSpokenScriptField(next, field.path, value)')
    // Both readers run under the SAME seam context, so neither can drift from the other's gating.
    const seamAt = firstIndex('const seamContext = {')
    const region = PIPELINE.slice(seamAt, firstIndex('appendFootnoteToTextContent(parsed'))
    expect(region).toContain('resolveArticleBody(parsed)')
    expect(region).toContain('readSpokenScriptFields(parsed)')
  })

  it('gates the rule set on the format fork — written for text, spoken for audio and video', () => {
    // The insertion point sits AFTER the fork, so audio and generic-video bodies flow through it.
    expect(PIPELINE).toContain("seam: (isTextFormat ? 'pipeline-text' : 'pipeline-audio')")
    expect(PIPELINE).toContain("surface: (isTextFormat ? 'written' : 'spoken')")
  })

  it('resolves the body through the existing resolver and writes back through its counterpart', () => {
    // Window widened for the ENG-250 enforcement + shared-declaration blocks between resolve and
    // write-back, and again for the note pinning the enforcement gate as NOT prompt-overridable.
    // The guard's claim is that both calls live inside the seam block; the width only has to keep
    // pace with what legitimately sits between them.
    // Asserted as ORDERING rather than a fixed-width slice: the window version had to be widened
    // twice already, and ENG-447 added a third block between the two calls. A byte budget is not a
    // structural claim.
    const seamAt = firstIndex('const seamContext = {')
    const resolve = PIPELINE.indexOf('resolveArticleBody(parsed)', seamAt)
    const writeBack = PIPELINE.indexOf('replaceArticleBody(parsed, resolvedBody, bodyForFilter)', seamAt)
    expect(resolve).toBeGreaterThan(seamAt)
    expect(writeBack).toBeGreaterThan(resolve)
  })

  it('takes the workspace id from the SERVER-owned run row, never from a request field', () => {
    // WINDOWED, not whole-file: `workspaceId: run.client_workspace_id ?? null` appears elsewhere in
    // this file, so a whole-file `toContain` stayed green with the enforcement argument DELETED —
    // measured, 91/91 passing. The allowlist is the only thing scoping enforcement to the workspaces
    // it was measured on, so its one production forwarding has to be pinned where it lives.
    const at = firstIndex('await enforceConstraints({')
    expect(PIPELINE.slice(at, at + 500)).toContain('workspaceId: run.client_workspace_id ?? null')
    expect(PIPELINE).not.toMatch(/workspaceId:\s*(body|request|req|params|searchParams)\./)
  })
})

describe('U14 (ENG-250) — the enforcement loop sits at the text seam, thresholds from the resolver', () => {
  it('ENG-447 U6 REVERSED this: the deterministic swaps run BEFORE the loop', () => {
    // Until ENG-447 the loop ran first and the filter after, so the filter's record described the
    // body that shipped. The order is now swaps → loop, for two reasons stated at the call site:
    // the loop is the expensive stage and should not be handed a piece whose punctuation, casing
    // and emoji are still wrong; and its whole-piece rewrite would otherwise have to preserve every
    // swap the deterministic stage was about to make anyway.
    //
    // The record still describes the shipping body, by a different route: the swaps' record and the
    // loop's record are MERGED and written once at the end of the branch, and the tile reads
    // `shippedFired`, which is a re-scan of the final text rather than a claim about a stage.
    const swaps = firstIndex('const swaps = await filterAtSeam(bodyForFilter, {')
    expect(swaps).toBeLessThan(firstIndex('await enforceConstraints({'))
  })

  it('the swaps call runs the DETERMINISTIC stage only on an article (KTD3)', () => {
    // On an article the loop is the repairer — the mechanism measured voice-improving over 34 pairs
    // — so the filter's own sentence rewrite must stand down, or two repairers spend two model
    // budgets editing the same sentence from two different pictures of it.
    const swaps = firstIndex('const swaps = await filterAtSeam(bodyForFilter, {')
    expect(PIPELINE.slice(swaps, swaps + 400)).toContain("isArticleTextFormat ? { stages: 'deterministic' as const } : {}")
  })

  it('a RE-ENTRY artifact keeps its existing record — the merge write is gated on the seam running', () => {
    // A regression ENG-447 U6 introduced and this catches. The reorder ends the article branch with
    // one merge write of `artifactRecords`. On re-entry that array is EMPTY, `mergeRecords([], …)`
    // returns the empty-record fallback, and writing it would replace the artifact's real record
    // with an empty one AND re-stamp its marker with a fresh timestamp — destroying the only trace
    // of what the first pass did. The pre-ENG-447 code could not do this: it assigned
    // `seamResult.metadata`, which on re-entry is the caller's metadata untouched.
    const write = firstIndex('slopFilterMetadata = articleMerged.disabled')
    const guard = PIPELINE.lastIndexOf('if (swaps.skipped !== null) {', write)
    expect(guard, 'the merge write must be gated on the swaps call having actually run').toBeGreaterThan(-1)
    expect(guard).toBeLessThan(write)
    expect(PIPELINE.slice(guard, write)).toContain('slopFilterMetadata = swaps.metadata')
  })

  it('the article marker is NOT fed forward to the spoken branch', () => {
    // The subtle half of the reorder. `swaps.metadata` carries this seam's R17 marker, and the
    // spoken branch runs at the SAME seam id — so assigning it to `metadataForSeam` would make a
    // dual-shape payload read its own article marker and skip every script segment as 're-entry',
    // having never scanned them. Exactly the class of defect #542 F14 was filed for.
    expect(PIPELINE).not.toContain('metadataForSeam = swaps.metadata')
    expect(PIPELINE).toContain('slopFilterMetadata = articleMerged.disabled')
  })

  it('the loop and the swaps share ONE clock (KTD5)', () => {
    // Two stages each deriving their own deadline from the ceiling table means an article that goes
    // through both is bounded by 45s + 45s against a residual the table sizes at 45s TOTAL.
    expect(PIPELINE).toContain('const seamBudget = createSeamBudget(seamContext.seam)')
    const at = firstIndex('await enforceConstraints({')
    expect(PIPELINE.slice(at, at + 1200)).toContain('deadlineAt: seamBudget.deadlineAt')
    // …and the filter calls read the same object through the seam context.
    expect(PIPELINE).toContain('budget: seamBudget')
  })

  it('enforces BEFORE the Sources footnote, so the carve-out window is the prompt + CTA', () => {
    expect(firstIndex('await enforceConstraints({')).toBeLessThan(
      firstIndex('appendFootnoteToTextContent(parsed'),
    )
  })

  it('R43 — thresholds are the per-artifact resolveWriterConstraints value, verbatim', () => {
    // The one blessed source. The seam context and the loop must read the SAME resolution — the
    // writer, the scan and the loop disagreeing about a client's limits is the two-stores failure
    // KTD4 exists to prevent.
    const at = firstIndex('await enforceConstraints({')
    const region = PIPELINE.slice(at, at + 400)
    expect(region).toContain('constraints: writerConstraints.constraints')
    expect(firstIndex('const writerConstraints = resolveWriterConstraints(lensVersion)')).toBeLessThan(at)
  })

  it('R43 — deriveConstraintsFromLens is neither imported nor called from this module', () => {
    // The regex derivation is a card pre-fill for a human, never a consumer input; the plan
    // forbids it here in as many words. Comments may NAME it (they document the prohibition);
    // an import or a call is the mutation this kills. The import-closure walk lives in
    // enforce-constraints.test.ts; this pins the wiring module itself.
    expect(PIPELINE).not.toMatch(/deriveConstraintsFromLens\s*\(/)
    expect(PIPELINE).not.toMatch(/import[^;]*deriveConstraintsFromLens/)
  })

  it('R44/F8 — the ARTICLE veto still decides, as an INPUT rather than a call-site gate (ENG-269)', () => {
    // #542 F8: `isTextFormat` was too wide — the free-form text modality also carries video
    // scripts, shot lists and captions, whose bracketed cues are exactly what a prose-shape
    // rewriter damages. The veto is the same predicate the placeholder strip uses, and it still
    // stops the edit.
    //
    // ENG-269 moved WHERE it is applied, not WHETHER: the call is now unconditional for a text
    // body and `articleText` carries the answer, because a call site that skipped wrote no record
    // and an absent record cannot say whether the skip was correct. `enforceConstraints` refuses a
    // non-article before any scan or model call — asserted executably in
    // `enforce-constraints.test.ts`, which is where behaviour belongs.
    const at = firstIndex('await enforceConstraints({')
    // ENCLOSURE, not ordering (review F7). Two weaker spellings were tried and both were wrong:
    // a fixed window looking BACKWARDS from the call broke the moment a comment was written
    // between the gate and the call (`pipeline.ts` warns about exactly that), and an index
    // comparison only says the gate appears EARLIER in the file — measured: moving the call out
    // of the block left all 31 tests green. It also pinned the global uniqueness of a string five
    // other conditionals share, so an unrelated refactor could red it for nothing.
    //
    // Brace depth answers the real question: is the call inside the block the gate opens?
    const gateAt = firstIndex('if (isTextFormat) {')
    expect(gateAt).toBeLessThan(at)
    const between = PIPELINE.slice(gateAt + 'if (isTextFormat) {'.length, at)
    let depth = 1
    for (const ch of between) {
      if (ch === '{') depth++
      else if (ch === '}') depth--
    }
    expect(depth, 'the enforcement call is not inside the `if (isTextFormat)` block').toBeGreaterThan(0)
    const call = PIPELINE.slice(at, at + 700)
    expect(call).toContain("seam: 'pipeline-text'")
    expect(call).toContain('articleText: isArticleTextFormat')
    // The old gate is GONE, not merely bypassed — a leftover would mean two places decide.
    expect(PIPELINE).not.toContain('if (isArticleTextFormat && sharedDeclaration !== undefined) {')
  })

  it('ENG-269 — a failed declaration read reaches the loop as its own flag, not as an absent one', () => {
    // `declaration === undefined` also means "no workspace context" (personal runs, tests), so the
    // fault has to be stated rather than inferred, or every one of those reads as a fault.
    // Sliced from the call to the statement that consumes its result, because `...declarationArg`
    // also appears at the seam context and a whole-file assertion would pass with the argument
    // deleted. Bounded by a real landmark rather than a byte budget: the width version had to be
    // widened twice, and `indexOf('})')` finds the first NESTED spread guard rather than the end of
    // the call.
    const at = firstIndex('await enforceConstraints({')
    const call = PIPELINE.slice(at, PIPELINE.indexOf('bodyForFilter = enforcement.text', at))
    expect(call).toContain('declarationLoadFailed: Boolean(run.client_workspace_id) && sharedDeclaration === undefined')
    // And the declaration key is still spread-guarded, so an absent one carries no key at all.
    expect(call).toContain('...declarationArg')
    // …and the ONE definition of that guard still spread-guards the key.
    expect(PIPELINE).toContain('const declarationArg = sharedDeclaration === undefined ? {} : { declaration: sharedDeclaration }')
  })

  it('F9 — one declaration read feeds the loop AND both filter calls', () => {
    const loadAt = firstIndex('sharedDeclaration = await loadWorkspaceDeclaration(client, run.client_workspace_id)')
    expect(loadAt).toBeLessThan(firstIndex('await enforceConstraints({'))
    // ENG-269 — the same one read, now spread-guarded so an ABSENT declaration carries no key at
    // all (the loop distinguishes "no workspace context" from "the read failed").
    expect(PIPELINE).toContain('const declarationArg = sharedDeclaration === undefined ? {} : { declaration: sharedDeclaration }')
    // Both filter entry points receive the same shared context.
    expect(PIPELINE).toContain('const swaps = await filterAtSeam(bodyForFilter, {')
    expect(PIPELINE).toContain('{ ...seamContextWithDeclaration, metadata: metadataForSeam },')
  })

  it('the enforcement record rides the same metadata funnel as the filter record', () => {
    // ENG-447 reversed the stage order, so the enforcement record is now written AFTER the swaps
    // call rather than before it. What has to hold is unchanged and is what this asserts: both
    // records reach ONE metadata bag, and the marker write that persists it comes last — so
    // neither record can be clobbered by the other.
    const enforcementRecord = firstIndex(
      "withConstraintEnforcementRecord(run.metadata, 'pipeline-text', enforcement.record)",
    )
    const markerWrite = firstIndex('slopFilterMetadata = articleMerged.disabled')
    expect(firstIndex('const swaps = await filterAtSeam(bodyForFilter, {')).toBeLessThan(enforcementRecord)
    expect(enforcementRecord).toBeLessThan(markerWrite)
    // The marker write builds on the enforcement-augmented bag, never on the raw run metadata.
    expect(PIPELINE.slice(markerWrite, markerWrite + 300)).toContain('metadataForSeam')
  })

  it('F14 — the spoken branch builds on the enforcement-augmented bag and MERGES records', () => {
    // A dual-shape payload (article body + script segments) used to persist only the spoken
    // branch's bag — the body's marker, record and the constraint_enforcement record all lost.
    //
    // Asserted as ORDERING rather than as a fixed-width slice around the call. The window version
    // of this test broke when ENG-447 added four lines of comment inside the branch: the needle
    // moved past `spokenCall + 1600` and the test failed on a change that did not touch what it
    // guards. A byte budget is not a structural claim, and every comment anyone writes in this
    // branch spends it.
    const spokenCall = firstIndex('spokenFields.map((f) => ({ value: f.value }))')
    const after = (needle: string): number => {
      const at = PIPELINE.indexOf(needle, spokenCall)
      expect(at, `the spoken branch no longer contains ${needle}`).toBeGreaterThan(-1)
      return at
    }
    const context = after('{ ...seamContextWithDeclaration, metadata: metadataForSeam },')
    const merge = after('mergeRecords(')
    const write = after('withFilterMetadata(metadataForSeam, merged, seamContext.seam)')
    expect(context).toBeLessThan(merge)
    expect(merge).toBeLessThan(write)
  })

  it('an enforced body still reaches replaceArticleBody even when the filter itself edits nothing', () => {
    expect(PIPELINE).toContain('if (bodyForFilter !== resolvedBody.body) {')
  })

  it('KTD18 — the seam context supplies lensConstraints on the text arm only, from the resolver', () => {
    const at = firstIndex('const seamContext = {')
    const region = PIPELINE.slice(at, at + 1600)
    expect(region).toContain('...(isTextFormat ? { lensConstraints: writerConstraints.constraints } : {})')
  })
})

describe('U6 — the carousel seam filters before slot-aware copy fitting, under each field’s cap', () => {
  it('filters before the slot-aware fitter enforces the reference contract', () => {
    // Same defect as above and the more dangerous of the two: `firstIndex('filterFieldsAtSeam')`
    // resolved to the import statement, so truncating the carousel fields BEFORE the filter — the
    // exact ordering this test names — was green.
    // ENG-848 (A5) — the per-slide fitter now runs inside `prepareCarouselDeckCopy` (all slides at
    // once); the deck call is the pipeline's one entry into the fitter.
    expect(firstIndex('await filterFieldsAtSeam(carouselFields')).toBeLessThan(
      firstIndex('await prepareCarouselDeckCopy({'),
    )
  })

  it('no ordering needle resolves to an import line', () => {
    // The class fix, not just the two instances: an assertion that accidentally matches an import
    // is always true and reads as coverage. Every needle these tests order on must sit below the
    // last import.
    const lastImport = PIPELINE.lastIndexOf('\nimport ')
    expect(lastImport).toBeGreaterThan(-1)
    for (const needle of [
      'stripInlineImagePlaceholders(resolvedBody.body)',
      'await filterFieldsAtSeam(carouselFields',
      'const seamContext = {',
      'appendFootnoteToTextContent(parsed',
    ]) {
      expect(firstIndex(needle), `${needle} matches an import, not a call site`).toBeGreaterThan(lastImport)
    }
  })

  it('passes each field’s own hard cap into the filter', () => {
    const seamAt = firstIndex('const carouselFields = [')
    const region = PIPELINE.slice(seamAt, seamAt + 700)
    expect(region).toContain('charCap: CAROUSEL_HEADLINE_CAP')
    expect(region).toContain('charCap: CAROUSEL_BODY_CAP')
    expect(region).toContain('charCap: CAROUSEL_CAPTION_CAP')
  })

  it('passes filtered copy through the slot-aware fitter and still caps the caption', () => {
    expect(PIPELINE).toContain('const preparedSlides = await prepareCarouselDeckCopy({')
    expect(PIPELINE).toContain('sources: slideInputs.map(({ source }) => source)')
    expect(PIPELINE).toContain("headline: String(carouselFiltered.values[index * 2] ?? '').trim()")
    expect(PIPELINE).toContain("body: String(carouselFiltered.values[index * 2 + 1] ?? '').trim()")
    expect(PIPELINE).toContain('CAROUSEL_CAPTION_CAP,\n      )')
  })

  it('leaves the carousel row’s content sentinel untouched', () => {
    expect(PIPELINE).toContain("content: 'CAROUSEL_FORMAT'")
  })
})

describe('U7 — the storyboard seam filters before the artifacts row is written', () => {
  it('filters BEFORE the artifacts insert, so the persisted graphic_structure is the filtered one', () => {
    // The writer re-reads that row for its copy pass; filtering an in-memory storyboard later would
    // never reach what was persisted.
    expect(firstIndex("seam: 'graphic-storyboard'")).toBeLessThan(firstIndex("artifact_type: 'storyboard'"))
    expect(PIPELINE).not.toMatch(/seam: 'graphic-storyboard'[\s\S]{0,900}lensConstraints/)
  })

  it('persists the filtered structure rather than the parsed one', () => {
    expect(PIPELINE).toContain('content: storyboardContent')
    expect(PIPELINE).toContain('return { data: storyboardContent, version: 1 }')
  })

  it('uses the reader-facing allowlist, never a walk of the whole artifact', () => {
    expect(PIPELINE).toContain('readStoryboardField(parsed?.graphic_structure)')
    expect(PIPELINE).toContain('writeStoryboardField(structure, field.path, next)')
  })
})

describe('U9 — every marker write happens AFTER the artifact it certifies', () => {
  // There are TWO runs.metadata writers in this file, not one: the content funnel and the
  // graphic-storyboard seam. The old assertion counted `slopFilterMetadata = ` occurrences, which
  // the storyboard writer never used — so it reported "exactly one place" while a second writer
  // existed AND wrote its marker BEFORE the artifacts insert, permanently exempting a re-drive.
  it('has exactly the three known runs.metadata writers — a fourth cannot appear unnoticed', () => {
    // Storyboard filter, rejected final-writer diagnostics, and the post-content metadata funnel.
    // ENG-1547 — those three now jsonb_set through mergeRunMetadata so a mid-run style switch stays.
    expect(indexOfAll('mergeRunMetadata(')).toHaveLength(3)
    expect(indexOfAll('.update({ metadata')).toHaveLength(0)
    expect(indexOfAll('writer diagnostics not persisted')).toHaveLength(1)
    expect(indexOfAll('run metadata not persisted')).toHaveLength(1)
    expect(indexOfAll('slop filter record not persisted')).toHaveLength(1)
  })

  it('the content funnel persists AFTER the content_outputs insert', () => {
    expect(firstIndex(".from('content_outputs')")).toBeLessThan(
      firstIndex('[generateContentForRun] run metadata not persisted'),
    )
  })

  it('the storyboard seam persists AFTER the artifacts insert', () => {
    // The twin of the Story Studio ordering fix. Written first, a failed artifacts insert left the
    // run marked for a storyboard that was never persisted.
    // Anchored on the storyboard artifact specifically — `.from('artifacts')` appears six times in
    // this file, mostly reads.
    expect(firstIndex("artifact_type: 'storyboard'")).toBeLessThan(
      firstIndex('[generateStoryboardForRun] slop filter record not persisted'),
    )
    // And the marker is HELD in a variable inside the filter block rather than written inline —
    // that holding is what makes the ordering possible at all.
    expect(firstIndex('storyboardSlopMetadata = filtered.metadata')).toBeLessThan(
      firstIndex("artifact_type: 'storyboard'"),
    )
  })

  it('neither write fails the run', () => {
    for (const needle of [
      '[generateContentForRun] run metadata not persisted',
      '[generateStoryboardForRun] slop filter record not persisted',
    ]) {
      const at = firstIndex(needle)
      const region = PIPELINE.slice(at - 400, at + 200)
      expect(region).toContain('console.warn')
      expect(region).not.toContain('throw new Error')
    }
  })

  it('the content funnel still assigns from exactly one place per branch', () => {
    // Seven branches, seven assignments: the article's re-entry passthrough, the article's merge
    // write, the spoken dual-shape merge, spoken alone, carousel, the video branch's merge, and the
    // no-recognised-shape record. The guard is that no branch assigns TWICE, since the second would
    // clobber the first's marker exactly as the dual-shape defect (F14) did.
    expect(indexOfAll('slopFilterMetadata = ')).toHaveLength(7)
  })
})

describe('ENG-447 U3 (R14, KTD8) — the language the filter obeys is the language the row records', () => {
  it('resolves the run language ONCE, above the seam block and above the content_outputs insert', () => {
    // The ordering IS the invariant. Two calls to `resolveRunLanguage` would be two answers waiting
    // to differ, and the one that decides whether English rules may rewrite a client's prose is not
    // the one to leave implicit. Anchored on the assignment rather than the identifier, so the
    // import line cannot satisfy it.
    const resolved = firstIndex('const recordedLanguage = resolveRunLanguage(run as RunLanguageRow)')
    expect(resolved).toBeLessThan(firstIndex('const seamContext = {'))
    expect(resolved).toBeLessThan(firstIndex('insertPayload.language = recordedLanguage'))
  })

  it('every seam in this file threads that one value, never its own derivation', () => {
    // Four call sites: storyboard, carousel, and the text/audio seam context. Each must read a
    // resolved constant. A second `resolveRunLanguage(` inside an argument list would mean a seam
    // resolving its own answer, which is the drift this unit exists to prevent — with the one
    // exception of `generateStoryboardForRun`, which loads its own run row and so needs its own.
    expect(indexOfAll('language: recordedLanguage').length).toBeGreaterThanOrEqual(3)
    expect(indexOfAll('resolveRunLanguage(run as RunLanguageRow)')).toHaveLength(2)
  })

  it('the F14 merge fallback stamps the RESOLVED config name, never the literal shipped', () => {
    // A dual-shape artifact that produced no per-field record used to persist `configName: 'shipped'`
    // whatever config had actually run. Under the live switch that record would claim the
    // record-only path ran on a piece the live path had just edited, and the Mission Control tile —
    // which keeps only live-config records — would drop the piece from its denominator.
    expect(PIPELINE).toContain('configName: resolveSlopFilterConfig(run.client_workspace_id ?? null).name')
    const mergeFallback = firstIndex('const merged = mergeRecords(')
    const literalShipped = PIPELINE.indexOf("configName: 'shipped'")
    expect(literalShipped, 'no seam fallback may hard-code the shipped config name').toBe(-1)
    expect(mergeFallback).toBeGreaterThan(-1)
  })
})

describe('ENG-447 U4 (R18, KTD9) — the video branch, and the payload nothing recognised', () => {
  it('reads the video structure at the seam and writes both surfaces back', () => {
    // The gap: `resolveArticleBody` reads article shapes, `readSpokenScriptFields` reads
    // `script.segments[]`, `readStoryboardField` reads `graphic_structure`. A pipeline video's
    // narration and on-screen text live under `video_structure.acts[].beats[]` and none of the
    // three looked there, so the seam ran, found nothing, and wrote an empty record that reads
    // exactly like a clean piece.
    const videoRead = firstIndex('const videoFields = readVideoStructureFields(parsed)')
    expect(videoRead).toBeGreaterThan(firstIndex('const seamContext = {'))
    expect(PIPELINE).toContain('writeVideoStructureField(next, field.path, value)')
    // Both surfaces, in one loop, so neither can be added without the other.
    expect(PIPELINE).toContain("for (const surface of ['spoken', 'written'] as const)")
  })

  it('shares ONE budget across the two surface calls', () => {
    // Two `filterFieldsAtSeam` calls each minting their own budget would arm the five-rewrite cap
    // and the 45s deadline twice against a single residual — the defect the per-artifact budget
    // exists to prevent between fields, one level up. ENG-447 U6 went further: the video branch
    // shares the SEAM's budget, so whatever the article and spoken branches spent comes out of the
    // same allowance.
    expect(PIPELINE).toContain('const videoBudget = seamBudget')
    const budget = firstIndex('const videoBudget = seamBudget')
    const loop = firstIndex("for (const surface of ['spoken', 'written'] as const)")
    expect(budget).toBeLessThan(loop)
    expect(PIPELINE.indexOf('budget: videoBudget', loop)).toBeGreaterThan(loop)
  })

  it('a payload with no recognised shape still writes a record, never nothing', () => {
    // "No record" cannot say which of three things it means: the piece had no reader-facing text,
    // the seam was never reached, or a field reader is missing for a shape that does have text.
    // ENG-269 applied the same reasoning to the enforcement loop's correct stand-downs.
    expect(PIPELINE).toContain("guard: 'no-recognised-shape',")
    const guard = firstIndex("guard: 'no-recognised-shape',")
    expect(guard).toBeGreaterThan(firstIndex('const videoFields = readVideoStructureFields(parsed)'))
    // Reached only when the PAYLOAD carried none of the three shapes. Keyed on `resolvedBody?.body`
    // rather than on `bodyRan`, which is false for an artifact the R17 marker skipped as re-entry —
    // a piece that plainly has a body — and would have stamped "no recognised shape" on it.
    expect(PIPELINE).toContain("} else if (!resolvedBody?.body && spokenFields.length === 0) {")
    expect(PIPELINE).not.toContain('} else if (!bodyRan &&')
  })

  it('the video branch merges with the earlier branches’ records rather than clobbering them', () => {
    // F14's lesson, applied to the third shape: assigning each branch's metadata in turn keeps only
    // the last, which is how a dual-shape payload lost its body marker and record.
    const merge = firstIndex('const mergedVideo = mergeRecords(')
    expect(PIPELINE.indexOf('[...artifactRecords, ...videoRecords]', merge)).toBeGreaterThan(merge)
  })
})
