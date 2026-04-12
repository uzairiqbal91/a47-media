# Remove /dashboard/video Route (HeyGen UI Entry Point)

**Date:** 2026-04-12
**Status:** Ready for planning

## What We're Building

Delete the `/dashboard/video` page — the UI entry point for the HeyGen-powered presenter video feature. The user has stopped using it and wants it off the dashboard.

**In scope:**
- `src/app/dashboard/video/page.tsx` (single file — confirmed via glob)
- Any navigation links, sidebar entries, or route references pointing to `/dashboard/video`
- Any internal links in marketing pages, help docs, or onboarding that surface `/dashboard/video`

**Explicitly out of scope (user decision):**
- `worker/pipeline/heygen.ts` and HeyGen API client code
- `scene-processor.ts` presenter provider dispatch (HeyGen ↔ OmniHuman fallback)
- OmniHuman client code
- `presenters` table and Ali/Aisha talking photo ID constants
- Supabase storage assets in `A47` / `video_gen_A47` buckets (presenter portraits)
- `HEYGEN_*`, `PRESENTER_PROVIDER`, and ElevenLabs Ali/Aisha env vars
- Historical `content_outputs` rows for presenter videos (no archive, no delete)
- CLAUDE.md HeyGen gotchas section (stays — backend still runs this code)

The backend presenter pipeline stays fully intact. Only the user-facing route disappears.

## Why This Approach

The user chose the minimum-surface option after seeing what deeper cleanups would involve. Rationale inferred from the exchange:

- **Reversible.** If a use case resurfaces, recreating a single page is cheap. Ripping out the worker pipeline is not.
- **Low risk.** No DB migrations, no env changes, no worker redeploy, no Supabase storage touch. The dead code path that remains is isolated to the worker and won't affect users who never hit it.
- **Fast.** One file deletion plus link audit. No coordination with other features (Seedance/Wan T2V at `/dashboard/ai-videos` is untouched).

**Trade-off acknowledged:** this leaves real dead code in the repo (HeyGen client, presenter pipeline, env vars). The user's stated goal was "clean up the codebase," and this only partially delivers on that. A follow-up brainstorm for option 1 (full removal) or option 2 (HeyGen provider only, keep OmniHuman) should be filed if presenter videos are confirmed dead for good.

## Key Decisions

1. **Scope: UI route only.** Delete `src/app/dashboard/video/page.tsx` and references to it. Nothing else.
2. **No data migration.** Existing presenter video rows in `content_outputs` stay as-is. User's initial "archive only" answer doesn't apply because no DB-level change is happening — flagged as non-issue.
3. **Worker pipeline preserved.** HeyGen/OmniHuman presenter code remains callable via any non-UI caller (API routes, agent tools, scripts) if they exist. Planning phase must verify whether anything else reaches the presenter pipeline before confirming "UI only" is a safe frame.
4. **Follow-up cleanup deferred.** A second pass (option 1 or 2) is a separate brainstorm.

## Open Questions

None blocking. To resolve during planning:

- Are there any non-UI callers of the presenter pipeline (API routes, agent tools, cron jobs) that would also need to be neutralized or left alone?
- Are there nav items, sidebar entries, marketing links, or help docs referencing `/dashboard/video` that need updating in the same PR?
- Should the route return a 404 or redirect to `/dashboard/ai-videos` (which is the active video product)?

## Resolved Questions

- **Scope depth** → UI route only (user confirmed after seeing options 1/2/3 broken down).
- **Data handling** → No change. The "archive" answer was moot once scope shrank to UI-only.
