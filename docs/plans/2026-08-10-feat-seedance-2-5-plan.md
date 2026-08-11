# ENG-289 — Seedance 2.5 token-priced delivery plan

## Outcome

Add `seedance-2-5` / `dreamina-seedance-2-5-260628` as a 720p Seedance family variant with multimodal references, conservative upfront credit reservation, and exactly-once terminal reconciliation from BytePlus `usage.total_tokens`.

This branch is intentionally stacked on `feat/seedance-2-0-variants` while ENG-260 / draft PR #547 is open. It must keep Seedance 2.5 out of PR #547 and rebase onto current `main` after ENG-260 merges.

## Current evidence

- A live request succeeded on 2026-08-07 as task `cgt-20260807152839-r7hmf`: 720p, 16:9, 11 seconds, 24 fps, generated audio, MP4 output.
- Provider pricing is $6.40/M output tokens when any accepted `reference_video` is present and $10.70/M output tokens without video input.
- Terminal task responses expose `usage.total_tokens`.
- The provider supports 480p/720p. Product launch remains 720p-only to preserve the HD quality floor established by ENG-260.
- ENG-260 has completed one of eight paid measurements. Its Standard 720p/video-input run cost $0.17767/output-second and lost approximately 6.4% at 1 credit/second and $0.167/credit. Therefore this plan must not assume the existing model-agnostic rate is commercially safe.

## Scope boundaries

Included:

- Model registration, grouping metadata, provider mapping, and 720p-only validation.
- Existing compatible Seedance multimodal reference flows.
- Input-tier classification based on presence of an accepted reference video.
- Upfront reservation, terminal usage persistence, and idempotent reconciliation.
- Failure/refund/retry/missing-usage behavior.
- Forward database migration, UI estimate language, derived help facts, and tests.
- Paid measurement evidence and final credit-margin decision in ENG-289.

Excluded:

- ENG-260's Standard/Fast/Mini pricing decisions.
- 480p product output.
- 1080p or 4K until official support and live evidence exist.
- Adding 2.5 to PR #547 or merging either feature PR from these worktrees.

## Approved billing contract

The current product deducts a fixed integer `credit_cost` before submission and refunds that stored amount on failure. Seedance 2.5 is token-priced, so implementation requires two explicit amounts:

1. `reservedCredits`: conservative pre-submit amount shown to and authorized by the user.
2. `finalCredits`: terminal amount derived from verified `usage.total_tokens`, the correct input tier, the approved USD-to-credit rule, and upward integer rounding.

- Over-reservation refunds `reservedCredits - finalCredits` exactly once through ENG-260's
  `adjust_ai_video_credits` RPC. Successful adjustments never consume `credits_refunded`.
- Under-reservation is absorbed and recorded; it never causes a surprise additional deduction.
- Missing or malformed usage retains the reservation and remains durably retryable/auditable.
- `credit_cost` is the reservation until settlement and the final net charge afterward. The
  original deduction transaction preserves the reservation evidence, so duplicate reserved/final
  columns and a separate billing ledger are unnecessary.
- Duplicate terminal delivery converges through the adjustment RPC's transaction lock/dedupe plus
  durable reconciliation state and recovery.
- The commercial policy floor is 25% gross margin at $0.167/credit, making the maximum provider
  cost per charged credit $0.12525. Final credits round upward.

Client-supplied reference duration remains estimate metadata and may never independently lower the server reservation or final charge.

## Required measurement matrix

Run six bounded 720p tasks:

| Case | Output duration | Video input | Provider tier |
| --- | ---: | --- | ---: |
| A1 | 4s | No | $10.70/M tokens |
| A2 | 11s | No | $10.70/M tokens |
| A3 | 30s | No | $10.70/M tokens |
| B1 | 4s | Yes | $6.40/M tokens |
| B2 | 11s | Yes | $6.40/M tokens |
| B3 | 30s | Yes | $6.40/M tokens |

For each case attach to ENG-289: task ID, request shape, output duration, reference-video duration, audio setting, terminal status, `usage.total_tokens`, rate tier, total USD cost, USD/output-second, candidate reservation/final credits, and gross margin at $0.167/credit. The existing successful 11-second task may fill a case only if its terminal usage is still retrievable.

## Implementation steps

1. **Capture baseline and decision fixtures.** Add failing tests for the registry entry, 720p-only capability, input-tier classification, estimate/final-charge separation, and duplicate terminal delivery. Keep provider USD rates separate from commercial credit policy.

2. **Register the model without exposing it prematurely.** Extend `src/lib/ai/ai-video-models.ts` with internal ID `seedance-2-5`, provider model ID `dreamina-seedance-2-5-260628`, Seedance family metadata, multimodal capabilities, 720p-only resolution, and an explicit feature/readiness gate until pricing is approved.

3. **Validate before billing.** Extend `src/app/api/ai-videos/route.ts` so unsupported resolutions, malformed references, and inconsistent reference metadata fail before reservation or provider submission. The server, not the client, determines whether the request belongs to the with-video tier.

