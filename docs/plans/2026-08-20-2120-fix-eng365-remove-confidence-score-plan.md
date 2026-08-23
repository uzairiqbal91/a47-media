---
title: Remove the Confidence Score - Plan
type: fix
date: 2026-08-20
topic: eng365-remove-confidence-score
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
reviewed: 2026-08-20
---

# Remove the Confidence Score - Plan

## Goal Capsule

- **Objective:** No operator ever sees or hears a confidence score for a piece of content again — not on a card, not in a feed payload, and not in the agent's chat narration — and no future reader can mistake the dead scorer for a working quality signal.
- **Means:** Delete `src/lib/agent/confidence-scorer.ts`, strip `confidenceScore` from all four tool results and both output-contract layers in one atomic change, stop both writers storing the column, drop the field from the content-feed API projection and the dead `ContentFeedItem` prop, and rewrite the ENG-267 anti-bypass guard around the module's absence.
- **Product authority:** Andre Teow; Linear ENG-365 (acceptance criteria, corrected 2026-08-20 after a code read).
- **Product Contract preservation:** changed — the origin ticket's scope list was stale in three ways and its stated risk was wrong on mechanism. Corrections user-confirmed 2026-08-20: (a) there is no badge to remove, (b) four tool results carry the field rather than one, (c) the output contracts are **not** provider-facing, so this is not the 2026-08-19 wire-schema class. See KTD1 and KTD4.
- **Stop conditions:** A red `main` is a stop-the-line condition — but note the type-check baseline in the Verification Contract, which is already red before this change. Do not change `review_status: 'pending_review'` at either writer — that is the ENG-267 invariant. Do not drop the `confidence_score` column. Surface a genuine blocker instead of guessing.
- **Open blockers:** none. OQ1 (the cross-deploy replay window) was measured and settled on 2026-08-20 — see KTD5.

---

## Product Contract

### Summary

Remove the confidence score outright. It is a binary field-presence check (92 pass / 45 fail) that has never measured quality, has been broken since it shipped — reading a top-level `content.title` that lives one level deeper — and has therefore scored **45 on 238 of 238 production outputs and 92 on zero**. Nothing consumes it; its only consumer was deleted in ENG-267. Keep the `confidence_score` column so no migration is needed.

### Problem Frame

A user on Daman Markets asked why their article showed "45% confidence despite multiple supporting sources being found." The number has no relationship to sources, accuracy or quality — the exact thing the user assumed it meant — and it is the same number on every article ever generated.

Fixing the nesting bug would read 92 on every article instead of 45: equally uninformative. So the number goes, and a real quality signal built from what the pipeline already computes (sources found, claim-check verdict, §15 verdict) is a separate future ticket.

The only surface a human actually sees the number on today is **the agent's sentence in chat** — "posted to your content feed … with a confidence score of 45." The card badge (`ConfidenceBadge`) was deleted in PR #338; `src/components/workspace/ContentFeedItem.tsx` retains only a dead prop declaration. This matters for verification: the ticket's "no card shows a number" criterion is already satisfied and proves nothing.

### Requirements

- **R1.** No tool result returned to the agent contains a `confidenceScore` field, on any of the four tools that carry it today.
- **R2.** Neither content writer computes a confidence score or writes `confidence_score` on a `content_outputs` row. Both continue to write `review_status: 'pending_review'` unconditionally.
- **R3.** `src/lib/agent/confidence-scorer.ts` does not exist, and nothing imports it or points at it.
- **R4.** The ENG-267 anti-bypass protection survives the deletion — `auto-approve-removed.test.ts` still fails if an auto-approve path or its config knobs return, **and** if any future scorer is wired to `review_status` from any module.
- **R5.** The `confidence_score` column, its 238 existing rows, and `src/lib/mission-control/exceptions.ts` are untouched and compiling.
- **R6.** The content-feed API response contains no `confidenceScore` key, and no component declares it as a prop.

### Key Decisions

