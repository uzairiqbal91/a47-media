# Reference-aware carousel copy fitting and GPT Image 2 audit

## Outcome

Make carousel copy visibly adapt to the selected reference carousel, and make the default raw GPT Image 2 path measurable rather than relying on prompt claims. Preserve the existing research, storyboard, and copy ownership chain.

This is a no-SQL scope. Existing `carousel_copy`, `copy_policy`, render variant metadata, and QA snapshot fields are sufficient.

## Lean execution order

The sections below describe the maximum justified scope, not a mandate to build every mechanism.

1. Build and run the production-aligned, read-only harness first.
2. Probe only a cover and one dense content slide before paying for complete carousels.
3. Hold news, canonical copy, brand, and model settings constant; vary only the reference.
4. Start with simple word/line evidence and post-render OCR.
5. Make the smallest production change supported by repeated matrix failures.
6. Defer character-density schemas, additional classifiers, and rewrite orchestration unless the evidence shows they are necessary.

## Current behavior

- Reference analysis records per-component geometry, typography, line count, and word count in `src/lib/content/eval/carousel-reference-analysis.ts`.
- `src/lib/content/compile-carousel-reference-layout.ts` converts observed reference counts and boxes into position-specific word/line contracts.
- `src/lib/automation/pipeline.ts` gives those contracts to the first carousel copywriter, then performs a contract-only fit pass using target lines rather than measured output.
- `src/lib/content/render-html-carousel.ts` performs a second, real Satori layout measurement and can rewrite copy twice before blocking a slide.
- The default raw `gpt-image-2` path in `src/lib/content/render-ai-reference-carousel.ts` bypasses the Satori measurement loop, asks the image model to render exact copy, and records `exact_copy_ocr_pending` without completing OCR verification.
- `scripts/smoke-gpt2-raw-style-carousel.ts` is a useful isolated experiment, but it hard-codes one workspace/story and generates a six-slide contact sheet rather than exercising the production per-slide prompt and manifest.
- `scripts/compare-carousel-ocr.ts` audits one pre-existing cover and is not connected to raw render variants or expected-copy assertions.

## Decisions

1. Keep word and line budgets as writer guidance. Do not replace them with character count alone because rendered capacity depends on font metrics, casing, weight, and box width.
2. Add reference-observed character counts and density only as diagnostic/secondary bounds.
3. Make Satori measurement the authoritative fit proof for the layered path.
4. Treat raw GPT Image 2 as nondeterministic flattened output: verify it after rendering with OCR and never claim exact-copy success from the prompt alone.
5. Build the audit harness from production prompt, manifest, copy-contract, and OCR functions so it cannot drift into a separate implementation.
6. Treat post-render editability as a verified visual contract, not merely the presence of separate PPTX objects. A layered export with damaged background pixels, missing containers, or invented elements is a failed reconstruction.
7. Keep three geometries distinct: glyph-removal bounds, editable text layout bounds, and protected visual/media bounds.

## Implementation steps

### 1. Extend reference capacity evidence

Files:
- `src/lib/content/eval/carousel-reference-analysis.ts`
- `src/lib/content/compile-carousel-reference-layout.ts`
- `src/lib/content/carousel-style-profile.ts`

Changes:
- Capture observed character count for reference headline/body components after whitespace normalization.
- Derive diagnostic characters-per-line and text density from OCR text, component box, typography, and observed lines.
- Add optional `observedCharacters`, `minCharacters`, and `maxCharacters` fields to slot/profile schemas with safe defaults for old profiles.
- Keep word/line/geometry values authoritative; character bounds must not independently block multilingual copy.

Acceptance:
- Old style profiles still parse unchanged.
- Reference fixtures produce deterministic observed word, line, and character evidence.
- Missing or low-confidence OCR falls back to existing contracts.

### 2. Remove the speculative duplicate rewrite

Files:
- `src/lib/automation/pipeline.ts`
- `src/lib/content/carousel-copy-fit.ts`

