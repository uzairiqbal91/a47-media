---
title: "A safety gate must be cleared by evidence about the exact thing being gated — not evidence about something that merely looks like it"
date: "2026-07-26"
category: "conventions"
module: "src/lib/agent/agent-tools.ts, src/lib/ai/read-operator-url.ts, src/lib/ai/research-topic.ts, src/lib/content/content-class.ts"
problem_type: "convention"
component: "assistant"
severity: "high"
applies_when:
  - "adding or reviewing a cue, heuristic, or trust exemption that can clear a per-turn safety gate (e.g. TurnUrlState) before content-producing tools are allowed to run"
  - "writing substring, magic-byte, or host-matching logic that inspects a URL, message, or fetched resource to decide whether a gate condition is satisfied"
  - "widening a trust exemption, such as a social-host allowlist, to cover a new provider or content type"
  - "reviewing a PR that adds gate-clearing evidence derived from a redirected URL, a query parameter, or a whole-string match"
  - "auditing whether a content-class or verification rule enforced on one code path (e.g. derivePipelineContentClass) is also enforced on a parallel path (e.g. deriveMediaContentClass)"
tags:
  - "safety-gate"
  - "turn-url-state"
  - "source-verification"
  - "claim-check"
  - "trust-exemption"
  - "eng-176"
  - "gate-evidence"
symptoms:
  - "a pasted news URL's own slug or tracking query parameter (e.g. '/how-to-recreate-the-budget-model', 'utm_source=') fires a reference/source cue and the link classifies itself, clearing the gate so the URL is never read"
  - "read_image_url marks the pasted URL resolved using magic-byte proof fetched from a different, redirected URL (an Apify-resolved image), not the page the operator actually pasted"
  - "a raster/video short-circuit matches against the whole URL string, so one query parameter (e.g. '?share=card.png') answers for the entire page"
  - "a social-host trust exemption is host-blind while only one host in the group actually has a reader, so a login wall from an unsupported host gets fetched as generic HTML and cited as the operator's source"
  - "a content-class safety rule enforced on the pipeline path (derivePipelineContentClass) is silently absent on the parallel agent-media path (deriveMediaContentClass), so 'paste a post, then make a video' publishes as verified fact"
root_cause: "logic_error"
resolution_type: "code_fix"
related_components:
  - "testing_framework"
---

# A safety gate must be cleared by evidence about the exact thing being gated

## Context

ENG-176 gave the workspace agent a per-turn gate. An operator pastes a news URL into chat;
the gate blocks every drafting tool until that URL is accounted for. Only two outcomes clear
it — the URL was read and is citable, or it was established as a visual reference. A URL the
reader *could not* read does not clear the gate; it blocks the turn outright, because the
guarantee is that shipped content cites what the operator named, and a piece minus that
source would cite material nobody read. It exists because the measured failure was the model
quietly *not* reading the link: of 25 URL-bearing operator messages, every news-article
paste was the operator handing us a source, and the agent substituted an invented search
instead — invisibly, because the piece it produced looked fine.

The gate's stated guarantee is narrow and load-bearing. `runAgentLoop` owns one
`TurnUrlState` per turn and passes it by reference into every tool executor
(`src/lib/agent/agent-tools.ts:240-244`, threaded as `urls?: TurnUrlState` at `:643`); the loop writes the URLs detected in the
operator's own message, executors mark them from their own **server-side** results, and —
in the file's own words — "nothing the model puts in a tool argument can mark a URL
resolved."

That non-steerable property was not invented for this feature. The plan chose to "reuse the
same per-turn server-side state mechanism that already makes the research outcome
non-steerable by tool arguments" — the gate inherits a primitive that already existed
(session history). Two other decisions from the same planning session shaped what follows:
a bolt-on `read_url` tool was **rejected**, because adding a reading capability leaves the
silent-substitution path intact — the fix had to change the tool the agent already reaches
for by default; and operator intent was declared not the agent's to judge — "only what you
wrote decides, and unclear means it asks" (session history).

