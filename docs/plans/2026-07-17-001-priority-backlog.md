# A47 Workbench — Priority Backlog

*Snapshot: 2026-07-17. Verified against `main` (code + prod) and the resume docs. Every item below is a live GitHub issue unless marked otherwise.*

**How to use:** drop this into a new session as "what to work on next." For detail, read it alongside:
- `docs/plans/2026-07-15-002-run1-resume-state.md` — canonical handoff + pending detail
- `docs/plans/2026-07-16-002-onboarding-lifecycle-resume-state.md` — the #354/#356 onboarding record

**Recently closed (done/resolved — not in this list):** #322 (resolved incident, post-mortem record) ·
#359 (live-clients guideline validation — completed 2026-07-17).

**Story Studio note:** #364 / #365 are **Story Studio** (video/story generation) — a different product
area from the client newsroom workbench; kept here because they're real RLS bugs. Drop them from the
workbench roadmap if Story Studio is out of scope.

---

## P0 — Security (do first)
- **#357** — `client_workspaces.owner_all` RLS has NO `is_staff` gate → any signup can create a client workspace. #356's trigger fixed the forged-gate-column half, not the policy. Add `is_staff()` to the policy.
- **#365** — [Story Studio] `story_shots_insert` RLS has an always-true self-comparison (`sc.episode_id = sc.episode_id`) → the episode/scene consistency check does nothing. Rewrite the predicate.
- **#351** — [ops] rotate `TRIGGER_SECRET_KEY` + the `AGENT_RUNTIME_DB_URL` password (both pasted in chat during the run). Trigger secret reportedly updated on Vercel; confirm the DB password.

## P1 — Correctness & hardening
- **#361** — fold `requireOnboarded` into `resolveWorkspaceActor` so a route can't forget the onboarding gate (it's an opt-in second call today; defense-in-depth).
- **#350** — content-feed publish: the legacy fallback queries `runs` by the content_output id (should be `run_id`) → always 403s. Fetch `co.run_id` or drop the dead fallback (self-serve path retired in #354). *Confirmed still present 2026-07-17.*
- **#343** — voice re-key: a client run uses the triggerer's personal cloned voice, not the client's (`resolveAutomationVoice` keys on `publisher_id`). Needs a workspace-scoped voice link (migration) → fold `voice` into `loadBrandIdentity`. Plan the migration first.
- **#349** — robust article search (literal `.ilike('title', '%kw%')` is brittle) + lens-version filter (the lens query has no `is_current`/`is_definitive` → `firstOrSelf` picks an arbitrary version; own PR since it changes the prompt). Lower urgency now the agent prefers `research_topic`.
- **#364** — [Story Studio] `story_shots.motion_board_status` is server-managed but not covered by the `story_studio_block_client_writes` trigger (client could forge it on own rows; RLS confines it — no cross-user leak).

## P2 — Product (graphics gated by validation · chat · review · CI)
- **▶ GATE — validate native graphics with REAL uploaded brand photos** before building #345–#347. Live A/B showed brand refs only weakly steer Seedream and scraped assets (busy YouTube/IG) are poor style refs; **reference QUALITY is the lever.** Upload clean photos (Brand Sources upload shipped #338) and judge the match first. *(Not a GitHub issue — a decision gate.)*
- **#345** — vision-score scraped brand assets at ingest so busy Instagram posts (which #340 didn't catch) are filtered as style refs.
- **#346** — native infographic generation (Seedream + brand refs); retire the Gemini path. *Confirmed still on `google/gemini-3-pro-image-preview` (no refs) 2026-07-17.*
- **#347** — native graphics polish: overlay typography (currently generic system fonts + a scrim) + transient-failure telemetry / stronger per-slide retry.
- **#348** — feed realtime for automation/cron-generated content (the feed refresh is chat-driven today; a `content_outputs` realtime publication would cover background content).
- **#360** — chat polish: citation dates · reconcile-MERGE-not-replace · "Thinking…" status auto-clear · resumable MID-stream retry (today's retry is pre-token only). Follow-up to the #354 chat overhaul.
- **#362** — client-reviewer tier (a client approves their own editorial guideline). `canApprove` exists; **blocked on #357** (fix the RLS hole first).
- **#315** — [CI] migration-replay + REVOKE security probe self-skip on a filename gate and report SUCCESS. Now more relevant: #354's migrations + #356's trigger are **not CI-verified**. Rename the ~7 legacy migration filenames so the replay runs.

## P3 — Big (plan-first) & optional
- **#344** — retire the legacy per-user `brand_kits` path + RLS rewrite (the Brand Identity write half; read layer + direct upload already shipped in #341/#338). ~15 `.eq('publisher_id', user.id).single()` readers (social posting ×5, figma, carousel `render-slide` — also selects a non-existent `logo_url` — avatar, auto-populate, workspace ownership checks, dashboard). Big, risky (self-serve implications). **Own plan.**
- **#316** — durable agent runtime (Slice 6): split PR #310 (187 files, 6 P0s) into landable slices on the isolated Trigger project `proj_wmimxjbhngdsmpegozmx`. See memories `pr310-agent-runtime-not-mergeable` + `trigger-project-collision`. **Own plan.**
- **#352** — [optional] berita ks video-style profile from real Reels/YouTube (by-hand).

---

## Recommended sequencing
1. **P0 security block**, starting with **#357** (verify the `owner_all` policy against prod, then add the `is_staff()` gate — a live hole, contained). Then **#365** (Story Studio RLS) and **#351** (rotate secrets).
2. **P1**: **#350** (drop the dead publish fallback) and **#361** (gate-hardening refactor) are contained; **#343** (voice) needs a migration so plan it first; **#349** is lower urgency.
3. **P2**: do the **real-photo validation gate FIRST** — it decides how much of #345–#347 is worth building. **#346** (native infographic) is a clean self-contained win.
4. **P3**: **#344** and **#316** are large and need their own plans; **#352** is optional.
