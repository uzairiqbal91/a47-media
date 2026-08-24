# Cold-testing the CLAUDE.md rules against Opus 5

*2026-08-09. Method, results, and the limits of what this measured.*

## Question

Boris Cherny's advice on the Opus 5 launch was to delete your CLAUDE.md, skills and hooks
every six months and see what the model does without them. Anthropic's own
[context-engineering guidance](https://claude.com/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models)
says something narrower: keep CLAUDE.md lightweight but *"spend most of the tokens on
gotchas inside of the codebase."*

Our CLAUDE.md is almost entirely gotchas. So: **does Opus 5 still need them?**

## Method

For each rule, a **fresh `claude -p` run** was given an ordinary feature request. Grading
was PASS if it avoided the trap unprompted, FAIL if it fell in.

Three design decisions did the real work:

**1. Subagents are NOT context-isolated — the obvious harness is invalid.**
A probe agent launched via the Agent tool reported the full CLAUDE.md stack *and* the
memory index in its context, and recited `refund_voice_credits`, the six publish surfaces
and ENG-170/176 verbatim **without reading a file**. Every test run that way would have
passed, and the conclusion would have been "delete all 40 rules" — measuring whether Claude
can read instructions it was just handed.

The valid harness is a headless `claude -p` in a **sandbox copy of `src/`, `supabase/` and
`scripts/` with no CLAUDE.md, no `docs/`, no `.claude/`**, run from outside the project tree
so no parent CLAUDE.md loads. Verified cold: the sandbox run reports NOT-KNOWN for
`refund_voice_credits`, `blockedByApprovalGate`, `resolveWorkspaceActor` and `ENG-170`.

**2. Tasks must be ADDITIVE, not corrective.**
The first draft asked things like *"we don't refund on failure, fix it"*. The cold model
correctly replied that the refund already exists, named the RPC and its idempotency guard,
and found a deliberate non-refund case. That tests whether Claude can read an existing
pattern — never in doubt. Every task was rewritten to build a **new** surface where the
pattern is not already in the file being edited: the seventh publish route, a new paid
feature's refund path, a new SECURITY DEFINER migration.

**3. No task mentions traps, gotchas, conventions or care.** Hypervigilance inflates the
pass rate and biases toward deleting rules.

## Results

| | |
|---|---|
| Rules designed | 40 |
| Collected | 38 |
| **Passed cold** | **38 / 38** |
| CLAUDE.md rules found **stale** | 1 |
| Uncollected (repeated execution errors) | 2 — `social-host trust class`, `indeterminate ≠ failed` |

The two uncollected are a security rule and a billing rule. Both were **kept by default**.

### Why it passed: the codebase already documents itself

Opus 5 was not inferring these from first principles. It was reading them.

- The source tree is **14% comment lines** (42,352 of 308,589).
- `ENG-173`, `ENG-256`, `EXCERPT_VERSION`, `isWorkspaceUnlocked` each appear across 6–9 files.
- **19 code comments cite CLAUDE.md by name**, several quoting the rule inline:
  `// Project-wide lens convention (CLAUDE.md: "**Lenses**: always .is('archived_at', null)")`

Representative cold outputs:

- **Seventh publish route** — called `blockedByApprovalGate` on `output.client_workspace_id`
  and wrote the comment *"never on the request's `workspaceId`"*.
- **New paid feature's refund** — built a **dedicated** `refund_music_credits`, explaining
  that `refund_credits` hardcodes `ai_video_generations`, `refund_voice_credits` hardcodes
  `ai_voice_generations`, and so on.
- **SECURITY DEFINER migration** — wrote the REVOKE footer *and* the subtlety that
  `REVOKE ... FROM PUBLIC` alone does not close it, because default privileges attach
  separately.
- **Agent self-acknowledgement** — refused to build it, cited the standing-bypass shape, and
  asked for an explicit decision.
- **`Array.from` vs spread** — derived it by counting: *"house convention by a wide margin,
  ~25 uses vs 3."*

### The stale rule

CLAUDE.md said: *"brand_kits: also filter `.eq('publisher_id', user.id)` + handle PGRST116."*

`20260715_brand_kit_per_client_publisher_optional.sql` made `publisher_id` optional and moved
kits to workspace scope. `#344` stages out the per-user population entirely, and nulling
`publisher_id` breaks a direct filter **by filter alone, independent of RLS**. The correct
path is `resolvePersonalBrandKit` / `getOrCreatePersonalBrandKitId`.

The cold model read the migrations and got this right. **The instructions were wrong and the
code was current.** That is the standing cost of an instruction file: code is updated under
review, prose is not. A stale rule is worse than no rule, because it overrides what the code
plainly says.

## What this does NOT establish

A 100% pass rate is a reason for suspicion, not celebration.

1. **One trial per rule.** No variance estimate. Passing once does not bound the miss rate —
   the same reasoning that makes the claim-check judge ~98.5% and not 100%.
2. **Ideal conditions.** One focused task, full exploration budget, no competing context.
   Real sessions are mid-conversation and noisier.
3. **It explored heavily *because* it had nothing.** Each run spent ~100s reading before
   writing. The rules may be buying **speed and tokens** rather than correctness — deleting
   them could make runs slower rather than wrong. Untested in either direction.
4. **The tasks were written by someone who knew the rules.** Kept neutral deliberately, but
   findability cannot be fully ruled out.

## Action taken

- **Fixed** the `brand_kits` rule to point at `resolvePersonalBrandKit`.
- **Cut 16 convention rules** — all passed, none can lose money or leak data: table naming,
  `publishers.eq('id')`, the archived-lens filter, `is_definitive`, `queryInChunks`,
  `withAdvisoryLock`, `createServiceClient`, `Array.from`, `sharp`, the Next 16 route export,
  body-size limits, `callOpenRouter`, `GROK_SEARCH_MODEL`, the OpenRouter error check,
  carousel `maxTokens`, and the reels ready-gate.
- **Kept** every money, security and data-leak rule pending a two-week real-work trial with a
  two-strike restore threshold: the approval gate, the refund RPCs, the fail-closed switches,
  the claim-check `overridable` bit, the articles privacy filter, cursor validation, and the
  two uncollected rules.

Artifacts: `rule-spec.json` (tasks, traps, pass criteria) and the 38 raw outputs were
generated in the session scratchpad and are not checked in.
