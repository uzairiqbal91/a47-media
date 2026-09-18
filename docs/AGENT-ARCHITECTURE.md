# Agent Architecture

Last updated: August 24, 2026

The production agent runtime is WorkflowAgent on Vercel Workflow, backed by Supabase task, message, wait, approval, event, and effect-ledger tables. One human chat instruction creates one durable `agent_tasks` row and one Workflow run. The browser streams through the A47 task ID, not a vendor run ID, so work can continue after the initiating browser disconnects.

WorkflowAgent is the only active agent runtime. The request-bound loop, developer spike workflow, spike API routes, and spike UI are removed; there is no feature flag or workspace selector that can reactivate a second chat runtime.

> **Retired media routes:** Reels/Paper Explainer and AI Avatar destinations are retired and unsupported as of August 20, 2026. Their tool registrations, route-decision values, effect handlers, approvals, and records remain documented because legacy code still exists pending safe removal. Do not enable or extend these destinations for new product work. Existing safety controls remain mandatory for incident containment, data preservation, security, and removal. The supported agent-native `single_scene` and `multi_scene_storyboard` video routes are separate from the retired Story Studio dashboard/domain.

## Runtime Flow

```text
Operator message
  -> POST /api/agent/[workspaceId]/chat
  -> create/bind agent_conversation, agent_message, agent_task
  -> dispatch WorkflowAgent run
  -> bind external_run_id to the A47 task
  -> stream UI chunks through /tasks/[taskId]/stream
  -> persist assistant/tool events to Supabase
  -> wait for approval/input/effect observation when needed
  -> mark completed, failed, cancelled, or needs_reconciliation
```

The chat UI uses `src/lib/agent/client/a47-workflow-chat-transport.ts`, an A47 wrapper around `WorkflowChatTransport`. It stores only:

- A47 task ID,
- conversation ID,
- stream tail index.

It never stores raw vendor run IDs. Reconnect maps the A47 task ID to `/api/agent/[workspaceId]/tasks/[taskId]/stream`.

`ChatPanel` posts through `createA47WorkflowChatTransport`, consumes AI SDK `UIMessageChunk` events in `consumeWorkflowStream`, and reconciles persisted `agent_messages` at turn end. For the ENG-188 keep-list, phased UX roadmap, and PR #471 supersession notes, see [Mission Control agent chat revamp](plans/2026-07-27-eng-188-mission-control-agent-chat-revamp.md).

## Tool Surfaces

**Get up to speed:** [TOOL-CATALOG.md](./TOOL-CATALOG.md) (short). Then this table. Then `src/lib/agent/tool-registrations.ts`.

The canonical catalog is `src/lib/agent/tool-registrations.ts` (assembled by `src/lib/agent/tool-registry.ts`). It declares **22 tools**. Chat is offered only `catalogStatus: 'active'` tools that workspace policy also allows.

Add, hide, retire, or customize a tool on the `register({...})` entry: `label`, `availability`, `catalogStatus`, `headless`, schemas, credits, approval, retry, and operation keys. Adapters, operator labels, unattended-run strips, and prompt capability lines derive from that entry.

Avatar tools remain registered (`catalogStatus: 'hidden'`) pending safe removal. They are not offered to the model. Handlers stay for replay and for `generate_video`'s internal avatar route.

| name | catalogStatus | notes |
| --- | --- | --- |
| `research_topic` | active | live web research |
| `search_articles` | active | library search |
| `generate_full_pipeline` | active | text / carousel / image / audio |
| `edit_carousel_image` | active | Seedream slide edit |
| `get_workspace_status` | active | |
| `review_content` | active | |
| `list_content_feed` | active | |
| `publish_content` | active | `gated` + headless-forbidden; publishes through `publishContentOutputHeadless` (ENG-536), the one server-side publisher shared with `/api/social/post` and the daily routine. It never writes `content_output_posts` itself and never sets `review_status = 'published'` — no social publish surface does; `content_output_posts.status` is the social truth and settlement (webhook / poll cron) moves it. |
| `get_video_assembly` | active | |
| `reorder_video_scenes` | active | |
| `render_video` | active | |
| `generate_video` | active | |
| `generate_avatar` | hidden | retired product; still executable internally |
| `get_avatar_status` | hidden | |
| `list_avatars` | hidden | |
| `delete_avatar` | hidden | |
| `resolve_partial_video` | active | |
| `reframe_as_opinion` | active | headless-forbidden |
| `read_image_url` | active | |
| `read_attachment` | active | Vision-reads an image the operator attached (or a brand-kit asset). Context only, never a source. |
| `watch_video` | active | |
| `remember_desk_habit` | active | headless-forbidden |
| `complete_task` | active | `always` on |

