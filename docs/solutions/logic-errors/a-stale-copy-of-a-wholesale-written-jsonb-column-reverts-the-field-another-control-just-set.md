---
title: "A wholesale-written JSONB column with two writers must give the contested field its own owner — absence-means-unchanged closes only half of it"
date: 2026-09-03
category: logic-errors
module: "src/app/api/w/[workspaceId]/brand-kit/route.ts, src/components/workspace/brand/VideoConfigSection.tsx, src/components/workspace/brand/BrandVoiceSection.tsx"
problem_type: logic_error
component: service_object
severity: high
symptoms:
  - "Saving only the aspect ratio in Video settings silently reverted the client's brand voice: the linked cloned voice was unlinked (cloned_voice_id set to null) and an old stock narrator took over"
  - "The mirror case wiped the voice entirely — a save from a panel copy holding no voice cleared a stock voice the picker had just set, leaving the brand voice 'not set'"
  - "No error, no 4xx, no log line: the write returned its normal 200 and the screen reported the aspect ratio saved"
  - "A passing round-trip test asserted the panel carries voiceSlug through resolve then serialize, and a source comment asserted that carry made the write safe — both were true, and neither could observe a stale copy"
  - "Reproducible only in one sequence: pick a voice, then save video settings on the same screen without reloading, because each section fetches its own copy in a mount-time effect"
root_cause: logic_error
resolution_type: code_fix
framework_version: "next 16.2.6, react 19.2.0"
related_components:
  - "src/lib/brand/video-config.ts - resolveVideoConfig / serializeVideoConfig, the canonicalization pair the carry-proving test exercised"
  - "src/lib/brand/brand-identity.ts - the one-brand-voice resolver whose defensive tiebreak this write keeps unreachable"
  - "testing_framework - route.test.ts and __tests__/api/brand-kit/workspace-brand-kit-route.test.ts pin the rule in both test trees"
tags:
  - jsonb-wholesale-write
  - stale-client-state
  - silent-data-loss
  - two-writers-one-column
  - field-ownership
  - brand-voice
  - code-review-catch
  - eng-481
---

# A wholesale-written JSONB column with two writers must give the contested field its own owner

## Problem

`brand_kits.video_config` is a JSONB column holding a workspace's video defaults: which voice
narrates, the visual style, aspect ratio, preferred model, quality tier. The workspace brand-kit
handler writes it **wholesale** — it canonicalizes whatever the caller sent through
`resolveVideoConfig` → `serializeVideoConfig` and puts the result into the UPDATE as one value
(`src/app/api/w/[workspaceId]/brand-kit/route.ts:359`). It does not merge field-by-field. Whatever
the client posts becomes the whole object.

Two React components write that one column, and they sit next to each other on the same screen
(`src/components/workspace/brand/BrandScreen.tsx:214-215`):

- **The brand voice picker** (`BrandVoiceSection.tsx`) — sets which voice reads the client's content.
- **The video-settings panel** (`VideoConfigSection.tsx`) — aspect ratio, visual style, model.

Each fetches its own copy of the kit in a mount effect and parks it in state. The panel's effect is
pinned to `[workspaceId]` (`VideoConfigSection.tsx:81`), so it never refetches for the life of the
screen, and its save re-serializes that same in-memory object (`VideoConfigSection.tsx:94`). The
picker reloads only itself; nothing tells the panel the row underneath it moved.

On top sits a product rule: **one brand voice**, with no precedence — choosing a stock voice
unlinks a linked clone, and linking a clone clears the stock voice.

Those three facts together mean a save that touches nothing but the aspect ratio can destroy the
client's voice:

1. The operator opens the screen. Both components mount and each snapshots the kit.
2. The operator picks a **cloned** voice. The server links the clone and clears the stock slug.
3. The operator changes the aspect ratio and saves. The panel posts its **stale** whole config.

Two shapes of damage, both silent data loss:

- **The panel's copy holds no voice** → the wholesale write persists a config with no slug, wiping
  a stock voice chosen in between.
- **The panel's copy holds an old slug** → the request *names* a stock voice, so the one-voice rule
  fires and sets `cloned_voice_id = null`. The clone just chosen is unlinked.

The operator touched only the aspect ratio, got a success toast, and the client's voice changed
underneath them. The next video simply came out in the wrong voice.

Absence was ambiguous in the first place because of a deliberate serializer property, not an
accident: `serializeVideoConfig` **omits** null and native-default fields to keep the stored object
minimal (`src/lib/brand/video-config.ts:144`). A field that is unset and a field the caller declined
to mention look identical on the wire. Absence had no defined meaning, so the handler picked the
destructive reading by default.

## Symptoms

- A workspace's brand voice reverts to a stock narrator, or to "no voice chosen", with no operator
  action that mentions voice.
