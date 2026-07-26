---
title: ENG-176 Smoke-Test Defects - Plan
type: fix
date: 2026-07-26
topic: eng176-smoke-test-defects
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
---

# ENG-176 Smoke-Test Defects - Plan

## Goal Capsule

- **Objective:** Close the three defects the 2026-07-26 smoke test found in PR #461, so a pasted X post
  produces content and a pasted visual reference is not blocked by a false ambiguity question.
- **Evidence base:** Every finding below is from the real run data in workspace `xyz-2`
  (`2526fc16-6d08-487a-80ec-805b88d9845f`, 04:55–05:13Z 2026-07-26) plus a live re-run of the reader
  against the production X endpoint. Nothing here is inferred from the agent's prose summary — the
  agent's summary was itself wrong, which is defect A3.
- **Landing:** A1–A4 are follow-up commits on the existing PR #461 branch. B is a new unit that can
  ride the same PR or a third. C is a SEPARATE plan and does not block the ENG-176 merge.
- **Stop conditions:** Stop and ask if fixing A2 would let content ship citing a source we did not
  read, or if the Apify single-post actor cannot complete inside a chat turn's wall clock.

---

## What the smoke test actually found

Three of six tests passed cleanly and are confirmed in the database, not just in the agent's prose:

| Test | Result | Evidence |
| --- | --- | --- |
| 1. Plain topic, no URL | PASS | `research_topic` → 5 sources → post generated |
| 2. Pasted news article | **PASS** | `thestar.com.my` persisted with `pinned: true`, cited FIRST, `excerpt_chars: 3369`, Straits Times added as corroboration |
| 3. Broken link (NYT) | PASS | refused, no `news` row written, no searched substitute |
| 4. X post | FAIL | see A2 |
| 5. Instagram visual reference | FAIL | see A1 (and B) |
| 6. Ambiguous wording | PASS | asked, produced nothing |

The core of ENG-176 works. What follows are defects in the edges.

### A1. A tracking parameter inside the pasted URL fakes an "ambiguous intent" (MY BUG)

The operator wrote:

```
Recreate this style for me https://www.instagram.com/p/Da2NuNXD4iD/?utm_source=ig_web_copy_link&igsh=…
and explain opus 5
```

`classifyPastedUrl` lowercases the WHOLE message and looks for cue substrings. `REFERENCE_CUES` matched
on "recreate". `SOURCE_CUES` matched on **`source`** — inside `utm_source=`. Both cues present means
"the operator's wording does not settle it", so the URL went to `asked`, the turn gate blocked
`generate_full_pipeline`, and the agent asked a question the operator had already answered.

Reproduced exactly:

| Message | Classified |
| --- | --- |
| `Recreate this style … /p/Da2NuNXD4iD/?utm_source=ig_web_copy_link…` | `asked` ❌ |
| the same message with the tracking parameter removed | `reference_routed` ✅ |

This is not an edge case. Instagram, Facebook and X all append `utm_source` to their share links, so
the visual-reference flow is broken for essentially every social link an operator copies from the app.
It also fires on any URL whose PATH contains a cue word — `/article/`, `/story/`, `/source/` — which is
a large share of news URLs.

**Root cause, stated generally:** the cue scan treats the URL as part of the operator's prose. It is
not. A URL is a machine string the operator did not compose; words inside it carry no intent.

### A2. A followed link's failure kills a post we successfully read

Live re-run of the shipped reader against the real endpoint:

```
XPOST ok — "We removed ~80% of the Claude Code system prompt for our newest models…"
           author @trq212, 184 chars, created 2026-07-24T17:45:27Z
FOLLOWED  http://x.com/i/article/2080703729385512960  →  rejected: social_host
```

The post read **perfectly**. The adapter, the syndication endpoint, the excerpt, the hash — all
correct. Then U3 followed the post's outbound link, that link is an X Article (X's own long-form
format, not publicly readable), the followed-destination rule rejected it as a social host, and
`researchTopicToArticle` treated ANY failure in the pinned set as terminal. Result: no content.