- **Delete the scorer file rather than leave it dormant.** (session-settled: user-directed — chosen over keeping the module unused: a broken 92/45 scorer sitting in the repo is something a future reader wires back up assuming it works.) Governs R3.
- **Leave the `confidence_score` column in place.** Dropping it is a migration for no benefit; nothing reads the 238 stored 45s. (session-settled: user-directed — chosen over a drop migration or a null backfill.) Governs R5.
- **A real quality signal is out of scope and stays a separate ticket.** (session-settled: user-directed — chosen over building the replacement in the same change.)

### Scope Boundaries

**In scope:** the four tool results, both output-contract layers, the three surviving `confidence_score` select lists, both writers, the scorer module and every pointer to it, the content-feed API projection, the dead `ContentFeedItem` prop, and every test that pins any of the above.

**Deferred for later:**
- A real quality signal composed from sources-found / claim-check verdict / §15 verdict — a separate ticket, per the settled decision above.

**Deferred to follow-up work:**
- Nulling the 238 stored `45` values. They are unreachable by any read path; leaving them costs nothing.
- `docs/ARCHITECTURE.md` staleness: `:604` names `confidence-scorer` in the module tree and `:1009` still names the `ConfidenceBadge` deleted in PR #338. Documentation only, no build risk.
- `todos/294`, `todos/311`, `todos/313` all describe work on the deleted file and become obsolete.

**Outside this change:**
- The `review_status` lifecycle, the approval gate, and the `agentConfigSchema` shape. ENG-267's *invariant* is preserved untouched; its guard test and the two writer comment blocks **are** edited, per KTD3 and U2.
- `get_video_assembly`'s per-scene `confidence` field (`agent-tools.ts:2246`, `tool-output-contracts.ts:504`) — a storyboard signal unrelated to the content scorer. It is a different number with a different meaning and stays.

### Success Criteria

- A live generation **in a new Daman Markets conversation** produces no confidence score for the piece anywhere in the agent's chat reply. **This is the only check that proves the reported defect fixed** — every other surface already shows nothing.
- Both test trees pass, against the baseline recorded in the Verification Contract.
- `generate_full_pipeline` still returns a valid tool result (not `INVALID_TOOL_RESULT`) end to end.

---

## Planning Contract

### Key Technical Decisions

**KTD1. The four tool results and both contract layers are ONE atomic change, not two — and the hazard is asymmetric.**

`renderSafeResult` in `src/lib/agent/tool-registry.ts:112-120` is fail-closed: if the returned object misses a field a contract still declares required, it does **not** throw — it substitutes `INVALID_TOOL_RESULT`. A producer that stops emitting `confidenceScore` while `tool-output-contracts.ts:159` still declares `confidenceScore: z.number()` silently hands the model an invalid-result marker on every generation, with no exception and no red test.

The two directions are **not** symmetric, and a reader who over-generalises will mis-sequence the work: stripping the *contract* first is safe (layer 1 is `z.object`, which silently drops the extra producer key), while stripping the *producer* first is fatal. The one-commit instruction covers both directions; do not treat it as license to do the producer half alone. Governs R1.

**KTD2. The fixture guard is load-bearing for `generate_full_pipeline` ONLY — the other two tools cannot be guarded this way.**

`src/lib/agent/__tests__/tool-registry.test.ts:628` and `:647` call `renderSafeResult` on a full `generate_full_pipeline` payload and assert the round trip. That tool declares the field **required** in both layers (`:159`, `:609`), so dropping it from those fixtures reds immediately if either layer still requires it. Real guard, real risk.

`get_workspace_status` and `list_content_feed` are different and must not be guarded the same way. Their layer-1 shapes are `z.array(z.looseObject({…}))` (`:185`, `:199`) — passthrough — and layer 2 declares `confidenceScore: safeNullish(safeNumber)` (`:462`, `:471`) — optional. **Neither a forgotten producer edit nor a forgotten contract edit reds anything on those two paths.** Asserting mere absence against a fixture that no longer supplies the field is vacuous. Instead assert that `renderSafeResult` **strips** the key from an adversarial input that still carries it. Governs R1.

**KTD3. Rewrite the ENG-267 guard around behaviour, not just the module's absence; do not delete the file.**

