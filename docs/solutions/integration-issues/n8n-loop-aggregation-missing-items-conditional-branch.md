---
title: "n8n Carousel Workflow Missing sourceImageUrls for Non-AI-Generated Slides"
date: 2026-03-09
category: integration-issues
severity: medium
status: resolved
tags:
  - n8n
  - carousel
  - webhook
  - image-aggregation
  - expression-type
  - loop
  - conditional-branch
components:
  - Loop Over Items1
  - If1
  - Edit Fields2
  - Edit Fields4
  - Seedream AI
  - ComfyUI
symptoms:
  - 5-slide carousel produces only 3 imageUrls and 3 sourceImageUrls in webhook output
  - Slides with requires_image=false silently skipped from aggregated output
  - sourceImageUrls array shorter than expected slide count
  - URLs prefixed with literal '=' character instead of valid URL string
related_files:
  - Loop Over Items1 (n8n loop node)
  - If1 (n8n conditional split node)
  - Edit Fields2 (true branch — post Seedream AI generation)
  - Edit Fields4 (aggregation node — feeds back into loop)
related_docs:
  - docs/solutions/integration-issues/n8n-callback-array-serialization-supabase-public-url.md
  - docs/brainstorms/2026-03-08-carousel-current-image-not-showing-brainstorm.md
---

# n8n Carousel Workflow: Missing sourceImageUrls for Non-AI-Generated Slides

## Problem Summary

A 5-slide carousel workflow produced only 3 `imageUrls` and 3 `sourceImageUrls` in the final webhook output. Slides where `requires_image = false` were either silently skipped or given stale URL values from a previous iteration.

---

## Root Cause Analysis

### RC1: Wrong expression — `.first()` always returns the same item

Edit Fields4 had this expression for `sourceImageUrls`:

```
={{ $('Edit Fields2').first().json.public_image_URL }}
```

`.first()` always resolves to the **first item** in the node's output list, regardless of which iteration of the loop is currently executing. Edit Fields2 only runs on the true branch (slides where `requires_image = true`). For false-branch slides, this expression returned stale data from a previous iteration — the wrong URL for the wrong slide.

### RC2: Literal `=` prefix in URLs

The `sourceImageUrls` field was set as **String** type in the node UI with an `=` character prepended to the value. This caused output like:

```json
"sourceImageUrls": ["=https://...supabase.co/...", "=https://..."]
```

The field must be switched to **Expression** mode via the type dropdown — not just prefixed with `=` in a String field. The `=` toggle on the left and the type dropdown on the right are different controls; only the type dropdown correctly enables expression evaluation.

### RC3: Item pairing error with `.item`

Attempting to use `$('Edit Fields2').item?.json?.public_image_URL` threw:

```
Paired item data for item from node 'Parse AI1' is unavailable.
Ensure 'Parse AI1' is providing the required output.
```

Item pairing is lost across long node chains inside loops. n8n can only resolve `.item` when the referenced node is close in the chain and pairing metadata has been preserved throughout. Edit Fields2 is far enough upstream — and on a branching path — that the pairing context is gone by the time execution reaches Edit Fields4.

### RC4: Initial false hypothesis — slide count mismatch

Initial suspicion was that false-branch slides never fed into Edit Fields4, causing fewer entries than slides. Investigation confirmed **both branches DO reach Edit Fields4** via the loop. The real issue was purely in the expression producing wrong values, not a missing item.

---

## Solution

In the **Edit Fields4** node, `sourceImageUrls` field:

**Step 1:** Change the field type from **String** to **Expression** using the type dropdown (the `T String` button on the right of the field — not the `=` toggle on the left).

**Step 2:** Set the value to:

```
{{ $('If1').item.json.requires_image ? $('Edit Fields2').last()?.json?.public_image_URL ?? "" : "" }}
```

### Why this works

| Part | Explanation |
|------|-------------|
| `$('If1').item.json.requires_image` | Reads the current slide's flag from If1. Item pairing works here — If1 is close in the execution chain |
| `? $('Edit Fields2').last()` | If true: `.last()` returns the most recently produced output from Edit Fields2 — i.e., the source image generated during this iteration |
| `?.json?.public_image_URL ?? ""` | Optional chaining guards against null if Edit Fields2 produced no output |
| `: ""` | If false: returns empty string — correct placeholder for slides that don't use AI-generated source images |

---

## What Didn't Work (and why)