Changes:
- Keep the initial writer constrained by reference-derived slot contracts.
- Retain deterministic slot normalization and contract validation before persistence.
- Do not call the AI copy fitter at generation time with synthetic target-line metrics and `fitScale: 1`.
- Mark slides needing measured fit as pending/needs-measurement in `copy_policy`; preserve `source_copy`.
- Run wording rewrites only from measured layout data or an explicit raw-mode preparation policy.

Acceptance:
- One carousel generation call plus zero speculative fit-model calls.
- Required/forbidden slots and basic word budgets still gate malformed output.
- Original writer output remains auditable in `source_copy`.

### 3. Strengthen measured fitting for layered/Satori rendering

Files:
- `src/lib/content/render-html-carousel.ts`
- `src/lib/content/carousel-satori-compositor.ts`
- `src/lib/content/carousel-copy-fit.ts`

Changes:
- Continue measuring with resolved font, real box geometry, size, line height, and actual copy.
- Include measured overflow, actual lines, fit scale, and optional character-density diagnostics in the rewrite prompt.
- Rewrite only failing fields; keep passing headline/body fields byte-stable.
- Re-measure after every rewrite and block after the configured attempt limit.
- Persist before/after field values and measurement reasons in `copy_policy` without adding a table or migration.

Acceptance:
- No rendered layered slide exceeds its detected max lines or truncates required copy.
- A fitting field is never rewritten because its sibling field failed.
- Numbers, named entities, and highlighted substrings survive accepted rewrites.
- Exhausted fitting is a hard QA blocker.

### 4. Add raw GPT Image 2 preflight and post-render verification

Files:
- `src/lib/content/render-ai-reference-carousel.ts`
- `src/lib/content/carousel-ai-reference-prompt.ts`
- `src/lib/content/eval/carousel-ocr-worker.ts`
- `src/lib/content/carousel-qa-snapshot.ts`

Changes:
- Before raw generation, attach the selected reference position's copy-capacity summary to the prompt: slot presence, observed lines/words, geometry, and secondary character range.
- Do not allow GPT Image 2 to rewrite copy; shortening must happen in the copy layer before image generation.
- OCR every completed raw slide and compare normalized expected fields with detected text.
- Replace `exact_copy_ocr_pending` with explicit results such as `exact_copy_pass`, `exact_copy_mismatch`, or `ocr_unavailable`.
- Record field-level expected/detected/missing text and OCR confidence in render metadata.
- Keep raw variants in `needs_review` when OCR is unavailable or mismatched.

Acceptance:
- Raw output cannot report copy success without a completed OCR comparison.
- Missing words, altered numbers, invented labels, and source-footer errors produce review reasons.
- OCR service failure does not discard a render, but it prevents automatic approval.

### 5. Consolidate the audit harness

Files:
- Refactor `scripts/smoke-gpt2-raw-style-carousel.ts`
- Replace or absorb `scripts/compare-carousel-ocr.ts`
- Add shared helpers under `src/lib/content/eval/` only where production also consumes them.

Harness inputs:
- Workspace ID
- Article/run/content-output ID
- Reference mode: `raw` or `structured/layered`
- Model and optional output directory
- Dry-run by default; no database mutation

Harness outputs:
- Exact production prompt and sanitized reference manifest
- Reference slides and generated slides
- Per-position copy contract and capacity evidence
- Source copy, final copy, and rewrite diff
- Layout metrics for layered output
- OCR expected-versus-detected results for raw output
- Brand palette/logo/reference inclusion audit
- Style/reference fidelity notes and provider reference trace
- Machine-readable JSON plus a local HTML report

Acceptance:
- Harness calls the same production builders used by Mission Control.
- No hard-coded story, brand, slide count, or contact-sheet-only prompt.
- Running against one known carousel produces a reproducible report without Supabase writes.
- The report clearly separates prompt/configuration evidence from observed output evidence.