`src/lib/agent/__tests__/auto-approve-removed.test.ts` has three tests in file order: (1) export surface, (2) `agentConfigSchema` drops both auto-approve knobs, (3) the 92/45 pin. Tests 1 and 3 import `confidence-scorer` and go red on deletion. Test 2 does not touch the scorer and stays byte-for-byte.

Replacing them with a module-absence assertion alone would be a **narrower** guard than it looks. Absence reds only when *that one path* reappears; the 92/45 pin was aimed at something else — its own comment says that if someone makes it a real quality score, the test reds and forces them to read why a better scorer is still an unattended approver. That tripwire points squarely at the deferred quality-signal ticket. So the replacement is two tests: module absence, **plus** a behavioural pin that the durable finalize's `content_outputs` update payload is exactly `{ review_status: 'pending_review' }` — an invariant that reds for any future scorer wired to review status, whatever module it lives in. Governs R4.

**KTD4. The provider check is belt-and-braces here, not the primary gate — this is NOT the 2026-08-19 outage class.**

The origin ticket said removing `confidenceScore` from `tool-output-contracts.ts` was the change class that took chat down on 2026-08-19. That was wrong on mechanism. `tool-output-contracts.ts` governs what tools **return**; only tool **input** schemas cross the wire, via the single non-test `z.toJSONSchema` call at `tool-registry.ts:153`. This change touches no input schema. Run `npx tsx scripts/check-tool-schemas-against-provider.ts` anyway — it is cheap and the registry is being edited — but the load-bearing guards are KTD2 and KTD5, not this.

**KTD5. Delete the field outright, and gate the merge on a pre-deploy ledger check.**

`src/lib/agent/effects/executor.ts:440-448` replays `claim.effect.safeResult` — a row persisted in the Postgres effect ledger, **possibly written by the previous deployment** — back through `registration.safeOutputSchema`, which is `.strict()` (`tool-output-contracts.ts:330`). A `generate_full_pipeline` effect whose finalize succeeded before the deploy and is re-commanded after it would throw `INVALID_HANDLER_RESULT` at `executor.ts:340`: the operator gets a 500 instead of their article, and per the ledger's rules an `indeterminate` outcome escalates for a human and never refunds, so a credit stays held.

**Measured 2026-08-20, and the window is small.** All 181 stored `generate_full_pipeline` results carry `confidenceScore`, and all 181 belong to tasks already `completed`. The gap between an effect succeeding and its task finishing was avg 26s, p95 35s, max 182s. The only non-terminal tasks in the system are 78 stale `paused` rows from late July with no effect rows at all, so they cannot replay anything. Exposure is therefore a ~3-minute window per deploy, not an open-ended one.

So the field is **deleted outright** rather than kept as an optional compatibility declaration, and the merge is gated on the pre-deploy check in the Verification Contract. A compatibility declaration would leave a dead optional field in the contract behind a follow-up ticket that may never be picked up — which is precisely the failure ENG-365 exists to cure. (session-settled: user-directed 2026-08-20 — chosen over a one-release compatibility declaration, and over a date-expiring test that forces its removal: the measured window is ~3 minutes and a pre-deploy check covers it without leaving debt.)

**Residual risk, accepted:** a generation that starts during the deploy itself can still straddle, because Vercel's old and new instances coexist briefly and the pre-deploy check cannot see an effect that does not exist yet. It fails loudly (a 500 and a human escalation), not silently. Governs R1.

**KTD6. Two test trees, both must run.**

This repo has `src/**/__tests__` and a top-level `__tests__/`. A scoped `vitest run src/...` silently skips the second tree, which holds `__tests__/lib/mission-control/exceptions.test.ts` and `__tests__/lib/agent/agent-tools.test.ts` — both touch this change. Run the full suite.

### Assumptions

- `content_outputs.confidence_score` is `numeric`, nullable, **with no column default** — verified against production 2026-08-20. This is why U5 can assert a fresh row lands `IS NULL`. (`review_status` does have a default, `'draft'`, which is why both writers set it explicitly.)
- No consumer outside this repo reads `confidenceScore` from the content-feed API response. The field is not documented as public and the mobile app uses a different backend.
- `blockedByApprovalGate` (`src/lib/social/verify-ownership.ts:62-73`) reads only `client_workspace_id` and `review_status` and never `confidence_score` — verified during review, so nothing in this change touches authorization.

