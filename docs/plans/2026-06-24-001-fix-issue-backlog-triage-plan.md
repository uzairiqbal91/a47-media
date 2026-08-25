---
title: "fix: Open-issue backlog triage — compliance gate-activation + AI-avatar hardening"
type: fix
date: 2026-06-24
status: ready
depth: deep
issues: [270, 264, 269, 265, 266, 267, 268, 275, 274, 273]
tracks: [compliance, ai-avatars]
---

# fix: Open-issue backlog triage — compliance gate-activation + AI-avatar hardening

## Summary

All ten open GitHub issues were verified against the tree on `main` (both source PRs — #262 compliance platform, #272 AI Avatar Studio — are merged). **None are false or obsolete; all ten are planned, none closed.** They split into two tracks:

- **Track 1 — Compliance / security (PR #262):** #270, #264, #269, #265, #266, #267, #268. Two of these (#270 prod-grant revoke, #264 video-hash) are **gate-activation prerequisites** that must land before a regulated client is onboarded, which the product owner confirmed is imminent.
- **Track 2 — AI Avatars (PR #272):** #275, #274, #273. Two hardening fixes plus the agent-native tooling gap.

Investigation narrowed several fixes below what their issue bodies imply: `queryInChunks()` has to be *created* (it doesn't exist as a shared util, #267); `deduct_credits`/`refund_credits` are already correctly revoked so #270's real surface is just two functions plus whatever the prod probe surfaces; and `onContentEdited` is already wired into 8 sites including the video-reupload callback, so #264's residual is specifically the missing content-addressed video identity.

Work is sequenced in three phases: **Phase 1** the two P1 gate-activation items, **Phase 2** feed + compliance correctness, **Phase 3** avatar track.

---

## Problem Frame

The compliance platform and AI Avatar Studio both shipped with code-review follow-ups filed as issues rather than blocking the merge. With a regulated GCC/Pakistan finance client now onboarding soon, the compliance follow-ups graduate from "tracked debt" to "activation prerequisites" — specifically the items that let a regulated **video** piece or a privileged RPC be tampered with post-approval. The avatar follow-ups are user-facing correctness (lost-render refunds, cap enforcement) plus an agent-native parity gap that keeps the six-agent newsroom from producing talking-avatar deliverables.

This plan does not invent new product behavior. Every unit closes a verified gap in already-merged code.

---

## Issue Disposition & Traceability

| Issue | Pri | Disposition | Unit | Phase |
|---|---|---|---|---|
| #270 — revoke legacy SECDEF grants on prod | P1 (sec) | Plan **+ execute on prod** (owner approved automation) | U1 | 1 |
| #264 — video_url excluded from approved-artifact hash | P1 | Plan — content-addressed video identity | U2 | 1 |
| #269 — U8 feed-card builder absent (feed always empty) | P2 | Plan — build U8 (owner: feed ships for first client) | U3 | 2 |
| #265 — full chain re-verified on every publish | P2 | Plan — tail-from-checkpoint verification | U4 | 2 |
| #266 — anchor cron re-verifies from genesis hourly | P3 | Plan — folded into U4 (shared checkpoint infra) | U4 | 2 |
| #267 — queue route unbounded `.in()` | P3 | Plan — create shared `queryInChunks` + apply | U5 | 2 |
| #268 — `xmlWrapOverride` unwired | P3 | Plan — **wire** into firm-override prompt path (owner choice) | U6 | 2 |
| #275 — 7-day reupload give-up doesn't refund | P2 | Plan — refund on give-up | U7 | 3 |
| #274 — concurrency/hourly caps TOCTOU | P2 | Plan — serialize gate via row-lease lock | U8 | 3 |
| #273 — avatar generation is UI-only (no agent tools) | low/med | Plan — **include** (owner choice) | U9 | 3 |

No issue is closed pre-emptively; each closes when its unit merges.

---

## High-Level Technical Design

### Track sequencing

```mermaid
flowchart TD
  subgraph P1["Phase 1 — Gate-activation (before regulated onboarding)"]
    U1["U1 #270 prod-grant revoke"]
    U2["U2 #264 video content-hash"]
  end
  subgraph P2["Phase 2 — Feed + compliance correctness"]
    U3["U3 #269 U8 feed builder"]
    U4["U4 #265+#266 checkpoint verify"]
    U5["U5 #267 queryInChunks"]
    U6["U6 #268 wire xmlWrapOverride"]
  end
  subgraph P3["Phase 3 — AI Avatars"]
    U7["U7 #275 give-up refund"]
    U8["U8 #274 TOCTOU gate"]
    U9["U9 #273 agent tools"]
  end
  P1 --> P2 --> P3
  U1 -.independent.- U2
```

### Audit-chain checkpoint verification (U4)

The publish hot-path and the hourly anchor cron both re-HMAC the entire chain from genesis today. The `compliance_audit_chain_head` table already persists `{last_seq, last_entry_hash}` per workspace; the design adds a **trusted checkpoint** (the last anchored `{seq, entry_hash}`) that verification can resume from instead of seq 1.

```mermaid
sequenceDiagram
  participant Pub as publish-guard
  participant Store as audit-store
  participant Head as chain_head / anchor checkpoint
  Note over Pub,Head: today — every publish re-verifies seq 1..N
  Pub->>Store: assertChainHealthyForPublish(ws)
  Store->>Store: load ALL rows, HMAC genesis→head (O(N))
  Note over Pub,Head: proposed — tail-from-checkpoint
  Pub->>Head: read last trusted {seq=k, hash}
  Pub->>Store: verify rows (k..N] link to trusted hash (O(N−k))
  Store-->>Pub: ok / broken
```

Directional only — exact checkpoint storage (reuse `chain_head` vs a new `compliance_audit_checkpoint` row written by the anchor cron) is a KTD below.

### Content-addressed video identity (U2)

```mermaid
flowchart LR
  A["approve regulated video"] --> B["compute video content-id\n(stored checksum / object etag,\nNOT the ephemeral URL)"]
  B --> C["fold content-id into artifact hash"]
  D["CDN→Supabase reupload\n(same bytes, new URL)"] -. content-id unchanged .-> E["publish: recompute content-id,\ncompare → no hash_mismatch"]
  F["malicious swap to DIFFERENT video"] -. content-id changes .-> G["publish: hash_mismatch → blocked"]
```

---

## Key Technical Decisions

**KTD1 — #270 fix surface is probe-driven; the live prod probe found 11 offenders, not the 4 named.** `deduct_credits`/`refund_credits` (plural) migrations already `REVOKE ... FROM PUBLIC, anon, authenticated` and are clean. Running `scripts/compliance/revoke-probe.sql` against green-dog prod (read-only, 2026-06-24) surfaced **11** SECURITY DEFINER offenders, which fall into three safety classes:
- **Trigger functions (5)** — `broadcast_agent_message`, `handle_graphic_image_upload`, `handle_new_user`, `story_studio_block_client_writes`, `update_workspace_content_stats`. Invoked by triggers, which do **not** check the invoking role's EXECUTE grant → revoking `authenticated`/`anon`/`PUBLIC` is safe and changes no behavior.
- **Identity-param RPCs (4)** — `deduct_credit`/`refund_credit` (legacy **singular**; post-#278 these have **zero app callers** — the last buggy `refund_credit` call was removed), `promote_master_to_definitive` (missing `anon`), `replace_current_editorial_guideline_version` (missing `anon`+`authenticated`). The sec-new-01 escalation class; all live callers are service-role.
- **API-lease RPCs (2)** — `try_acquire_api_lease`, `release_api_lease`. CLAUDE.md mandates these be service-role-only; called exclusively via `withAdvisoryLock(serviceClient/session.client, …)` where the client is always a service client. Safe to revoke.

Revoke exactly the functions the probe flags — not a hardcoded list — after confirming each has no `authenticated` caller (done: all 11 are trigger-invoked or service-role-only).

**KTD2 — #264 hashes a stable content-id, not the URL or live bytes on the hot path.** Hashing full video bytes on every publish is prohibitively expensive. Persist a video **content-id at approval time** (options, in preference order: (a) the Supabase storage object `etag`/size once reuploaded; (b) a checksum recorded by the reupload pipeline; (c) a one-time byte hash at approval) and fold *that* into the artifact hash. The CDN→Supabase swap preserves bytes → content-id stable → no false `hash_mismatch`; a swap to different bytes changes it → tripped. Exact source of the content-id is an implementation choice deferred to U2.

**KTD3 — #265 + #266 share one checkpoint primitive.** Both the publish guard and the anchor cron get an incremental verifier `verifyWorkspaceChainFrom(client, ws, trustedSeq, trustedHash)`; full genesis verification stays available for the cold path / integrity audit. Publish does tail-only verify to the last trusted checkpoint; the anchor cron verifies incrementally and advances the checkpoint. Fail-closed semantics are preserved exactly.

**KTD4 — #267 creates the missing shared util.** `queryInChunks()` is referenced by CLAUDE.md but exists only as two inline re-implementations. Extract a single exported helper (`src/lib/db/query-in-chunks.ts`, batch 50) and apply it to the compliance queue route; do **not** add a silent `.limit()` truncation on a compliance queue.

**KTD5 — #274 reuses the row-lease lock, not a new primitive.** Serialize the concurrency/hourly gate with the existing `withAdvisoryLock` (`src/lib/api/advisory-lock.ts`, PgBouncer-safe row lease) keyed on a global avatar-gate scope, OR insert-pending-then-verify-count-and-rollback. Do **not** introduce session-scoped `pg_advisory_lock` (CLAUDE.md prohibits it).

**KTD6 — #275 uses the avatar-specific refund RPC.** `refundAvatarCredits` already exists and is idempotent (`-1` sentinel = already refunded). Refund on give-up is a single loop over the given-up rows; idempotency means a re-run of the cron can't double-refund. Do **not** use `refund_credits` (hardcoded for `ai_video_generations`). **Post-#278:** the function now returns `false` on an RPC error too (not only on the already-refunded sentinel) and logs it, so the boolean conflates "already refunded" with "errored" — fine for best-effort give-up refunds, but the cron should log how many rows it actually refunded rather than treating `false` as a hard failure.

**KTD7 — #273 keeps `upload` source human-only.** Add `generate_avatar` (preset + generated sources only) and `get_avatar_status` (+ optional `list_avatars`/`delete_avatar`); the consent-gated `upload` source stays UI-only. This preserves the consent attestation invariant from CLAUDE.md.

---

## Implementation Units

### U1. #270 — Revoke legacy SECURITY DEFINER grants on green-dog prod

**Goal:** Close the privilege-escalation exposure where authenticated users can invoke `SECURITY DEFINER` RPCs that take caller-supplied identity params.

**Issue:** #270 (P1, security, pre-existing). **Dependencies:** none. **Phase:** 1.

**Files:**
- `scripts/compliance/revoke-probe.sql` (exists — read-only probe; run, don't edit)
- `supabase/migrations/20260624_001_revoke_legacy_definer_grants.sql` (new — REVOKE/GRANT for confirmed offenders)
- Reference: `docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md`

**Approach:**
1. Run `revoke-probe.sql` against **prod** (green-dog) → capture the offender rows (allowlist `is_staff`, `is_workspace_approver` already excluded). **Done 2026-06-24: 11 offenders, classified in KTD1.**
2. For each flagged function: `REVOKE EXECUTE ON FUNCTION <sig> FROM PUBLIC, anon, authenticated; GRANT EXECUTE ON FUNCTION <sig> TO service_role;`. The 11 confirmed offenders are the three classes in KTD1 (5 triggers, 4 identity RPCs incl. legacy singular `deduct_credit`/`refund_credit`, 2 lease RPCs). Use the exact identity signatures from the probe (`pg_get_function_identity_arguments`); no-arg triggers take the bare name.
3. Commit the same statements as a migration for reproducibility on other environments.
4. Re-run the probe → must return **zero rows**.

**Execution note:** Owner approved automated execution against green-dog prod via MCP/SQL. The read-only probe is already run (step 1). Caller safety confirmed: every offender is trigger-invoked (EXECUTE-grant-irrelevant) or service-role-only; the legacy singular credit RPCs have zero app callers post-#278.

**Patterns to follow:** the corrected revoke pattern in `20260312_ai_video_credits.sql` (revokes all three roles) and `20260619_005_revoke_compliance_definer_grants.sql`.

**Test scenarios:**
- Probe-before returns 11 offender rows; probe-after returns zero. *(Covers the fix's definition of done.)*
- Negative: a service-role call to `promote_master_to_definitive` still succeeds after the revoke (no legit path broken).
- Negative: an `authenticated`-context call to a revoked function is denied by Postgres (`permission denied for function`).
- Integration: a signup still fires `handle_new_user` and a story-studio client write still fires `story_studio_block_client_writes` after their EXECUTE grants are revoked (confirms trigger invocation is grant-independent). *(Covers the trigger-class safety claim.)*
- Integration: a generate route still acquires/releases its lease via `withAdvisoryLock` after the lease RPCs are revoked (service-role path intact).
- Regression: `deduct_credits`/`refund_credits` (plural) remain callable by service_role and untouched.

**Verification:** Probe clean on prod; a smoke publish/credit flow (service-role) still works; no app error-log spike on the credit or master-lens routes.

---

### U2. #264 — Content-addressed video identity in the approved-artifact hash

**Goal:** A regulated **video** piece can no longer have different video bytes swapped in post-approval without tripping `hash_mismatch` at publish.

**Issue:** #264 (P1). **Dependencies:** none (independent of U1). **Phase:** 1.

**Files:**
- `src/lib/compliance/gate.ts` (`loadPieceArtifact` ~L146–169, `computeArtifactHash` ~L210) — modify
- `src/lib/compliance/publish-guard.ts` — publish-time recompute/compare
- migration for any persisted `video_content_id` column on the compliance piece/artifact row (new, if option (a)/(c) chosen)
- `__tests__/lib/compliance/gate.test.ts` (or sibling) — modify/add

**Approach:** Per KTD2, fold a **stable video content-id** into the artifact hash instead of the ephemeral `video_url`. Capture it at approval; recompute cheaply at publish. Preserve the existing `onContentEdited` behavior (already wired into the 8 mutation sites incl. the n8n video-reupload callback) — this unit adds the missing positive identity, it does not replace the edit hook. Keep images/carousels/audio in the hash exactly as today.

**Technical design (directional):** at approval, resolve the video to its Supabase object once reuploaded and store `video_content_id = etag||size` (or a recorded checksum); include `video_content_id` in the `media` object that `computeArtifactHash` canonicalizes. At publish, re-resolve and compare. If the piece is approved while still on provider CDN (pre-reupload), record the provider content hash and reconcile on reupload.

**Patterns to follow:** existing `media` hashing in `gate.ts`; the CDN→Supabase reupload denorm-resync pattern documented for story-studio video URLs.

**Test scenarios:**
- Approve a video piece → CDN→Supabase reupload swaps the URL (same bytes) → publish: **no** `hash_mismatch`. *(Covers the false-positive the issue warns about.)*
- Approve a video piece → swap in **different** video bytes (same URL slot) → publish: `hash_mismatch`, blocked.
- Carousel/image/text pieces: artifact hash unchanged from current behavior (regression).
- Edge: piece approved pre-reupload (provider CDN) then reuploaded → identity reconciles, publish allowed.
- Edge: missing/empty video object at publish → fail-closed (blocked), not silent pass.

**Verification:** the two adversarial cases above behave as specified; existing compliance gate tests still pass.

---

### U3. #269 — U8 feed-card builder cron (ranked, localized, compliance-screened idea cards)

**Goal:** `GET /api/feed/[workspaceId]` returns real ranked idea cards instead of always `state:'empty'`.

**Issue:** #269 (P2). **Dependencies:** existing feed-ingest/embed/cluster crons; compliance check (`src/lib/compliance/check.ts`). **Phase:** 2.

**Files:**
- `src/app/api/cron/feed-build/route.ts` (new — the U8 builder cron)
- `src/lib/feed/rank.ts`, `src/lib/feed/localize.ts` (exist, test-only today — wire into the builder; modify only if signatures need it)
- `vercel.json` (register the cron schedule)
- `src/app/api/feed/[workspaceId]/route.ts` (verify read path matches what the builder writes)
- migration reference: `supabase/migrations/20260619_008_create_feed_tables.sql` (`feed_idea_cards` already exists)
- `__tests__/lib/feed/feed-build.test.ts` (new)

**Approach:** Model on `feed-cluster/route.ts` — a bounded, status-column-driven cron. For each workspace with clustered articles for the day: rank candidate clusters (`rankIdeas`), derive local angle / demote no-nexus (`deriveLocalAngle`, `shouldDemoteForNoNexus`), screen each candidate through the compliance check, then **insert** ranked rows into `feed_idea_cards`. Idempotent per `(workspace, forDate, cluster)` so re-runs don't duplicate.

**Patterns to follow:** `src/app/api/cron/feed-cluster/route.ts` (batch claim, `maxDuration`, `CRON_SECRET` auth, status-driven). Reference U8 in `docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md`.

**Test scenarios:**
- Clustered articles present → builder writes N `feed_idea_cards`; GET returns `state` populated (not `empty`). *(Covers the core gap.)*
- Ranking order: higher-scored ideas sort first (`compareIdeas`).
- Localization: a no-nexus idea is demoted, not force-fit.
- Compliance screen: a candidate violating a baseline rule is excluded/flagged, not published as an idea card.
- Idempotency: re-running the cron for the same day does not duplicate cards.
- Empty input: no clustered articles → no rows written; GET still returns `empty` cleanly (regression).

**Verification:** with seeded clustered articles, the feed endpoint returns ranked cards end-to-end; cron stays within `maxDuration`.

---

### U4. #265 + #266 — Incremental (checkpoint) audit-chain verification

**Goal:** Publish and the hourly anchor cron stop re-HMAC'ing the full chain from genesis; work becomes proportional to rows added since the last trusted checkpoint.

**Issues:** #265 (P2), #266 (P3). **Dependencies:** none. **Phase:** 2.

**Files:**
- `src/lib/compliance/audit-store.ts` (`verifyWorkspaceChain` ~L157, `loadWorkspaceChainRows` ~L138, `assertChainHealthyForPublish` ~L169) — add incremental verifier
- `src/app/api/cron/compliance-audit-anchor/route.ts` (~L75–90) — verify incrementally + advance checkpoint
- `src/lib/compliance/publish-guard.ts` (~L93) — tail-only verify
- migration if a dedicated checkpoint column/table is added (see KTD3)
- `__tests__/lib/compliance/audit-store.test.ts` — modify/add

**Approach:** Add `verifyWorkspaceChainFrom(client, ws, trustedSeq, trustedHash)` that loads only rows `seq > trustedSeq` and verifies their linkage back to `trustedHash`. Publish reads the last trusted checkpoint (anchored `{seq,hash}`) and verifies the tail; the anchor cron verifies incrementally from the previous checkpoint and advances it. Keep full genesis verification as a cold-path/audit function. **Fail-closed semantics unchanged** — a broken tail still blocks publishes.

**Test scenarios:**
- Tail verify with an intact chain from checkpoint k → `ok`; rows `1..k` are not re-loaded (assert query bound). *(Covers #265 hot-path reduction.)*
- Tamper a row at `seq > k` → tail verify returns broken, publish blocked.
- Tamper a row at `seq ≤ k` (below checkpoint) → still caught by the periodic full verify / anchor integrity path (document which path catches it).
- Anchor cron advances the checkpoint only after a clean incremental verify.
- Empty tail (no new rows since checkpoint) → cheap `ok`, no full scan.
- Regression: a genuinely broken chain still fail-closes on publish.

**Verification:** publish-path verification query is bounded to the tail; anchor cron per-run work scales with new rows; fail-closed behavior preserved under tamper tests.

---

### U5. #267 — Shared `queryInChunks` util + apply to compliance queue route

**Goal:** The compliance approval queue stops issuing raw unbounded `.in()` calls that can exceed PostgREST's URL limit as the queue grows.

**Issue:** #267 (P3). **Dependencies:** none. **Phase:** 2.

**Files:**
- `src/lib/db/query-in-chunks.ts` (new — shared, exported, batch 50)
- `src/app/api/compliance/queue/[workspaceId]/route.ts` (~L57, L60, L66 — three `.in()` sites)
- existing inline re-implementations (`scripts/stress-test/monitor-queue.ts`, `src/app/api/stress-test-status/route.ts`) — optionally refactor to the shared util
- `__tests__/lib/db/query-in-chunks.test.ts` (new)

**Approach:** Extract the documented batch-50 chunking into one helper; apply to all three queue `.in()` calls (`publishers.id`, `content_outputs.id`, `compliance_audit_log.compliance_piece_id`). No silent `.limit()` truncation on a compliance queue.

**Test scenarios:**
- 0, 1, 50, 51, 200 IDs → correct batching (1/1/1/2/4 batches) and the merged result equals an un-chunked query against the same set.
- Empty ID set → no query issued / empty result.
- Compliance queue with >50 creators/outputs/pieces returns all rows (no truncation). *(Covers the regression the issue warns against.)*

**Verification:** queue route returns complete results past the 50-ID boundary; no PostgREST URL-length error under a large seeded queue.

---

### U6. #268 — Wire `xmlWrapOverride` into the firm-override prompt path

**Goal:** Firm-supplied compliance override text is XML-wrapped (prompt-injection defense) wherever it enters an LLM prompt — making the docstring's claim true.

**Issue:** #268 (P3). **Dependencies:** none. **Phase:** 2.

**Files:**
- `src/lib/compliance/disclaimers.ts` (`xmlWrapOverride` ~L107 — exists)
- the firm-override→prompt interpolation site (locate during implementation; candidates: `src/lib/compliance/check.ts`, `src/lib/compliance/ruleset.ts`, or the generation path that surfaces override `disclaimerText`/patterns to a model — mirror `src/lib/rag/brand-context.ts`)
- `__tests__/lib/compliance/ruleset.test.ts` (extend — assert the wrap is applied at the production site, not only in isolation)

**Approach:** Find where override-sourced rule text (`source:'override'` `disclaimerText`/`pattern`) is concatenated into a model prompt and wrap it with `xmlWrapOverride`. If no override-into-prompt interpolation exists yet (override text currently only feeds deterministic checks/disclaimer injection, not an LLM), then **soften the docstring to match reality** and add the wrap at the first site that does surface override text to a model — record which path was found. Either way the function stops being dead code or stops over-claiming.

**Execution note:** Start by tracing the actual data flow of `source:'override'` text to a model; the wire-vs-soften decision is determined by what that trace finds (owner's intent is "wire it" where a real prompt path exists).

**Test scenarios:**
- Override text containing a `</firm_compliance_override>` injection attempt is stripped and wrapped at the production site. *(Covers the injection defense.)*
- The wrapped block round-trips through the prompt builder without altering downstream deterministic checks.
- Regression: baseline (non-override) rule text is unaffected.

**Verification:** `xmlWrapOverride` has ≥1 production caller (grep), or the docstring no longer claims an unapplied protection.

---

### U7. #275 — Refund credits on 7-day reupload give-up

**Goal:** A completed avatar render that can't be reuploaded for ~7 days no longer leaves the user charged for a lost video.

**Issue:** #275 (P2). **Dependencies:** none. **Phase:** 3.

**Files:**
- `src/app/api/cron/ai-avatar-reupload/route.ts` (~L94–98 — give-up update)
- `src/lib/credits/refund-avatar-credits.ts` (`refundAvatarCredits` — exists, idempotent)
- `__tests__/.../ai-avatar-reupload.test.ts` (new/extend)

**Approach:** Before/around the `reupload_status='failed'` update, select the rows about to be given up (`id, publisher_id, credits_charged`) and call `refundAvatarCredits` per row. Idempotency (`-1` sentinel) makes a cron re-run safe.

**Test scenarios:**
- A pending row older than `REUPLOAD_GIVEUP_MS` → marked `failed` **and** credits refunded once.
- Cron re-runs over an already-refunded given-up row → no double refund (`refundAvatarCredits` returns false). *(Covers idempotency.)*
- A pending row younger than the threshold → untouched, no refund.
- A successfully reuploaded row → never enters the give-up path.

**Verification:** give-up path refunds exactly once; balance reconciles; re-running the cron is a no-op on already-handled rows.

---

### U8. #274 — Serialize the avatar concurrency/hourly gate (fix TOCTOU)

**Goal:** Concurrent submits can't all read a below-limit count and proceed past `MAX_HEYGEN_CONCURRENT` / `MAX_USER_HOURLY_AVATARS`.

**Issue:** #274 (P2). **Dependencies:** none. **Phase:** 3.

**Files:**
- `src/app/api/ai-avatars/route.ts` (~L124–148 — the two read-then-act gates)
- `src/lib/api/advisory-lock.ts` (`withAdvisoryLock` — exists)
- `src/lib/ai/ai-avatar-models.ts` (~L27–33 — limit constants)
- `__tests__/.../ai-avatars-route.test.ts` (new/extend)

**Approach (KTD5):** Either (a) wrap the count-check + pending-insert in `withAdvisoryLock` keyed on a global avatar-gate scope so the read-then-act is serialized, or (b) insert the pending row first, then verify the post-insert count and roll back (delete + 429) if over limit. Prefer (a) for symmetry with existing rel-lock usage; document the choice.

**Test scenarios:**
- N concurrent submits at the global cap → at most `MAX_HEYGEN_CONCURRENT` proceed; the rest get 429. *(Covers the TOCTOU race.)*
- Per-user hourly cap holds under concurrent submits from one user.
- Lock acquisition failure / timeout → graceful 429 or retry, never a wedged request.
- Single submit under the cap → unchanged happy path (no added latency regression beyond the lock).

**Verification:** a concurrency test driving N simultaneous submits never exceeds the caps; lock TTL auto-recovers on simulated crash.

---

### U9. #273 — Avatar agent tools + system-prompt capability injection

**Goal:** The six-agent newsroom can produce talking-avatar videos as a deliverable (preset + generated sources); `upload` stays human-only/consent-gated.

**Issue:** #273 (low/med). **Dependencies:** none (additive). **Phase:** 3.

**Files:**
- `src/lib/agent/agent-tools.ts` (`AGENT_TOOL_DEFINITIONS` ~L34–188 — add tools)
- `src/lib/agent/workspace-context.ts` (`buildAgentSystemPrompt` ~L18–166 — inject capability)
- `src/lib/ai/ai-avatar-models.ts` (`PRESET_AVATARS` ~L123, limits) + `video_voices` (voice slugs)
- avatar REST routes (exist, JSON-friendly — reuse, no changes needed): `POST /api/ai-avatars`, `GET /api/ai-avatars/[id]`, `GET /api/ai-avatars`, `DELETE /api/ai-avatars/[id]`, `POST /api/ai-avatars/generate-portrait`
- `__tests__/lib/agent/agent-tools.test.ts` (extend)

**Approach (KTD7):** Add `generate_avatar` (`avatarSource` restricted to `preset`/`generated`; preset id from `PRESET_AVATARS`, voice slug from active `video_voices`) and `get_avatar_status`; optionally `list_avatars` / `delete_avatar`. Inject avatar capability, available voice slugs, and preset ids into `buildAgentSystemPrompt`. The `upload` source is **not** exposed (consent attestation is human-only per CLAUDE.md). Mirror the executor pattern of an existing tool (e.g. `render_video`).

**Test scenarios:**
- `generate_avatar` with a valid preset + voice slug → calls `POST /api/ai-avatars`, returns `{id,status}`.
- `generate_avatar` with `avatarSource:'upload'` → rejected by the tool (human-only). *(Covers the consent invariant.)*
- `generate_avatar` with an unknown preset id or inactive voice slug → validation error, no submit.
- `get_avatar_status` polls a generation id and returns terminal/in-progress state.
- System prompt includes avatar capability + at least one preset id and voice slug (snapshot/contains assertion).

**Verification:** an agent run can submit and poll an avatar generation end-to-end (preset path); `upload` path is unreachable from the agent surface.

---

## Risks & Dependencies

- **U1 touches prod (green-dog).** Mitigation: read-only probe first; revoke only probe-confirmed offenders; all callers verified service-role; statements captured as a migration. Owner approved automated execution.
- **U2 false-positive risk** — a too-strict video content-id could void legit reuploads. Mitigation: content-id derived from bytes/etag that survive the CDN→Supabase swap; explicit reupload-reconcile test case.
- **U4 fail-closed regression risk** — a checkpoint bug could let a tampered pre-checkpoint row publish. Mitigation: the periodic full verify (anchor/cold path) still walks genesis; test asserts which path catches sub-checkpoint tampering.
- **U3 is the largest unit** and depends on the compliance check being callable from a cron context. Mitigation: model strictly on the existing `feed-cluster` cron; bounded batch + `maxDuration`.
- **CLAUDE.md migration convention** — `story_*` migrations are hand-run by Ken; the migrations here are compliance/credit/feed (not `story_*`) and U1 is owner-approved for automation. Confirm with Ken before applying any migration that isn't U1's revoke if uncertain.
- **Cross-cutting:** no two units edit the same file except within a track; U4 and U2 both touch `gate.ts`/compliance libs — sequence U2 before U4 to avoid churn.
- **`rpc-guard` is now zero-tolerance (PR #278, merged 2026-06-23).** The `scripts/lint/rpc-trycatch-baseline.json` baseline is empty — any **new** `.rpc()` call wrapped in a `try/catch` (likely in U1's verification harness, U2's gate changes, and U3's feed-build cron's compliance-screen/insert RPCs) MUST carry an inline `rpc-trycatch-ok: <reason>` annotation with a checked `{ error }`, or CI fails. Mirror the annotation style now in `src/lib/credits/refund-avatar-credits.ts`.

---

## Sources & Research

All findings verified on `main`, 2026-06-24, by four parallel read-only investigations:
- Audit chain (#264/#265/#266): `gate.ts` hash exclusion + 8 `onContentEdited` call sites; `audit-store.ts` full-genesis load (no `seq` WHERE); `compliance_audit_chain_head` schema.
- Compliance misc (#267/#268/#269): three raw `.in()` sites; `queryInChunks` absent as a util; `xmlWrapOverride` test-only; U8 builder absent (nothing writes `feed_idea_cards`).
- Security (#270): probe script present; `deduct_credits`/`refund_credits` already fully revoked; `promote_master_to_definitive` missing `anon`; `replace_current_editorial_guideline_version` missing `anon`+`authenticated`; all callers service-role.
- Avatars (#273/#274/#275): zero avatar agent tools; read-then-act gates at route.ts L124–148; `withAdvisoryLock` and idempotent `refundAvatarCredits` both available.
- **Live prod probe (2026-06-24, execution):** `revoke-probe.sql` run against green-dog returned **11** offenders — 5 trigger functions, 4 identity RPCs (incl. legacy singular `deduct_credit`/`refund_credit`), 2 lease RPCs. No prod writes made; revoke not yet applied. Folded into KTD1 / U1.
- **PR #278 (merged 2026-06-23, credits RPC try/catch triage, closes #277):** changed `refundAvatarCredits`/`refund-video-credits` to return `false` + log on RPC error (affects U7); removed the only app caller of singular `refund_credit` (strengthens U1 safety); made `rpc-guard` zero-tolerance (new cross-cutting constraint on U1/U2/U3).
- Reference docs: `docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md`; `docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md` (U8 spec).
