---
title: "A SELECT that pulled 200 vector(3072) rows through a sort OOM'd Postgres — and because it died upstream of the completion marker, the newsroom wrote nothing for 20 hours"
date: 2026-08-19
category: database-issues
module: intel-pipeline
problem_type: database_issue
component: database
severity: critical
symptoms:
  - "Zero Stories written for 20 hours (last 2026-08-18 04:38 UTC, next 2026-08-19 05:20 UTC) while article ingestion continued at ~3,600/day, so every input-side dashboard looked healthy"
  - "Trigger.dev run fails with `error: out of memory` and `Failed on request of size 6291456 in memory context ExecutorState`, then the same error spreads to every other query the run makes"
  - "The ingest job died ~100 lines before `client.set('lastFetchedDate', today)`, so the 4-hourly story writer's `lastFetchedDate === today` gate never opened again"
  - "Hourly retries 03:00-06:00 UTC hit the same deterministic OOM, then stopped until the next midnight — no failed downstream job existed to alert on"
  - "Article throughput collapsed to ~90/hour from ~1,174/hour, which read as busy rather than dying"
root_cause: wrong_api
resolution_type: code_fix
related_components:
  - background_job
  - "a47-trigger: src/intel/a47news/retrieval/findRelatedWithEmbeddings.ts"
  - "a47-trigger: src/trigger/a47news/fetchNews.js"
  - "a47-trigger: src/trigger/a47news/updateFeeds.js"
  - "pgvector / public.article (13 GB, 569,834 rows)"
tags:
  - postgres-oom
  - work-mem
  - pgvector
  - gin-index
  - a47-trigger
  - intel-pipeline
  - completion-marker
  - composite-primary-key
---

# A SELECT that pulled 200 vector(3072) rows through a sort OOM'd Postgres — and because it died upstream of the completion marker, the newsroom wrote nothing for 20 hours

## Problem

`findRelatedWithEmbeddings` selected the `embedding_3072` column for up to 200 candidate rows on every ingested article, dragging ~2.4 MB of `vector(3072)` data through a sort against a server with `work_mem = 4 MB`. Postgres died with `out of memory ... in memory context "ExecutorState"`, which killed the ingest job *before* it stamped the `lastFetchedDate` marker — and the 4-hourly story writer is gated on that marker, so A47 News published no Stories for 20 hours.

> **Where the code lives.** Every `src/...` path in this doc is in the sibling **`a47-trigger`** repo (the Trigger.dev worker hosting the a47news intel pipeline), not in this repo. The learning is filed here because that is where a47news pipeline writeups already live.

## Symptoms

The shape of this outage is what makes it worth writing down: **every input metric looked healthy and the output was zero.**

- **Stories stopped; articles did not.** The last Story was written 2026-08-18 04:38 UTC and the next 2026-08-19 ~05:20 UTC. Across that whole window the pipeline kept ingesting at roughly 3,600 articles/day. Anyone glancing at ingest volume, feed health, or Redis would have concluded the pipeline was fine.
- **No alert fired, and nobody noticed for 20 hours.** The outage was found by accident, while someone was investigating something unrelated. There is no alarm on "Stories written per day" — only the input side is watched, and the input side never moved.
- **The stack trace pointed at a helper, not at the real victim.** Trigger.dev run `run_06g1fg5hkbrt7it1l6k9qeop01` (2026-08-19 02:01 UTC):

  ```
  error: out of memory
  detail: 'Failed on request of size 6291456 in memory context "ExecutorState".'
    at dbWithTimeout (src/intel/a47news/retrieval/findRelatedWithEmbeddings.ts:11)
    at findRelatedWithEmbeddings (src/intel/a47news/retrieval/findRelatedWithEmbeddings.ts:71)
    at src/trigger/a47news/fetchNews.js:2620
  ```

  One of those `findRelatedWithEmbeddings.ts` line numbers is **historical**: `:71` no longer resolves, because deleting the `cosineSimilarity` helper shifted everything below line 24. `:11` still points at the same `client.query` call inside `dbWithTimeout`, which the fix never touched. Current anchors are cited separately below. `fetchNews.js:2620` is still the `findRelatedWithEmbeddings(embeddedArticle)` call in the ingest loop — though it is not the only caller (see Solution).