This is the AE4 behaviour I flagged on the PR. The smoke test is the answer: it is wrong. The
principle it violates is one the plan itself states — **R14 makes the OPERATOR's pasted URL terminal**,
and the operator pasted the post, not the article. The link we chose to follow is our initiative; its
failure is our problem to report, not the operator's turn to lose. U3's own test scenario already says
"a destination that fails to read does not fail the post that pointed at it" — that property was true
inside the reader and then discarded one layer up.

### A3. The agent told the operator the opposite of what happened

The refusal string the tool returned began `I did read: https://x.com/trq212/status/…`. What the
operator saw was:

> "I wasn't able to read that X/Twitter link directly — the platform blocks automated access."

The post WAS read. The model compressed a two-part result ("read this, could not read that") into its
more familiar one-part shape ("could not read it"). Prose in a tool result is not a reliable channel
for a distinction the operator must act on — R5 asks for partial success to be reported *distinctly*,
and a sentence inside an error string is not distinct.

### A4. An X Article is the author's own writing, refused as a stranger's

`http://x.com/i/article/…` is the long-form body belonging to the same author whose post the operator
pasted. KTD27 rejects it because it is on a social host reached by following a link — the right rule
for a hostile third-party link, the wrong outcome for this shape. It produces the generic message
"that social platform does not let us read posts", which tells the operator nothing about what to do.

### B. A pasted Instagram link cannot become a visual reference

The agent correctly reached for `read_image_url` on the Instagram post URL. That tool magic-byte-checks
for raster bytes and got HTML, so it returned `not_an_image`. Instagram's public endpoint is a login
wall; ENG-176 deferred it for that reason.

For the VISUAL-REFERENCE use case we do not need to read the post as a source. We need its **image**.

**Finding that changes the answer:** this platform already pays for Apify, with a working integration —
`src/lib/ingest/apify.ts`, `ACTORS.instagram`, `MAX_CHARGE_USD = 0.5` per run, a webhook, and a
reconciler for webhooks that never arrive. The operator's "pay for a retrieval provider" decision
therefore needs **no new vendor, no new credential, and no new billing relationship**.

The real constraint is architectural, not commercial: the existing integration is deliberately
ASYNCHRONOUS (`.start()` + webhook) because actor runs can take minutes and Vercel caps at 300s. A chat
turn cannot wait minutes, and the turn gate requires the URL to resolve before drafting. So a
single-post fetch has to be a bounded synchronous run or it does not fit the turn at all. That is the
open risk in B and the reason it is scoped as its own unit.

### C. The graphic quality problem is NOT an ENG-176 defect

The attached reference was passed correctly — `reference_images:
["agent-chat-attachments/2526fc16-…/c37acc45-….png"]` is in the tool call — and it DID reach the
renderer (`render-native-graphic.ts` reads `runs.metadata.ad_hoc_references`). The faint line-art icons
in the background of the produced graphic are the doodle reference doing its job.

What ruins it is the layer on top. `renderNativeGraphicForRun` composes **AI background imagery +
opaque brand-palette text boxes**, and its prompt says: *"IGNORE any text or lettering that appears in
the reference images: reproduce their colour, lighting, texture, and composition ONLY, never their
letterforms."* Those red blocks are ENG-71's deliberate "opaque palette zones" — chosen so text can
never be illegible over generated art.

The reference output the operator wants is a different architecture entirely: ONE AI-generated
illustration with the lettering baked into it, in the reference's hand-drawn style. That is a product
decision about the graphic pipeline, not a bug in the URL pipeline, and it needs its own plan.

---

## Implementation Units

### A1. Cue matching reads the operator's words, not the URL

- **Goal:** A tracking parameter or a path segment inside a pasted URL can never change how the
  operator's intent is classified.
- **Files:** `src/lib/agent/agent-tools.ts`, `__tests__/lib/agent/turn-url-gate.test.ts`
- **Approach:** Before cue matching, replace every URL in the message with a single space, so the cue
  scan sees only prose. Match cues on WORD boundaries rather than bare substrings, so "resource" can
  never satisfy "source". Both changes are needed: URL-stripping fixes the measured case, word
  boundaries fix the same class in prose.
