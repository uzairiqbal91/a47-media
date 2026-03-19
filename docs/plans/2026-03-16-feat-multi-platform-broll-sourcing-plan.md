---
title: "feat: Multi-Platform B-Roll Sourcing + Proxy Fixes"
type: feat
status: active
date: 2026-03-16
deepened: 2026-03-16
brainstorm: docs/brainstorms/2026-03-16-video-pipeline-broll-upgrade-brainstorm.md
---

# feat: Multi-Platform B-Roll Sourcing + Proxy Fixes

## Enhancement Summary

**Deepened on:** 2026-03-16
**Research agents used:** Security Sentinel, Performance Oracle, Architecture Strategist, TypeScript Reviewer, Code Simplicity Reviewer, Deployment Verifier, Learnings Researcher, Best Practices Researcher

### Key Improvements
1. **Circuit breaker pattern** for proxy failover (5s detection vs 120s timeout waste)
2. **Shared `DownloadResult` type** + Zod schemas for all external API responses
3. **Hardened SSRF prevention** — DNS resolution check, userinfo rejection, HTTPS enforcement, path validation
4. **Time-budget approach** for per-scene b-roll acquisition (shrinking timeouts per tier)
5. **ProxyClient abstraction** — failover logic in one place, not duplicated across providers
6. **Satisficing strategy** — stop fetching candidates once a good clip is found

### Key Simplification Opportunities
- BytePlus ECS (Phase 4) deferred to separate plan — YAGNI until GCP proves insufficient
- Search APIs run on worker side (not proxy) — separation of concerns
- yt-dlp IS the platform abstraction — `/download-url` handles X/TikTok/YouTube uniformly
- `CLIP_SOURCE_PRIORITY` env var makes the fallback chain configurable without code changes

---

## Overview

Upgrade the b-roll acquisition pipeline to source event-specific video clips from X/Twitter and TikTok alongside YouTube, fix proxy concurrency issues causing timeout cascades, and stand up a second yt-dlp proxy on BytePlus ECS.

## Problem Statement

1. **Proxy hammering**: `SCENE_CONCURRENCY=2` fires 8+ proxy requests simultaneously against `MAX_CONCURRENT=3`, causing cascading 25s timeouts. Scenes 2+ get zero YouTube clips and fall all the way to T2I.

2. **Limited sources**: Only YouTube has event-specific footage. Pexels is aesthetic stock footage. When YouTube fails (bot detection, no results), there's no source for actual event clips.

3. **Single proxy**: One GCP VM is a single point of failure. No overflow capacity.

## Proposed Solution

### Priority Chain (per b-roll query)
```
YouTube → X/Twitter → TikTok → Pexels → T2I fallback
```
Configurable via `CLIP_SOURCE_PRIORITY` env var (default: `youtube,x,tiktok,pexels`). T2I always last.

### Architecture

```
clip-acquirer.ts (orchestrator)
  ├── proxyQueue (p-queue, concurrency=2, interval=2s) ← NEW
  │   ├── ProxyClient (failover: GCP → BytePlus) ← NEW
  │   │   ├── youtube-provider.ts → /search-download
  │   │   ├── x-provider.ts → twitterapi.io search (worker-side) → /download-url ← NEW
  │   │   └── tiktok-provider.ts → Serper.dev search (worker-side) → /download-url ← NEW
  ├── pexels-provider.ts → Pexels API (no proxy)
  └── t2i-fallback-provider.ts → DashScope (no proxy)

GCP proxy (primary) ←→ BytePlus ECS proxy (failover) ← DEFERRED
  └── /download-url endpoint (domain-allowlisted + path-validated) ← NEW
```

## Technical Approach

### Phase 0: Proxy Concurrency Fix (Immediate)

**Goal**: Eliminate timeout cascade. Zero code in providers — just queue wrapping.

#### 0.1 Add `proxyQueue` to `worker/concurrency.ts`

