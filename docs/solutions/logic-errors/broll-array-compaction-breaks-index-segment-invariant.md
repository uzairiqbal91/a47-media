---
title: "Compacting failed items out of a position-keyed array silently misaligns every downstream consumer — keep one slot per position (null for a miss)"
date: 2026-07-13
module: reels
problem_type: logic_error
component: service_object
severity: medium
symptoms:
  - "After a b-roll clip fails to SUBMIT (moderation/copyright), later clips render under the wrong voiceover span in the final reel"
  - "The graceful A-roll/hold-frame fallback drops the WRONG segment because failed-clip indexes no longer line up with spec segments"
  - "A faceless reel can show a '(MISSING b-roll clip)' placeholder on the last segment while an earlier segment silently steals a clip"
root_cause: logic_error
resolution_type: code_fix
related_components:
  - "src/lib/ai/reel/generate-broll.ts"
  - "src/lib/reel/submit-reel.ts"
  - "src/app/api/reels/[id]/handover/route.ts"
  - "src/app/api/reels/[id]/rerender-broll/route.ts"
tags:
  - array-alignment
  - positional-invariant
  - compaction
  - null-slot
  - reels
  - b-roll
  - silent-corruption
---

# Compacting a position-keyed array shifts every later item onto the wrong slot

## Problem
`broll_generation_ids` is documented as **position-aligned** to a reel's b-roll segments — index `i` is the i-th b-roll segment, and four consumers rely on that (the status resolver, the graceful-fallback logic, the local-assembly handover, and per-clip re-render). But `generateReelBroll` built the array by pushing only **successful** clip ids, compacting out any clip that failed at submit time. One submit failure shifts every later id back a slot, so the position-keyed invariant silently breaks and downstream logic addresses the wrong segment.

## Symptoms
- After a b-roll clip failed to *submit* (moderation/copyright are non-retryable and not rare on faces), a later runtime-failed clip's fallback dropped the **wrong** segment (its index into the compacted array no longer equalled the spec segment index).
- The handover zipped compacted clip URLs positionally onto the full segment list, so for a faceless reel (which keeps failed segments as hold-frames) a failed middle clip shifted every later clip onto the wrong voiceover span and left the last segment showing `(MISSING b-roll clip)`.
- All of it is **silent** — the reel still resolves `ready`; the corruption only shows in the assembled video.

## What Didn't Work
- **Compacting and trusting `.forEach((id, index) => …)` downstream.** The generator carefully filled `results[index]` by segment, then flattened with `for (const r of results) if (r.ok) push(r.id)` — the flatten is where alignment is lost. Every consumer that does `forEach((id, index))` or zips URLs positionally then reads a shifted index. The bug is invisible on the happy path (no failures → array is already dense), which is why it survived review and tests.

## Solution
Keep **one slot per segment**, using `null` for a submit-failed clip, and teach the consumers to treat a null slot as a terminal failure at its own index. Now on `main` via PR #293 review (`src/lib/ai/reel/generate-broll.ts:163`):

```ts
// results[] has one slot per b-roll segment, filled by index.
const brollGenerationIds: (string | null)[] = []
for (const r of results) {
  if (r?.ok) brollGenerationIds.push(r.id)
  else       brollGenerationIds.push(null)   // <- keep the slot, don't compact
}
```

Consumers:
- **Status resolver** (`src/lib/reel/submit-reel.ts:363`): `const state = !id ? 'failed' : row ? clipState(row) : 'pending'` — a `null` slot is terminal `'failed'` at its own index, so `failedBrollIndexes` (which drives `applyBrollFallback`) tags the RIGHT span and never blocks `ready`.
- **Handover** re-checks `reel_format`: faceless keeps aligned slots (`null` → hold-frame at the correct segment); ugc_ad compacts to match its *dropped* spans.
- **Re-render** re-reads the array and pads to the segment count before `ids[position] = newId`, so a stale/short snapshot can't punch a sparse hole.
- The `UUID[] NOT NULL` column allows null *elements* (NOT NULL binds the array, not its members); readers filter nulls before `.in('id', …)`.

## Why This Works
- The stored array and the spec's b-roll segments stay 1:1, so every index-keyed consumer addresses the segment it means to.
- A submit failure now flows through the same fallback path as a runtime failure (drop for ugc_ad, hold-frame for faceless) instead of vanishing and dragging the alignment with it.

## Prevention
- **Never compact a position-keyed collection.** If index carries meaning (slot i ↔ entity i), a failed/absent item must occupy its slot with a sentinel (`null`), not be filtered out. Compaction is only safe when every consumer also compacts *consistently against the same key*.
- **Test the failure interleaving, not just the count.** A test asserting "N successes → array length N" passes the buggy version. Assert the exact shape with a middle failure — e.g. `[id, null, id]` — so the alignment contract is pinned. (A regression test for `[id, null]` on a submit failure shipped with the fix.)
- **When a column stores a position-keyed array, say so at the definition** and note that null elements are valid — future readers otherwise "clean up" the nulls or `.in()` them straight into a query error.
- **Beware happy-path-only invariants.** An alignment that only breaks under a partial failure won't show in the common case or in success-path tests; treat "index means something" as a contract to test adversarially.