- **Test scenarios:**
  - The exact measured message classifies `reference_routed`, not `asked`.
  - `utm_source`, `?source=`, `/article/`, `/story/` in a URL do not fire a source cue.
  - A genuinely ambiguous message ("use this article as a template") still classifies `asked` — the
    fix must not make the ambiguity path unreachable, which would be a silent loss of R26.
  - "resource" / "sourcing" in prose does not fire the `source` cue; "the source article" does.

### A2. Only the operator's own URL is terminal

- **Goal:** A post we read successfully produces content, even when a link it pointed at did not read.
- **Requirements:** R5, R14; supersedes AE4's "no content" outcome — see the deviation note below.
- **Files:** `src/lib/ai/research-topic.ts`, `__tests__/lib/ai/research-topic.test.ts`
- **Approach:** `flattenReads` currently loses the distinction between a pasted URL and a followed
  destination. Keep it: mark each entry with its origin. A failure whose origin is `operator` stays
  terminal (R14 unchanged, Test 3 must still pass). A failure whose origin is `followed` becomes a
  REPORTED unreachable destination — named to the operator, absent from the cited set, and not fatal.
- **Deviation, stated plainly:** the ENG-176 plan's F3 and AE4 require no content in exactly this case.
  The operator ran it and called it a failure. This unit overrides that decision and the AE4 test is
  rewritten to the new expectation, with the old expectation preserved for the operator-URL case.
- **Test scenarios:**
  - The measured post + unreachable X Article produces content citing the post.
  - The operator's OWN pasted URL failing still produces no content (Test 3 unchanged).
  - Two pasted URLs where one fails: still terminal — both were the operator's.
  - The unreachable destination is named in the result and appears in NO cited source.
  - A social-only surviving set still classifies `factual_unverified` (U8 unchanged).

### A3. Partial success is a field, not a sentence