```typescript
// worker/concurrency.ts
export const proxyQueue = new PQueue({
  concurrency: parseInt(process.env.PROXY_CONCURRENCY || '2', 10),
  interval: 2_000,       // rate limit: 1 new task per 2s
  intervalCap: 1,
  timeout: 130_000,      // per-item timeout (slightly > 120s fetch timeout)
  throwOnTimeout: true,
});
```

- [x] Add `proxyQueue` export to `worker/concurrency.ts`
- [x] Env var: `PROXY_CONCURRENCY` (default 1 — serializes all proxy calls)

> **Research insight (Performance)**: `concurrency=1` negates parallel scene processing gains. `concurrency=2` allows overlap (one download streaming while next search begins) without hammering. The `interval` + `intervalCap` rate-limits burst requests.

> **Research insight (p-queue)**: `throwOnTimeout: true` is required — without it, timed-out promises silently never resolve. `proxyQueue.add()` returns `T | void` — wrap with a helper to strip the void:
> ```typescript
> async function enqueue<T>(fn: () => Promise<T>): Promise<T> {
>   const result = await proxyQueue.add(fn);
>   if (result === undefined) throw new Error('Unexpected void from queue');
>   return result;
> }
> ```

#### 0.2 Wrap proxy calls in `worker/pipeline/clip-acquirer.ts`

All calls to `downloadViaProxySearch()`, `searchYouTubeViaProxy()`, `downloadByVideoId()` go through `proxyQueue.add(() => ...)`.

- [x] Import `proxyQueue` in `clip-acquirer.ts`
- [x] Create `enqueueProxy<T>()` helper to strip `void` from p-queue return type
- [x] Wrap YouTube search calls: `enqueueProxy(() => searchYouTubeViaProxy(...))`
- [x] Wrap YouTube download calls: `enqueueProxy(() => downloadViaProxySearch(...))`
- [x] Wrap `downloadByVideoId()` calls (used by smart-timestamp captions)
- [ ] Add per-scene time-budget approach (see below)
- [ ] Deploy to VPS, verify zero proxy timeouts in PM2 logs

#### 0.3 Time-Budget Approach (replaces fixed 60s `Promise.race`)

> **Research insight (Performance)**: A fixed 60s `Promise.race` is too blunt — if Tier 1 uses 30s and Tier 2 uses 30s, you hit 60s with no clip. Use a shrinking timeout per tier instead:

```typescript
async function acquireWithBudget(query: string, budgetMs: number): Promise<AcquiredClip | null> {
  const deadline = Date.now() + budgetMs;

  for (const provider of enabledProviders) {
    const remaining = deadline - Date.now();
    if (remaining <= 5_000) break; // not enough time, skip to T2I

    const result = await enqueue(
      () => provider.download(query, outputPath, durationSec),
      { timeout: Math.min(remaining, 45_000) }  // shrinking per-item timeout
    );
    if (result?.ok) return result;
  }

  return null; // fall through to T2I
}
```

- [ ] Implement time-budget approach in `acquireCandidates()`
- [ ] Per-tier timeouts: YouTube 20s, X 15s, TikTok 15s, Pexels 5s (within overall 60s budget)

**Test**: Run a test job. Confirm logs show sequential proxy requests (no concurrent downloads).

---

### Phase 1: Proxy `/download-url` Endpoint

**Goal**: Enable proxy to download from any URL (X, TikTok, YouTube) — not just YouTube video IDs.

#### 1.1 Add `/download-url` to `worker/deploy/gcp-proxy/server.mjs`

```javascript
// Domain allowlist — SSRF prevention (configurable via env var)
const ALLOWED_DOWNLOAD_DOMAINS = (process.env.ALLOWED_DOWNLOAD_DOMAINS ||
  'twitter.com,x.com,tiktok.com,vm.tiktok.com,m.tiktok.com,youtube.com,youtu.be'
).split(',');

// Per-platform path validation
const PLATFORM_PATH_PATTERNS = {
  'x.com':       /^\/\w+\/status\/\d+/,
  'twitter.com': /^\/\w+\/status\/\d+/,
  'tiktok.com':  /^\/@[\w.]+\/video\/\d+/,
  'youtube.com': /^\/(watch|shorts)\b/,
  'youtu.be':    /^\/[\w-]+$/,
};

// Zod schema for request body
const DownloadUrlRequestSchema = z.object({
  url: z.string().url().max(2048),
  durationSec: z.number().min(1).max(MAX_DURATION_SEC),
  startSec: z.number().min(0).default(0),
});
```

