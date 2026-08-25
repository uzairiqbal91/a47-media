---
title: Bare-substring dedupe silently drops verified sources at publish
date: 2026-07-24
category: docs/solutions/security-issues
module: content/publish-sources
problem_type: security_issue
component: service_object
symptoms:
  - "Verified research citations silently dropped from published captions (X, 3 LinkedIn routes, IG/TikTok/FB/YT aggregator)"
  - "X structured-thread path published a thread with zero sources and no 422, defeating the source-verification guarantee"
  - "Bare-substring idempotency check satisfied by any caption merely containing the literal Sources: prefix (e.g. a model writing 'Sources: link in bio')"
  - "applyCaptionSources returned the caption unchanged and appended no verified-sources footnote"
  - "Fired in normal, non-adversarial use because the caption is client- and model-authored"
root_cause: logic_error
resolution_type: code_fix
severity: high
tags:
  - source-verification
  - idempotency
  - substring-check
  - social-publishing
  - citations
  - fail-closed
---

# Bare-substring dedupe silently drops verified sources at publish

## Problem

The research-source provenance guarantee that PR #434 (merged to `main`, 2026-07-24) was built to enforce — *"no platform-reaching surface publishes a research-derived piece without its verified sources"* — was silently defeated by its own idempotency check. The shared caption formatter, `applyCaptionSources` in `src/lib/content/publish-sources.ts`, appends a research-sources footnote/compact block to a piece's caption before publish and refuses (blocks) any research-derived piece that cannot carry its sources. To avoid double-appending on an idempotent re-publish, it tested whether the caption *already* carried a sources block. The original test was `hasSourcesBlock(baseCaption)` — a **bare substring match**: `text.includes('Sources:')` (in `src/lib/content/sources.ts`, where `SOURCES_MARKER = 'Sources:'`).

That caption is authored by the **client or the model**, not by our emitter. So any research-derived piece whose caption merely *contained* the literal string `Sources:` — a completely ordinary thing for a model or a client to write, e.g. `🔗 Sources: link in bio` — tripped the "already present" check. `applyCaptionSources` then returned the caption unchanged, and the **real, verified citations were silently dropped**. No error, no `422`, no log — the piece shipped uncited.

This is an idempotency/dedup guard keyed on a bare substring that **untrusted, caller-authored text can trivially contain or forge**. It is reachable on every platform-reaching surface that routes through the shared caption path: X (`src/app/api/x/post/route.ts`), the three LinkedIn routes (`src/app/api/linkedin/post-text/route.ts`, `src/app/api/linkedin/post-image/route.ts`, `src/app/api/linkedin/post-multi-image/route.ts`), and the social/post aggregator that fans out to IG / TikTok / Facebook / YouTube (`src/app/api/social/post/route.ts`).

## Symptoms

- A research-derived piece publishes to a live social account with **zero source citations** and **no `sources_required` 422 refusal** — the exact thing the provenance gate exists to prevent.
- It fires in **normal use**, not just adversarially: any model that writes the word "Sources:" anywhere in a caption (link-in-bio blurbs, "Sources: see thread", etc.) triggers the suppression. No attacker required.
- **Worst case — X structured-thread path.** On X the appended tail is the *only* carrier of sources onto a tweet thread. The structured-thread branch in `postToX` (`src/app/api/x/post/route.ts`) builds its segments straight from the stored thread output and ignores `tweetText` entirely; sources ride only via `sourcesTail`, which is `sourcedTweet.slice(baseTweet.length)`. If `applyCaptionSources` returned the caption unchanged because of a fabricated "Sources:" line, `sourcesTail` is `''`, and the whole research-derived thread publishes with **no sources at all** — the central guarantee fully defeated.
- The behavior is a **silent suppression**: the trusted content (real verified citations) is dropped, and the forged sentinel that caused it looks innocuous.

## What Didn't Work

