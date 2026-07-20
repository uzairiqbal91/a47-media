---
title: "Seedream 5.0 Pro: hidden model CHECK constraint 500s inserts + Pro API contract hard-errors if called like Lite"
date: 2026-07-20
category: integration-issues
tags:
  - seedream
  - seedream-5-pro
  - byteplus
  - ai-images
  - db-constraint
  - migration
  - check-constraint
severity: high
component:
  - src/lib/ai/ai-image-models.ts
  - src/lib/ai/seedream.ts
  - src/app/api/ai-images/route.ts
  - supabase/migrations/20260720_add_seedream_5_pro_model.sql
  - supabase/migrations-archive/20260422_add_model_to_ai_image_generations.sql
symptoms:
  - "Pro generation returned 500 'Failed to create image records' in 1.8s — the insert failed before any provider call"
  - "Dev-server log showed only '[AI Images] Insert error: {}' — the Postgres error serialized empty"
  - "grep of supabase/migrations/ for the constraint found nothing, matching the plan's 'model appears unconstrained' assumption"
root_cause: "ai_image_generations.model HAS a CHECK constraint (ai_image_generations_model_check) allowing only the two existing values — but its DDL lives in supabase/migrations-archive/ and supabase/baseline/, not migrations/, so a migrations-only search 'proves' absence. Separately, Seedream 5.0 Pro's API contract diverges from Lite in ways that hard-error rather than degrade."
fix: "Widening migration 20260720_add_seedream_5_pro_model.sql (applied to prod 2026-07-20) adds dola-seedream-5-0-pro-260628 to the CHECK. Pro request shape handled inside generateSingleImage keyed off the model string: omit sequential_image_generation/stream, fold negative prompt as trailing 'Avoid:' line, cap refs at 10, 180s timeout."
verified: true
---

# Seedream 5.0 Pro: hidden model CHECK constraint + Pro API contract differences

## What Failed

Adding Seedream 5.0 Pro (`dola-seedream-5-0-pro-260628`) as a third AI Images model, the first live Pro generation returned **500 "Failed to create image records" in 1.8 seconds** — the row insert died before BytePlus was ever called. The dev log showed only `[AI Images] Insert error: {}` (the Supabase error object serializes empty through the console logger), so the log alone was a dead end.

The implementation plan had asserted `ai_image_generations.model` "appears unconstrained" — because a grep of `supabase/migrations/` finds no CHECK on `model`. That assertion was wrong.

## What Didn't Work

- **Reading the dev-server log** — `console.error('[AI Images] Insert error:', insertError)` prints `{}` for a Supabase `PostgrestError` in this path. The real code/message never reached the log.
- **Searching `supabase/migrations/` for the constraint** — nothing there. The table predates the current migrations directory: its DDL history lives in `supabase/migrations-archive/20260422_add_model_to_ai_image_generations.sql` (which added the CHECK) and the live definition in `supabase/baseline/0001_public_schema.sql`.
- **Trusting docs pages for the Pro parameter contract** — BytePlus docs are an SPA that returns only navigation to scrapers; the parameter differences had to be confirmed by a live probe.

## Solution

**1. Control-vs-experiment insert isolates the constraint in one step.** Two inserts through the same user-scoped client the route uses — one with the known-good Lite value, one with the new value:

```text
seedream-5-0-260128            → OK (row created, deleted)
dola-seedream-5-0-pro-260628   → 23514: new row violates check constraint
                                  "ai_image_generations_model_check"
```

The full Postgres error (code 23514, constraint name) is available on the returned `error` object even though the route's logger printed `{}`.

**2. Widening migration** (`supabase/migrations/20260720_add_seedream_5_pro_model.sql`, manually applied 2026-07-20):

```sql
ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;
ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check
  CHECK (model IN ('seedream-5-0-260128', 'dola-seedream-5-0-pro-260628', 'gpt-image-2'));
```

Before writing it, live values were checked (`SELECT` over all rows): exactly the two existing values, no legacy strays — the same discipline the `size` CHECK gotcha already mandates.

**3. Pro API contract, verified by live probe** (Pro hard-errors on unrecognized params rather than ignoring them):

| | Lite (`seedream-5-0-260128`) | Pro (`dola-seedream-5-0-pro-260628`) |
|---|---|---|
| `sequential_image_generation` / `stream` | sent (`'disabled'` / `false`) | **must be OMITTED** (rejected) |
| `negative_prompt` | sent as param | **no such param** — fold into prompt as trailing `Avoid:` line |
| Reference images (`image` array) | up to 14 | **hard cap 10** |
| Latency (2 refs, 2K) | ~20–30s | **~150s** → 180s client timeout |
| `output_format: 'png'`, `size: '2K'`, `response_format: 'url'`, `watermark` | supported | supported (unchanged) |

All Pro-awareness lives inside `generateSingleImage` keyed off `model.includes('5-0-pro')`, so the nine other Seedream consumer surfaces are unaffected by construction.

## Why This Works

The CHECK constraint is enforced by Postgres regardless of what the migrations directory suggests — the migrations directory is a *partial* history in this repo (older applied migrations rotate into `migrations-archive/`; the authoritative snapshot is `baseline/0001_public_schema.sql`). An empirical insert asks the database itself, which is the only source that cannot be stale.

Folding the negative prompt inline works because Seedream models take prompt-embedded constraints (same pattern as the Seedance 2.0 kit's `Avoid:` tail); sending the unknown `negative_prompt` param to Pro would hard-error the whole generation.

## Prevention

- **Adding ANY new value to a constrained-looking column: probe, don't grep.** Run a control-vs-experiment insert (known-good value vs new value) through a test row before building on the assumption. A migrations-directory search proving absence proves nothing in this repo — check `migrations-archive/` + `baseline/`, then confirm against the live DB.
- **The `size`-CHECK gotcha generalizes to `model`** (both now recorded in CLAUDE.md → AI Images): new enum-ish values need a manually-run widening migration or inserts 500 with the credit-refund path as the only saving grace.
- **New Seedream-family models: never call them Lite-shaped.** Route model-specific request shape through `generateSingleImage`'s model-string branching; never add per-call-site model checks at the nine consumer surfaces.
- **Log Supabase errors by field, not by object** — `console.error(err)` on a PostgrestError can print `{}`; log `error.code` + `error.message` explicitly when touching this path.

## Related Issues

- `docs/solutions/integration-issues/openrouter-gpt-image-2-size-param-aspect-ratio-fix.md` — the `size` CHECK version of the same trap (legacy rows, widening migration)
- Plan: `docs/plans/2026-07-20-001-feat-seedream-5-pro-ai-images-plan.md` (KTD4 predicted the risk; its "appears unconstrained" assumption is the part that failed)
- Commits: `351862ec` (feature), `fd3554d0` + `d2e8cdfe` (migration + applied marker)