Workflow adapters are built by `src/workflows/agent-tool-adapters.ts` from the offered set. Workspace policy is loaded in the same durable prompt step as the system prompt — not a second checkpoint. Executor handlers are aggregated by `src/lib/agent/effects/handlers/default.ts`. Parity is enforced by `__tests__/agent/agent-tool-parity.test.ts`.

## Execution Classes

| Class | Executes Where | Examples |
| --- | --- | --- |
| `read` | Control plane | `search_articles`, `get_workspace_status`, `list_content_feed` |
| `local_cas` | Control plane | `review_content`, `reorder_video_scenes` |
| `control` | Workflow/control plane | `complete_task` |
| `external_effect` | Embedded executor or optional isolated executor | `research_topic`, `publish_content`, `delete_avatar` |
| `async_effect` | Embedded/isolated executor + observation | `render_video`, `generate_video`, `generate_avatar`, `resolve_partial_video` |

Local tools may intentionally have no executor handler. Effect tools must have one default executor handler.

## Approval And Input Waits

Approvals and user input use private hook tokens derived server-side from:

- task ID,
- wait type,
- wait sequence,
- `AGENT_WAIT_TOKEN_SECRET`.

Browsers receive only safe wait summaries:

- approval ID,
- safe action summary,
- quoted max credits,
- wait sequence for user input.

Approval decisions go through `/api/agent/[workspaceId]/approvals/[approvalId]/decision`. User input goes through `/api/agent/[workspaceId]/tasks/[taskId]/input`. Neither route accepts or exposes hook tokens.

`publish_content`, legacy destructive avatar deletion, and accepting partial video output require exact action-bound approval. Retirement does not weaken approval requirements while the legacy avatar path remains executable. The action hash binds current resource versions, platform/account, and quoted credits.

## Work That Runs Outside The Agent Runtime (ENG-532)

The daily editorial routine's morning run is a deterministic pipeline, not an agent turn. It claims a `daily_plans` row, assembles a pack of reads, makes exactly one structured `callOpenRouter` completion, validates that answer against the pack, and writes the plan. There is no `agent_tasks` row, no tool loop, and therefore no `ask_operator` — which is how the routine's "an unattended run must never ask a human mid-flight" requirement is met structurally rather than by instruction. The human's decision point is the plan row itself: the Today card renders it, the client answers it, and the deadline sweep acts on what is recorded there.

It calls the same charged trend scan the agent tool does, through `scanTrendingForWorkspace` in `src/lib/agent/scan-trending-service.ts`. The `scan_trending` agent tool stays `headless: 'forbidden'`: that ban is about a paused agent holding a list of leads with nobody to pick from it, and a pipeline that writes a row has a reader. See `src/lib/editorial/morning-run.ts`.

## The Execution Run And The Sweep (ENG-534 + ENG-537)

The routine's EXECUTION run is the opposite arrangement: it IS an agent turn, dispatched by `/api/cron/editorial-sweep` through `runWorkspaceAgentTurn` with `triggerType: 'automation'` and `HEADLESS_FORBIDDEN_TOOLS`, one piece at a time per workspace. It carries a second standing order beside `HEADLESS_DIRECTIVE` — `EXECUTION_DIRECTIVE` in `src/lib/editorial/sweep/execution-directive.ts`, which names the exact format, headline, angle and source URLs and forbids substituting any of them — and its `clientRequestId` is `uuidv5(item.id)`, so a re-dispatch after a crash is handed the task that already exists rather than generating (and charging for) the piece twice. `HEADLESS_DIRECTIVE` itself is untouched: the two arrive together and do not conflict. A `clip_reel` pick skips the agent entirely and is composited inline; when the clip cannot be used the piece falls back to a carousel, and the swap is recorded as a `format_fallback` event and shown on the card rather than substituted silently.

The turn's authority is a decision already RECORDED on the plan row. `daily_plans.confirmation_kind` is `human` or `silence`, and at 11:00 client-local the deadline sweep confirms an unanswered card with the two narrowings that make that safe — an untouched risk-flagged pick is held, and silence may queue no more than `silence_cap`. When the turn finishes, the sweep locates the piece it made through `runs.metadata->>agent_task_id` (stamped at the one `runs` insert; `runs.conversation_id` cannot do this job because it is conversation-grained and client-updatable), ENFORCES the planned format against the row, and only then stamps `content_outputs.review_status = 'approved'` with `reviewed_by` set to the person who actually decided. Nothing the model produced is an input to that approval, which is what keeps `auto-approve-removed.test.ts` (ENG-267) true: what that test forbids is the agent clearing its own gate. A REGULATED workspace is never stamped — its approval belongs to an independent human approver through the compliance gate — so its pieces are held at their slot and the client is told. The agent's own `publish_content` tool stays `gated` + `headless: 'forbidden'` throughout; publishing happens from the sweep, at the slot time, through `publishContentOutputHeadless`. See `src/lib/editorial/sweep/`.