### 6. Cover the behavior with regression tests

Files:
- `src/lib/content/carousel-copy-fit.test.ts`
- `src/lib/content/carousel-copy-fit-rewrite.test.ts`
- `src/lib/content/compile-carousel-reference-layout.test.ts`
- `src/lib/content/render-ai-reference-carousel.test.ts`
- `src/lib/content/carousel-qa-snapshot.test.ts`
- New focused OCR comparison tests if needed

Cases:
- Same word count but materially different character widths.
- Uppercase condensed headline versus mixed-case wide-font headline.
- Multilingual copy where character count is not a safe hard limit.
- Headline fits while body overflows; only body is rewritten.
- Rewrite preserves all numbers and highlight substring.
- Raw render with perfect OCR, partial OCR, hallucinated text, and unavailable OCR.
- Dropped reference image keeps prompt/reference indices aligned.
- Requested 4:5 versus provider 3:4 crop is visible in audit metadata.

### 7. Add a same-news reference-matrix evaluation pipeline

Files:
- Add a matrix runner under `scripts/` built on the consolidated audit harness
- Add reusable comparison/report helpers under `src/lib/content/eval/`
- Add a checked-in, non-secret evaluation manifest or fixture under `scripts/fixtures/`

Experiment contract:
- Freeze one news/article snapshot, its verified sources, selected angle, storyboard, and canonical source copy.
- Freeze model, quality, resolution, prompt version, seed where supported, and brand identity.
- Vary only the selected carousel reference set for the main experiment.
- Run both raw GPT Image 2 and layered/Satori modes where the reference is eligible.
- Keep every generated artifact local by default and require an explicit flag for any database persistence.
- Assign a unique experiment ID and case ID so outputs cannot overwrite one another.

Reference matrix:
- Complete reference carousel with matching slide count.
- Complete reference carousel with a different slide count, using the documented adaptation policy.
- Partial reference carousel.
- Dense editorial reference with narrow copy capacity.
- Sparse visual reference with large typography.
- Reference containing CTA/footer/date slots.
- Reference missing those optional slots.
- No-reference control using brand defaults.

Per-case audit:
- Reference analysis confidence, detected slots, typography, geometry, word/line/character evidence.
- Copy contract generated for every position.
- Canonical copy versus fitted copy, including field-level diffs and rewrite reasons.
- Factual invariants: numbers, named entities, attribution, and source linkage.
- References and brand assets actually delivered to the image provider.
- OCR transcription accuracy for raw output.
- Layout overflow, fit scale, fonts, and line counts for layered output.
- Style adherence, brand isolation, invented text/logo detection, aspect-ratio crop, latency, model fallback, and cost/usage when available.

Aggregate report:
- One row per reference and render mode.
- Per-slide drill-down with reference, generated image, expected copy, detected copy, and diagnostics.
- Comparable scores for copy accuracy, fit, factual preservation, style adherence, and brand compliance.
- Explicit distinction between deterministic measurements, model/judge assessments, and human-review fields.
- Ranked failure clusters rather than a single opaque overall score.
- Baseline-versus-candidate comparison so prompt or pipeline changes can be evaluated without replacing prior evidence.

Acceptance:
- One command runs the same frozen news case against all configured references.
- The runner proves that only the intended reference variable changed.
- A failed case does not abort the remaining matrix; it records a structured failure.
- Re-running from the same manifest creates a new immutable result directory and comparable report.
- The report identifies whether failures originate in reference analysis, copy adaptation, provider transcription, style transfer, or post-render QA.
- At least one dense, one sparse, one partial, and one no-reference control case are exercised before completion.

### 8. Strengthen Gemini-to-editable reconstruction and PPTX/Canva fidelity