Across two PRs (#460, #461, both merged 2026-07-26), review found the same failure **four
times**: the gate was cleared, but the evidence that cleared it was about *something other
than the thing being gated*. Not one bug with three relatives — one shape, four addresses.

## Guidance

Before you accept that a gate is sound, write down three lines and compare them:

1. **The resource the gate protects.** Not "the URL" — *which* URL, by identity. The exact
   string the operator pasted; the exact body that will ship; the exact row the publish
   query will read.
2. **The evidence that clears it.** The literal thing observed: these magic bytes, this
   HTTP 200, this regex match, this recomputation from persisted rows.
3. **Whether (2) is a fact about (1).**

If line 3 needs a sentence of explanation, the gate is already broken. Every ENG-176
instance failed exactly at line 3, and each one reads as obviously wrong once the two lines
are written next to each other:

| The gate protects | The evidence that cleared it | Same resource? |
|---|---|---|
| the pasted article page | cue words found **inside the pasted URL's own text** | no — the link classified itself |
| the pasted post page | magic bytes from an **Apify-resolved image URL** | no — a different fetch of a different target |
| the page at the URL | a `.png` found **anywhere in the URL string**, query included | no — a share-card parameter is not the page |
| a readable source body | the URL is on a **social host we trust the operator to paste** | no — trust is not a reader |

Three corollaries that each cost a review round:

- **A machine string the operator copied is not language the operator wrote.** Cue matching
  must run on prose with URLs stripped out, and match whole words. Both halves were needed:
  URLs in the haystack, plus `includes()`, meant a slug or a tracking parameter could speak
  for the operator.
- **Trust and capability are different axes.** Being allowed to read a host buys nothing if
  you have no reader for it. Widen an exemption by adding an adapter, never by adding a
  host to a list.
- **A downstream guard is not a substitute unless you check what it actually fires on.**
  "The `empty_body` check will catch it" was wrong here for a precise reason: `empty_body`
  fires only for a body with *no* text at all, and a login wall carries nav and prompt copy.
  The same guard failed the same way again on 2026-09-07 — a silent video whose transcript is
  the non-empty string `(no spoken words)` (ENG-568 / PR #828); see
  [an empty-string guard never fires when the prompt tells the model to say it in words](../logic-errors/an-empty-string-guard-never-fires-when-the-prompt-tells-the-model-to-say-it-in-words.md).

**A temporal corollary: line 1 has a tense.** "The exact body that will ship" is a claim about a
*future* string, but lines 2–3 only test identity at the instant of the check. A gate can name the
right resource, observe genuine evidence about it, pass all three lines — and still fail, if
something transforms the value between the check and the wire: a truncation inside the poster, a
thread split that sends only the first fragment with the media, a fallback that substitutes a stored
value for an empty one. That variant is documented separately in
[a publish gate must judge the byte-identical string that ships](a-publish-gate-must-judge-the-string-that-actually-ships.md)
(ENG-185 / PR #468, three instances in one PR). When line 3 passes, ask line 4: **is it still that
string when it leaves?**

Then prove the guard is real: **revert it and watch the tests go red.** Not optional in
this codebase — it has repeatedly shipped guards whose tests passed either way.

## Why This Matters

Every one of these fails **open**, and open on the exact path the feature was built to
close. A gate that clears on the wrong evidence does not look broken. It looks like a gate
that ran and passed. The run has a green tool call, the piece has a plausible body, and the
one structural protection against "the operator's link was never read" silently stopped
covering the turn — which is the ENG-176 defect re-entering *through the guard built to
stop it*.

The second reason is that the wrong-resource shape is invisible to the kind of test that
usually accompanies a gate. Tests assert *the gate blocked* and *the gate cleared*. Both
still pass when the clearing evidence is about the wrong thing, because the state machine
is behaving correctly on inputs that are themselves wrong. Only naming the resource and the
proof separately makes the mismatch visible.

Third: this class arrives through *ordinary* inputs, not adversarial ones. Instagram,
Facebook and X all append `utm_source=` to their share links. News sites emit
`?share=card.png`. Slugs contain `/article/` and `/how-to-recreate-…`. None of the four
instances needed a hostile actor.

## When to Apply

Apply the three-line test whenever:

- A guard clears on the **result of a fetch** and the fetched URL can differ from the URL
  being judged (redirects, resolvers, CDN indirection, oEmbed/Apify-style adapters). The
  moment a `fetchUrl` variable diverges from a `url` variable, every downstream "we proved
  it" claim needs re-reading.
- A classifier reads **operator text that can contain machine strings** — URLs, IDs, pasted
  JSON, quoted logs.
- A URL-shape test runs against the **whole URL** rather than a parsed component.
- An **exemption** is granted by trust class, provenance, or role. Ask what the exemption
  buys and whether you can deliver it for every member of the exempted set.
- A rule must hold across **two derivation paths** (see the sibling below) — adding it to
  one is the same failure wearing different clothes.
- You are tempted to write "the downstream check will catch it." Go read what the
  downstream check actually fires on.

**The shape is catchable before code exists.** The earliest instance in this work was found
in document review, not code review: the social-host exemption was first specified as a
*per-call* flag, which would have exempted an entire `verifySources` batch — the operator's
pinned URL *plus* the searched corroboration candidates in the same call. Same shape
(evidence about one candidate clearing the gate for others), caught at the plan stage and
redesigned to be per-candidate before anything was implemented (session history, KTD13).

## Examples

All citations are from `origin/main`.

### 1. The link classified itself

`classifyPastedUrl` lowercased the whole operator message and substring-matched intent
cues, so words inside the URL voted on the operator's intent. Original shape:

```ts
export function classifyPastedUrl(url: string, message: string): UrlResolutionState {
  if (NON_TEXT_PATH.test(url) || isVideoHost(url)) return 'reference_routed'
  const lower = message.toLowerCase()      // ← the URL is in the haystack
  ...
}
function hasCue(haystack: string, cues: readonly string[]): boolean {
  return cues.some((c) => haystack.includes(c))   // ← "resource" contains "source"
}
```

A slug like `/2026/07/how-to-recreate-…` fires the `recreate` reference cue, the URL is
marked `reference_routed`, the gate clears, and the operator's source is never read.

This one was found **twice, independently, by different methods** — which is the strongest
evidence that the shape is real rather than a reviewer's theory. A live smoke test hit it in
the wild first:
`Recreate this style for me https://www.instagram.com/p/…?utm_source=ig_web_copy_link`
matched `recreate` (reference) **and** `source` — inside `utm_source=`. Two conflicting
cues means "I can't tell," so the gate blocked a perfectly clear instruction and asked the
operator a question they had already answered (session history). A later review of the same
logic in PR #460 derived the other half — the slug case — from first principles.

Fixed with `operatorProse()` (`src/lib/agent/agent-tools.ts:343-345`), which strips every
URL before matching, and a Unicode-aware whole-word `hasCue` (`:354-359`), consumed at
`:399-400`:

```ts
function operatorProse(message: string): string {
  return message.replace(/\bhttps?:\/\/[^\s<>"'`\])}]+/gi, ' ').toLowerCase()
}
```

Note the positive control that came with it — `__tests__/lib/agent/turn-url-gate.test.ts:137`,
"the ambiguity path is still REACHABLE — the fix must not silently delete R26". Stripping
URLs could have made the `asked` state unreachable, quietly deleting a requirement while
every test stayed green. The measured defect and the whole-word rule are pinned at
`:121` and `:145`.

### 2. Bytes from a different URL

ENG-176 B taught `read_image_url` to resolve a social post page to its underlying image via
Apify, which makes `fetchUrl` diverge from the pasted `url`
(`src/lib/agent/agent-tools.ts:3524-3533`). The magic-byte gate in `rehostExternalImage`
still proved raster bytes — but for the *resolved image*, while the code marked the *pasted
page* `reference_routed`. A post the operator meant as a source would leave the gate with
nothing read and nothing cited.

Apify appears here only as the reason `fetchUrl` can differ from `url` — this doc makes no claim
about the integration itself. For that (the two actor ids, their non-interchangeable input fields,
and the run that is billed while crawling nothing) see
[a sibling actor's input field is accepted, billed, and returns nothing](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md).

```ts
// src/lib/agent/agent-tools.ts:3703
if (!resolvedFrom) markTurnUrl(context?.urls, url, 'reference_routed')
```

Mark only when the proof is about the URL itself. A resolved post stays unresolved and the
gate keeps blocking until the source reader or the operator settles it.

### 3. A query parameter answered for the page

`NON_TEXT_PATH` was tested against the whole URL string, so `…/an-article?share=card.png`
was treated as image bytes, took the `reference_routed` short-circuit, and left the gate
with no read at all. Query strings carry filenames constantly — share cards, tracking, CDN
hints — so this is an ordinary URL, not a contrived one. Fixed by matching the parsed
`pathname` (`src/lib/agent/agent-tools.ts:262-267`, used at `:395`):

```ts
function hasNonTextPath(url: string): boolean {
  try {
    return NON_TEXT_PATH.test(new URL(url).pathname)
  } catch {
    return false   // an unparseable URL is not a file claim
  }
}
```

Test at `__tests__/lib/agent/turn-url-gate.test.ts:478-479`.

### 4. An exemption that bought nothing

ENG-176 U9 split the social-host denylist by trust class: an operator-pasted URL is exempt
from the rejection, a searched candidate is not. Implemented as
`exemptSocialHost: trust === 'operator'`, it exempted **every** social host while only X had
a reader.

The gap was structural rather than accidental, which is what makes it instructive. Reading
non-X social posts was explicitly scoped out during planning as "closed to us without a paid
vendor," and Instagram was routed through an entirely separate path (an Apify image fetch
feeding `read_image_url`, not the text reader) — so the exemption list and the reader
coverage were never the same list (session history). Nothing recorded that they had to be.

The consequence: a pasted Instagram/Facebook/TikTok URL went down the generic HTML path —
which this module's own comment calls reading a JavaScript shell that "succeeds with chrome,
which is worse than refusing" — and the login wall was extracted, passed as a survivor, and
cited. That is a regression from the honest `social_host` refusal those hosts gave *before*
ENG-176, and it re-opens ENG-135's page-chrome-as-evidence class.

The exemption is now adapter-gated. The X branch (`src/lib/ai/read-operator-url.ts:410`)
returns before the generic fetch, so by construction the only URLs reaching the generic path
are hosts we have no reader for:

```ts
// src/lib/ai/read-operator-url.ts:461
exemptSocialHost: false,
```

Relying on the downstream `empty_body` guard (`src/lib/ai/verify-sources.ts:595`) was
explicitly considered and rejected: it fires only when extraction yields *no* text, and a
login wall has nav and prompt copy. Tests at
`src/lib/ai/__tests__/read-operator-url.test.ts:133` (a no-adapter social host is refused,
not fetched as HTML) and `:559` (removing the trust marker restores the rejection — the
marker is load-bearing, not decorative).

### Sibling shape: one rule, two derivation paths

Worth a line because it is the same mistake in a different dimension. U8's rule — a cited
set of only social posts is `factual_unverified`, never publishable as verified fact —
landed in `derivePipelineContentClass`
(`src/lib/content/content-class.ts:57-83`, the `hasNonSocialSource === false` arm at `:79`),
which recomputes from the persisted sources. The agent media path doesn't read sources; it
reads the per-turn research outcome, and `executeResearchTopic` recorded `'factual'`
unconditionally. So "paste a post, then make a video about it" wrote `content_class:
'factual'` and cleared the publish gate — on the one surface where nobody re-reads the
sources. Six reviewers converged on it. Fixed by recording the outcome from the same signal
(`src/lib/agent/agent-tools.ts:1277-1280`):

```ts
if (context?.research) {
  const socialOnly = result.article.unverified_reason === 'social_only'
  if (!socialOnly) context.research.outcome = 'factual'
  else if (context.research.outcome !== 'factual') context.research.outcome = 'unverified'
}
```

`deriveMediaContentClass` (`src/lib/content/content-class.ts:150-158`) already maps
`'unverified'` → `factual_unverified`, so the fix belongs at the recording site, not in a
second copy of the rule.

### The method: mutation-test every guard

Each fix was verified by reverting the guard and confirming tests went red — recorded in
the commit messages, not just claimed. PR #460's hardening commit: "whole-URL matching turns
2 tests red, allowing `asked` → `read` turns 1 red; the rest stay green." PR #461's:
"reverting the social-only branch turns 2 tests red, the adapter-gating 1, the mirrored-
predicate fix 1."

That discipline paid for itself twice in this work by catching tests that were **green for
the wrong reason**:

- A "classification is per URL" test was passing on its second URL's `.png` short-circuit
  rather than on per-URL attribution.
- A "a reference cue cannot be faked by a URL path" test called `classifyPastedUrl` with a
  message that did not contain the URL — a shape `createTurnUrlState` never produces, and
  one that becomes trivially true once URLs are stripped from the haystack.
- A third was caught not by the test run but by `tsc`: one of the new tests had swapped
  argument order, so it passed while asserting nothing. It was fixed and given a positive
  control.

A test that names a property but is green on a different mechanism is the same failure this
whole document is about, one level up: the *test* was cleared by evidence about something
other than the property it named.

## Related

- [A fixture that constructs a state never names the path that produces it](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md)
  — the **provenance variant**, and the one that is not about a gate at all. The three-line test
  above is about a check; this is about a *claim made beside* a passing check: the state's own name
  was used as evidence for which production path produces it. Same family (evidence about something
  other than the thing in question), no gate involved.
- [A publish gate must judge the byte-identical string that ships](a-publish-gate-must-judge-the-string-that-actually-ships.md)
  — the **temporal twin**, and the closer of the two siblings. This doc: evidence about the wrong
  *thing*. That one: correct evidence about the right thing, at the wrong *time* — the value is
  transformed after the gate clears it. Read as a pair; that doc carries the review checklist for a
  publish surface.
- [A proxy predicate becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)
  — the **predicate twin**. Lines 1-3 all pass: same resource, real evidence, and it is a fact about
  that resource. What expired is the equivalence between the property observed (`IS NULL` / `=== ''`
  — "was this ever written") and the property needed ("is this still what the producer emits"), the
  moment the producer gained fields. After line 4, ask line 5: **would this predicate still answer
  the same question if the thing it reads grew a field?**
- [A surface that accepts a source but only takes a query discards the source](a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md)
  — the sibling from the same ENG-176 PRs, one layer upstream. That doc is about the source
  never reaching a tool at all; this one is about checks that *do* receive something and
  verify a different thing than they claim to.
- [The writer and the verifier must read one corpus](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
  — the nearest prior art in root-cause spirit (ENG-170). There the writer and the gate read
  two different *fetches of the same URL*; here the gate reads a different resource
  entirely, or reads itself. Same family, different mechanism.
- [A server-managed column guard must cover every write verb](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md)
  — cross-domain precedent for the sibling shape above: a rule enforced on one path and not
  its twin, found twice in Postgres triggers.
- [Bare substring dedupe drops verified sources](../security-issues/bare-substring-dedupe-drops-verified-sources.md)
  — another plausible-looking check satisfied by weaker evidence than it claimed.
- [An empty-string guard never fires when the prompt tells the model to say it in words](../logic-errors/an-empty-string-guard-never-fires-when-the-prompt-tells-the-model-to-say-it-in-words.md)
  — the **fifth address**, two months later and outside these two PRs (ENG-568 / PR #828, merged
  2026-09-07). Not a `TurnUrlState` clearing, so it is not a fifth row in the table above: what
  cleared was the *survivor* shape, on a title from `videoHeadline()` while the excerpt was the
  model's own sentence reporting an absence. It is the third corollary's second address —
  `empty_body` again failing to fire because the body was not empty. Its adapter comment
  (`src/lib/ai/read-operator-url.ts:177-184`) quotes corollary 2 of this doc back at the code.
- Issue #365 (closed) is a database-level instance of the same shape: an RLS policy whose
  consistency check compared a value to itself (`sc.episode_id = sc.episode_id`) and
  therefore always passed. No writeup exists for it; noted here as prior art.