The route-level reasoning that convinced reviewers the bypass was already covered — and the comment that encoded it — is the trap. The argument was: *"applyCaptionSources checks sources.length BEFORE its idempotency test, so a `hasSourcesBlock` short-circuit here would be safe."* That claim is only half true. Checking `sources.length` first closes the **empty-sources** case — a research-derived piece with *no* sources persisted still returns `blocked: true` → `422`. But for **non-empty (real) sources**, execution falls straight through to the idempotency test, and *that* is where the bare `hasSourcesBlock` short-circuit fired and suppressed the real footnote. The empty case was never the exposure; the populated case was.

The coverage test made it worse by agreeing with the wrong mental model. It only exercised the **empty-sources** variant of the block (asserting the `422`), so it went green while the live bypass — populated sources + a caption containing a bare "Sources:" — was never asserted. Green tests, live hole.

The one place that *had* independently closed this hole was the WordPress route **in the same PR**: it deduped on a structural marker (`'---\nSources:'`) rather than a bare substring. But that defense lived only in the WordPress route; the *shared* caption path used by X, LinkedIn, and social/post still called the bare `hasSourcesBlock`. The fix existed in the codebase — it just hadn't been centralized to the surface that actually needed it.

## Solution

Centralize the structural sentinel and dedupe on it everywhere, never on the bare substring.

`src/lib/content/sources.ts` now defines the structural marker and a matching predicate:

```ts
export const STRUCTURAL_SOURCES_MARKER = `---\n${SOURCES_MARKER}`   // '---\nSources:'

// Safe as an idempotency guard against attacker/model-authored text:
export function hasStructuredSourcesBlock(text: string | null | undefined): boolean {
  return !!text && text.includes(STRUCTURAL_SOURCES_MARKER)
}
```

This marker is what — and *only* what — our own emitter produces: `formatSourceFootnote` renders `\n\n---\n${SOURCES_MARKER}\n…`, and `appendFootnoteToTextContent` bakes the same block into the body. A caption a user or model authored with a fabricated bare "Sources:" line does **not** contain the `---\n` rule that precedes it, so it can no longer satisfy the dedupe.

`applyCaptionSources` now branches structurally (`src/lib/content/publish-sources.ts`):

```ts
// BEFORE (the bypass): bare-substring short-circuit on caller-authored text
//   if (hasSourcesBlock(baseCaption)) return { caption: baseCaption, blocked: false }

// AFTER — text branch: dedupe on OUR structural '---\nSources:' marker
if (hasStructuredSourcesBlock(baseCaption)) return { caption: baseCaption, blocked: false }
return { caption: baseCaption + formatSourceFootnote(sources), blocked: false }

// AFTER — non-text branch: dedupe on OUR EXACT emitted block
if (block && baseCaption.includes(block)) return { caption: baseCaption, blocked: false }
```