Evidence motivating this scope:
- The Seagate gradient/chart fixtures passed component detection and produced native PowerPoint text objects, but deterministic clean-plate removal left visible dark rectangles behind the restored copy.
- Reconstruction invented progress counters (`01 / 02` and `04 / 02`) even though the generated slides did not contain them.
- A Daman racket fixture showed that a coarse detected text container can overlap important product imagery.
- An outlined yellow date pill disappeared because the remover erased the entire pill while reconstruction restored only its text. Divider rules and other text-adjacent decoration have the same failure mode.

Files:
- `src/lib/content/eval/carousel-reference-analysis.ts`
- `src/lib/content/create-carousel-clean-plate.ts`
- `src/lib/content/extract-carousel-media-layer.ts`
- `src/lib/content/reconstruct-ai-carousel-slide.ts`
- `src/lib/content/editable-carousel-manifest.ts`
- `src/lib/content/export-editable-carousel-pptx.ts`
- `src/lib/content/prepare-carousel-editable-export.ts`
- Focused tests and fixtures beside those modules

#### 8.1 Separate detection geometry by purpose

- Preserve Gemini's semantic component role and broad layout evidence.
- Derive a tight `inkBox` (or equivalent removal region) from OCR word/line geometry for actual painted glyphs.
- Preserve a separate `layoutBox` for editable text placement, wrapping, and alignment.
- Track protected visual/media regions independently for people, products, charts, photographs, illustrations, screenshots, and documents.
- Do not reuse a broad semantic text container as a pixel-removal mask.

Acceptance:
- Removal masks cover the visible glyphs with only a small, bounded dilation.
- Editable text boxes do not unnecessarily cover unrelated media or block object selection in Canva.
- The racket fixture's removal geometry does not erase or cover either racket.

#### 8.2 Protect media and decoration during text removal

- Subtract protected media regions from removal masks.
- Reject deterministic removal when a required text mask still materially overlaps protected imagery.
- Classify text-adjacent containers separately from text ink: outlined/filled pills, badges, highlight boxes, divider rules, underlines, and decorative bars.
- Remove only the glyphs inside a pill when its container can remain faithful in the clean background.
- Prefer reconstructing detected containers as native shapes when their geometry and styling are sufficiently supported.

Acceptance:
- Product, person, chart, and photographic pixels are not removed because a text layout box overlaps them.
- The yellow date-pill outline and divider rule survive reconstruction.
- Text remains independently editable inside any preserved or reconstructed container.

#### 8.3 Make deterministic clean-plate eligibility conservative

- Replace the single broad border-uniformity threshold with checks for local colour variance, four-side agreement, directional gradients, strong edges, texture/grid/glow continuity, and protected-region overlap.
- Permit deterministic solid replacement only for genuinely flat backgrounds.
- Route gradients, charts, textures, glows, photography, and ambiguous regions directly to the existing GPT Image 2 clean-plate fallback.
- Prefer a faithful flattened fallback over a visibly damaged layered result.

Acceptance:
- The Seagate blue gradient/chart slides do not use solid rectangular patches.
- A flat-colour fixture still uses the fast deterministic method.
- Method selection is deterministic and recorded in reconstruction diagnostics.

#### 8.4 Validate the clean plate before compiling editable layers

- Re-run Gemini/OCR to confirm removed text and template logos are absent.
- Add a seam/boundary check around every removal region to detect rectangular colour discontinuities.
- Check that pixels outside removal/protected masks remain materially stable.
- Verify that protected media and required decoration remain present.
- Reject newly introduced words, logos, identifiable people, products, or objects.
- If deterministic cleanup fails validation, retry with GPT Image 2; if generative cleanup fails, retain the original flattened slide and record the downgrade reason.

Acceptance:
- A reconstruction cannot be marked ready while visible patch boundaries or residual text remain.
- Every fallback has an explicit reason code and retains the faithful original pixels.

#### 8.5 Reconstruct native containers and dividers where supported