> **Research insight (Security — CRITICAL)**: The URL validation must be comprehensive to prevent SSRF:
> ```javascript
> function validateDownloadUrl(urlStr) {
>   const parsed = new URL(urlStr);
>
>   // 1. HTTPS only
>   if (parsed.protocol !== 'https:') throw new Error('HTTPS required');
>
>   // 2. Reject userinfo (user:pass@host bypasses domain check)
>   if (parsed.username || parsed.password) throw new Error('Userinfo not allowed');
>
>   // 3. Reject non-standard ports
>   if (parsed.port && parsed.port !== '443') throw new Error('Non-standard port');
>
>   // 4. Domain allowlist (exact + subdomain match)
>   const hostname = parsed.hostname.toLowerCase();
>   const allowed = ALLOWED_DOWNLOAD_DOMAINS.some(
>     d => hostname === d || hostname.endsWith('.' + d)
>   );
>   if (!allowed) throw new Error(`Domain not allowed: ${hostname}`);
>
>   // 5. Path pattern validation per platform
>   const matchedDomain = ALLOWED_DOWNLOAD_DOMAINS.find(
>     d => hostname === d || hostname.endsWith('.' + d)
>   );
>   const pathPattern = PLATFORM_PATH_PATTERNS[matchedDomain];
>   if (pathPattern && !pathPattern.test(parsed.pathname)) {
>     throw new Error(`Invalid path for ${matchedDomain}: ${parsed.pathname}`);
>   }
>
>   // 6. DNS resolution check — reject private IPs
>   const { resolve4 } = require('dns/promises');
>   const ips = await resolve4(parsed.hostname);
>   for (const ip of ips) {
>     if (isPrivateIP(ip)) throw new Error('Private IP resolved');
>   }
> }
> ```

- [x] Add `DownloadUrlRequestSchema` Zod validation
- [x] Implement `isAllowedUrl()` SSRF prevention (HTTPS, no userinfo, domain allowlist)
- [ ] Add `isPrivateIP()` helper (reject 10.x, 172.16-31.x, 192.168.x, 169.254.x, 127.x)
- [x] Add `POST /download-url` endpoint with URL validation
- [x] Add `--no-playlist` to yt-dlp args (prevent playlist expansion)
- [x] Extract video ID from yt-dlp `--print id` output (works cross-platform)
- [x] Use same concurrency guard (`activeDownloads`, `MAX_CONCURRENT`)
- [x] Use same format flags
- [ ] Separate cookie files per platform: `cookies-youtube.txt`, `cookies-x.txt`, `cookies-tiktok.txt`
- [ ] Strip `cookiesAvailable` from unauthenticated `/health` response (info disclosure)
- [ ] Make `ALLOWED_DOWNLOAD_DOMAINS` configurable via env var
- [ ] Deploy to GCP proxy: `scp server.mjs a47-yt-proxy:/opt/yt-proxy/ && gcloud compute ssh a47-yt-proxy -- 'pm2 restart yt-proxy'`

**Test**: `curl -X POST http://136.113.202.246:3200/download-url -H "Authorization: Bearer $TOKEN" -d '{"url":"https://x.com/user/status/123","durationSec":10}'`

---

### Phase 2: X/Twitter Provider

**Goal**: Search X for event videos, download via proxy.

#### 2.1 Shared Types (`worker/pipeline/providers/types.ts`)

> **Research insight (TypeScript)**: Extract a shared `DownloadResult` discriminated union. The YouTube provider already uses `{ ok: true } | { ok: false; retryable }` — the X/TikTok providers must match this contract.

