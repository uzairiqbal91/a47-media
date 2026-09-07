---
title: "GCP proxy timeout cascades from unbounded concurrent yt-dlp requests"
category: performance-issues
tags: [video-pipeline, gcp-proxy, concurrency, p-queue, yt-dlp, timeout]
module: video-worker
symptom: "Scenes 2+ get zero YouTube clips; cascading 25s timeouts when SCENE_CONCURRENCY=2 sends 8-10 concurrent requests to GCP proxy (MAX_CONCURRENT=3)"
root_cause: "No client-side rate limiting on proxy requests — parallel scene processing exceeded proxy's MAX_CONCURRENT=3, causing queued requests to timeout at 25s"
date: 2026-03-16
---

# GCP Proxy Timeout Cascades from Unbounded Concurrent Requests

> **Scope: this describes the standalone VPS video worker, not this repository.** Every `worker/**`
> path below is relative to the worker repo. This platform reaches it over `VIDEO_WORKER_URL`
> (`src/lib/agent/agent-tools.ts`); there is no `worker/` directory and no `p-queue` dependency
> here, so grepping this repo for these paths correctly finds nothing. The surface is live, not
> retired — B-roll and clip acquisition run on that worker.

## Symptom

With `SCENE_CONCURRENCY=2`, scenes 2+ consistently get zero YouTube b-roll clips. Pipeline logs show cascading 25-second timeouts on proxy requests. Only the first scene's clips succeed.

## Root Cause

`SCENE_CONCURRENCY=2` processes scenes in parallel, each scene making 4+ proxy requests for b-roll clips (search + download per query). This produces 8-10 concurrent requests against the GCP yt-dlp proxy which has `MAX_CONCURRENT=3`. Excess requests queue up server-side with 25s timeouts, and when one times out the retry adds more load, creating a cascade where most requests fail.

**The math**: 2 scenes × 4+ queries/scene = 8-10 requests hitting proxy's `MAX_CONCURRENT=3` = 5-7 requests waiting → cascading timeouts.

## Solution

Added a global `proxyQueue` (p-queue, concurrency=1) in `worker/concurrency.ts` that serializes all GCP proxy requests. Three call sites in `worker/pipeline/clip-acquirer.ts` are wrapped with `enqueueProxy()`, each with graceful degradation on timeout.

### `worker/concurrency.ts` — Global proxy queue

```typescript
export const proxyQueue: InstanceType<typeof PQueue> = new PQueue({
  concurrency: parseInt(process.env.PROXY_CONCURRENCY || '1', 10),
  interval: 2_000,
  intervalCap: 1,
  timeout: 130_000,
  throwOnTimeout: false,
});

export async function enqueueProxy<T>(fn: () => Promise<T>): Promise<T> {
  const result = await proxyQueue.add(fn);
  if (result === undefined) {
    throw new Error('Proxy queue timeout (130s)');
  }
  return result;
}
```

### `worker/pipeline/clip-acquirer.ts` — Wrapped call sites

```typescript
// search+download combo — returns error result on timeout
let proxyResult: Awaited<ReturnType<typeof downloadViaProxySearch>>;
try {
  proxyResult = await enqueueProxy(() => downloadViaProxySearch(query, outputPath, 5, 5, requestId));
} catch (err) {
  return { ok: false, error: 'Proxy queue timeout' };
}

// metadata search — returns empty array on timeout
let searchResults: Array<{ videoId: string; title: string }> = [];
try {
  searchResults = await enqueueProxy(() => searchYouTubeViaProxy(query, 3));
} catch (err) {
  logger.warn({ error: err.message, query }, 'Proxy queue timeout on YouTube search');
}

// download by ID — returns error result on timeout
let dlResult: { ok: true; videoId: string } | { ok: false; error: string };
try {
  dlResult = await enqueueProxy(() => downloadByVideoId(videoId, ytRawPath, durationSec, startSec, requestId));
} catch (err) {
  dlResult = { ok: false, error: 'Proxy queue timeout' };
}
```

### Design Decisions

| Decision | Rationale |
|----------|-----------|
| **Concurrency=1** (not 2 or 3) | Eliminates ALL contention. Slower throughput but 100% reliable — no wasted timeout cycles |
| **2s interval cap** | Prevents request bursts even at concurrency 1 |
| **130s queue timeout > 120s fetch timeout** | Inner fetch timeout fires first under normal conditions; 130s is a safety net |
| **`throwOnTimeout: false`** | Queue returns `undefined` instead of throwing, letting `enqueueProxy` convert to catchable error |
| **Graceful degradation per call site** | Timeout returns empty results or error objects — pipeline falls through to Pexels/T2I fallback |

### Env Var

`PROXY_CONCURRENCY` — default `1`. Can increase to 2 if proxy capacity grows (e.g., dual proxy setup).

## Prevention & Monitoring

### Key Rules

1. **No direct `fetch()` to capacity-constrained services.** All calls must go through a p-queue. Grep for raw fetch calls to proxy URLs as a lint check.
2. **Queue concurrency <= server's `MAX_CONCURRENT`.** Client queue concurrency must never exceed the server's capacity.
3. **Timeouts are mandatory and layered.** Every external call needs an explicit timeout. Chain: caller timeout < queue timeout < server timeout.
4. **Queue is per-service, not per-scene.** A single shared queue instance per external service across the entire worker process.

### Monitoring

- Log `proxyQueue.size` and `proxyQueue.pending` before each enqueue — alert if size > 2x scene count
- Track p95 of proxy call duration — if > 60s, proxy is degrading
- Track timeout rate — anything above 10% warrants investigation
- Track Pexels/T2I fallback activation rate — if > 30%, proxy needs scaling

### Testing

1. Mock proxy with 500ms delay, fire 5 concurrent calls through queue (concurrency=1), assert sequential execution (total >= 2500ms)
2. Mock proxy to never respond, assert caller times out and proceeds to Pexels fallback
3. Add CI grep check for direct `fetch` to proxy URLs not wrapped in `enqueueProxy`

## Related Documentation

- `docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md` — Similar concurrency/timeout pattern with BytePlus API
- `docs/solutions/integration-issues/yt-dlp-native-search-youtube-proxy-migration.md` — GCP proxy architecture, timeout config (90s→120s)
- `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md` — yt-dlp proxy config, bot detection fast-fail
- `docs/solutions/logic-errors/worker-reporterror-missing-status-update-blocks-concurrency.md` — Stale processing rows blocking concurrency
