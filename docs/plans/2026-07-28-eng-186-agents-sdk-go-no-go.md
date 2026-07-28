# ENG-186 — Mission Control routing traces + Agents SDK evaluation

**Date:** 2026-07-28  
**Ticket:** ENG-186  
**Status:** Spike complete — no production runtime migration

## Summary

This spike ships three deliverables against ENG-186:

1. **Structured decision ledger (Scope A)** — `agent_route_decisions` table plus `evaluateVideoRoutePolicy()` / `persistRouteDecision()` wired into `executeGenerateVideo` before any paid work. Decisions store application-level rationale, stable reason codes, evidence signals, confidence, and policy versions — never chain-of-thought. Execution records `outcome` + `outcome_route` and fails closed on route mismatch.
2. **Routing evaluation harness (Scope B)** — versioned corpus `corpus-v1.ts` and `evaluateRoutingCorpus()` reporting route accuracy, clarification accuracy, high-confidence wrong-route rate, reason-code validity, evidence grounding, and a confusion matrix. Runnable via `npm run test:run -- src/lib/agent/routing`.
3. **Agents SDK compatibility spike (Scope C)** — `sdk-spike/agents-sdk-router.ts` probes package availability and documents integration constraints. Live OpenRouter invocation is optional (env-gated).

## Scope A — Decision ledger

| Field | Source |
| --- | --- |
| `decision_type` | `video_route` |
| `selected_route` | `evaluateVideoRoutePolicy().selectedRoute` |
| `candidate_routes` | Normalized scores for avatar / single_scene / multi_scene |
| `reason_codes` | Stable enum (`avatar_feasible`, `script_over_avatar_cap`, …) |
| `evidence` | Grounded signals (`script_length_N`, `explicit_format_scene`, …) |
| `missing_information` | e.g. `spoken_script_for_avatar`, `video_length_or_format_intent` |
| `confidence` | Margin-based score with ambiguity penalty |
| `model_id` | `rule-based` (deterministic policy) |
| `prompt_version` | `generate-video-tool-v1` |
| `routing_policy_version` | `video-route-v1` |
| Linkage | `workspace_id`, `task_id`, `conversation_id`, `tool_call_id` |

Sensitive-data posture:

- Persisted `decision_input` contains **lengths and flags only** (no raw script/prompt text).
- `redactSensitiveRoutingText()` and `redactUrlForAudit()` utilities are tested.
- RLS: workspace owner/staff SELECT; writes via `service_role` only.

Route verification:

- `assertExecutedRouteMatches()` runs before branch execution.
- `recordRouteDecisionOutcome()` stamps `succeeded` / `failed` / `route_mismatch`.
- Durable `generate_video` route checkpoint now carries `decisionId`.

## Scope B — Evaluation harness

Corpus v1 covers avatar, single-scene, multi-scene, cap overflow, explicit scene override, and ambiguous clarification cases.

Current results (rule policy `video-route-v1`):

- Route accuracy: **100%** on corpus v1
- Clarification accuracy: **100%**
- High-confidence wrong-route rate: **0%**
- Reason-code validity: **100%**
- Evidence grounding: **100%**

Replay determinism: the harness calls `evaluateVideoRoutePolicy()` directly from frozen corpus inputs — repeated runs are byte-stable for route selection.

## Scope C — Agents SDK go / no-go

| Criterion | Finding |
| --- | --- |
| Claude via OpenRouter tool calling | **Possible** with `OpenAI` client `baseURL: https://openrouter.ai/api/v1` + `OpenAIChatCompletionsModel` custom provider |
| Streaming / lifecycle events | SDK supports traces; A47 already has `agent_task_events` + effect ledger |
| Stable tool-call identity across retry/resume | **Already owned by Supabase** (`tool_call_id` CAS) — SDK idempotency is insufficient alone |
| Trace export / custom processors | SDK advantage for dev-time traces; not a replacement for Supabase audit store |
| Sensitive-data filtering | Must remain server-side (this spike’s redaction helpers) |
| Workspace auth, tool policy, credits, exactly-once | **Must stay in A47 runtime** — not movable to SDK |
| ENG-19 durable runtime fit | SDK runner would duplicate WorkflowAgent orchestration without reducing risk |
| Latency / cost | Rule policy is ~0 ms and $0; SDK adds model latency for routing that is already deterministic |

### Decision: **Partial go**

- **Adopt:** structured decision ledger + evaluation harness on the **existing** WorkflowAgent runtime (shipped in this PR).
- **Do not adopt (yet):** replacing the custom loop with OpenAI Agents SDK as the production Mission Control runner.
- **Optional later:** SDK trace processors for local/debug sessions only, with Supabase remaining canonical.

Rationale: video routing is deterministic and safety-critical (paid avatar path, storyboard review gate). The SDK adds orchestration value for *model-driven* routing, but ENG-186’s first consumer is **observability and regression testing**, which the ledger + harness satisfy without destabilizing ENG-19.

## Acceptance checklist

- [x] Saved conversation inputs can be replayed through the routing harness deterministically
- [x] Route selections produce schema-valid persisted decisions linked to tool calls (when `toolCallId` present)
- [x] Operators can query why a route was selected via `reason_codes` + `evidence`
- [x] Sensitive-data behavior documented and tested
- [x] Written go/no-go comparing current runtime vs SDK
- [x] No automatic production migration to SDK

## Follow-ups (out of scope)

- Apply migration `20260728120000_agent_route_decisions.sql` to production
- Mission Control UI surfacing `agent_route_decisions` for operators
- Expand corpus with real conversation exports from staging
- Optional live SDK integration test behind `OPENROUTER_API_KEY`