```typescript
// worker/pipeline/providers/types.ts

export type DownloadResult =
  | { ok: true; videoId: string; videoTitle: string }
  | { ok: false; error: string; retryable: boolean };

export type ClipSource = 'youtube' | 'x' | 'tiktok' | 'pexels' | 'ai-generated';

// Exhaustiveness helper
export function assertNever(x: never): never {
  throw new Error(`Unknown source: ${x}`);
}
```

- [ ] Create `worker/pipeline/providers/types.ts` with shared `DownloadResult` type
- [ ] Add `ClipSource` union type (single source of truth)
- [ ] Refactor YouTube provider to use shared `DownloadResult`
- [ ] Add `default: never` exhaustiveness checks on all `switch(source)` statements

#### 2.2 Create `worker/pipeline/providers/x-provider.ts`

**Search**: twitterapi.io Advanced Search API (runs on WORKER, not proxy)
- Endpoint: `GET https://api.twitterapi.io/twitter/tweet/advanced_search`
- Header: `X-API-Key: $TWITTER_API_IO_KEY`
- Query: `"${brollQuery}" has:video -is:retweet lang:en`
- Fetch top 10 results (1 page), pick tweets with highest engagement
- Cost: ~$0.002 per search (10 results × $0.15/1K)

> **Research insight (Security)**: Sanitize the query before passing to twitterapi.io. Apply the same character restriction regex from existing search schemas: `/^[\p{L}\p{N}\s\-.,!?'"]+$/u`. This prevents query injection.

**Download**: Pass tweet URL to proxy `/download-url`
- URL format: `https://x.com/${author.userName}/status/${tweet.id}`

```typescript
// worker/pipeline/providers/x-provider.ts

import { z } from 'zod';
import type { DownloadResult } from './types.js';

// Zod schema for twitterapi.io response (validate at boundary)
const XSearchApiResponseSchema = z.object({
  tweets: z.array(z.object({
    id: z.string(),
    url: z.string().url().optional(),
    author: z.object({
      userName: z.string(),
      name: z.string(),
    }),
    text: z.string(),
    viewCount: z.number().optional().default(0),
    likeCount: z.number().optional().default(0),
    createdAt: z.string(),
    extendedEntities: z.object({
      media: z.array(z.object({
        type: z.string(),
      })).optional(),
    }).optional(),
  })),
});

interface XSearchResult {
  tweetId: string;
  tweetUrl: string;
  authorName: string;
  authorHandle: string;
  text: string;
  viewCount: number;
  likeCount: number;
  createdAt: string;
}

export async function searchXVideos(
  query: string,
  maxResults?: number,
): Promise<XSearchResult[]>

export async function downloadXVideo(
  tweetUrl: string,
  outputPath: string,
  durationSec: number,
  startSec: number,
  requestId: string,
): Promise<DownloadResult>  // uses shared type with retryable
```

- [x] X/Twitter search + download functions in `clip-acquirer.ts` (not separate provider file)
- [x] Add `XSearchResponseSchema` Zod schema for twitterapi.io response validation
- [x] Implement `searchXTwitter()` — fetch with Zod parse, query sanitization
- [x] Download via `downloadViaProxyUrl()` + `enqueueProxy()` through `/download-url`
- [x] Handle errors: empty results, network timeout (graceful fallback)
- [ ] Add `TWITTER_API_IO_KEY` env var to VPS `.env`
- [ ] Add daily API call budget counter (circuit-break at threshold to prevent runaway costs)

#### 2.3 Wire into `clip-acquirer.ts`

In `acquireCandidates()`, after YouTube block and before Pexels:

```typescript
// After YouTube candidates exhausted, try X/Twitter
if (candidates.length < targetCount && TWITTER_API_IO_KEY) {
  const xResults = await searchXVideos(query, 3);
  for (const tweet of xResults) {
    if (candidates.length >= targetCount) break; // satisficing: stop when enough
    const dlResult = await downloadXVideo(tweet.tweetUrl, outputPath, ...);
    if (dlResult.ok) {
      candidates.push({ source: 'x', videoId: tweet.tweetId, ... });
    }
  }
}
```