### Open Questions

None open. OQ1 (the durable-effect replay window) was measured and settled on 2026-08-20 — see KTD5 and the Deferred / Open Questions section.

---

## Implementation Units

### U1. Strip `confidenceScore` from the agent tool surface

**Goal:** Remove the field from every tool result and every surviving select, and make both contract layers optional-for-replay, in one change — so `renderSafeResult` never sees a producer/contract mismatch and no persisted effect becomes unreplayable.

**Requirements:** R1. Implements KTD1, KTD2, KTD5.

**Dependencies:** none.

**Files:**
- `src/lib/agent/agent-tools.ts` — results at `:1699` (generate_full_pipeline), `:1807` (dashboard/recent-content), `:1986` (list-content-feed); **and the select lists at `:1784` and `:1951`**
- `src/lib/agent/effects/handlers/content.ts` — result at `:1239`; **and the select list at `:1162`**
- `src/lib/agent/tool-output-contracts.ts` (delete `:159` and `:609`; leave `:462` / `:471` — those shapes are already optional and removing them changes nothing)
- `src/lib/agent/__tests__/tool-registry.test.ts` — six sites: `:628`, `:647` (round-trip fixtures), `:68`, `:93`, `:111` (sample-output entries), `:491` (negative case)
- `src/app/api/internal/agent-effects/__tests__/route.test.ts` (`:696`, `:928`, `:1495`)
- `src/lib/agent/effects/handlers/__tests__/content.test.ts` (`:127`)
- `src/lib/agent/effects/handlers/__tests__/content-article-id-rescue.test.ts` (`:180`)
- `src/lib/agent/__tests__/content-feed-creator.test.ts` (`:71`)
- `__tests__/lib/agent/agent-tools.test.ts` (`:568`)

**Approach:**

1. Remove the `confidenceScore` key from all four returned `data` objects.
2. Remove `confidence_score` from the three surviving `.select()` lists. Nothing maps them once step 1 lands, so they are dead reads.
3. Delete both `generate_full_pipeline` contract declarations (`:159`, `:609`). Leave `safeFeedItem` / `safeRecentContent` untouched — they are already optional, so removing them buys nothing and only widens the diff.
4. Drop `confidenceScore` from every `tool-registry.test.ts` site listed in Files — the two round-trip fixtures at `:628` / `:647`, the sample-output entries at `:68` / `:93` / `:111`, and the negative-case payload at `:491`.
5. Drop it from the five other listed suites. **`route.test.ts:1495` is a second real guard** — it replays a persisted `safeResult` through the strict `safeOutputSchema`, so it reds until the fixture drops the key. While editing `:928`, re-check that its rejection test still fails for its stated reason (the `output: { raw: true }` provider leak) rather than for a newly-unknown key.

Leave `agent-tools.ts:1673-1690` and `content.ts:1184-1220` alone in this unit — the `scoreContent` call still runs and still writes the column. U2 removes it.

**Execution note:** Edit the `tool-registry.test.ts` round-trip fixtures first, watch them red, then make the producer and contract edits and watch them green. That sequencing turns KTD2's guard into an observed proof rather than an assumed one.

**Patterns to follow:** the ENG-179 / ENG-334 comments in `tool-output-contracts.ts` explain the two-layer symmetry rule — a field declared in only one layer is deleted before the model sees it. The same symmetry applies to removal.

**Test scenarios:**
- `generate_full_pipeline`'s `outputSchema.safeParse` accepts a result object with **no** `confidenceScore` key.
- `renderSafeResult` on that same object returns the object itself, not `INVALID_TOOL_RESULT`.
- The projected safe output for `generate_full_pipeline` contains no `confidenceScore` key.
- **KTD2 strip, not absence:** for `get_workspace_status` and `list_content_feed`, feed `renderSafeResult` an adversarial item that still carries `confidenceScore` and assert the returned item does not. Do **not** assert absence against a fixture that never supplied it — those shapes are loose/optional on both layers, so that assertion is vacuous.
- Existing `articleIdRescue`, `queued`, and `carouselStyleContract` markers still survive both layers — a removal must not disturb the sibling fields.