The text branch dedupes on the structural marker; the non-text branch dedupes on the **exact emitted block** (`baseCaption.includes(block)`, where `block` is this call's rendered `formatSourceCaption` output) — never a bare substring in either case.

`hasSourcesBlock` is **retained** (cheap "does this mention sources at all" callers still use it) but its docstring is now an explicit warning that it is UNSAFE as an idempotency guard against fabricated input, pointing callers at `hasStructuredSourcesBlock` instead.

The WordPress route now **imports the shared marker** rather than carrying its own copy: `import { … STRUCTURAL_SOURCES_MARKER } from '@/lib/content/sources'` (`src/app/api/social/wordpress/publish/route.ts`), gating its footnote append on `!wpContent.markdown.includes(STRUCTURAL_SOURCES_MARKER)`. One definition, one behavior, all surfaces.

Regression coverage in `src/lib/content/publish-sources.test.ts` now asserts the real bypass, not just the empty case. The decisive test, *"does NOT let a fabricated bare 'Sources:' line suppress the real verified footnote (bypass closed)"*, feeds a research-derived piece with real sources and a caption `'body\n\nSources: reuters.com'` (a bare marker, no structural one) and asserts the shipped caption still contains `---\nSources:` **and** both `https://reuters.com/a` and `https://bloomberg.com/b` — the real verified citations survive. The idempotent-when-genuinely-present case is asserted separately against an actual `---\nSources:` footnote. The behavioral gate for social/post is covered in `__tests__/lib/content/publish-surface-coverage.test.ts`.

## Why This Works

The dedupe now keys on a **distinctive marker that only our emitter produces** — the `---\n` rule line immediately above `Sources:` — instead of a token the untrusted content can contain. The genuine idempotent re-publish still short-circuits (our real footnote *does* contain `---\nSources:`), so we never double-append. But a fabricated bare "Sources:" line no longer matches, so the append proceeds and the real, verified citations ship. The two cases the old code conflated — *"our block is already here"* vs *"the caller happened to write the word Sources"* — are now distinguished by a sentinel the caller cannot accidentally or deliberately reproduce.

Crucially, the `sources.length === 0` check still runs first and independently (`422` for empty), and the structural dedupe only governs the *populated* path — so both failure modes are now closed: empty sources are refused, and populated sources are always emitted unless our own genuine block is already present. On X specifically, `sourcesTail` is now non-empty for any real research-derived thread, so the structured-thread branch appends real source segments instead of nothing.

## Prevention

**An idempotency/dedup guard that asks "have we already added our block?" against text an attacker or a model can author must key on a marker that ONLY your emitter produces** — a structural sentinel (a `---` rule line), a per-call nonce, or an exact-block match — **never a bare substring the untrusted content can trivially contain or forge.**

A bare-substring "already present" check against untrusted content is a **silent-suppression bypass**, and it is more dangerous than the usual "attacker injects extra content" bug because the failure is subtractive: the untrusted content forges your sentinel, your dedup concludes its job is done, and your *real, trusted* content is dropped **with no error**. Nothing looks wrong — the piece just quietly ships without the thing you were contractually required to attach.

This is the exact mirror image of the prompt-injection "forge the closing boundary" problem that the *same* PR solved for its grounded-judge: there, an attacker forges the tag that *closes* your trusted wrapper to break *out*; here, the model forges the marker that says your block is *already in*, to keep your block *out*. Both are defeated the same way — a boundary the untrusted side cannot reproduce. The grounded judge uses a per-call nonce **suffix** on its wrap tag plus a strip-list registration (`src/lib/ai/grounded-judge.ts`, `src/lib/ai/prompt-safety.ts`): belt (unguessable nonce) and braces (a compile-once strip regex). Same principle, different sentinel shape: pick something the untrusted author cannot forge.

**Test guidance (the generalizable check):** for any dedup/idempotency guard over untrusted or model-authored input, add a test where the input **CONTAINS the bare marker but NOT your structural one**, and assert your real block is **still emitted**. The old suite only tested the empty-input case and went green over a live hole; the case that actually exercises the bypass is "populated + forged bare marker." If that test isn't present, the guard is presumed vulnerable.

## Related Issues

- [`fail-closed-compliance-guards-two-bypass-classes.md`](./fail-closed-compliance-guards-two-bypass-classes.md) — the prior articulation of the same root rule: a guard that keys on a **proxy** for the dangerous condition (here, the forgeable bare `Sources:` substring) rather than the condition itself (our `---\nSources:` structural marker) can be steered or forged. This is the dedup/idempotency-against-untrusted-text instance of that family.
- [`ssrf-validate-then-fetch-dns-redirect-toctou.md`](./ssrf-validate-then-fetch-dns-redirect-toctou.md) — same "guard on the actual value, not a forgeable proxy" principle (validated hostname ≠ connected host there; a bare `Sources:` present ≠ our emitted block present here).
- [`compliance-gate-ungated-social-caption-bypass.md`](./compliance-gate-ungated-social-caption-bypass.md) — same social-caption publish chokepoint (X/LinkedIn/PostForMe) and untrusted-caption surface; different mechanism (prohibited-phrase / approved-artifact hash).
- [`social-media-posting-idor-cross-platform-hardening.md`](./social-media-posting-idor-cross-platform-hardening.md) — same X/LinkedIn/social-post publish routes; the shared lesson that publish-time input must be trusted server-side, not taken from the request body.
- Tracked as Linear **ENG-90** (source-verification, Phase 1); shipped in **PR #434** (merged to `main`, 2026-07-24). No GitHub issue — Linear is the tracker.