> **Research insight (Performance)**: Use a **satisficing strategy** — stop fetching once you have a clip scoring above threshold (e.g., 0.7). This cuts downloads by 50-75% in the common case.

- [x] Wire X provider into `acquireCandidates()` fallback chain
- [x] X clips go through existing Haiku vision scorer (same candidate pool)
- [ ] Add to Haiku scorer prompt: "reject if visible platform watermark" + NSFW content check
- [ ] Add X clip metadata to `AcquiredClip` logging
- [ ] Deploy to VPS

**Test**: Submit test job about a trending news event. Check PM2 logs for `source: 'x'` clips.

---

### Phase 3: TikTok Provider

**Goal**: Search TikTok via Serper.dev Google search, download via proxy.

#### 3.1 Create `worker/pipeline/providers/tiktok-provider.ts`

**Search**: Serper.dev Google search API (runs on WORKER, not proxy)
- Endpoint: `POST https://google.serper.dev/search`
- Header: `X-API-KEY: $SERPER_API_KEY`
- Body: `{ q: "site:tiktok.com/*/video ${sanitizedQuery}", num: 10 }`
- Parse `organic[].link` for TikTok video URLs
- URL validation regex: `/https:\/\/(www\.)?tiktok\.com\/@[\w.]+\/video\/\d+/`
- Also handle short links: `vm.tiktok.com/...`
- Cost: ~$0.003 per search (10 results × $0.30/1K)

> **Research insight (Security)**: Sanitize `query` before inserting into Serper.dev `q` parameter — an attacker-controlled query like `site:evil.com` could manipulate Google search results. Apply same regex as X provider.

```typescript
// worker/pipeline/providers/tiktok-provider.ts

import { z } from 'zod';
import type { DownloadResult } from './types.js';

// Zod schema for Serper.dev response
const SerperResponseSchema = z.object({
  organic: z.array(z.object({
    title: z.string(),
    link: z.string().url(),
    snippet: z.string().optional().default(''),
  })),
});

export async function searchTikTokVideos(
  query: string,
  maxResults?: number,
): Promise<Array<{ url: string; title: string; snippet: string }>>

export async function downloadTikTokVideo(
  tiktokUrl: string,
  outputPath: string,
  durationSec: number,
  requestId: string,
): Promise<DownloadResult>  // shared type with retryable
```

- [x] TikTok search + download functions in `clip-acquirer.ts` (not separate provider file)
- [x] Add `SerperResponseSchema` Zod schema for Serper.dev response validation
- [x] Implement `searchTikTok()` — Serper.dev fetch with URL parsing + query sanitization
- [x] Download via `downloadViaProxyUrl()` + `enqueueProxy()` through `/download-url`
- [x] URL validation: only pass valid TikTok video URLs to proxy (regex match)
- [ ] Add `SERPER_API_KEY` env var to VPS `.env`
- [ ] Add daily API call budget counter

#### 3.2 Wire into `clip-acquirer.ts`

After X/Twitter block, before Pexels:

- [x] Wire TikTok provider into `acquireCandidates()` fallback chain
- [x] TikTok clips go through existing Haiku vision scorer (same candidate pool)
- [ ] Deploy to VPS

**Test**: Submit test job. Check for `source: 'tiktok'` clips in run-log.json.

---

### Phase 4: BytePlus ECS Proxy (DEFERRED)

> **Research insight (Simplicity)**: This is YAGNI until GCP proves insufficient. The single GCP proxy with `concurrency=2` + circuit breaker handles the current load. Add when rate-limiting becomes a real problem — it's a 15-minute task (same `server.mjs`, different VM).

**When to implement**: If GCP proxy circuit breaker opens consistently (>3 times per job across multiple jobs).

**Goal**: Second yt-dlp proxy as failover/overflow.

#### 4.1 Provision BytePlus ECS VM

