---
title: "A publish gate must judge the byte-identical string that ships — a post-guard transformation is its own bypass class"
date: "2026-07-27"
category: "conventions"
module: "src/lib/compliance/publish-guard.ts, src/lib/compliance/graphic-caption.ts, src/app/api/x/post/route.ts, src/app/api/linkedin/post-text|post-image|post-multi-image/route.ts, src/lib/social/x-tweet-segments.ts, src/lib/social/linkedin-commentary-limit.ts"
problem_type: "convention"
component: "service_object"
severity: "critical"
applies_when:
  - "adding or moving a compliance chokepoint call (assertPublishAllowed) into a route that transforms the text it posts after the call returns"
  - "introducing or changing any payload transformation — truncation, thread splitting, template wrapping, normalization, appending sources or hashtags — anywhere between the gate and the provider API call"
  - "writing a fallback that picks between a caller-supplied string and a stored one, where 'not supplied' and 'supplied empty' are different publish outcomes"
  - "reviewing a surface where only PART of the guarded text ships alongside the media, attachment, or asset the required text is about"
  - "adding a publish surface for a platform with its own length ceiling or segmentation rules (X threads, LinkedIn 3000-char commentary)"
tags:
  - "compliance"
  - "publish-gate"
  - "fail-closed"
  - "disclaimer"
  - "social-posting"
  - "post-guard-transformation"
  - "toctou"
  - "eng-185"
symptoms:
  - "an operator clearing the composer caption box makes the guard validate the STORED disclaimer-bearing caption and clear the publish, while the route posts an empty caption — a regulated image ships with no disclaimer and the audit row records a clean clearance"
  - "truncateCommentaryForLinkedIn runs INSIDE the poster after assertPublishAllowed judged the untruncated string; the disclaimer is appended last, so the tail cut removes exactly the text the gate confirmed"
  - "a caption is split into an X thread and body.media rides only the first segment, so the picture ships in a tweet carrying the editorial claim with the disclaimer demoted to a reply"
  - "every guarded string is correct at the instant it is judged, so no test of the guard in isolation fails — only an assertion on the bytes handed to the provider catches it"
  - "narrowing the guard input to the media-bearing segment fixes disclaimer placement but silently shrinks the prohibited-phrase pre-screen to one segment — a second fail-open introduced by the fix for the first"
root_cause: "logic_error"
resolution_type: "code_fix"
---

# A publish gate must judge the byte-identical string that ships

