# Task 3 Report — Research Posture and Protected Topic Fidelity

## Status

Complete. Research posture and the protected topic now remain explicit from the agent research command through retrieval, synthesis, durable checkpoints, run generation context, all article-planning/writing prompts, and both persistence gates.

## Delivered

- Added `research_posture` (`evergreen` or `current_news`) to `research_topic`, with precedence of explicit argument, confirmed approved workspace default, then legacy `current_news`.
- Updated the agent guidance so live research is evidence gathering and cannot silently reframe an evergreen subject as a breaking-news story.
- Carried the resolved posture through strict `research` and `persist_article` checkpoint schemas without changing pinned-URL or verified-source handling.
- Applied posture to retrieval and synthesis:
  - evergreen uses Tavily `general`, no news score floor, non-recency Grok fallback, exact protected-topic H1, and persists the topic as both title and `search_keyword`;
  - current news retains Tavily `news`, its score floor, recency framing, and why-now synthesis.
- Added `assessTopicAdherence` and rejected subject pivots before research persistence and after final article generation. Failed final gates persist safe diagnostics and do not insert content.
- Selected `news.search_keyword` in every pipeline read and added the fixed protected-topic block to angle selection, storyboard generation, and every final writer route.
- Kept the server-resolved run posture and protected topic pinned in generation context.

## TDD Evidence

The initial focused run failed for the intended missing behavior: posture was absent from the tool/checkpoint contracts, retrieval was hard-wired to news, protected-topic prompt sections were absent, and no adherence gate existed.

Targeted red/green checks additionally proved:

- removing evergreen Grok instructions fails the non-recency fallback test;
- forcing the approved workspace default to `current_news` fails posture precedence;
- an OPEC-led pivot fails evergreen adherence while a faithful UAE/oil paraphrase reaches only the exact-title check;
- a final generated article that pivots away from the protected subject is rejected before persistence.

## Verification

- `npm test -- __tests__/lib/ai/research-topic.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/agent/effects/handlers/__tests__/content-capabilities.test.ts src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts`
  - PASS: 5 files, 114 tests.
- `npx tsc --noEmit --pretty false`
  - PASS.
- `git diff --check`
  - PASS.

## Scope and Preservation

- `src/lib/agent/tool-operation-checkpoints.ts` was necessarily updated because its strict schemas would otherwise reject or strip the posture from the durable chain.
- `src/lib/agent/workspace-context.ts` was necessarily updated to remove the automatic-current-news agent guidance required by the brief.
- `src/lib/agent/effects/handlers/__tests__/content-capabilities.test.ts` was updated to keep the capability contract compile-checked.
- The pre-existing unstaged `package-lock.json` modification was not edited or staged. Its SHA-1 remained `78be02697bf733e7c73d6dfd5a9cdfc9c306c91f`.

## Self-review

- Protected-topic enforcement is intentionally strict for evergreen articles: the exact H1 is required and adjacent-event pivots are rejected. Current-news behavior remains compatible while still receiving the protected-topic prompt context.
- Existing pinned source URL validation, source verification, citation persistence, and source-image behavior remain on their prior paths.
- The initial implementation introduced no database migration or external-state change; review fix round 1 adds the durable posture-binding migration documented below.

## Review Fix Round 1

### Findings addressed

- Bound the resolved posture to the researched `news` row in a constrained nullable `research_posture` column. `prepareRun()` now prefers that server-written article binding over a differing confirmed workspace default, and pins it into `runs.metadata.generation_context` for all writer stages.
- Extended evergreen adherence beyond the H1 to the first substantive lead sentence. An exact oil/UAE title with an OPEC-led body is rejected at both research and final persistence gates; an oil/UAE-led explanation using OPEC as a supporting example passes both.
- Distinguished proven absence from indeterminate reads. A successfully absent master lens or confirmed posture retains legacy `current_news`; master-lens lookup failure and approved-lens resolution error now raise retryable `DATABASE_UNAVAILABLE` errors before retrieval.
- Source verification, pinned URL ordering/read refusal, survivor selection, citation projection, and publish provenance were not changed.

### TDD evidence

The first review-fix run failed with eight expected behavioral failures:

- evergreen research insert omitted `research_posture`;
- `prepareRun()` selected the differing workspace `current_news` default instead of the bound explicit `evergreen` posture;
- exact-title/OPEC-led bodies passed the helper, research persistence gate, and final persistence gate;
- both lens lookup errors resolved to `current_news` rather than rejecting as retryable.

After the minimal implementation, the covering command passed:

```text
npm test -- __tests__/lib/ai/research-topic.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/agent/effects/handlers/__tests__/content-capabilities.test.ts src/lib/agent/__tests__/tool-registry.test.ts src/lib/automation/__tests__/prepare-run-adhoc.test.ts src/lib/automation/__tests__/prepare-run-regenerate-window.test.ts __tests__/lib/automation/pipeline-freeform-guards.test.ts

Test Files  7 passed (7)
Tests       134 passed (134)
```

Additional verification:

```text
npx tsc --noEmit --pretty false
# exit 0

git diff --check
# exit 0
```

The pre-existing unstaged `package-lock.json` remains excluded and its SHA-1 remains `78be02697bf733e7c73d6dfd5a9cdfc9c306c91f`.
