---
title: "A field key whose prefix repeats its container gets dropped by the model under a long prompt"
date: "2026-08-21"
category: "integration-issues"
module: "editorial-guideline"
problem_type: "integration_issue"
component: "service_object"
symptoms:
  - "`POST /api/clients/[workspaceId]/editorial-guideline/generate` returns HTTP 422 on one client workspace, and the browser console shows only the status code — no body, so the failing branch is invisible from the client"
  - "The route has exactly two 422 branches and the size branch is ruled out: the workspace's Master Lens is 16,234 chars against `LENS_DOCUMENT_MAX_CHARS` = `ceil(19_392 * 1.5)` = 29,088, so `document_too_long` cannot be it"
  - "`validateGuidelinePayload` reports all 15 declared fields `missing` on a run whose CONTENT was fine — the model emitted `red_lines` where the spec declares `section_15.red_lines`, and the un-prefixed keys come back as non-blocking `extra`"
  - "No code change explains it: nothing in the seeder path moved since the last good generation on 2026-08-18, and every payload persisted before then carries correctly-prefixed keys"
  - "It is input-size-dependent rather than workspace-specific: the workspace with a 16,234-char lens + 26,883 chars of samples + a 38,663-char transcript failed 2 of 2 real seeder runs, while a workspace with an 11,812-char lens passed"
root_cause: "wrong_api"
resolution_type: "code_fix"
severity: "high"
framework_version: "anthropic/claude-sonnet-4.5 via OpenRouter — INHERITED, not pinned: the seeder passes no model key, so it takes DEFAULT_TEXT_MODEL (src/lib/ai/openrouter.ts:20). ENG-571 left that default on Sonnet 4.5 deliberately; the seeder was not one of the ten measured jobs."
related_components:
  - "src/lib/clients/editorial-guideline-seeder.ts — `qualifyShortenedFieldKeys`, the fix"
  - "src/lib/clients/editorial-guideline-schema.ts — `EDITORIAL_GUIDELINE_SECTION_SPEC`, where every field key is `section_<n>.<name>` inside a map already keyed by section id"
  - "src/lib/clients/editorial-guideline-validator.ts — `validateGuidelinePayload`"
  - "src/lib/ai/config-seeder-prompt-loader.ts — `OUTPUT_OVERRIDE`"
  - "src/lib/lens/lens-assembly.ts — `LENS_DOCUMENT_MAX_CHARS`, the ruled-out branch"
  - "src/lib/clients/__tests__/editorial-guideline-seeder-key-qualification.test.ts — the regression tests"
tags: [editorial-guideline, config-seeder, llm-output-drift, schema-key-prefix, prompt-length-sensitivity, openrouter, boundary-normalization, eng-374]
---

# A field key whose prefix repeats its container gets dropped by the model under a long prompt

*ENG-374 · PR #626, merged 2026-08-20T19:44Z · live on production*

## Problem

Editorial-guideline generation started returning HTTP 422 for the MENA Fintech client workspace, blocking that client's onboarding. The model's output was factually fine — it had simply stopped writing the `section_<n>.` prefix on its field keys, so the schema validator read every declared field as missing.

## Symptoms

- `POST /api/clients/9d046f48-25ca-46b7-9598-a772f9033beb/editorial-guideline/generate` → **HTTP 422**, reproducibly (2 of 2 runs).
- The operator saw only the status line in the browser console. The response body — which is where the route puts the actual reason — was never surfaced in the UI and was not logged server-side, so from the outside the two possible 422 causes were indistinguishable.
- Nothing was persisted and no error row appeared anywhere: the seeder returns `validation_error` *before* the version insert, so there was no failed row to inspect afterwards.
- The route's own doc comment enumerates every status it can return (`src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts:36-55`). Exactly two branches produce 422: `document_too_long` (line 195) and `validation_error` (line 217). Both are deliberate — the comment at line 218 argues that permanent schema failures must not carry the retry-after semantics a 5xx implies.
- The last successful generation for any workspace was 2026-08-18.

## What Didn't Work

**Ruled out: `document_too_long`.** The obvious first guess, since MENA Fintech is the client with the most onboarding material. The workspace's Master Lens document is 16,234 characters. The budget is `LENS_DOCUMENT_MAX_CHARS` (`src/lib/lens/lens-assembly.ts:91`), which is *derived*, never literal: `Math.ceil(LONGEST_LIVE_LENS_DOCUMENT_CHARS * LENS_DOCUMENT_HEADROOM)` = `ceil(19_392 × 1.5)` = **29,088** (`lens-assembly.ts:61` and `:75`). The document sits at 56% of budget. Not it — and that branch would have returned a `limit`/`actual` pair naming the real numbers, which nobody had read.