- The change follows an unrelated Brand Setup save made in the same sitting as a voice change.
- `cloned_voice_id` goes from a valid id to `NULL` on a request whose visible intent was a video
  setting.
- The save reports success — the write did exactly what the payload asked.
- Reloading shows the reverted state, so the operator's own second look confirms the wrong value
  rather than exposing the bug.
- Both components render correct-looking values individually. Neither, inspected alone, is wrong.

## What Didn't Work

### The carry was verified three ways, and the carry was never the broken part

The author considered this exact risk earlier in the same PR and concluded, with evidence, that it
was safe. Three things were done. All three were true. None was sufficient.

1. **Verifying the panel carries the field rather than dropping it.** Dropping is a real failure
   mode — it had already claimed `preferredModel` in a previous PR — and it was checked. The panel
   loads through `resolveVideoConfig`, holds the whole object, and re-serializes the whole object.
   The carry was genuinely there.
2. **A passing test asserting the carry survives an unrelated edit.** It resolves a literal object,
   changes a sibling field, serializes, and asserts the voice survived.
3. **A source comment asserting the save was therefore safe** — that dropping the field "would
   silently clear the brand voice every time someone changed the aspect ratio."

All three measure the same proposition: *does the value survive `resolve` → `serialize` intact?*
That proposition was never false. The round-trip test starts from a literal handed to
`resolveVideoConfig` in the same statement — it has no elapsed time in it and no second writer in
it, so it can only ever confirm the transform is lossless.

The broken part was **when the copy was loaded**. A faithful round trip of a stale photograph is a
faithful write of stale data. Fidelity was never in question; **currency** was.

> **Carrying the field is necessary but not sufficient. The copy must also be current.**

The reasoning tell that should have stopped it: *"it carries the field, so it's fine."* That is
only true when nothing else can write the same row between the load and the save. On this screen
the second writer was rendered one line away in `BrandScreen.tsx`.

What caught it was a **code review** — a reader tracing two components' lifecycles against one
shared column, rather than one component's data flow against itself.

### The first fix closed one ordering and read as complete

The initial fix gave absence a meaning: *a `video_config` write that names no voice leaves the
voice alone*. That is correct, and it closed the first shape of damage.

It was guarded on the request naming no voice — which silently left the **second** shape live. A
panel that mounted while a stock voice was stored still holds that slug, still posts it, and that
request still reads as "choosing a stock voice". The commit message for the first fix *narrated
that exact sequence* as the motivation while shipping a guard that did not cover it.

A test written against the shipped code fails on it directly, so this was demonstrable rather than
theoretical. It was found while writing this document — nobody reported it.

**The lesson underneath:** a fix aimed at "the case I can see" is worth re-deriving from the
invariant afterwards. The invariant here was *the panel must not be able to move the voice*, and
absence-means-unchanged only enforced it when the panel happened to be holding nothing.

### Why a smarter guard could not close it

The remaining hole cannot be fixed by inspecting the request harder. From the payload alone, a
stale echo is **identical** to a real choice: same field, same value, same shape. Comparing against
stored state does not separate them either — the stale value is precisely the one that used to be
stored.

There is no predicate over the request that distinguishes intent from an echo. The ambiguity has to
be *removed*, not adjudicated.

## Solution

Two changes, in order. The second is the one that actually closes the class.