**Verification:** `npx vitest run src/lib/agent/__tests__/tool-registry.test.ts src/app/api/internal/agent-effects` passes, and re-adding `confidenceScore` to only one `generate_full_pipeline` producer makes it fail.

---

### U2. Stop both writers computing and storing the score

**Goal:** Neither writer calls `scoreContent` nor sets `confidence_score`, while `review_status: 'pending_review'` stays exactly as-is.

**Requirements:** R2.

**Dependencies:** U1 — `agent-tools.ts:1699` and `content.ts:1239` consume the `scoring` const this unit deletes.

**Files:**
- `src/lib/agent/agent-tools.ts` (`:63` import, `:1673-1690` call + update)
- `src/lib/agent/effects/handlers/content.ts` (`:62` ENG-267 marker, `:63` import, `:1184-1220` call + update)
- `src/lib/agent/effects/handlers/__tests__/content-capabilities.test.ts`

**Approach:**

1. Delete the `scoreContent` import and call at both sites. **At `content.ts`, the standalone ENG-267 comment on `:62` — "`determineReviewStatus` is deliberately NOT imported here" — sits directly above the import on `:63` and must SURVIVE.** An organize-imports pass will take it otherwise. Retain it as a standalone marker naming both `determineReviewStatus` and `scoreContent` as deleted; this is the warning an engineer sees at the exact place a status-deciding helper would be imported back in, and ENG-197 already reintroduced an auto-approve chain at this handler once.
2. Reduce both `.update({...})` payloads to `{ review_status: 'pending_review' }`.
3. Preserve the ENG-267 comment blocks at both call sites, editing only the now-false sentence about `confidence_score` being "kept as a DISPLAY signal only." The rest is the ENG-267 record and must survive.
4. In `content-capabilities.test.ts`: remove the `vi.mock` of the scorer, drop `expect(scoreContent).toHaveBeenCalled()`, and change the update assertions at `:214` and `:292` to `{ review_status: 'pending_review' }`.

Removing the `scoreContent` call at `content.ts:1184` leaves the `content` local (built at `:1167-1172`) with no reader; the U5 type-check catches it.

**Patterns to follow:** `src/lib/agent/effects/handlers/approval-actions.ts` is the one legitimate writer of `'approved'` — do not touch it, and do not let this edit widen what either site writes.

**Test scenarios:**
- A finalize on a normal content output issues exactly one update, whose payload is `{ review_status: 'pending_review' }` and contains no `confidence_score` key.
- The same holds for an output with `carousel_copy` present — the carousel QA branch in `content.ts` must not reintroduce a score.
- An empty / missing `content` object still produces `review_status: 'pending_review'`.
- `executeGenerateFullPipeline` returns `reviewStatus: 'pending_review'` and no `confidenceScore`.

**Verification:** `npx vitest run src/lib/agent/effects/handlers/__tests__/content-capabilities.test.ts` passes; no `scoreContent` reference remains in either writer; `content.ts:62` still carries its ENG-267 marker.

---

### U3. Delete the scorer, migrate its record, and strengthen the ENG-267 guard

**Goal:** The module is gone, every pointer to it is repointed, and ENG-267's protection is broader than before.

**Requirements:** R3, R4. Implements KTD3.

**Dependencies:** U1, U2 — `agent-tools.ts:63` and `content.ts:63` are the last non-test importers.

**Files:**
- `src/lib/agent/confidence-scorer.ts` (delete)
- `src/lib/agent/__tests__/auto-approve-removed.test.ts`
- `src/lib/workspace/workspace-types.ts` (`:10`)

**Approach:**