4. **Submit and capture usage defensively.** Reuse `submitSeedance2Job` / polling behavior in `src/lib/ai/ai-video-providers.ts` only where the 2.5 API contract matches. Parse `usage.total_tokens` as a finite non-negative integer from terminal responses and preserve raw provider identifiers needed for audit without persisting secrets or signed URLs.

5. **Introduce the smallest reusable billing seam.** Extend the existing `calculateVideoCreditCost` path rather than creating a parallel pricing subsystem. Separate request-time reservation from terminal reconciliation while keeping fixed-price models behaviorally unchanged. Use one authoritative input-tier classifier across UI estimate, server reservation, webhook, poller, retry, and refund paths.

6. **Make reconciliation recoverable and idempotent.** Reuse ENG-260's atomic
   `adjust_ai_video_credits` RPC. Persist only provider token usage, immutable input tier, pricing
   policy version, reconciliation status, and reconciliation timestamp. Add recovery for completed
   rows left pending by a crash or transient failure. Preserve `credit_cost` as the refund source.

7. **Migrate safely.** Add nullable reconciliation metadata and a forward migration that widens the
   live model constraint without deleting production-only values. Probe the live constraint first.
   Do not replace ENG-260's adjustment RPC or add a separate billing table.

8. **Update product surfaces.** Add Seedance 2.5 beneath the Seedance family selector, show 720p only, label the pre-submit credit value as an estimate, and explain that reference-video input affects final provider pricing. Generate help copy from registry/pricing policy rather than duplicating rates.

9. **Run the paid matrix and finalize policy.** Record all six cases in ENG-289, select a reservation rule with positive margin at $0.167/credit, lock over/under-reservation behavior, and only then remove the readiness gate.

10. **Rebase and verify.** After PR #547 merges, rebase this branch onto latest `main`, remove inherited ENG-260 diff from the eventual PR, resolve shared pricing conflicts deliberately, and rerun all focused and repository gates.

## Acceptance criteria

- `seedance-2-5` maps exactly to `dreamina-seedance-2-5-260628` and appears only under the Seedance family.
- Only 720p is accepted; unsupported resolution fails before any credit mutation.
- Presence of an accepted reference video selects $6.40/M tokens; otherwise $10.70/M tokens.
- The six paid cases and raw terminal usage evidence are attached to ENG-289.
- Reservation and final-credit calculations are deterministic, upward-rounded, and profitable at $0.167/credit under the approved measurement envelope.
- The user sees an estimate before submission and the final reconciled amount afterward.
- Webhook/poller duplicates, retries, timeouts, provider failures, missing usage, and refunds cannot double-charge or double-refund.
- Client duration metadata cannot reduce the authoritative server charge.
- Database changes preserve all existing model IDs and expose no sensitive billing/provider data through owner-readable rows.
- Fixed-price video models retain their existing behavior unless ENG-260 separately changes it.
- Focused unit/API/reconciliation/UI/migration tests, TypeScript, static checks, RPC guard, and `git diff --check` pass.
- The eventual PR targets `main`, contains no ENG-260 commits after rebase, and remains Draft until pricing evidence is complete.

## Verification sequence

1. Registry/capability and model-provider tests.
2. API validation and pre-deduction rejection tests.
3. Input-tier and reservation calculation tests.
4. Webhook/poller race, reconciliation, retry, missing-usage, and refund tests.
5. Migration preflight/verification against all current model IDs plus one unknown ID.
6. UI selector and estimate-language checks.
7. TypeScript, lint/static checks, production RPC guard, focused suite, and diff check.
8. Paid six-case provider matrix with evidence attached to ENG-289.
9. Post-ENG-260 rebase verification and final PR diff inspection.

## Risks and mitigations

- **Token usage varies materially.** Use measured evidence and conservative reservation; do not infer cost from list rates alone.
- **Under-reservation causes loss or surprise charges.** Decide the policy explicitly before coding and cap supported settings until evidence is sufficient.
- **Webhook and poller race.** Enforce reconciliation with a database CAS/idempotency key, not process memory.
- **Stacked branch pollutes the eventual PR.** Rebase after ENG-260 merges and verify the merge-base/diff before opening or updating the 2.5 PR.
- **Shared pricing code changes during ENG-260.** Defer final integration until its rate matrix lands; keep early work to contracts, fixtures, and isolated 2.5 behavior.
- **Live constraint drift.** Probe and widen; never replace from a stale hard-coded list without preserving observed production values.

## Tracking

- Linear: ENG-289
- Related dependency: ENG-260
- Branch: `feat/seedance-2-5`
- Worktree: `a47-seedance-2-5`
- Base until ENG-260 merges: `feat/seedance-2-0-variants`

## Stop condition

The branch is review-ready only after the six-case evidence, commercial policy, reconciliation implementation, migrations, automated verification, post-ENG-260 rebase, and clean PR diff are complete. Do not merge from this worktree.
