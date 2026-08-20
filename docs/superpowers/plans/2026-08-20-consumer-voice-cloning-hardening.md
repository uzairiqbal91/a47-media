# Consumer Voice Cloning Residual Hardening Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` to implement this plan one task at a time, with a fresh implementer and an independent reviewer for each task. Use `superpowers:test-driven-development` for every production change.

**Goal:** Close the remaining merge-blocking billing, reconciliation, storage-migration, rollout, and multi-attempt recovery gaps found after the consumer voice-cloning implementation.

**Architecture:** Preserve the existing clone-domain billing ledger and safe DTO boundary, but make every billing transition explicit, atomic, and fenced. Treat legacy sample coordinates as untrusted input until validated against their owner. Represent pending clone attempts as a collection reconstructed from durable server state instead of a single browser-only value.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase/Postgres, Vitest, Testing Library.

## Global constraints

- Do not deploy, push, apply remote migrations, call the voice provider, or delete Storage objects during this local hardening cycle.
- Keep the clone creation price fixed at five credits and generation billing unchanged.
- Service-only billing and reconciliation RPCs must revoke `PUBLIC`, `anon`, and `authenticated`, granting only `service_role`.
- Never infer an external provider result. Definite pre-provider failures release a reservation; uncertain provider outcomes remain held until an explicit fenced resolution.
- Unresolved billing rows cannot be user-deleted.
- Immutable audit history must survive account deletion without blocking the `auth.users` lifecycle.
- A migration manifest may only name the row owner's expected legacy source prefix and must never trust a mutable raw path from an authenticated row.
- Legacy source objects remain intact through the rollback window; deletion is a later, explicit phase.
- Reuse the existing billing ledger, API routes, safe clone mapper, `VoiceLibrary`, and `VoiceStudio`; do not add dependencies or parallel subsystems.

## Task 1: Repair and complete the clone billing state machine

**Files:**
- Modify: `supabase/migrations/20260818000600_voice_clone_billing_ledger.sql`
- Create: a new additive migration under `supabase/migrations/` for deployed-database compatibility; do not rewrite history as the only fix
- Modify: `src/app/api/voices/route.ts`
- Modify: `src/app/api/voices/[id]/route.ts`
- Modify: `src/app/api/cron/reap-stranded-tasks/route.ts`
- Modify: `src/app/api/voices/__tests__/route.test.ts`
- Modify: `src/app/api/voices/__tests__/id-route.test.ts`
- Modify: `src/app/api/cron/reap-stranded-tasks/route.test.ts`
- Modify: `__tests__/integration/voice-clone-billing-ledger.test.ts`
- Modify: `docs/runbooks/voice-clone-provider-reconciliation.md`
- Modify: `src/types/database.ts` if generated RPC/table types change

**Required invariants:**
- A claimed `commit` action can be completed with the claim token even after the claim marker is written; lease expiry cannot reinterpret that same accepted provider outcome as `release`.
- Claim completion validates clone ID, owner, action, token, and current lease/state in one transaction.
- Missing provider configuration, a deadline exhausted before the provider request begins, and definite authentication rejection release the reservation and cleanup coordinates; only genuinely uncertain calls enter `reconciliation_required`.
- Add service-only, idempotent terminal resolution paths for `reconciliation_required`: confirmed provider success commits the five-credit charge, and confirmed absence releases it. Record an immutable event for each resolution.
- User DELETE returns a controlled conflict for unresolved billing states and never removes the row required for reconciliation.
- Account deletion anonymizes or nulls the audit subject while preserving immutable billing events; it must not be blocked by conflicting cascade/restrict/immutability rules.

- [ ] Add failing real-Postgres tests that claim an accepted clone and execute the commit, then prove a later lease expiry cannot release it.
- [ ] Add failing real-Postgres tests for explicit success/absence reconciliation, wrong owner/token/action, idempotent replay, and unresolved user deletion.
- [ ] Add a failing real-Postgres test deleting an auth user with reservation/event history and assert audit events remain without identifying the deleted user.
- [ ] Add failing route tests proving each definite pre-provider failure releases, while a transport ambiguity remains reserved for reconciliation.
- [ ] Run the focused tests and record the RED failures in the task report.
- [ ] Implement the smallest additive SQL/API changes that make the tests pass, including complete RPC privilege revocations and regenerated types.
- [ ] Run focused unit tests, the full voice-clone Postgres integration set, the RPC guard, and `git diff --check`.
- [ ] Write the task report, self-review money/state transitions, and commit only this task.

## Task 2: Make legacy sample migration tenant-safe and rollback-safe