1. **Before deleting**, copy the ENG-267 reasoning of record out of `confidence-scorer.ts`'s docblock and into the docblock of `auto-approve-removed.test.ts`: the three numbered facts, the product rule that *a human always approves — there is no unattended approver*, and the measured blast radius (0 of 9 live workspaces had the switch on; all 47 approved-or-published outputs carry a `reviewed_by`). Those facts exist nowhere else, and the policy sentence is what forbids the deferred quality-signal ticket from gating on a score. Keep the test file's own existing docblock; this is an addition.
2. Repoint `workspace-types.ts:10`, which currently says the reasoning "in full lives at the top of `src/lib/agent/confidence-scorer.ts`", to `src/lib/agent/__tests__/auto-approve-removed.test.ts`. That comment sits on the exact schema whose ENG-267 test survives, so leaving it dangling breaks the surviving guard's own explanation — and the residual sweep cannot see it, because the hyphenated module name matches none of the sweep tokens.
3. Confirm zero remaining importers, then delete the file.
4. Replace test 1 (export surface) and test 3 (the 92/45 pin) with **two** tests: a module-absence assertion, and a behavioural pin that the durable finalize's `content_outputs` update payload is exactly `{ review_status: 'pending_review' }` (KTD3). The second is what still reds if a future scorer is wired to review status from a different module.
5. Leave the remaining test — test 2 in file order, `agentConfigSchema` dropping both auto-approve knobs — byte-for-byte unchanged.