## Effect Executor

The effect executor is an execution layer, not necessarily a second deployment. By default, the control plane calls `executeDefaultAgentEffectCommand()` in-process. When `AGENT_EFFECT_EXECUTOR_URL` is configured, the control plane instead sends the same typed command to `/api/internal/agent-effects` on an isolated deployment, where the route verifies Vercel OIDC before calling the shared default executor.

Executor command safety:

- command schema versioned by `AGENT_EFFECT_PROTOCOL_VERSION`,
- task must be `workflow-agent-v1`,
- actor reauthorization runs for every side effect,
- workspace tool policy is rechecked,
- approval is revalidated against the current action,
- deterministic ledger identity prevents duplicate paid submissions,
- submitted effects are observed instead of resubmitted.

`src/lib/agent/effects/default-executor.ts` is the single audited composition root for provider handlers in both modes. `executeAgentEffectCommand()` owns the `PostgresEffectLedger` and all authorization and policy checks. Workflow and public agent routes cannot import provider handlers or the ledger directly; `scripts/verify-agent-runtime-boundaries.mjs` enforces that boundary.

## Cancellation

Stop is two-phase:

1. Browser calls `/api/agent/[workspaceId]/tasks/[taskId]/cancel`.
2. UI aborts only its local stream reader.

The task enters `cancelling`. It is marked `cancelled` only when the cancellation settlement proves every effect is terminal and no effect is indeterminate. Unresolved effects move the task to `needs_reconciliation`.

## Reconciliation

`/api/cron/agent-reconcile` runs every minute under `CRON_SECRET`. It repairs known cross-system windows:

- committed task with no run dispatch,
- unbound candidate run,
- terminal Workflow state missing from DB,
- approval/input wake retry,
- stale pre-submit claim reclaim,
- submitted effect observation,
- cancellation settlement,
- stale capacity release,
- Mission Control escalation.

The reconciler never resubmits an external provider effect.

## Mission Control

Mission Control lists human-actionable agent exceptions across all clients:

- `agent_dispatch_stuck`
- `agent_wait_stuck`
- `agent_effect_indeterminate`
- `agent_cancel_pending`
- `agent_partial_publish`
- `agent_configuration_failed`

Rows link to `/w/[workspaceId]?task=[taskId]` and include safe detail fields only: status/reason/stage/workflow/error identifiers, never hook tokens or raw provider payloads.

## Database Tables

Core tables:

- `agent_conversations`
- `agent_messages`
- `agent_tasks`
- `agent_task_events`
- `agent_approval_requests`
- `agent_task_inputs`
- `agent_runtime.effects`
- `agent_runtime.effect_operations`

Important invariants:

- `agent_tasks.triggered_by` is the human actor.
- `agent_tasks.external_run_id` is server-managed.
- `agent_task_events` are unique by `(task_id, event_key)`.
- approvals are unique by task/tool call/action state.
- task input rows are idempotent by wait sequence and client request ID.
- effect operations are idempotent by canonical tool args and operation key.

## Security

- Workspace authorization is `created_by = actor OR is_staff(actor)` through `resolveWorkspaceActor()`.
- Side-effect executors reauthorize the human actor on every call.
- `agent_config.enabledTools` is enforced in the model tool list and again in executor code.
- `publish_content` is gated and off by default. It publishes through `publishContentOutputHeadless`
  (`src/lib/social/publish-headless.ts`), which is also what `/api/social/post` and the ENG-529 daily
  routine call — one gate stack, three callers. Making that function callable without a browser
  session did NOT lift the tool's ban: an unattended publish is authorized by a recorded human
  decision on a daily plan row, never by a model choosing to call a tool.
- Raw provider request bodies, private args, authorization headers, and hook tokens must not be logged.
- Public agent routes must not import private wait-token or Postgres effect-ledger primitives.

## File Locations