- **Goal:** The operator is told what was read and what was not, and the agent cannot compress that
  into "I couldn't read it".
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/agent/agent-tools.ts`,
  `src/lib/agent/workspace-context.ts`, `__tests__/lib/agent/agent-tools.test.ts`
- **Approach:** Return `read_urls` and `unread_urls` as structured fields on the tool result, alongside
  the prose. Add one prompt rule: when `unread_urls` is non-empty AND content was produced, say both
  halves — never describe a link as unreadable when it is in `read_urls`.
- **Test scenarios:**
  - A partial read returns both arrays populated and disjoint.
  - A total failure returns `read_urls: []` — the honest-refusal path is unchanged.

### A4. An unreadable X Article gets its own message

- **Goal:** The operator learns the specific thing that happened, not the generic host rule.
- **Files:** `src/lib/ai/x-post.ts`, `src/lib/ai/read-operator-url.ts`, tests
- **Approach:** Recognise `x.com/i/article/…` and refuse it as `unsupported_target` with "X Articles
  are not publicly readable — the post text was read; paste the article text if you need it." The
  trust rule is UNCHANGED (KTD27 still governs; the destination is still not exempt) — only the
  recognition and the wording improve.
- **Test scenarios:**
  - The measured Article URL yields `unsupported_target`, not `social_host`.
  - A followed link to a genuine third-party social host is still `social_host` — the laundering
    defence is untouched.

### B. A pasted social post can serve as a visual reference

- **Goal:** "Recreate this style — [instagram link]" resolves to the post's image and steers visuals.
- **Dependencies:** A1 (otherwise the turn is blocked before this can run)
- **Files:** `src/lib/ingest/apify.ts`, a new resolver, `src/lib/agent/agent-tools.ts`, tests
- **Approach:** When a URL classified `reference_routed` is a social post, resolve it to its media URL
  through the EXISTING Apify integration (a single-post actor, its own `maxTotalChargeUsd` cap), then
  hand that media URL to the existing `read_image_url` path so the vision description and the re-hosted
  reference work exactly as they do for an attachment today.
- **Open risk (decide during implementation):** the run must complete inside the chat turn. Bound it
  hard and fall back to the current honest refusal on timeout — never leave the turn hanging.
- **Test scenarios:**
  - An Instagram post URL resolves to a media URL and then to a re-hosted reference.
  - A run that exceeds the bound refuses cleanly and tells the operator to attach a screenshot.
  - Every actor call carries a cost cap (the existing suite already asserts this pattern).
  - The resolved reference is a VISUAL reference: it is cited nowhere (R21 unchanged).

### C1. Generated graphics move to GPT Image 2, with a two-step fallback

- **Decision (operator-directed 2026-07-26):** every AUTO-generated graphic uses GPT Image 2. On
  failure, Nano Banana Pro. On failure again, Seedream. The `/dashboard/ai-images` studio picker is
  UNCHANGED — it is a manual power tool, and Seedream 5.0 Pro's 10-reference support has no equivalent
  (GPT Image 2 caps at 4 refs, 4.5MB each).
- **Model IDs, verified live against OpenRouter's model list on 2026-07-26:**
  - `openai/gpt-5.4-image-2` — already pinned as `GPT_IMAGE_2_OPENROUTER_MODEL`. The
    `openrouter.ai/openai/gpt-image-2` page resolves to this id; no constant needs changing.
  - `google/gemini-3-pro-image` — Nano Banana Pro. NEW.
  - Seedream stays reachable as the last resort, and remains the studio's own option.
- **No migration.** `ai_image_generations_model_check` already permits `gpt-image-2`, and the pipeline
  sites (`hero_image` jsonb, the infographic return value) write to free-form JSON with no constraint.
- **Files:** `src/lib/ai/generate-graphic-image.ts` (new — the ladder), `src/lib/ai/openrouter.ts`,
  `src/lib/content/infographic-image.ts`, `src/lib/content/render-native-graphic.ts`,
  `src/lib/content/hero-image.ts`, tests
- **Approach:** ONE entry point that every pipeline graphic goes through, so the ladder exists in a
  single place and the model actually used is recorded per image rather than assumed. The adapter
  work is real, not cosmetic: `generateSingleImage` takes reference URLs and returns a temp URL;
  `generateGptImage2` takes base64 references (≤4, ≤4.5MB each) and returns a buffer. The entry point
  owns fetching, downscaling and capping the references, and normalising the two return shapes.
- **Convention note:** Seedream is called DIRECTLY at `SEEDREAM_ENDPOINT` with `ARK_API_KEY`, which
  breaks this repo's "all AI via OpenRouter" rule. Both new models go through OpenRouter, so demoting
  Seedream to last-resort reduces direct-provider surface rather than adding to it.
- **Test scenarios:**
  - A graphic call uses GPT Image 2 when it succeeds, and records that model.
  - GPT Image 2 failing falls to Nano Banana Pro; both failing falls to Seedream; all three failing
    surfaces one clear error, not three stacked ones.
  - The recorded model is the one that actually produced the image — never the one we tried first.
  - References over 4 are capped and over-size ones downscaled before the GPT call.
  - The studio route is untouched: it still offers all three models and still honours the pick.

### C2. "Match this style" bakes the lettering into the illustration (Option A)

- **Decision (operator-directed):** when a style reference is supplied, produce ONE illustration with
  the lettering drawn into it — not the current "AI background + opaque brand-colour text boxes".
- **Why the current output looked wrong:** the reference DID reach the renderer and DID shape the
  background art. The red blocks on top are ENG-71's deliberate "opaque palette zones" for guaranteed
  legibility, and `render-native-graphic.ts`'s prompt explicitly says "IGNORE any lettering in the
  reference … never their letterforms". Against a hand-drawn reference that instruction is the defect.
- **Approach:** when a run carries an ad-hoc style reference, take the baked-in-text path and drop the
  text-box overlay for that render. Keep the overlay path as the default when no reference is given —
  it is the safer output for an unattended pipeline.
- **Risk to carry:** AI models garble text. The baked-in path needs a legibility check before the
  image is accepted, or this trades a corporate-looking graphic for an unusable one.
- **Test scenarios:**
  - A run with a style reference takes the baked-in path; a run without one is byte-identical to today.
  - The reference's lettering instruction is not applied on the baked-in path.

### B2. `read_image_url` explains itself on a web page

- **Files:** `src/lib/agent/read-image-url.ts`, tests
- **Approach:** When the fetched body is HTML rather than image bytes, say so: "that link is a web
  page, not an image file." Today's `not_an_image` reads as "the image is broken".

---

## Verification Contract

| Gate | Command | Done signal |
| --- | --- | --- |
| Unit + integration | `npm run test:run` | No worse than 3236 passing / 0 failing |
| Type check | `npx tsc --noEmit` | Unchanged at the 5-error baseline |
| Build | Vercel preview | Succeeds |
| Live re-run | the x.com post from the report | Produces content citing the post |
| Regression | Tests 1, 2, 3, 6 from the smoke test | Still pass, unchanged |

No migration. No new environment variable (Apify is already configured for Preview and Production).

## Definition of Done

- The measured Instagram message classifies as a visual reference and is not blocked.
- The measured X post produces content citing the post, and names the unreachable Article.
- The operator's own unreadable URL still produces no content, and no searched substitute (Test 3).
- The agent never reports a URL as unread when it is in `read_urls`.
- Trust boundaries unchanged: a followed destination is still search-class, a searched candidate is
  still rejected on social hosts, and a social-only set still cannot publish as verified fact.

---

## Round 3 — the 2026-07-26 08:00 smoke test (operator-directed)

Four symptoms, three causes. Measured, not inferred: Vercel runtime logs plus the `runs` /
`agent_tasks` / `content_outputs` rows.

### What was actually happening

- **Graphics take ~3m41s inside a 300s ceiling.** GPT Image 2 RETURNED its image and the function was
  killed holding it. Retuning timeouts (round 2) bought margin; it did not change the shape.
- **The 429 was self-inflicted.** `MAX_CONCURRENT_TASKS = 3` counts `agent_tasks` in
  pending/processing/executing. A killed function never writes a terminal status, so three stranded
  tasks (15/44/47 min) had pinned the workspace at its ceiling permanently. Nothing would ever have
  cleared them.
- **The two views disagreed by design.** The chat feed reads `pendingGeneration` — client state from
  THIS tab's SSE stream, cleared on stream error — while the library asks the server. When the
  function times out the stream dies, the chat panel goes blank, and the library correctly keeps
  showing the spinner. One surface guessing, one surface knowing.
- **A graphic has no text at all.** `content_outputs.content` for an Infographic is the literal
  string `'INFOGRAPHIC_FORMAT'` — a format discriminator, not copy. No caption was ever generated.

### DONE (shipped this round)

- **R3a. Stranded-work reaper** — `/api/cron/reap-stranded-tasks`, every 5 minutes. Releases tasks and
  runs older than 15 minutes (3× the ceiling, so nothing legitimate is in range). Runs are swept
  separately from tasks and a run that already produced a content output is completed, NOT failed —
  marking it failed would record a lie about a piece sitting in the operator's feed. CAS on the
  status so it can never overwrite a write the real path just made.
- **R3b. The active-runs poll no longer restarts on every feed refresh.** `feedRefreshKey` was in the
  effect's dependency array, so every realtime INSERT tore down the interval and fired an immediate
  poll — measured at one request every 2–3 seconds instead of every 5.

### NOT DONE — specified, not built

- **R3c. Image generation moves to a background job (operator-directed).** Chat returns immediately;
  a worker renders; the feed updates when it lands. This is the only fix that removes the ceiling
  rather than negotiating with it, and it is what makes every other symptom above stop recurring.
  Existing infrastructure to reuse rather than invent: the `ai-video-queue` cron + `runs` status
  machine is exactly this shape already, and `useInFlightRunWatcher` + the active-runs endpoint
  already handle "watch something that is not on this request".
- **R3d. Every graphic carries a social caption (operator-directed).** Generated in the same copy
  pass as the graphic structure and stored on the `infographic_image` jsonb — NOT in `content`, which
  must stay the `'INFOGRAPHIC_FORMAT'` sentinel: `gate.ts` classifies rows on it and
  `resolveArticleBody` rejects it so the edit-text path cannot overwrite a graphic's format signal
  with prose. The carousel path already does this (`carousel_copy.caption`); mirror it.
- **R3e. The chat feed should read the server too**, scoped to its conversation, so it cannot go
  blank while work continues. Needs `conversation_id` on the active-runs response.

### Sequencing (operator-directed)

Hold #460 and #461. Nothing merges until graphics work end to end.