**1. Absence means unchanged** (PR #788, merged 2026-09-03). A `video_config` write that names no
voice carries the stored voice across instead of clearing it. This closed the "panel holds no
voice" ordering.

**2. The contested field gets its own owner** (PR #789, opened 2026-09-03 — **not merged as of this
writing**). The voice is now moved *only* through a dedicated `narration_voice` request field —
`{slug, source}` to set, `null` to clear. A `video_config` write never carries voice intent:
whatever slug it contains is discarded and the stored voice is spliced back
(`route.ts:291`, and the reasoning at `route.ts:120`).

The split that makes it work: `video_config` is still where the voice is **stored**. It is no longer
where the voice is **changed**.

Supporting details:

- **Ownership enforcement moved with the field, rather than being dropped.** A private narration
  slug the operator does not own is still refused — now on `narration_voice`. A second test proves the
  old door is shut rather than merely unguarded: an unowned slug inside `video_config` is not
  refused, because it is discarded before anything could store it.
- **The gate no longer validates a slug the panel merely echoed.** Doing so could reject an
  aspect-ratio save over a voice the operator never touched.
- **The picker sends only the voice.** It no longer posts the whole config to protect the other
  fields, because the server now keeps those as stored — so the picker's save cannot reset an
  aspect ratio either. Sending the whole blob is precisely what made every holder of it dangerous.
- **`voiceSource` travels with the slug.** It records which of two independent catalogues a slug
  belongs to (`video-config.ts:41`); preserving a slug without its source would restore a voice
  that resolves against the wrong list.

## Why This Works

The fix removes the client's *ability* to cause the loss, rather than asking every client to behave.

Before, the meaning of the write was *"the config is exactly what I sent."* Under that contract,
correctness of the voice depended on **every** UI writer holding a current copy of **every** field,
including fields it does not display and cannot edit — a whole-object invariant enforced nowhere,
spread across components with independent lifecycles. Two writers already break it; a third would
not have to do anything wrong to break it again.

After, a client that does not own the voice cannot express an opinion about it. A stale copy can
only **fail to update** a field it doesn't own — a no-op — rather than **revert** it. That
asymmetry is the whole point: no-ops are invisible and harmless; reverts are invisible and
destructive.

It also holds the rule where the rule belongs. The one-voice rule lives at the write because a
screen rule the API does not hold is a rule a second screen can break. Field ownership is the same
principle one level down: a rule only the client honours is one the next client will break — and
the next client is often the same client after a state change it did not observe.

Finally, it composes with the serializer instead of fighting it. `serializeVideoConfig` omits unset
fields on purpose, to keep stored objects minimal. That design makes absence ambiguous; rather than
change the serializer and churn every stored row, the fix takes the contested field out of the
ambiguous channel entirely.

## Prevention

**The rule.** For a column written wholesale with more than one UI writer, give each contested
field an explicit owner on the server — a dedicated request field that carries the intent — and
have the wholesale write preserve everything it does not own. Absence-means-unchanged is the weaker
form: it helps, but it only holds while a stale copy happens to be empty.

**A per-field owner convention enforced only in the client is not enforcement.** "The panel doesn't
own the voice" is a fine design statement, but a comment, a prop shape, or a component boundary
does not constrain the bytes on the wire. The panel still serialized and sent the field.

**Prefer omission over echo.** If a component cannot display a field, it usually should not send
it. Echoing it back is a promise it cannot keep, because it has no way to notice the value change.
Server-side preservation is what makes omission safe — the two changes belong together.

**Test shape that catches it.** Assert on the **persisted write payload** for a request that omits
the field, with a *different* value already stored. Add the mirror: a request that carries a
**stale** value for a field it does not own, asserting the stored value survives. The shape that
does *not* catch it is a client-side round trip (`resolve → mutate a sibling → serialize → expect
the field survived`): no elapsed time, no second writer, so it can only confirm the transform is
lossless. Keep it; just do not read it as evidence the save is safe.

**Two questions to ask when you hear "it carries the field, so it's fine":**

1. When was this copy loaded?
2. Can anything else write the same row between then and the save?

If the second answer is yes — a sibling component, another tab, a job, a webhook — carrying the
field is not a safety property. It is a way to write old data faithfully.

**Run both test trees.** This repo has tests under `src/**` and under `__tests__/**`. Scoping a run
to one hides failures in the other; this rule is pinned in both.

## Related Issues

- [A `useState(prop)` mount capture shows a stale value](../ui-bugs/qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md) — the same mechanism one severity level down. That doc is the *display* consequence; this is what happens when the same stale copy is posted back into a wholesale write. Its client-side remedies are best-effort races and do not close a write path.
- [A definitive flag read from a stale JSON payload, not the column](../ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md) — the read-side twin. Its rule ("read the writer, not the reader") is the ancestor of this one, but it is scoped to *duplicated* fields; here nothing was duplicated — two different fields were coupled by a server rule, and were just as destructible.
- [Stored options pushed across a boundary without a per-field mapper](../integration-issues/kling-stored-options-shape-drift-silent-aspect-ratio.md) — "never a raw spread", stated there for provider requests. The shape rhymes but **the remedy inverts**, so do not carry that rule across. There a field is *dropped* and a provider's server-side default fills the hole, so the fix is to carry every field explicitly. Here the field is *carried faithfully* and our own stale value wins, so carrying it is the bug. A shared per-field mapper does not rescue a stale copy — it transmits it. Our own database has no server-side default to fill a key you drop; when a sibling key goes missing here the fix is a merge, not a mapper.
- [A value the server already owns must never be recited back](../conventions/a-value-the-server-already-owns-must-never-be-recited-back-by-the-model.md) — the same principle with an LLM as the untrusted echo instead of a React component.
- [A server-managed column guard must cover every state transition](../security-issues/server-managed-column-guard-must-cover-every-state-transition.md) — names value → *different* value as the transition nothing probes, which is exactly the ordering the first fix missed.
- [A stale closure reached a POST and lost user work](use-callback-stale-closure-video-autosave-failure.md) — the nearest prior "stale client capture → bad write" in this repo.