| Purpose | Path |
| --- | --- |
| Workflow turn | `src/workflows/agent-turn.ts` |
| Workflow tool adapters | `src/workflows/agent-tool-adapters.ts` |
| Tool registry | `src/lib/agent/tool-registry.ts` |
| Effect client | `src/lib/agent/effects/client.ts` |
| Effect executor | `src/lib/agent/effects/executor.ts` |
| Default executor composition | `src/lib/agent/effects/default-executor.ts` |
| Default executor handlers | `src/lib/agent/effects/handlers/default.ts` |
| Task store | `src/lib/agent/durable/task-store.ts` |
| Wait resume helpers | `src/lib/agent/durable/waits.ts` |
| Reconciler | `src/lib/agent/durable/reconciler.ts` |
| Editorial execution directive | `src/lib/editorial/sweep/execution-directive.ts` |
| Editorial sweep (execution, publish, settlement) | `src/lib/editorial/sweep/` |
| Chat UI | `src/components/workspace/ChatPanel.tsx` |
| A47 chat transport | `src/lib/agent/client/a47-workflow-chat-transport.ts` |
| Chat route | `src/app/api/agent/[workspaceId]/chat/route.ts` |
| Task stream route | `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts` |
| Executor route | `src/app/api/internal/agent-effects/route.ts` |
| Chat revamp plan (ENG-188) | `docs/plans/2026-07-27-eng-188-mission-control-agent-chat-revamp.md` |
| Runtime runbook | `docs/runbooks/agent-workflow-runtime.md` |

## Mission Control Routing Foundation (ENG-186 — extracted from CLAUDE.md, Aug 2026)

Debugging runbook: [`docs/runbooks/eng-186-routing-debugging.md`](runbooks/eng-186-routing-debugging.md).

### Two-stage routing, existing generators

> **Legacy routing warning:** `paper_explainer` and `avatar` describe retired destinations. They remain below only so engineers can interpret and safely remove the current adapter. They must not be treated as supported routing outcomes or extended. `single_scene` and `multi_scene_storyboard` remain supported agent-native video routes and are not the retired Story Studio product.

Normalized intent first selects `text | carousel | image | audio | video`. `image` is one
picture of any kind — the **Graphic** format (ENG-708): a graphic, an infographic, a diagram, a
cover; stored like a one-slide carousel and painted from a picture brief by
`src/lib/content/render-graphic.ts`. The standalone infographic renderer it replaced is gone.
Non-video routes map to the existing `generate_full_pipeline` modality; video maps to `generate_video` and
then, in the current implementation, to `paper_explainer | avatar | single_scene | multi_scene_storyboard`. `single_scene` and `multi_scene_storyboard` remain supported; `paper_explainer` and `avatar` are legacy values pending removal.

> **Do NOT introduce parallel carousel, graphic, audio, text, or video generators.**

### Safe rationale, never private reasoning

Route decisions use versioned candidates, reason codes, confidence, clarification state, and
missing-information fields. **Do not store or expose chain-of-thought.**

### Phase B decision ledger (video first)

`generate_video` still *executes* via production `decideVideoRoute`, but persists a Phase A
`RouteDecision` (via `video-decision-adapter` + `agent_route_decisions`) when `toolCallId` is
present, and **fails closed on Phase A ↔ production route drift**.

Media-family routing (`evaluateMediaRoute`) stays **offline/eval-only** until a dedicated
wiring PR.

### Route names are NOT production names — the Phase B adapter must map them

The policy's **`multi_scene_storyboard`** is production `decideVideoRoute`'s
**`multi_scene`**. The other three (`paper_explainer`, `avatar`, `single_scene`) match by
name.

> Wiring the adapter on string equality will **silently drop every storyboard route**.

### Retired legacy: `avatar` required a real script, not just a presenter

Eligibility is `presenter && 0 < scriptCharacterCount <= AVATAR_SCRIPT_CHARACTER_LIMIT` —
**both bounds**. `scriptCharacterCount` defaults to `0`, so an upper-bound-only check made a
scriptless presenter avatar-eligible while production falls through to multi-scene; the
corpora passed 16/16 without catching it.

When a presenter is in play but no script is supplied, the multi-scene fallback emits
`avatar_script_missing` so the trace explains the skip.

### Reference assets do not choose output format

A supplied image can guide carousel, image, or video production, but a reference **alone**
must ask which output the operator wants.

### Testing both levels

| Command | Covers |
| --- | --- |
| `npm run eval:agent-media-routing` | the five top-level media families |
| `npm run eval:agent-video-routing` | video sub-routing |

The checked-in conversation text documents each label; current harnesses evaluate
**normalized inputs**, not raw-chat LLM interpretation.

**Manual inspection** (no provider calls, no credit spend):

```bash
npm run eval:agent-media-routing -- --subject "Create a seven-slide LinkedIn carousel" --slides 7
```

Prints the selected route, existing tool/modality mapping, candidates, reason codes,
confidence, and clarification result.