**Execution note:** Prove the absence test is non-vacuous before moving on — recreate the file with a stub export, watch the test red, then delete it again. That step also catches a mistyped specifier, which would otherwise stay green when the file is restored. (Verified during review: under this repo's Vitest 4.1.5 and `@` → `./src` alias, `await expect(import('@/lib/agent/confidence-scorer')).rejects.toThrow()` rejects at runtime rather than failing file collection, so sibling tests in the same file still run.)

**Patterns to follow:** the file's own docblock explains why a source grep was rejected as the guard — a matcher that has to dodge its own subject. Do not reintroduce one.

**Test scenarios:**
- Importing `@/lib/agent/confidence-scorer` rejects (module not found), and the test asserts the rejection rather than swallowing it.
- The assertion fails if the file is recreated with any export — the non-vacuity check above.
- The durable finalize's update payload is exactly `{ review_status: 'pending_review' }`; adding any second key to that payload reds this test.
- `agentConfigSchema.parse({ autoApproveEnabled: true, autoApproveThreshold: 0 })` still drops both keys and still returns the rest of the config intact.

**Verification:** `npx vitest run src/lib/agent/__tests__/auto-approve-removed.test.ts` passes; the file still names ENG-267 in its describe block; `rg -n 'confidence-scorer' src` returns nothing.

---

### U4. Clear the read surfaces

**Goal:** The content-feed API returns no `confidenceScore`, and no component declares it.

**Requirements:** R6.

**Dependencies:** none — independent of U1-U3.

**Files:**
- `src/app/api/content-feed/route.ts` (`:42` row type, `:147` select list, `:422` payload)
- `src/components/workspace/ContentFeedItem.tsx` (`:18` dead prop)
- `src/app/api/content-feed/route.test.ts`, `src/components/workspace/__tests__/live-feed-wiring.test.tsx`, `graphic-queue-feed.test.tsx`, `chat-feed-conversation-scoping.test.tsx`, `chat-switcher-archive.test.tsx`, `__tests__/components/workspace/ContentFeedItemRequirementsBadge.test.tsx`, `__tests__/api/content-feed/requirements-flag.test.ts`

**Approach:** Remove the column from the select, the field from the row type, and the key from the mapped payload. Remove the prop declaration from `ContentFeedItem`. Sweep the listed fixtures. Nothing renders the value today, so there is no visual change to verify.

Removing `confidence_score,` from the `:147` select does not interact with the `withRequirementsFlag` conditional in the same template string — that conditional appends its own trailing comma after `guideline_verdict,`, so the select stays well-formed either way (verified during review).

**Test scenarios:**
- A content-feed response body for a row that has `confidence_score = 45` in the database contains no `confidenceScore` key.
- The feed still returns `requirementsStatus`, `reviewedBy`, `reviewedAt`, and `rejectionReason` for the same row — the removal must not disturb neighbouring keys in the same mapped object.
- `ContentFeedItem` renders unchanged when its props object omits `confidenceScore`.

**Verification:** `npx vitest run src/app/api/content-feed src/components/workspace __tests__/api/content-feed __tests__/components/workspace` passes.

---

### U5. Verify end to end

**Goal:** Prove the defect fixed on the surface where it was actually reported.

**Requirements:** all. Implements KTD4, KTD6.

**Dependencies:** U1, U2, U3, U4.

**Files:** none (verification only).

**Approach:**

1. `npm run test:run` — the **full** suite, both trees (KTD6). Capture a baseline on `main` first if you have not; see the Verification Contract note.
2. `npx tsc --noEmit` — must report **exactly one** error, the pre-existing `src/workflows/__tests__/agent-turn.test.ts(335,7)` `TS2322`, and no others. This proves `exceptions.ts` still compiles (R5) and catches the now-unused `content` local from U2.
3. `npx tsx scripts/check-tool-schemas-against-provider.ts` — belt-and-braces per KTD4. Expect a pass; a failure means something unexpected touched an input schema.
4. `rg -n 'confidenceScore|confidence_score|scoreContent|confidence-scorer' src __tests__` — note the **fourth token**, added so a stranded pointer to the deleted module cannot slip past. Permitted surviving hits, and nothing else:
   - `src/types/database.ts` — generated column types
   - `src/lib/mission-control/exceptions.ts` — `:181` and `:243` (the retained select and its type), and the ENG-267 comment at `:255`
   - the preserved ENG-267 docblock in `src/lib/agent/__tests__/auto-approve-removed.test.ts`
   - the `confidence_score` fixture rows in `__tests__/lib/mission-control/exceptions.test.ts` (`:142`, `:249`), which stay because `exceptions.ts` does
   
   **Do not "clean" this gate by deleting comment text.** The cheapest way to make it green is to destroy the ENG-267 record this change exists to protect; that is the wrong move.
5. Generate one piece on the Daman Markets workspace through chat and read the agent's full reply. **Use a NEW conversation with no prior turns.** `historyToModelMessages` (`src/lib/agent/durable/workflow-messages.ts:9-19`) replays every prior assistant message back into the model, and the reported "confidence score of 45" sentence lives in Daman's existing thread — run there, the model is fed its own prior wording and the check fails for a reason the fix cannot address.

**Execution note:** Step 5 is the acceptance test, not a smoke check. Steps 1-4 all pass in a world where the agent still narrates a number from somewhere this plan did not find.

**Test scenarios:**
- Live generation in a fresh Daman conversation: the agent's reply reports no confidence score for the piece.
- The generated row lands with `review_status = 'pending_review'` and `confidence_score IS NULL`.
- Ask the agent to list recent content in the same fresh session — the `list_content_feed` path (`agent-tools.ts:1986`) must also narrate no score. This path is the one KTD2 cannot guard with a unit test, so it needs the live check.

**Verification:** all five steps clean against their stated baselines; a transcript of the Daman reply attached to ENG-365.

---

## Verification Contract

| Gate | Command | Expected | Covers |
|---|---|---|---|
| Full test suite, both trees | `npm run test:run` | Green against a baseline captured on `main` before starting | R1-R6, KTD6 |
| Type check | `npx tsc --noEmit` | **Exactly one** error: the pre-existing `src/workflows/__tests__/agent-turn.test.ts(335,7)` `TS2322`. Baseline captured on `main @ 685a3950`. | R5 |
| Provider schema check | `npx tsx scripts/check-tool-schemas-against-provider.ts` | Pass | KTD4 (belt-and-braces) |
| Residual reference sweep | `rg -n 'confidenceScore\|confidence_score\|scoreContent\|confidence-scorer' src __tests__` | Only the five permitted survivors listed in U5 step 4 | R1, R3, R6 |
| **Pre-deploy ledger check** | see query below | **Must return 0** — run it immediately before merging | KTD5 |
| Live acceptance | one generation in a **new** Daman Markets conversation | No confidence score narrated for the piece | Success Criteria |

**Pre-deploy ledger check (KTD5).** Run against production immediately before merging; a non-zero result means a generation is in flight whose stored result still carries `confidenceScore`, so wait for it to finish rather than deploying over it:

```sql
select count(*) as blocking_effects
from agent_runtime.effects ef
join public.agent_tasks t on t.id = ef.task_id
where ef.tool_name = 'generate_full_pipeline'
  and ef.state = 'succeeded'
  and t.status not in ('completed', 'failed', 'cancelled');
```

Do **not** verify with a scoped `vitest run src/...` — it skips the top-level `__tests__/` tree, which holds two suites this change touches (KTD6).

The type-check gate is **not** clean on `main` today. Capture the baseline before starting so your own damage is separable from the standing failure; "I didn't cause this" answers ownership, not safety.

## Definition of Done

- [ ] `src/lib/agent/confidence-scorer.ts` does not exist, nothing imports it, and no comment points at it.
- [ ] No tool result on any of the four sites returns `confidenceScore`, and the three surviving `confidence_score` select lists are gone.
- [ ] The pre-deploy ledger check returned 0 immediately before merge, and both `generate_full_pipeline` contract declarations (`tool-output-contracts.ts:159`, `:609`) are deleted, not made optional.
- [ ] Both writers issue `{ review_status: 'pending_review' }` and nothing else; the ENG-267 comment blocks survive, including the standalone marker at `content.ts:62`.
- [ ] `auto-approve-removed.test.ts` carries the migrated ENG-267 record, a proven-non-vacuous absence assertion, and the behavioural update-payload pin; its `agentConfigSchema` test is unchanged.
- [ ] `workspace-types.ts:10` points at a file that exists.
- [ ] The content-feed response and `ContentFeedItem` carry no `confidenceScore`.
- [ ] `confidence_score` column untouched; `exceptions.ts` compiles; no migration written.
- [ ] All five Verification Contract gates meet their **stated expected values** (note the type-check baseline is one error, not zero).
- [ ] ENG-365 closed with the fresh-conversation Daman transcript attached.

## Sources & Research

- Linear ENG-365 — origin Product Contract, corrected 2026-08-20.
- Linear ENG-267 — the deleted auto-approve bypass; the invariant this change must not disturb.
- `src/lib/agent/tool-registry.ts:112-120` — the fail-closed `renderSafeResult` that makes KTD1 load-bearing.
- `src/lib/agent/effects/executor.ts:340,440-448` + `tool-output-contracts.ts:330` — the strict replay path behind KTD5.
- `src/lib/agent/tool-output-contracts.ts:185,199,462,471` — the loose/optional shapes that make KTD2's guard vacuous for two of the four tools.
- `src/lib/agent/durable/workflow-messages.ts:9-19` — why the acceptance test needs a fresh conversation.
- `src/lib/agent/__tests__/tool-schema-wire-contract.test.ts` + `tool-registry.ts:153` — establishes that only tool **input** schemas cross the wire, which disproved the origin ticket's stated risk (KTD4).
- `docs/solutions/integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md` — the 2026-08-19 outage this change is **not** an instance of.
- PR #338 — deleted `ConfidenceBadge`, which is why no card renders a number today.

---

## Deferred / Open Questions

### From 2026-08-20 review

- **OQ1 — the durable-effect replay window** (P1, raised independently by two reviewers) — **RESOLVED 2026-08-20.** Measured against production: 181 of 181 stored `generate_full_pipeline` results carry `confidenceScore`, all belong to `completed` tasks, and effect-success-to-task-finish ran avg 26s / p95 35s / max 182s. Zero non-terminal tasks hold an effect of any kind. Window is ~3 minutes per deploy, so the field is deleted outright behind a pre-deploy check rather than kept as an optional declaration. See KTD5.
- **`get_video_assembly`'s per-scene `confidence`** — recorded under Scope Boundaries as deliberately out of scope. Could not confirm whether `section.confidence` is ever populated non-null in production; if it is always null, this is dormant rather than live.
- **`agent-tools.ts:1683-1689` has no test pinning its update payload** — pre-existing, not introduced here. After U2 the only assertion covering that site is the returned `reviewStatus` field, not the row written. U3's new behavioural pin covers the durable finalize twin but not this one.