| Attempt | Expression | Failure |
|---------|-----------|---------|
| `.first()` | `$('Edit Fields2').first().json.public_image_URL` | Always returns item 0 regardless of loop iteration; wrong URL for every slide after the first |
| `.item` | `$('Edit Fields2').item?.json?.public_image_URL` | Throws "Paired item data unavailable" — pairing lost across long branch chain |
| String type with `=` prefix | Field type = String, value = `=https://...` | Outputs literal `"=https://..."` — the `=` is a character, not an expression toggle |

---

## Verified Output

For a 5-slide carousel where slides 1, 3, 4 have `requires_image = true` and slides 2, 5 have `requires_image = false`:

```json
{
  "imageUrls": [
    "https://.../breaking_news_neutral_n8n_00183_.png",
    "https://.../instagram_post_12_n8n_00308_.png",
    "https://.../news_carousel_1_n8n_00257_.png",
    "https://.../news_carousel_2_n8n_00171_.png",
    "https://.../end_slide_1_n8n_00083_.png"
  ],
  "sourceImageUrls": [
    "https://...supabase.co/storage/v1/object/public/image_automation/1772988491",
    "",
    "https://...supabase.co/storage/v1/object/public/image_automation/1772988524",
    "https://...supabase.co/storage/v1/object/public/image_automation/1772988544",
    ""
  ]
}
```

Key characteristics:
- Array length matches slide count exactly (5 for 5 slides)
- False-branch slides produce `""`, not a stale URL
- No `=` prefix on any URL
- `sourceImageUrls[i]` corresponds to the correct source for `imageUrls[i]`

---

## Key n8n Invariants

**`.first()` and `.last()` are not loop-aware**
- They return items from the node's most recent execution — not the current iteration's execution
- In a loop, if a node didn't run this iteration (false branch), `.first()` returns data from the last time it ran (a previous iteration)
- `.last()` is slightly safer than `.first()` when a node runs once per iteration — it picks up the final state if multiple items are emitted

**`.item` breaks across long chains and branches**
- `.item` follows paired item lineage. Pairing breaks across ~3+ node hops, across If/Switch branches, and across merge nodes
- It fails silently at design time and only throws at execution time
- Prefer referencing the closest upstream node that still has the needed data

**String vs Expression field type is a silent failure**
- A String field with a `{{...}}` value outputs the literal expression text, not the evaluated result
- Symptom: output field starts with `=` or contains `={{ ... }}`
- Fix: use the **type dropdown** (right side of field) to switch to Expression mode

**Both branches of If must produce consistent item counts**
- If the true branch produces 1 item and the false branch produces 1 item, the aggregator gets N items for N iterations ✅
- If false branch produces 0 items (node never runs), aggregator gets fewer items ❌

---

## Prevention Strategies

1. **Always guard conditional branch access** with the branch condition itself:
   ```
   {{ $('IfNode').item.json.condition ? $('TrueBranchNode').last()?.json?.field ?? "" : "" }}
   ```

2. **Never reference a branch-gated node without a condition check** — `.first()` / `.last()` on a node that didn't run this iteration returns stale data silently.

3. **Always use `?.` and `?? fallback`** when accessing fields from branch nodes — prevents hard errors when the branch didn't execute.

4. **Verify field type after saving** — open the node and confirm output fields show evaluated values, not raw expression strings.

5. **Use a Code node for complex conditional field assignment** — Code nodes have explicit JavaScript semantics with no hidden type toggle gotchas.

---

## Debugging Checklist

When n8n loop aggregation produces wrong item counts or stale data:

- [ ] Check aggregator input count — does it match loop iteration count?
- [ ] Identify all `.first()` / `.last()` calls — is the referenced node guaranteed to run every iteration?
- [ ] Check `.item` chain length — more than ~3 hops likely breaks pairing
- [ ] Verify field type toggles in every Set node — look for `=` prefix or raw `={{ }}` in output
- [ ] Trace what item the current node actually received (input tab in n8n)
- [ ] Confirm the referenced node actually executed this iteration (check execution log)
- [ ] Test with a single forced true-branch item, then a single forced false-branch item in isolation

---

## Related

- [n8n callback array serialization & Supabase public URL](n8n-callback-array-serialization-supabase-public-url.md) — companion issue: arrays sent as strings, missing `/public/` in URLs
- [Carousel render slide wrong VPS endpoint](carousel-render-slide-wrong-vps-endpoint.md) — per-slide re-render pipeline
- [Carousel current image not showing brainstorm](../../../docs/brainstorms/2026-03-08-carousel-current-image-not-showing-brainstorm.md)