All line references are at merge commit `824e563c` (PR #468, ENG-185) unless stated otherwise.

## Context

ENG-185 added a binding control to the compliance chokepoint: a regulated **graphic** may not publish
unless the caption it is about to post carries every disclaimer its ruleset requires. The check lives
in `assertPublishAllowed` (`src/lib/compliance/publish-guard.ts`) and is deliberately suspicious of
stored state — most chokepoint callers take the caption from the request body, so the operator can
retype or delete anything the gate injected at submit, and the approved-artifact hash binds
`infographic_image`, not the string in this request.

> **Counting note.** The code comments here say "five of the six publish surfaces", and that phrasing
> is off by one in a way worth knowing before you rely on it. **Corrected 2026-08-21: WordPress now calls it, making eight.** ENG-172 wired the sixth surface at
> `src/app/api/social/wordpress/publish/route.ts:278`, below the claim check on purpose so a refusal
> cannot strand a regulated piece in `publishing`. The stale "five of the six" survives at
> `src/lib/compliance/graphic-caption.ts:110`; a reader who finds it there is reading a comment that
> predates ENG-172. As originally written: there are **seven** non-test callers of
> `assertPublishAllowed`: five pass a request-body caption (`social/post`, the three LinkedIn routes,
> `x/post`) and two pass none (the content-feed dry run and the agent's `publish_content`). The
> *"six"* is a different set — the six surfaces that must call `blockedByApprovalGate`, per
> [`publish-surfaces-must-all-enforce-the-approval-gate.md`](publish-surfaces-must-all-enforce-the-approval-gate.md).
> WordPress is in that six and deliberately does **not** call the chokepoint at all. The same
> off-by-one is baked into `publish-guard.ts` and `graphic-caption.ts`, so a future reader who finds
> it there is not being misled by this doc alone.

That framing — "check the caption that is ABOUT TO SHIP" — is correct, and it was written into the
code from the first commit. The PR still shipped three separate holes. Every one had the same shape:
**the guard read one string, and the platform received a different one**, because something
transformed the value *after* the gate cleared it.

1. `/api/linkedin/post-{text,image,multi-image}` truncated the caption inside the poster, at
   `LINKEDIN_COMMENTARY_MAX_LENGTH` (`src/lib/social/linkedin-commentary-limit.ts`, value `3000`).
   `truncateCommentaryForLinkedIn` is a pure **tail** cut — and the tail is exactly where
   `composeDisclosedCaption` appends the disclaimer. A caption over 3,000 characters cleared the
   guard and then shipped with the disclaimer removed. (was P1)

2. `/api/x/post` splits the caption into a thread. `splitIntoTweetSegments`
   (`src/lib/social/x-tweet-segments.ts`) breaks on `/\n{2,}/` **before any length test**, and the
   poster attaches `body.media` only to the first segment. A disclaimer in segment 2 is a *reply to*
   the picture, not a caption *on* it — while the guard, handed the concatenation, saw the disclaimer
   and cleared it. (was P1)

3. The gate's own fallback discriminated on **truthiness**:
   `const shipped = captionText && captionText.trim() ? captionText : art.graphicCaption;`
   An empty caption therefore silently substituted the *stored* caption and cleared the publish,
   while the operator's actual post carried no disclaimer at all. (was P0)

The third is the same class as the first two, with the substitution happening *inside* the guard
rather than downstream of it: the gate judged a string that was never going to be sent.

### Why the build missed it, in its own words

The session that authored the PR was not careless — it was looking at the wrong seam. Its entire
four-minute recon probed `loadPieceArtifact`, `persistScanContent`, the `INFOGRAPHIC_FORMAT`
sentinel, `gate.ts`, `publish-guard.ts` and `post-capabilities.ts`, and **every probe asked the same
question: where is the caption stored, and where is it scanned.** The storage/scan seam. Nothing
asked what happens to the caption *between the gate and the platform*. The transformation seam was
never a search target. (session history)

Three consequences worth recording, because they are what makes this class survive a careful build:

- **The fallback was never reasoned about — only stated.** The build's own commit describes the
  publish point as "refuses the caption ACTUALLY being posted … falls back to the stored caption for
  the two surfaces that pass none." The first half is a deliberate, correct insight. The second half
  carries no justification anywhere in the session: no sentence argues that those two surfaces post a
  string equal to the stored one. It reads as a completeness patch to make the function total across
  six surfaces, written in the same sentence as the fail-closed rule and inheriting its air of
  safety. (session history)
- **The transformations were never surfaced at all** — not considered and dismissed. There is no
  mention of character limits, truncation, or threading anywhere in the build. The session *did* read
  `src/lib/social/post-capabilities.ts`, which is where a reasonable person would expect per-platform
  caps to live; it contains no limits and no threading, so the one file that could have raised the
  question did not answer it. (session history)
- **The guards were mutation-tested, four mutations, all red** — and that is precisely the limit of
  the technique here. Mutation testing proves a guard *fires*; it says nothing about whether the
  string it fires on is the string that ships. (session history)

This is a **distinct** bug class from the already-documented "guard cleared by evidence about the
wrong thing" family. There, the gate is keyed off the wrong resource or a steerable label. Here the
gate is keyed off the right thing and the right identity — it is keyed off the right *value at the
wrong moment*. The only prior doc in this corpus with that temporal shape is
[`ssrf-validate-then-fetch-dns-redirect-toctou.md`](../security-issues/ssrf-validate-then-fetch-dns-redirect-toctou.md),
at the network layer: validate-then-fetch, where DNS and redirects move the value after the check.
This is the same TOCTOU shape in the publish path.

## Guidance

**The rule.** For any gate over a value that is later transmitted, the value the gate judges and the
value the platform receives must be **byte-identical**. Therefore:

> Every transformation of that value — truncate, split, template, append, substitute, re-encode —
> belongs **before** the gate. If it genuinely cannot move before the gate, it must be passed to the
> gate as an **explicit additional input**, never left to happen silently downstream.

The codebase now states this in place, identically, at all three LinkedIn routes (excerpt — the
comment continues with the idempotence point made below):

```ts
// Truncate HERE, before the chokepoint — not inside the poster. LinkedIn's 3000-char cut takes
// the TAIL, which is exactly where ENG-185 appends a graphic's mandated disclaimer, so a guard
// that judged the untruncated string would clear a post whose disclaimer LinkedIn then removed.
// The guard must see the byte-identical string that ships; `truncateCommentaryForLinkedIn` is
// idempotent, so the poster's own call is now a no-op.
const captionToPublish = truncateCommentaryForLinkedIn(sourced.caption)
```

Idempotence is what makes "move it" safe: the poster still calls the same helper, so no future caller
can bypass the limit, and calling it twice changes nothing.

**The corollary, for fallbacks.** A fallback inside a gate must discriminate on argument
**presence**, never on truthiness. `''` is not "this surface passed no caption"; it is "this surface
will post an empty caption", and an empty post carries no disclaimer:

```ts
const shippedFull = captionText === undefined || captionText === null ? art.graphicCaption : captionText;
const shipped = mediaCaptionText === undefined || mediaCaptionText === null ? shippedFull : mediaCaptionText;
```

"Fall back to what we stored" is a fix for *absence*, never for *emptiness*.

**The second-order trap: "narrow the input" is usually wrong.** The obvious X fix — hand the guard
segment 1 instead of the whole thread — would have been a regression, because `assertPublishAllowed`
runs two different checks over that same argument:

- the prohibited-phrase pre-screen, which must still see the **whole thread**, or a banned phrase in
  segment 2 stops being caught;
- the disclaimer check, which must see **only what accompanies the image**.

So the fix needed **two inputs, not a replacement**. `mediaCaptionText` defaults to `captionText`, so
every non-splitting surface is byte-for-byte unchanged, and the X call site passes them deliberately
different:

```ts
sourcedTweet,          // whole thread — the prohibited-phrase pre-screen must still see all of it
shippedFirstSegment,   // …but the disclaimer has to be on the tweet the picture rides
```

The general form: when a surface fragments a value, ask *which check cares about which fragment*
before narrowing anything. A single argument serving two predicates cannot be narrowed for one
without silently narrowing the other. **"Judge the exact shipped string" is not "narrow every check
to the shipped fragment."**

**When the guard is right and still refuses everything, fix the transformation — not the guard.** The
composer used to join caption and disclaimer with `\n\n`, which made *every* gate-authored caption hit
the paragraph break and land the disclaimer in tweet 2. The correct new guard then refused 100% of
regulated graphic X posts, naming a disclaimer the operator could plainly see in the composer. The
remedy was to change the transformation — `composeDisclosedCaption` now joins with a single `\n` —
not to loosen the guard. (This is the same move
[`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
argues for: the natural response is to weaken the gate, and that is the one change that would have
been actively harmful.)

Two things not to conclude from that fix:

- **The narrowing is not dead defence.** The split still fires whenever the body itself contains a
  blank line — `resolveGraphicCaption`'s *fallback* composition joins hook + body with `\n\n` (the
  model-supplied caption, when present, bypasses that path) — and whenever the caption exceeds 280
  characters. Both put the disclaimer in tweet 2. The header comment on
  `x-tweet-segments.ts` says so explicitly, because "the composer no longer emits `\n\n`" is the exact
  reasoning that would delete the guard.
- **The refusal message must name the real constraint.** When the disclaimer *is* in the caption but
  not in the media-bearing part, the guard raises a different message than the plain "does not carry
  the required disclaimer" — because the latter is false on its face to an operator looking at the
  disclaimer in the composer.

**An absent value is a refusal, not an exemption.** The graphic block fails closed in both
directions: no resolvable ruleset → `caption_unscannable`; no caption at all →
`caption_missing_disclaimer`. Both map to 409.

## Why This Matters

The failure is **invisible from every angle an operator or an audit can see.** The gate ran, the gate
passed, the audit trail records a clean clearance, and the post on the client's live regulated account
is missing its mandated disclaimer. Nothing in the system disagrees with anything else — the two
strings simply were never the same string, and only the platform ever saw the second one.

Three properties make this worse than it looks:

- **It is reachable on the ordinary path, not by a crafted request.** For the truthiness P0:
  `extractCaption` in `/api/social/post` has no `infographic_image` branch — deliberately — so a
  graphic yields `''`; and `UnifiedPostModal` only sets the field when the box is non-empty
  (`if (caption) { payload.text = caption }`), so clearing the composer omits `text` entirely. An
  operator who deleted the caption shipped an undisclaimed image through a gate that said yes.
- **The transformation is usually somewhere reasonable.** Nobody put a tail-cut next to a compliance
  check on purpose. LinkedIn's 3,000-char limit is a real API constraint enforced at the poster,
  which is the obvious place for it; X's threading is a feature of the posting loop. The distance
  between the gate and the transformation is what hides the bug.
- **It survives review that reads the gate.** The gate's own comments were *correct* about intent from
  commit one. Reading `publish-guard.ts` in isolation proves nothing; the defect lives in the gap
  between two files.

There is also no empirical backstop. Prod has **zero regulated workspaces and zero compliance
pieces**, so no amount of clicking can exercise any of this — the build session queried the live DB
and said so plainly, declining to write a smoke checklist that "can prove nothing broke; it cannot
prove the fix works." (session history) For this surface, review and mutation-tested assertions are
the only evidence that exists.

## When to Apply

On any change that touches a publish surface, a poster, or a gate over transmitted text — and
specifically when:

- adding a **new publish surface** — six must call `blockedByApprovalGate`; five of those also call
  `assertPublishAllowed` (WordPress does not), plus the content-feed dry run and the agent's
  `publish_content`, for seven chokepoint callers in all;
- adding or moving a **platform limit** (character ceilings, media caps, encoding, markdown → HTML);
- adding **thread/segment/carousel** behaviour — anything that turns one authored value into N
  transmitted values;
- adding a **fallback** inside a gate, or changing what a gate does when an argument is absent;
- changing the **separator or assembly** of a composed string that a downstream splitter parses.

### Review checklist for a new (or newly-touched) publish surface

Run this as a source read, not as a mental model:

1. **Trace the value from the gate call to the wire call.** Follow the variable from
   `assertPublishAllowed(..., X)` to the `fetch()` body. Name every function it passes through.
2. **List every transformation on that path.** `trim`, `slice`, `truncate`, `split`, template
   interpolation, appending sources/hashtags/UTMs, HTML/markdown conversion, unicode normalization.
   Each is a candidate defect until it is either moved before the gate or passed in.
3. **For each, decide: move it, or pass it.** Moving is preferred and is usually free when the
   transform is idempotent. Passing it in is for the fragmenting case, where there is no single
   shipped string.
4. **If the value fragments, ask which check cares about which fragment.** Do not narrow a shared
   argument. Add a second parameter that defaults to the first, so untouched surfaces stay identical.
5. **Check every fallback for truthiness.** `x && x.trim() ? x : stored` is the bug. Use
   `x === undefined || x === null`, then ask what the *empty* case means on the wire.
6. **Ask what an absent value means.** Absent must be a refusal unless you can name why the stored
   value is genuinely what ships.
7. **Prove the ordering behaviourally, not by reading the diff.** The test must fail if someone
   reorders the two calls or drops the extra argument.

### The tests that pin this (use them as templates)

- `__tests__/lib/compliance/linkedin-caption-truncation-order.test.ts` — asserts the string the guard
  sees is byte-identical to the string the poster sends, per route. An ordering property, not a
  snapshot.
- `__tests__/lib/compliance/x-media-caption-guard-arg.test.ts` — asserts the route passes **two
  different** values as args 4 and 5. Its own header states the stakes: *"without this file the entire
  X fix is revertible with a green suite: deleting the 5th argument restores the fail-open, and
  nothing observes it."*
- `__tests__/lib/compliance/x-thread-disclaimer-segment.test.ts` — pins what `splitIntoTweetSegments`
  does, separate from whether the route uses it.
- `__tests__/lib/compliance/gate-graphic-caption-disclaimer.test.ts` — the gate's own behaviour,
  including presence-vs-truthiness.

Note the deliberate split between "the helper behaves this way" and "the route uses the helper."
Either alone is revertible with a green suite.

## Examples

**Counter-example — where a stored-value fallback is legitimate.** `extractCaption` in
`/api/social/post` deliberately has **no** `infographic_image.caption` branch: because
`UnifiedPostModal` omits `text` when the operator clears the box, an absent key means "post the image
alone", a real and common choice on the non-regulated path. Substituting the stored caption there
would publish AI-authored copy to a live account against an explicit edit, and would hand X (280 chars)
a caption clamped only to the 2,200-char graphic ceiling. The regulated case needs no fallback either,
because the chokepoint refuses an empty caption outright.

**A fourth instance, at the persistence layer.** The graphics-queue cron rebuilt `infographic_image`
from a pre-render snapshot and silently reverted a disclaimer injected *during* the render. That is a
post-*write* revert rather than a post-*guard* transformation, but it is the same property one layer
down: the value that was validated is not the value that persists. Same remedy — re-read immediately
before the write rather than carrying a stale snapshot across a multi-minute operation.

## Related

- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the **pre-guard sibling**. That doc: evidence about the wrong *thing*. This doc: correct evidence
  about the right thing, at the wrong *time*. Read as a pair; its three-line test already says "the
  exact body that will ship", and this is the "…and is it still that string when it leaves?" half.
- [`publish-surfaces-must-all-enforce-the-approval-gate.md`](publish-surfaces-must-all-enforce-the-approval-gate.md)
  — answers *which* surfaces must call the gate (six). This one answers *where in the surface* the
  call must sit relative to payload transformations.
- [`compliance-gate-ungated-social-caption-bypass.md`](../security-issues/compliance-gate-ungated-social-caption-bypass.md)
  — the predecessor round on these exact files; it created the caption parameter this learning is
  about. Note its `String(text ?? '')` snippets are the very expressions the P0 rides.
- [`fail-closed-compliance-guards-two-bypass-classes.md`](../security-issues/fail-closed-compliance-guards-two-bypass-classes.md)
  — its Rule 1 (guard keyed off a precedence-derived classification) **recurred** in this PR on the
  same `loadPieceArtifact` ladder and was fixed by adding `PieceArtifact.isGraphic`, mirroring that
  doc's own `hasVideo`. That instance belongs there, not here.
- [`ssrf-validate-then-fetch-dns-redirect-toctou.md`](../security-issues/ssrf-validate-then-fetch-dns-redirect-toctou.md)
  — the same temporal shape at the network layer, and the closest structural precedent.
- [`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
  — the generation-side mirror: producer and checker must consume the same *bytes*, not the same
  logical object.

## Known gaps at time of writing

- `/api/social/post` (PostForMe) is the posting registry's actual X destination for a graphic and does
  **not** narrow to the media segment. Whether that can drop a trailing disclaimer depends on the
  vendor's over-length behaviour, which was not determinable from this repo.
- `/api/x/post` refuses a graphic whose caption body contains a blank line or exceeds one tweet. This
  is fail-closed and the route currently has no live UI caller, but `resolveGraphicCaption` joins hook
  and body with `\n\n`, so wiring that caller up requires addressing it first.