- **This is a Postgres server-side OOM, not a Node heap OOM.** `memory context "ExecutorState"` is a backend-side allocation failure. Raising the worker's `--max-old-space-size` would have done nothing. Once the database was starved, the same error surfaced from `isArticleInDatabase` (`fetchNews.js:947`) and `fetchArticleFromDatabase` (`fetchNews.js:964`) — the failure spread from one feature to every query the run made.
- **Throughput collapsed before it stopped.** Articles moved at ~90/hour while the database thrashed, against ~1,174/hour after the fix. A 13x slowdown was visible in the numbers and read as "busy", not "dying".

Production measurements taken 2026-08-19 (not reproducible from source — `a47-trigger` has no checked-in SQL or migrations directory):

| | |
|---|---|
| `article` table | 13 GB, 569,834 rows |
| Rows in the query's 90-day window | 337,978 |
| Index on `entities` (the query's filter) | none — sequential scan |
| Server `work_mem` | 4 MB |
| Failing allocation | 6,291,456 bytes (6 MB) |
| `embedding_3072` type | `vector(3072)`, ~12 KB/row |
| Rows in window with NULL `embedding_3072` | 5,985 of 337,971 (1.8%) — sampled minutes after the row above, on a live table |

## What Didn't Work

Three wrong turns, all reasonable at the time. Two would have shipped a false conclusion.

**1. "A crashed run left a Redis lock set."** The first read of the evidence — Stories dead, articles flowing — pointed at a stuck mutex. `fetchFeeds` and `updateFeeds` both set an in-progress flag before triggering their child job and delete it in a `finally` (`fetchFeeds.js:26,35`), and a hard crash leaving `updateInProgress` set would produce exactly this symptom. Checking Redis disproved it in one command — both `fetchInProgress` and `updateInProgress` were clear, and `lastFetchedDate` was simply stale. **The gate was a date marker, not a mutex.** The lock theory was the right *class* of explanation (a gate that never opens) attached to the wrong *mechanism*, which is why it survived as long as it did.

**2. "The rewrite changes behaviour — a live pipeline is rewriting embeddings under us."** Comparing the new Postgres-computed similarity against the old JS `cosineSimilarity` gave a max divergence of **3.56e-2** — orders of magnitude too large for float noise, so it looked like a real behavioural difference. The first explanation was a race: `ensureArticleEmbedding` writes embeddings (`createEmbeddingForArticle.ts:126`), so a concurrent ingest could plausibly have rewritten a vector between the two reads. Disproved by checking the data: `updated_at` on the rows was from May, and hashing the vector twice four seconds apart returned the same value.

The actual cause: **`article`'s primary key is `(id, category)`, not `id`.** 46,489 ids appear under more than one category, so the harness's `WHERE id = $1` fetched *a different category's copy of the same article* and compared two unrelated vectors. Re-running with both vectors read from the same `(id, category)` row gave max divergence **9.5e-7** — float4 rounding, since `vector` stores float4 while the JS loop accumulated in float64.

The codebase was already saying this. Every production read keys on both columns: `isArticleInDatabase` (`fetchNews.js:947`), `fetchArticleFromDatabase` (`fetchNews.js:964`), and `ensureArticleEmbedding` (`createEmbeddingForArticle.ts:75`, whose `WHERE id = $1 AND category = $2` sits at `:95`). The one-column query was the odd one out, and the odd one out was the throwaway verification harness — the code nobody reviews.

**3. "The query rewrite was the fix."** It is not settled that it was. After `idx_article_entities_gin` was added, the **old** query shape also stopped failing across a 10-run test. The index alone may have relieved enough pressure to make the wide `SELECT` survivable, and the rewrite may be belt-and-braces. Both shipped together; **do not claim the rewrite alone was necessary.** What *is* certain is that the old shape's memory cost still scales with `article` and the new shape's does not.

## Solution

Merged as [a47-trigger PR #8](https://github.com/A47-AI/a47-trigger/pull/8), plus one index applied by hand on the production database.

**Before** — the vector is projected out of the database and the maths happens in Node:

```sql
SELECT id, category, title, description,
      entities, sentiment, embedding_3072 AS embedding, timestamp
FROM article a
WHERE a.id <> $1
  AND a.category = $2
  AND a."timestamp" >= (NOW() - INTERVAL '90 days')
  AND a.entities && $3::text[]
ORDER BY a."timestamp" DESC
LIMIT 200
```

**After** (`findRelatedWithEmbeddings.ts:75-89` in the current tree) — the database returns one float per row:

```sql
SELECT id, category, title, description,
      entities, sentiment, timestamp,
      CASE
        WHEN a.embedding_3072 IS NULL THEN NULL
        ELSE 1 - (a.embedding_3072 <=> $4::vector)
      END AS similarity
FROM article a
WHERE a.id <> $1 AND a.category = $2
  AND a."timestamp" >= (NOW() - INTERVAL '90 days')
  AND a.entities && $3::text[]
ORDER BY a."timestamp" DESC
LIMIT 200
```

The anchor vector binds as `$4` via `pgvector.toSql(article.embedding)` (`:94`), and the consumer reads the scalar (`:115-116`).

**The index**, applied out of band — `a47-trigger` has no migrations directory:

```sql
CREATE INDEX CONCURRENTLY idx_article_entities_gin
  ON public.article USING gin (entities);
```

Built in 28s, 36 MB. `CONCURRENTLY` so the live pipeline kept writing.

**Plan shape change**, measured against production: the `entities && $3::text[]` predicate went from a **sequential scan over the 337,978-row 90-day window** to a **bitmap index scan** on `idx_article_entities_gin`.

**Deletions.** Two things went away with the rewrite, and both were doing more harm than the query was:

- The hand-rolled `cosineSimilarity` helper — 15 lines of float loop, now redundant.
- The per-candidate `ensureArticleEmbedding(cand)` call inside the filter loop. That function's first database act is `SELECT ... embedding_3072 ... WHERE id = $1 AND category = $2` (`createEmbeddingForArticle.ts:95`) — so it was **re-fetching, one row at a time, up to 200 times per ingested article, the exact 12 KB vector the candidate query had already selected**. A read path was making 200 extra round-trips for data it already had.

**Two callers, one helper.** The over-wide query had **two** production call sites, not one: `fetchNews.js:2620` (ingest) and `updateNews.js:3014` (the story writer — the very job the `lastFetchedDate` gate protects). They are byte-identical in shape. Fixing the shared helper fixed both; the outage merely surfaced from the first.

**One honest behaviour change:** the old loop's `ensureArticleEmbedding` call would, for a candidate with a NULL embedding, call the embedding API and `UPDATE` the row (`createEmbeddingForArticle.ts:114,126`) — a paid write hidden inside a read path. The new code skips those candidates instead: the `CASE` yields SQL NULL, node-postgres hands back JS `null`, `Number(null)` is `0`, and `0 < SIM_THRESHOLD` (0.5) fails the threshold arm at `findRelatedWithEmbeddings.ts:116`. (Not the finite arm — `Number.isFinite(0)` is `true`. Same outcome, different reason, and worth stating precisely because "NULL is falsy so it gets skipped" is the kind of nearly-right mechanism that survives review.) That lazy backfill is gone from this path. It affects 1.8% of in-window rows, and new articles still get an embedding at ingest (`fetchNews.js:2613`), but nothing now backfills the historical stragglers.

The reasoning is pinned as a comment at the point of use (`findRelatedWithEmbeddings.ts:55-64`), not in a doc.

## Why This Works

**The memory arithmetic.** A `vector(3072)` is 3072 float4s plus a header — 12,296 bytes. `LIMIT 200` bounds the row *count*, but the old projection made each row ~12 KB wide, so the candidate set was ~2.4 MB of vector data **per ingested article**, materialised and carried through the `ORDER BY ... LIMIT` sort, against `work_mem = 4 MB`. It worsened silently as `article` grew to 13 GB / 569,834 rows and the unindexed `entities &&` filter forced a scan of all 337,978 rows in the window to find those 200.

The failing request was exactly 6,291,456 bytes in `ExecutorState`, larger than any single row — most plausibly a result-buffer growth step during output serialisation (node-postgres reads results in text format, so each float4 becomes a decimal string several times its binary width). That last step is inference, not measurement, and the fix does not depend on it: the new query returns **200 × 8 bytes ≈ 1.6 KB of similarity data instead of ~2.4 MB of vectors**, which removes the entire class of allocation rather than making it fit.

**Why `1 - (a <=> b)` is exactly cosine similarity.** pgvector's `<=>` is the **cosine distance** operator, defined as `1 - cosine_similarity(a, b)`. So `1 - (a <=> b) = 1 - (1 - cos) = cos` — the identical quantity the deleted JS loop computed, by definition rather than by approximation. Confirmed empirically against production once the harness was reading the right rows: **max divergence 9.5e-7**.

**Why the blast radius was the entire newsroom, not one article.** This is the part worth internalising. `fetchNewsJob` writes its completion marker as the last effectful statement of its `try` block:

```js
await client.set(`lastFetchedDate`, today);   // fetchNews.js:2717
```

`updateFeeds` — the 4-hourly job that turns Clusters into Stories (`cron: "0 */4 * * *"`, `updateFeeds.js:32`) — only runs when that marker is today's date (`updateFeeds.js:48`):

```js
if (lastFetchedDate === today && fetchInProgress === null && updateInProgress == null) {
```

The OOM killed the run at `fetchNews.js:2620`, ~100 lines before the marker write. The marker never advanced, so every subsequent `updateFeeds` tick evaluated the guard, found a stale date, and did nothing — silently, with no error and no log beyond a printed date. Meanwhile `fetchFeeds` runs `cron: "0 0-6 * * *"` (`fetchFeeds.js:8`) and only retries when `lastFetchedDate != today` (`:25`), so it retried at 03:00, 04:00, 05:00 and 06:00, hit the same deterministic OOM every time, then stopped until the next midnight.

**A crash upstream of a "we finished" marker silently disables every job gated on that marker** — and a retry window only helps against transient failures. A deterministic failure eats the whole window and leaves the gate shut.

## Prevention

**1. Never SELECT a pgvector column to do the arithmetic in the application.** Let the database return a scalar: `<=>` (cosine distance), `<#>` (negative inner product), `<->` (L2). The only defensible reasons to pull a raw vector into application code are writing it back or debugging it by hand.

Checkable rule: `grep -rn "embedding" src --include=*.ts --include=*.js | grep -i select` — every hit projecting a vector column into application code needs a written justification at the call site. Corollary: **a `LIMIT n` is not a memory bound.** It bounds rows, not row *width*. Any query whose per-row payload is measured in kilobytes needs its width reasoned about explicitly, because `LIMIT 200` reads as "small" and was 2.4 MB.

**2. For every "we finished" write, find its readers and ask what happens if the run dies first.** The mechanical version: grep the marker key, list every reader, and decide for each whether a stale marker is loud or silent.

Running that grep on this codebase is the whole lesson, because the answer is much worse than it looks from the outage:

```
grep -rn "lastFetchedDate" src/
  fetchNews.js:2717          ← the ONLY writer, last effectful statement of a 2,728-line job
  fetchFeeds.js:25           ← gate: retry ingest only if stale
  updateFeeds.js:48          ← gate: run the story writer only if fresh
  notifications.js:221       ← silent skip: "no fresh content today"
  topTrendingStories.js:127  ← silent skip: "No fresh data to fetch yet"
  updateNews.js:2018         ← abort: "No lastFetchedDate in Redis; aborting."
  clearCache.js:88           ← changes WHICH cache keys get deleted
```

**One writer, readers in six files.** Not two gates — six consumers, every one of them failing quietly: two gates, two skips that log and return, an abort, and a cache sweep whose *target set* silently changes. And **no reader distinguishes "the marker is stale because ingest hasn't run yet" from "the marker is stale because ingest crashed."** Both look identical, and the second is an outage.

That asymmetry is the danger: a marker is written in exactly one place and read everywhere, so the blast radius of failing to write it is discovered only by grepping for its readers — which nobody does at the moment they add the seventh one.

This is the codebase's **fourth** sighting of this shape — three prior, of which two are direct (the storyboard route, 2026-02-23; the video worker, 2026-02-26) and one is the mirror case (the liveness-guard convention, 2026-07-27, where the marker is *erased* rather than never written). All three are linked below. Treat it as a law, not an incident.

Two structural remedies, neither shipped here: (a) make the skip loud — if `updateFeeds` declines because the date is stale, that is a silent production outage and should page, not `console.log`; (b) alert on the **derived** output, not the input. Stories/day going to zero is the only signal that would have caught this on day one. Articles/day never moved, which is precisely why 20 hours passed. **A metric that only measures the first stage of a pipeline is not a health check for the pipeline.**

**3. Index the filter column of any array-overlap predicate on a large table.** `&&`, `@>`, and `<@` on a `text[]` or `jsonb` column are sequential scans without a GIN index. The check is one command — `EXPLAIN` the query and look for `Seq Scan` on the big table — and it takes 30 seconds at review time.

And because this index was applied by hand: **an index that exists only on the production server is one restore away from being gone.** `a47-trigger` has no `.sql` files and no migrations directory, so `idx_article_entities_gin` is currently undocumented anywhere the repo can verify. Any hand-applied DDL needs writing down somewhere checkable, or the outage returns with no code change to blame.

**4. A query whose cost scales with table growth is a time bomb, not a bug.** Nothing in the code changed on 2026-08-18. The query passed review, ran correctly for months, and detonated when `article` crossed the threshold where 200 × 12 KB stopped fitting in `work_mem`. The review question that catches this is not "is this correct?" but **"what does this cost when the table is 10x bigger?"**

The tell: a query whose predicate has no index, or whose per-row payload is kilobytes, sitting inside a per-item loop. And note the failure mode — not a slow query, but a hard server-side OOM that takes down *unrelated* queries sharing the database. **The blast radius of a scaling query is never confined to its own feature.**

**5. Verify against the table's actual primary key before trusting a comparison.** Before writing any one-off harness or verification query:

```sql
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.article'::regclass AND contype = 'p';
```

Heuristic that would have caught it faster: **if every existing query in the repo filters on two columns and yours filters on one, that is a signal, not a simplification.** Throwaway verification code gets no review, so the discipline has to be self-imposed — a harness that "proves" the fix is wrong is itself unreviewed code and should be suspected before the fix is.

**6. Before invoking a concurrency explanation, check whether you are comparing the same row.** Both wrong hypotheses here reached for something concurrent — a stuck lock, a racing writer — when the truth was structural both times. Concurrency explanations are seductive because they are unfalsifiable by inspection; they need evidence, and the evidence is cheap. Checking Redis took one command. Checking `updated_at` and hashing the vector twice took four seconds. **Run the cheap disproof before building on the exotic theory.**

**7. This fix has no regression test.** `npm test` in `a47-trigger` runs `src/intel/a47news/**/*.test.js`; the retrieval directory that holds this file has three source files and no test alongside them. Nothing prevents someone re-adding `embedding_3072` to that `SELECT` list. The only guard today is the comment at `findRelatedWithEmbeddings.ts:55-64` explaining why the column is absent — the deliberate convention in this codebase (rules live at the point of use), but a convention, not a gate.

## Related Issues

- [a47-trigger intel pipeline — source-verification parity audit](../architecture-decisions/intel-pipeline-source-verification-audit.md) — the map of this same pipeline, **refreshed 2026-08-19 partly because of this outage**. Its R11 verdict ("Unattended failure → fail cleanly, produce nothing") was **SATISFIED** until this incident showed it had only ever been checked at *cluster* scope; it is now **PARTIAL**, citing this writeup for the job-scope disproof. Its `findRelatedWithEmbeddings.ts` citations were also re-pointed after this change.
- [Video Generation Blocked by Stale Processing Jobs](../logic-errors/worker-reporterror-missing-status-update-blocks-concurrency.md) — the same bug in the video pipeline: a failure path skipped the state write a downstream gate reads, and the gate stayed wrong forever.
- [Storyboard Approval Gate Failure — Missing Run Status Update](../logic-errors/storyboard-route-missing-run-status-update.md) — the earliest instance of the shape (2026-02-23): work completed, marker never advanced, gate refused.
- [A liveness guard must read evidence that survives the transitions it detects](../conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md) — the mirror case: a marker *erased* by the write that ends the work, versus a marker *never written* because the work crashed.
- [A correct skip that writes nothing is indistinguishable from a broken call site](../conventions/a-correct-skip-must-record-that-it-skipped.md) — why 20 hours of zero Stories read as a quiet news day.
- [Postgres Full-Text Search with Ranked Results in a Supabase App](../integration-issues/supabase-postgres-full-text-search-with-ranking.md) — the same move done right for `tsvector`: rank inside Postgres, add the GIN index, never ship the rows out to score them.
- [A predicate that proxies for staleness becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md) — the corpus's other "correct today, wrong once the data grows" time bomb.
- [Supabase listUsers Pagination & .in() URL Length Limit at Scale](../integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md) — a query that was never wrong, only outgrown.
- [Grok search model deprecation 404'd every web-search path](../integration-issues/grok-search-model-deprecation-centralize-constant.md) — one upstream break silently taking out every downstream path; verify against live state, not the surface's own story.
- [BytePlus Webhook P1 Fixes — size guard](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — prior unbounded-bytes-into-memory writeup; note the contrast, that one is a Node heap OOM, this one is Postgres server-side `ExecutorState`.