**Ruled out: a recent code change.** `git log` over the four files that define the contract — `editorial-guideline-schema.ts`, `editorial-guideline-validator.ts`, `config-seeder-prompt-loader.ts`, `docs/config_seeder_prompt.md` (the prompt asset's path at the time; it now lives at `src/lib/ai/prompt-assets/config-seeder.md`) — showed nothing since `25cbfb90` (ENG-241, PR #562), which predates the last *successful* generation. Every `editorial_guideline_versions.json_payload` persisted up to 2026-08-18 carries correctly-prefixed keys. So the code that writes, prompts, and validates the payload was byte-identical between the runs that worked and the runs that didn't.

That second dead end is the interesting one. "The code didn't change" is normally a strong signal that the trigger is environmental. Here it was — but not in the usual sense: the *model* is part of the code path, and its behaviour is a function of the inputs, not just of the commits.

**Ruled out: universal breakage.** A second workspace (`2526fc16`, Master Lens 11,812 chars) generated successfully on the same deploy, same model, same prompt.

| Workspace | Lens chars | Samples chars | Transcript chars | Result |
|---|---|---|---|---|
| MENA Fintech `9d046f48` | 16,234 | 26,883 | 38,663 | failed 2/2 |
| `2526fc16` | 11,812 | — | — | passed |

Degradation on the workspaces with the **most** onboarding material — the inverse of the usual "edge case on a thin account" shape, and the reason a spot-check on a demo workspace would have reported all clear.

## Solution

### The diagnostic move that cracked it

Rather than keep guessing between the two 422 branches with the body invisible, the next step was a short **read-only, throwaway local script** that pulled exactly the inputs the route pulls — master lens via `findWorkspaceMasterLensId` + `resolveApprovedLensVersion` + `getMasterLensMarkdown`, plus `sample_inputs`, `client_interviews`, and `buildBrandResearchForWorkspace` — and called `generateEditorialGuidelineDraft` directly against **live production rows**, printing the typed result object.

Safe to run against production precisely because `validation_error` returns before the insert: the failing path persists nothing. It produced the answer in about 25 seconds:

```
missing: [section_3.banned_beats, section_4.ignore_regions, section_9.min_independent_sources,
  section_9.anonymous_source_policy, section_9.correction_policy, section_10.sponsor_sensitive_topics,
  section_10.political_alignment, section_10.coi_disclosures, section_14.review_named_entities,
  section_14.review_keywords, section_15.things_we_always_do, section_15.things_we_never_do,
  section_15.recurring_operational_rules, section_15.red_lines, section_17.competitors]
extra: [section_3.fields.banned_beats, section_4.fields.ignore_regions, … section_17.fields.competitors]
typeMismatches: []
```

**`typeMismatches: []` is the tell.** Every value was well-formed for its control kind. Only the labels were wrong — and each missing key had an exact bare-name twin sitting in `extra`.

### Root of the shape

Every field key the spec declares is `section_<n>.<name>` — 15 of them, across 7 sections (3, 4, 9, 10, 14, 15, 17), all in `EDITORIAL_GUIDELINE_SECTION_SPEC` (`src/lib/clients/editorial-guideline-schema.ts:214-430`, assembled into the spec array at `:443`). They live inside a map that is *already* keyed by section id:

```json
{ "sections": { "section_15": { "fields": { "section_15.red_lines": { "value": "…", "marker": "INFERRED" } } } } }
```

The prefix is visibly redundant — and that appearance is the trap, because **the prefix is the field's structural address, not decoration**. The stored payload is nested (`json_payload -> 'sections' -> 'section_15' -> 'fields'`), and the flat key names the section a value belongs to. A key emitted without it has no section to land in.

Two further properties make the prefix un-guessable rather than merely redundant: the section numbers are **sparse historical survivors**, not a `1..N` range (ENG-241 deleted twelve: §1, §2, §5, §6, §7, §8, §11, §12, §13, §16, §18 and §19; the residue is why "15 fields" spans sections 3–17), and the field names themselves — `red_lines`, `things_we_never_do` — carry no hint of their section. Nothing in the payload lets a reader reconstruct the prefix once it is gone.

Under a long prompt the Config Seeder model (`anthropic/claude-sonnet-4.5` — inherited from `DEFAULT_TEXT_MODEL` at `src/lib/ai/openrouter.ts:20`; the seeder passes no `model` key of its own) helpfully normalises the repetition away and emits `"red_lines"`.

`validateGuidelinePayload` (`src/lib/clients/editorial-guideline-validator.ts`) looks up each *declared* key in the `fields` map, finds none, and pushes all 15 onto `missing` (line 274). The un-prefixed keys land in `extra` (line 310, which is why they read as `section_3.fields.banned_beats`) — and `extra` is **explicitly non-blocking**: the validity test is `missing.length === 0 && typeMismatches.length === 0` (line 322), documented at line 10. So `extra` alone would never have failed the run; `missing` is what did.

### The fix

**1. A narrow re-qualification step at the ingestion seam** — `qualifyShortenedFieldKeys`, `src/lib/clients/editorial-guideline-seeder.ts:248-290`, called at line 217.

Before — parse straight into the research overlay and the validator:

```ts
const parsed = parseAIResponse<EditorialGuidelinePayload>(aiOutput)
const withResearch = params.research ? applyResearchSections(parsed) : parsed
const validation = validateGuidelinePayload(withResearch, params.sections)
```

After — one deterministic normalisation in between:

```ts
// ─── 3a. Re-qualify field keys the model shortened (ENG-374) ───
const qualified = qualifyShortenedFieldKeys(parsed, params.sections)

// ─── 3b. Overlay the research section (U17) ───
const withResearch = params.research ? applyResearchSections(qualified) : qualified

// ─── 4. Validate against U2 spec ───
const validation = validateGuidelinePayload(withResearch, params.sections)
```

The core of the transform (`editorial-guideline-seeder.ts:272-281`):

```ts
for (const [key, value] of Object.entries(fields)) {
  const promoted = `${section.id}.${key}`
  // `!(promoted in fields)` — never overwrite a key the model got right.
  if (!declared.has(key) && declared.has(promoted) && !(promoted in fields)) {
    nextFields[promoted] = value
    sectionChanged = true
  } else {
    nextFields[key] = value
  }
}
```

Three narrowing rules, spelled out in the call-site comment at `editorial-guideline-seeder.ts:201-215`:

- a key the spec **declares** is left alone;
- a bare `<name>` is promoted **only** when `<sectionId>.<name>` is declared **and** absent — so a payload carrying both keeps the qualified one, and the bare duplicate still surfaces as `extra`;
- anything else is untouched and still reported.

It is pure (returns a new payload, never mutates), and it can only ever **rename a key the spec already declares**. It cannot invent a field and it cannot mask a genuinely wrong key.

**Ordering is load-bearing.** It must run *before* `applyResearchSections`, which rebuilds `section_17` from scratch and reads the competitors list back by its qualified key (`src/lib/clients/guideline-research.ts:121-124`):

```ts
section_17: {
  fields: {
    'section_17.competitors': needsValidation(existingList(payload, 'section_17.competitors')),
  },
},
```

Run the overlay first and a competitors list the model *had* filled in under the bare key would be silently blanked — a wrong document instead of a loud 422.

**2. A worked example in the prompt** — `OUTPUT_OVERRIDE` rule 7, `src/lib/ai/config-seeder-prompt-loader.ts:104-126` (it was rule 6 when this was written; rule 6 is now the `question_set` / `transcript_draft` rule). It names the trap explicitly ("The prefix looks redundant inside a map already keyed by section id; emit it anyway. A shortened key is a MISSING field to the reader.") and shows a correct/WRONG pair using `section_15.red_lines`. This is the belt; the normaliser is the braces — and only the normaliser is deterministic.

### Why a normaliser was viable here, when it wasn't in the agent runtime

A near-identical instinct was tried and **withdrawn** five days earlier, on 2026-08-16. PR #575 added a repair hook that normalised a coercible tool argument before validation; it had to be removed because a function cannot cross the durable-workflow step boundary, and the original fault came straight back. PR #580 then shipped the durable fix the serialisation-safe way — by widening the tool's own `inputSchema`, because a schema survives that boundary and a function does not.

That constraint does **not** apply here, and the difference is worth stating so nobody generalises #575 into "this repo can't use normalisers". `generateEditorialGuidelineDraft` is a plain async function called inside a Next.js route handler (`src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts`), not a durable-workflow step. There is no step boundary between the parse and the validate, so a function can sit between them. Check which side of the workflow boundary the seam is on before choosing between a normaliser and a widened schema.

### Tests

`src/lib/clients/__tests__/editorial-guideline-seeder-key-qualification.test.ts` — 4 tests, all built from the **real** `EDITORIAL_GUIDELINE_SECTION_SPEC` rather than a hand-written fixture, so a future spec edit cannot leave the tests describing a schema that no longer exists. The `shortened` helper is literally ``key.replace(`${sectionId}.`, '')`` — exactly what the model did in production.

1. `accepts a payload whose field keys lost their section prefix` — the production failure, now `ok`.
2. `leaves a correctly-spelled payload untouched` — asserts deep equality on `sections`, so the normaliser is proven inert on good input.
3. `never overwrites a qualified key with a bare duplicate` — the qualified value survives; the bare key is still present (and therefore still reported).
4. `still rejects a payload that is genuinely missing a field` — asserts `status === 'validation_error'`, `missing === ['section_15.red_lines']`, and that a junk key still lands in `extra`. **This is the important one**: it pins the limit of the tolerance.

The file's header comment states the reasoning outright: "A normaliser that quietly invented or overwrote fields would turn a loud 422 into a wrong guideline, which is the worse failure."

## Why This Works

The bug is a **serialization contract whose redundancy is visible to the model**. `section_15.red_lines` nested inside `sections.section_15.fields` repeats the section id three times in one path. To a model compressing a very long prompt into a very long JSON output, dropping the repetition is the locally sensible edit — it looks like tidying, not like breaking a contract. Nothing in the payload's own structure signals that the reader is doing an exact string lookup.

That makes the failure **input-size-dependent rather than universal**: the drift shows up on the workspaces with the largest lens + samples + transcript, and not on the smaller ones. Same code, same model, same prompt, different behaviour — which is why the git-log investigation correctly found nothing.

The fix works because it moves the tolerance from a place that is stochastic (a prompt instruction the model may or may not honour on any given run) to a place that is deterministic (a pure function over the parsed payload). The prompt change reduces how often the drift happens; the normaliser makes it not matter when it does.

And it is safe because the tolerance is *provably unable to fabricate*. It consults `section.fields` — the spec itself — as its allow-list, and only ever moves a value from one key name to another key name the spec already declares. The failure mode a lenient normaliser usually introduces — turning a hard rejection into a plausible-looking wrong document — is closed off by construction and pinned by test 4.

## Prevention

**1. Prefer structural tolerance at the ingestion seam over a prompt instruction.** When an LLM's output must satisfy an exact-match contract, a prompt rule is a coin flip against a stochastic system and a normaliser is deterministic. Write the prompt rule too — but never let it be the only thing standing between the model and a 422. This is the output-side face of the rule in [`a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](../conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md), whose table counts four input-side instances in one week. That doc already records one output-side case — a field declared in only one of two contract layers is deleted before the model sees it. This is a second, differently shaped one: not a field the contract drops, but a key the model *relabels* while the reader does an exact-string lookup.

**2. Design the contract so the redundancy isn't there to normalise away.** A key that repeats its container's id is an invitation. Where the schema can't change — as here, since the 15 keys are read by name across the app (`GENERATION_VIEW_FIELD_KEYS`, `editorial-guideline-generation-view.ts:54-70`) — accept that and put the normaliser in.

**3. Any tolerance added at such a seam must be provably unable to fabricate.** Constrain it to renaming keys the spec already declares, drive the allow-list from the spec object itself, and pin the limit with a test that a genuinely missing field is **still rejected**. Without that test, the next reviewer cannot tell a normaliser from a validator that has been quietly turned off.

**4. Build LLM-contract tests from the real spec, not a fixture.** Test 1's payload is generated by walking `EDITORIAL_GUIDELINE_SECTION_SPEC`, so adding a 16th field automatically extends the coverage. A hand-written fixture would keep passing while describing a schema that no longer exists. The same lesson was reached in a different subsystem on 2026-08-16, after a parser that stripped only a *trailing* ```` ``` ```` fence recorded `judge_failed` on an article it had judged correctly — the model had returned a fence followed by prose. The session's own summary of the cause was "my test fixture was cleaner than reality" (session history; the phrase is not recorded anywhere in the tree).

**5. "The code didn't change" does not mean "nothing changed" when an LLM sits in the path.** Diff the **inputs**, not just the commits: prompt length, document sizes, transcript sizes, per workspace. The comparison table above — one failing workspace, one passing, with the input sizes beside them — is what converted "the seeder is broken" into "the seeder degrades on large inputs."

**6. When a status code has more than one cause and the body is invisible, re-run the real code path against real data locally.** Not a reimplementation, not a mock — the actual exported function, fed by the actual resolvers the route uses. It took ~25 seconds and produced the exact `missing`/`extra`/`typeMismatches` lists, then later proved the fix by flipping the same call from `validation_error` to `ok`. It was safe against production only because that path persists nothing; **check that property before doing this**, and stay read-only otherwise. Also check which database `.env.local` actually resolves to — a prior local script in this repo was found pointed at the dev project rather than prod, caught only on a dry run.

**7. Surface the 422 body.** The route already returns `details: { missing, extra, type_mismatches }`. The operator never saw it, and it isn't logged server-side. A diagnosis that needed a bespoke script would have been a glance at a log line. Still outstanding.

**8. A successful re-generation lands UNAPPROVED.** Fixing the 422 restores generation, not delivery: creating a new version displaces the approved one, so from that instant the agent has no guideline until someone approves again (see ENG-316 / PR #599). After recovering from a failure like this, check the approval state rather than assuming the client is whole.

**9. Editing the Config Seeder prompt asset changes model behaviour, not just documentation.** The file has moved out of `docs/` and now lives at `src/lib/ai/prompt-assets/config-seeder.md` — a runtime-loaded asset that AGENTS.md forbids relocating or deleting. `loadConfigSeederPrompt` reads the whole file and appends `OUTPUT_OVERRIDE` to it (`config-seeder-prompt-loader.ts:131-144`), so every byte of it is in the live system prompt. Treat it as code.

Both defects this incident exposed in that file have since been repaired in place: its "Output validation" bullet now describes `qualifyShortenedFieldKeys` running ahead of the validator, and its "re-run once" remedy now states that the drift is deterministic in prompt length, so a second identical run fails identically. Verify against the asset rather than against this paragraph.

**10. The CI checks did not run, and a red check of that shape is not evidence.** Both GitHub Actions checks (`vitest`, `rpc-trycatch-guard`) went red in ~3 seconds with *"The job was not started because recent account payments have failed or your spending limit needs to be increased"* — a billing block. A green one would have been no more informative. The merge was gated on a full local run instead:

- `npm run test:run` — 8,031 passed / 0 failed, across **both** test trees. Use the npm script, not `npx vitest run src/...`, which skips the top-level `__tests__/` tree entirely.
- `npm run lint:rpc-guard`
- `npm run build` — required even for near-docs changes, because `next build` type-checks `scripts/`.

**11. A green suite is not proof a new gate fired.** This test file mocks `callOpenRouter` and nothing else, so the real seeder orchestration — parse, qualify, research overlay, validate — is exercised end to end. Mock further down that chain and you are testing the mock.

## Related Issues

- [`../conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](../conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md) — the input-side statement of prevention rule 1. Its "failed four times in one week" table should gain this as a fifth row, and its noted-but-unworked "twin on the output side" is this document.
- [`./tool-schema-passes-ajv-and-still-takes-chat-down.md`](./tool-schema-passes-ajv-and-still-takes-chat-down.md) — the same class at the provider boundary: a shape legal on our side, wrong at the model's.
- **PR #535** (ENG-258, merged 2026-08-07) — *"saves stop silently dropping keys"*: the same payload's other key-integrity bug, on the save path rather than the generate path. Two independent key-integrity failures in one document format is a signal about the format, not about either bug.
- **PR #575 → #580** — the repair hook that was added and then withdrawn (a function cannot cross a durable step boundary), and the widened `inputSchema` that replaced it 81 minutes later. That constraint is what makes a widened schema right there and a normaliser right here.
- **Repo convention this fix follows:** the nearest precedent (#575 → #580) was shipped by *widening the declared contract to accept the model's real output* rather than by re-prompting, with the exact failing payload used as a two-way regression fixture — it must accept the real shape and still reject garbage. This fix keeps that shape, substituting a normaliser for a widened schema because the seam here is not on a workflow boundary.