- [ ] Create BytePlus ECS instance (US East region, 2 vCPU, 4GB RAM)
- [ ] Install: Node.js 20, yt-dlp, ffmpeg
- [ ] Deploy `worker/deploy/gcp-proxy/server.mjs`
- [ ] Configure PM2: `pm2 start server.mjs --name yt-proxy && pm2 save && pm2 startup`
- [ ] Firewall: TCP 3200 from VPS IP only (`72.62.254.27/32`)
- [ ] Set env vars: `PORT=3200`, `YT_PROXY_SECRET=<separate-token>`, `MAX_CONCURRENT=3`
- [ ] Verify VM cannot reach GCP metadata service (169.254.169.254) — SSRF protection
- [ ] Test YouTube download connectivity from BytePlus before wiring into worker

#### 4.2 Wire ProxyClient failover in worker

> **Research insight (Architecture)**: Create a `ProxyClient` abstraction with circuit breaker — failover logic in ONE place, not duplicated across providers.

```typescript
// worker/pipeline/proxy-client.ts
interface ProxyConfig { name: string; url: string; secret: string; }

class ProxyClient {
  private proxies: ProxyConfig[];
  private circuits: Map<string, CircuitState>;

  async download(endpoint: string, body: object): Promise<Response> {
    for (const proxy of this.proxies) {
      if (this.isCircuitOpen(proxy.name)) continue;
      try {
        const res = await fetch(`${proxy.url}${endpoint}`, { ... });
        if (res.ok) { this.recordSuccess(proxy.name); return res; }
        if (res.status >= 500) { this.recordFailure(proxy.name); continue; }
        return res; // 4xx = client error, don't retry on different proxy
      } catch { this.recordFailure(proxy.name); continue; }
    }
    throw new Error('All proxies exhausted');
  }
}
```

> **Research insight (Performance)**: Use a circuit breaker (3 failures → open, 60s recovery) instead of per-request 120s timeout failover. A dead primary wastes **5s total** instead of **120s × N requests**.

- [ ] Create `worker/pipeline/proxy-client.ts` with `ProxyClient` class
- [ ] Implement circuit breaker (3 consecutive failures → open, 60s half-open recovery)
- [ ] `BOT_BLOCKED` response instantly opens circuit (same pattern as existing `ytBotBlocked`)
- [ ] Add `resetCircuits()` called once per job (same pattern as `resetBotBlocked()`)
- [ ] Add `YT_PROXY_URL_2` env var to VPS `.env`
- [ ] Add `YT_PROXY_SECRET_2` env var (separate token from GCP)
- [ ] Add `proxyUsed: 'primary' | 'secondary'` to clip logging
- [ ] Deploy to VPS

**Test**: Kill GCP proxy PM2, submit test job. Verify clips download via BytePlus proxy.

---

### Phase 5: Logging & Cost Tracking

- [x] Add `'x' | 'tiktok'` to `AcquiredClip.source` type
- [ ] Add to `BrollLog.clips[]`: `platform`, `tweetId`, `tiktokVideoId`
- [ ] Add Google Sheets columns: `X Searches`, `TikTok Searches`, `X Clips Used`, `TikTok Clips Used`
- [ ] Add cost tracking in `sheets-logger.ts`: twitterapi.io ($0.15/1K) + Serper.dev ($0.30/1K)
- [ ] Log API call counts per run for cost attribution

---

## Acceptance Criteria

### Functional
- [ ] Proxy requests rate-limited (concurrency=2, 1 new/2s) — zero timeout errors in logs
- [ ] X/Twitter videos found and downloaded for trending news events
- [ ] TikTok videos found and downloaded for popular events
- [ ] All clips (any source) pass through Haiku vision scorer before inclusion (incl. NSFW + watermark check)
- [ ] Graceful fallback: if X/TikTok fail, YouTube+Pexels+T2I chain still works
- [ ] `/download-url` SSRF-hardened (domain allowlist + path validation + DNS check + HTTPS + no userinfo)

### Non-Functional
- [ ] Per-scene b-roll time budget: 60s total with shrinking per-tier timeouts
- [ ] X search: <2s latency, <$0.01/video
- [ ] TikTok search: <2s latency, <$0.01/video
- [ ] No increase in pipeline failure rate (monitor Google Sheets)