- Extend the editable shape contract only as needed for detected containers: fill, stroke colour, stroke width, border radius, and simple line/divider geometry.
- Map a supported pill to a native rounded rectangle plus a separate transparent text object.
- Preserve unsupported decoration in the clean background instead of approximating it destructively.
- Update PPTX export so outlined shapes remain outlined and Canva-compatible.

Acceptance:
- The Daman date pill exports as a separate rounded outline and editable date text, or remains visually intact in the background when confidence is insufficient.
- Divider lines remain present and do not become part of oversized text objects.
- No new general-purpose vector/layout framework is introduced.

#### 8.6 Gate optional elements on evidence

- Create progress counters only when the final-slide analysis detects one or the source contract explicitly requests one.
- Apply the same rule to optional labels, dates, footers, logos, badges, and decorative copy.
- Never derive a counter from `slide.position` alone.

Acceptance:
- The Seagate export contains neither `01 / 02` nor `04 / 02` unless those values are visibly present in the source artwork.
- Exact supplied copy appears once and no optional copy is invented.

#### 8.7 Tighten editable text sizing and export QA

- Calculate the editable text box from detected alignment, measured line count, font metrics, width, size, and line height rather than copying an oversized container unchanged.
- Require transparent text fill and no border in the manifest and exported PPTX XML.
- Preserve emphasis as separate text runs while keeping the complete canonical field exact.
- Render every exported slide and compare it with the source for missing decoration, background damage, duplicate text, invented elements, clipping, and major layout drift.
- Inspect PPTX object structure to confirm distinct image/shape/text layers and expected ordering.

Regression fixtures:
- Seagate blue gradient/chart cover and content slide.
- Daman racket slide with text-container/media overlap.
- Outlined yellow date pill and divider.
- Flat-colour deterministic-removal control.
- Genuine progress-counter positive case and absent-counter negative case.

Acceptance:
- No visible clean-plate rectangles.
- No protected-media damage.
- No missing supported pills/dividers.
- No invented counters or optional elements.
- Exact copy remains editable and represented once.
- Failed reconstruction degrades to a faithful flattened slide instead of a damaged partial deck.

## Additional findings included in scope

- Fix raw reference role/index drift when a reference download fails: the prompt guide must describe the references actually sent to the provider.
- Report the current 4:5 request to 3:4 provider mapping and final cover crop as a fidelity risk in the harness.
- Audit actual brand palette values passed to raw prompts; the present wording says “use the brand palette” without listing its values.
- Report general brand imagery separately from selected style, article content, and logo; do not imply it was sent when it was not.
- Keep research/citation correctness as a separate upstream audit dimension. OCR proves transcription, not factual support.

## Verification

1. Targeted unit tests for contracts, fitting, OCR comparison, manifest alignment, and QA reasons.
2. Existing carousel test suite.
3. Typecheck and lint/check commands used by the repository.
4. Production-like dry-run harness on one selected-style carousel in both raw and layered modes.
5. Same-news reference matrix across dense, sparse, partial, mismatched-count, and no-reference cases.
6. Visual review of the per-case HTML reports, aggregate comparison, and field-level copy differences.
7. Confirm the experiment manifest freezes every non-reference input and records provider/model versions.
8. Confirm `git diff --check` and confirm no migration/SQL files changed.
9. Re-run the complete editable path on the Seagate and racket fixtures; inspect clean plates, reconstructed composites, PPTX XML/object counts, and Canva import screenshots.

## Stop condition

The work is complete when both render paths have explicit, evidence-backed copy status—measured layout fit for layered output and OCR-verified transcription for raw GPT Image 2 output—and the same frozen news package can be run against a controlled matrix of carousel references. The shared dry-run pipeline must expose brand, reference, copy, research provenance, aspect-ratio, and model inputs, isolate failures by stage, retain comparable run artifacts, and avoid production-data mutation by default. Editable reconstruction must also preserve protected media and supported decoration, contain no visible clean-plate seams or invented optional elements, and either pass rendered PPTX/Canva visual QA or fall back faithfully to the original flattened slide.
