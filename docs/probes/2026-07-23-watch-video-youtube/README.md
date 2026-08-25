# watch_video — YouTube leg live smoke: **PASS**

_2026-07-23 · plan `docs/plans/2026-07-22-005-feat-video-analysis-ingest-plan.md` U3 (YouTube slice) · gated test: `src/lib/agent/__tests__/watch-video.live.test.ts`_

## Verdict

**PASS.** The real `watch_video` path — `validateYouTubeUrl` → `analyzeYouTubeVideo` → `callOpenRouterVideo` (pinned `google-ai-studio`, `allow_fallbacks:false`, `google/gemini-2.5-flash`) → `splitAnalysis` — returns a faithful transcript **and** a correctly structured breakdown for a real public YouTube video. AE2 holds against the live vendor, not just mocks.

## What was proven (live, paid API)

- **Input:** `https://www.youtube.com/watch?v=jNQXAC9IVRw` ("Me at the zoo", ~19s, public).
- **Transcript** (verbatim, accurate): _"All right, so here we are in front of the uh elephants. Um the cool thing about these guys is that … they have really really, really long um trunks. And that's … cool. And that's pretty much all there is to say."_
- **Breakdown** carried exactly the mandated sub-headings — **Hook / Pacing / On-screen text / Composition / Overall** — each with accurate, specific content (medium close-up, centered subject, elephants behind metal fencing, overcast even lighting, red/grey/blue jacket, direct-address vlog format).
- `splitAnalysis` correctly separated the `## TRANSCRIPT` and `## BREAKDOWN` sections; raw reply ~1523 chars.
- Provider pin held — no gateway error; served by Google AI Studio.

## Reproduce

```bash
LIVE_SMOKE=1 OPENROUTER_API_KEY=… npx vitest run src/lib/agent/__tests__/watch-video.live.test.ts
```

The test is `it.runIf(LIVE_SMOKE=1 && OPENROUTER_API_KEY)` — **inert in CI and normal runs** (verified: 1 skipped, 0 network), so it never spends money or hits the network unbidden.

## Notes carried forward

- A **private / removed / age- or region-restricted** video surfaces as an upstream 404, which the tool maps to a handled `WatchVideoError('unavailable')` and **refunds** the credits (unit-tested). A wrong/missing provider pin also 404s (proven in U1) — but this leg always pins AI Studio, so a 404 here means the video itself is unavailable.
- A malformed model reply that omits the `## BREAKDOWN` sentinel is **never dropped** — `splitAnalysis` returns the whole reply as the breakdown (unit-tested).
- Cost: this 19s clip was ~$0.003 of OpenRouter; see the PR's cost appendix for the length/cost table and the 3-credit rationale.