### Quality Gates
- [ ] All new providers have error handling (timeout, rate limit, empty results)
- [ ] Shared `DownloadResult` type used by all providers (with `retryable` field)
- [ ] Zod schemas validate all external API responses at boundary
- [ ] `AcquiredClip.source` populated for every clip from every provider
- [ ] `default: never` exhaustiveness on all `switch(source)` statements
- [ ] Run-log.json includes platform metadata for all clips
- [ ] Google Sheets tracks per-platform costs

---

## Security Considerations

1. **SSRF prevention (CRITICAL)**: `/download-url` MUST validate URLs comprehensively:
   - HTTPS only (reject `http://`)
   - Reject userinfo (`user:pass@host` bypasses domain check)
   - Reject non-standard ports
   - Domain allowlist with exact + subdomain matching
   - Per-platform path pattern validation (X: `/user/status/\d+`, TikTok: `/@user/video/\d+`)
   - DNS resolution check — reject private IPs (10.x, 172.16-31.x, 192.168.x, 169.254.x, 127.x)
   - Add `--no-playlist` to yt-dlp args

2. **Cookie security**:
   - Separate cookie files per platform: `cookies-youtube.txt`, `cookies-x.txt`, `cookies-tiktok.txt`
   - `chmod 600` on all cookie files
   - Never log cookie contents or pass cookies as env vars
   - Strip `cookiesAvailable` from unauthenticated `/health` response (info disclosure)
   - Document cookie rotation runbook (monthly refresh)

3. **API key management**: `TWITTER_API_IO_KEY` and `SERPER_API_KEY` in `.env` only. Never commit. Add daily API call budget counters to prevent runaway costs.

4. **Query sanitization**: Apply character restriction regex (`/^[\p{L}\p{N}\s\-.,!?'"]+$/u`) to queries before passing to twitterapi.io and Serper.dev. Prevents query injection (e.g., `site:evil.com`).

5. **Content safety**: All UGC clips (X, TikTok) go through Haiku vision scorer. Enhance scorer prompt to also check for:
   - NSFW content
   - Visible platform watermarks (especially TikTok)
   - Hate symbols or graphic violence

6. **BytePlus proxy firewall**: Restrict inbound TCP 3200 to VPS IP only. Verify VM cannot reach cloud metadata (169.254.169.254).

---

## Dependencies & Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| twitterapi.io becomes unreliable | No X clips | Graceful fallback to YouTube. Easy to swap to another provider. twitterapi.io is unofficial (no SLA) — plan for provider swaps. |
| yt-dlp X/TikTok extractors break | Downloads fail | Pin yt-dlp version. Monitor for auth errors. Fallback chain handles it. |
| Cookie expiry (X/TikTok) | Silent download failures | Log yt-dlp stderr for auth errors. Alert on consecutive failures. Separate cookies per platform. Monthly rotation runbook. |
| Serper.dev pricing changes | Cost increase | Google CSE as alternative ($5/1K queries). Or direct scraping as last resort. |
| BytePlus ECS region blocks YouTube | Proxy unusable | Test connectivity first. Use US East (should be fine). |
| SSRF via URL parsing bypass | Internal network access | Full validation: HTTPS, no userinfo, DNS resolution check, path patterns. |
| UGC watermarks/NSFW in output | Unprofessional/unsafe video | Enhanced Haiku scorer prompt with watermark + NSFW detection. |
| Proxy queue starvation (slow request blocks all) | Pipeline stalls | `throwOnTimeout: true` at 130s, plus per-tier time budgets. Queue event monitoring logs warnings if pending > 3. |

## Environment Variables (New)

| Variable | Where | Purpose |
|----------|-------|---------|
| `PROXY_CONCURRENCY` | VPS | Worker-side proxy queue limit (default: 2) |
| `TWITTER_API_IO_KEY` | VPS | twitterapi.io API key |
| `SERPER_API_KEY` | VPS | Serper.dev API key |
| `CLIP_SOURCE_PRIORITY` | VPS | Provider fallback order (default: `youtube,x,tiktok,pexels`) |
| `YT_PROXY_URL_2` | VPS | BytePlus ECS proxy URL (Phase 4, deferred) |
| `YT_PROXY_SECRET_2` | VPS | BytePlus ECS proxy auth token (Phase 4, deferred) |
| `ALLOWED_DOWNLOAD_DOMAINS` | GCP proxy | Configurable domain allowlist for `/download-url` |