**Files:**
- Modify: `scripts/migrate-voice-clone-samples.ts`
- Modify: `scripts/__tests__/migrate-voice-clone-samples.test.ts`
- Modify: `__tests__/integration/voice-clone-rollout.test.ts`
- Modify: `docs/runbooks/voice-clone-private-storage-rollout.md`
- Modify: the additive/finalizer migration files referenced by that runbook when needed

**Required invariants:**
- Manifest preparation fetches `publisher_id` and accepts only a canonical legacy path owned by that publisher. Reject another tenant's prefix, stock/shared paths, traversal-like segments, and malformed coordinates before any copy or checksum entry is produced.
- The immutable manifest checksum covers clone ID, owner ID, source bucket/path, destination bucket/path, size, content type, and object checksum.
- Apply and delete phases revalidate the manifest entry and the current row/owner binding. A changed or missing row fails closed; it never broadens the deletion target.
- The runbook freezes both API writes and direct authenticated table writes before the final manifest is prepared, or uses an equivalent database-enforced freeze. An API-only freeze is insufficient.
- Deploy the dual-read/private-compatible application before cleanup. Keep legacy sources for a documented rollback window. Source deletion happens only after canary verification and rollback expiry; rollback before deletion requires no restoration, and rollback after deletion includes an explicit tested restoration procedure.

- [ ] Add failing script tests for cross-tenant paths, stock paths, malformed paths, owner/path mutation after manifest creation, deleted rows, and checksum-field tampering.
- [ ] Add a failing rollout integration test that proves authenticated direct mutation is blocked during the frozen phase and restored/removed according to the finalizer contract.
- [ ] Update the script and migrations minimally; do not perform real Storage deletion.
- [ ] Rewrite the runbook as an ordered two-phase rollout with exact probes, stop conditions, rollback window, and restoration sequence.
- [ ] Run the focused script and rollout tests, full voice-clone Postgres integration set, RPC guard, and `git diff --check`.
- [ ] Write the task report, self-review every destructive coordinate and rollout step, and commit only this task.

## Task 3: Recover every pending clone attempt in the consumer UI

**Files:**
- Modify: `src/components/ai-voice/VoiceStudio.tsx`
- Modify: `src/components/ai-voice/VoiceLibrary.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceStudio.test.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceLibrary.test.tsx`
- Modify: `src/app/dashboard/ai-voice/page.tsx` only if the existing safe initial DTO needs wiring changes

**Required invariants:**
- Replace the singular pending clone with a map keyed by clone ID; starting a second attempt never removes the first attempt's reconciliation affordance.
- Reconstruct pending/registering/reconciliation UI from safe server rows on first render and every refresh, including after a full reload with no browser memory.
- Each ambiguous row has its own polling budget and accessible “Check again” control. Resolving one row does not stop, select, or clear another.
- Terminal ready/failed rows leave the pending collection deterministically; selection revision fencing remains intact.
- No provider ID, storage path, raw provider error, or billing internals enter browser props.

- [ ] Add failing tests for two overlapping ambiguous attempts, one resolving while the other remains pending, full reload reconstruction, per-row manual retry, and terminal cleanup.
- [ ] Run the focused tests and record RED.
- [ ] Implement the collection state by extending the existing components and safe DTO; do not add a second data-fetching subsystem.
- [ ] Run the focused component/page suites, accessibility assertions, and `git diff --check`.
- [ ] Write the task report, self-review async cleanup and stale callbacks, and commit only this task.

## Task 4: Final verification and independent review

**Files:**
- Create: `.superpowers/sdd/2026-08-20-consumer-voice-cloning-hardening/final-report.md`
- Create: `.superpowers/sdd/2026-08-20-consumer-voice-cloning-hardening/final-review.md`

- [ ] Run all focused voice-clone unit suites.
- [ ] Run the full unit suite once with bounded workers; isolate any runner startup timeout without hiding assertion failures.
- [ ] Replay the complete local Postgres migration chain and run all voice-clone integration suites.
- [ ] Run the RPC privilege guard, standalone TypeScript comparison against the recorded baseline, production build with safe placeholder environment values, and `git diff --check`.
- [ ] Verify the worktree contains no remote mutations, provider calls, Storage deletions, or deployment changes.
- [ ] Dispatch one independent read-only reviewer over the whole follow-up diff. Fix any Critical or Important finding before reporting merge readiness.
- [ ] Report local merge readiness separately from deployment readiness; deployment stays blocked until target migrations, bucket policy probes, authenticated browser verification, and the rollback-window cleanup procedure are executed with explicit authority.