## Deployment Checklist

### Phase 0 (VPS Worker)
1. Back up `.env` and `dist/` on VPS
2. Build locally, SCP to VPS
3. Add `PROXY_CONCURRENCY=2` to `.env`
4. `pm2 restart a47-video-worker`
5. Watch logs 30s for startup errors
6. Run test job, confirm serialized proxy requests

### Phase 1 (GCP Proxy)
1. Back up `server.mjs` on GCP proxy
2. `scp server.mjs a47-yt-proxy:/opt/yt-proxy/`
3. `pm2 restart yt-proxy`
4. Test `/health`, `/search-download` (regression), `/download-url` (new)
5. **Do NOT proceed to Phase 2 until Phase 1 has zero errors and 1+ successful video run**

### Phase 2-3 (VPS Worker — X/TikTok providers)
1. Add `TWITTER_API_IO_KEY`, `SERPER_API_KEY` to VPS `.env`
2. Test each API key independently (curl the provider APIs)
3. Build + deploy + restart
4. Run test job on trending news event, check for `source: 'x'` and `source: 'tiktok'` in run-log

### Rollback (any phase)
```bash
# VPS
cd /opt/a47-video-worker && rm -rf dist && cp -r dist.bak-YYYYMMDD dist && cp .env.bak-YYYYMMDD .env && pm2 restart a47-video-worker

# GCP proxy
gcloud compute ssh a47-yt-proxy -- 'cp /opt/yt-proxy/server.mjs.bak-YYYYMMDD /opt/yt-proxy/server.mjs && pm2 restart yt-proxy'
```

## Relevant Learnings (from `docs/solutions/`)

1. **`clip-acquisition-youtube-bot-pexels-schema-fixes.md`**: Fast-fail `ytBotBlocked` flag pattern — new providers should follow same pattern (skip after first auth failure within a job).

2. **`yt-dlp-native-search-youtube-proxy-migration.md`**: Proxy architecture: `DownloadResult` discriminated union, `X-Video-Id`/`X-Video-Title` headers, `express.json({ limit })` hardening, `decodeURIComponent` try-catch. New `/download-url` must replicate all of these.

3. **`b-roll-clip-selection-quality-framework.md`**: Multi-candidate scoring, `usedClipIds` dedup state, `AcquiredClip` interface. New X/TikTok sources must return compatible objects and participate in vision scoring + dedup.

4. **`byteplus-omnihuman-429-concurrency-limit-timeout.md`**: Single-concurrency timeout must exceed server-side task duration. Escalating backoff on 429s. Directly applicable to proxyQueue timeout configuration.

## References

### Internal
- `worker/pipeline/clip-acquirer.ts` — orchestrator, wire new providers here
- `worker/pipeline/providers/youtube-provider.ts` — pattern to follow for new providers
- `worker/pipeline/providers/pexels-provider.ts` — Zod validation pattern
- `worker/concurrency.ts` — add `proxyQueue` here
- `worker/deploy/gcp-proxy/server.mjs` — add `/download-url` endpoint here
- `docs/brainstorms/2026-03-16-video-pipeline-broll-upgrade-brainstorm.md` — full brainstorm context
- `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md` — bot detection patterns
- `docs/solutions/integration-issues/yt-dlp-native-search-youtube-proxy-migration.md` — proxy architecture learnings
- `docs/solutions/integration-issues/b-roll-clip-selection-quality-framework.md` — scoring + dedup patterns

### External
- [twitterapi.io Advanced Search](https://docs.twitterapi.io/api-reference/endpoint/tweet_advanced_search) — API reference
- [Serper.dev](https://serper.dev/) — Google search API
- [yt-dlp supported sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) — X/TikTok support status
