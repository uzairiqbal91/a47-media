---
title: "B-Roll Clip Acquisition — Multi-Agent Code Review"
date: 2026-02-24
category: code-review
tags:
  - video-worker
  - clip-acquisition
  - ssrf
  - ffmpeg
  - performance
  - type-safety
  - pexels
  - youtube
  - security
severity: P1
components:
  - worker/pipeline/clip-acquirer.ts
  - worker/scene-processor.ts
  - worker/types.ts
  - worker/server.ts
  - worker/script-expander.ts
  - worker/pipeline/video.ts
root_cause_type: multi-dimensional (input-validation, encoding-inefficiency, state-management)
review_agents:
  - kieran-typescript-reviewer
  - security-sentinel
  - performance-oracle
  - architecture-strategist
  - code-simplicity-reviewer
  - learnings-researcher
---

# B-Roll Clip Acquisition — Multi-Agent Code Review

## Problem Statement

A comprehensive code review was conducted on the B-roll clip acquisition feature — a new 447-line module (`worker/pipeline/clip-acquirer.ts`) that replaces T2I-only B-roll generation with a YouTube (yt-dlp) → Pexels API → T2I+Ken Burns fallback chain. Six parallel review agents examined the commit from different angles.

**Branch**: `integrate/video-automation`
**Commit**: `b6a73c7 feat(video-worker): replace T2I B-roll with YouTube/Pexels clip acquisition`
**Scope**: 19 files changed (+2229/-121 lines)

**Overall Verdict**: Approve with suggestions. Architecture is clean, module boundary is correct, dependency graph is acyclic. Nine actionable findings were filed as todos (093-101).

## Key Findings

### P1 — Security: Pexels Host Allowlist Subdomain Bypass

**File**: `clip-acquirer.ts:194`

The host validation uses `.endsWith()` which allows subdomain spoofing:

```typescript
// VULNERABLE — evil-videos.pexels.com passes this check
!PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host.endsWith(h))
```

An attacker who can influence Pexels API responses (compromised account, CDN redirect) could redirect downloads to attacker-controlled servers, enabling SSRF or malicious file injection.

**Fix** (one-line):
```typescript
!PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host === h || downloadUrl.host.endsWith('.' + h))
```

**Todo**: #093

---

### P2 — Performance: Double FFmpeg Encode Per Clip

**Files**: `clip-acquirer.ts:254` + `scene-processor.ts:152`

Every YouTube/Pexels clip goes through TWO full x264 re-encodes:

1. `cropAndNormalize()` — CRF 23, crop + scale 720x1280 + fps=30, strip audio
2. `normalizeVideo()` in `concatClips()` — CRF 18, fps=30, yuv420p, audio processing

The second pass re-encodes video that was just encoded, and processes a silent audio stream through AAC filters needlessly.

**Impact**: 90-180 seconds wasted per video (18 clips x 5-10s per redundant encode).

**Fix**: Add `-pix_fmt yuv420p` to `cropAndNormalize()` output, skip the normalization loop in `concatClips()`, use `concatCopy()` directly.

**Todo**: #094 (supersedes #089)

---

### P2 — Security: Pexels Download Safety Gaps

**File**: `clip-acquirer.ts:198-213`

Two related issues:

1. **No streaming byte limit**: Content-Length is advisory. Chunked responses bypass the pre-download size check, allowing unlimited data to disk.
2. **Fetch follows redirects**: Host validated before fetch, but `fetch()` follows up to 20 redirects by default — potentially reaching internal network addresses.

**Fix**: Add byte-counting transform stream + set `redirect: 'manual'` on the fetch call.

**Todo**: #097

---

### P2 — Performance: ytBotBlocked Resets Per-Scene, Not Per-Run

**File**: `clip-acquirer.ts:382`

The `ytBotBlocked` flag resets at the start of each scene's `acquireSceneClips()` call. If YouTube blocks on scene 1, scene 2 resets the flag and wastes 30s retrying YouTube before getting blocked again. Across 6 scenes: up to 180 seconds wasted.

**Fix**: Export `resetYtBotBlocked()`, call once per job in `server.ts` before the scene loop.

**Todo**: #096

---

### P2 — Type Safety: `as never` Cast

**File**: `clip-acquirer.ts:213`

```typescript
await pipeline(Readable.fromWeb(videoRes.body as never), fileStream);
```

`as never` bypasses ALL type checking. Should use `as ReadableStream<Uint8Array>`.

**Todo**: #095

---

### P2 — Security: Scene ID Not Path-Sanitized

**File**: `scene-processor.ts` (lines ~197, ~391, ~511)

Scene ID prefix uses only `replace(/-/g, '_')` — forward slashes and other path characters are preserved. AI-generated scene IDs could theoretically contain path separators.

**Fix**: `scene.id.replace(/[^a-zA-Z0-9_]/g, '_')`

**Todo**: #098

---

### P3 — Performance: CRF 18 Wasteful for Intermediates

**File**: `video.ts` (lines 83, 257, 286, 317)

CRF 18 (near-lossless) used for intermediate files that Remotion re-encodes anyway. CRF 23 is 40-60% faster with negligible quality difference.

**Todo**: #099

---

### P3 — Code Quality: Dead DownloadResult Fields

**File**: `clip-acquirer.ts:71`

`videoUrl` and `videoId` on the success branch are constructed but never read by any caller — pure YAGNI violation.

**Todo**: #100

---

### P3 — Known Issue: replaceAudio -shortest + -c:v copy

**File**: `video.ts:140-146`

The `-shortest` + `-c:v copy` combination contradicts the project's own documented constraint. Downstream `trimToExactDuration()` may mask the issue.

**Todo**: #101

## What Works Well

The review identified significant strengths worth preserving:

1. **Zod validation on Pexels API responses** — Validates structure before accessing properties; catches API contract changes
2. **`execFile` over `exec`** — Prevents shell injection for all external commands (yt-dlp, FFmpeg)
3. **Unicode-aware query sanitization** — `\p{L}\p{N}` handles international characters correctly
4. **Streaming downloads** — `pipeline(Readable.fromWeb(...), fileStream)` prevents OOM on 100MB+ clips
5. **Bot detection fast-fail** — `ytBotBlocked` flag skips doomed YouTube retries (pattern is correct, just needs per-run scope)
6. **Emergency portrait Ken Burns fallback** — Pipeline never fails to produce video
7. **`SceneConfigSchema.strip()`** — Rejects unknown config keys at parse time
8. **URL host allowlist pattern** — Strategy is sound (despite `.endsWith` bug in implementation)
9. **`AbortSignal.timeout` on all network requests** — Prevents hanging on slow/dead servers
10. **`maxBuffer` limits on execFilePromise** — Prevents stdout overflow from verbose FFmpeg output

## Prevention Strategies

### External API Integration Checklist

When integrating new external APIs (e.g., Getty, Shutterstock), verify:

- [ ] **Exact domain matching**: `hostname === 'expected.domain'` or `.endsWith('.expected.domain')` — never bare `.endsWith()`
- [ ] **Disable redirect following**: `redirect: 'manual'` on fetch, re-validate host if following manually
- [ ] **Streaming byte limit**: Count bytes during download, abort if exceeding max
- [ ] **Zod validation BEFORE consuming response data**
- [ ] **Timeout on all network calls** — `AbortSignal.timeout()`
- [ ] **`execFile` (not `exec`)** for any external command execution

### FFmpeg Pipeline Best Practices

- [ ] **Single encode pass per clip**: Use combined filtergraph (`crop,scale,fps`) in one FFmpeg invocation
- [ ] **CRF 23 for intermediates**: Reserve CRF 18 only for final output
- [ ] **Probe before encoding**: Run `ffprobe` first — skip re-encode if codec already matches
- [ ] **Never use `-shortest` with `-c:v copy`**: Use explicit `-t` trim instead
- [ ] **Log encode FPS**: Alert if < 5 FPS (indicates VPS resource contention)

### Security Hardening for Download Pipelines

- [ ] **Sanitize all path components**: `replace(/[^a-zA-Z0-9_]/g, '_')` on any AI-generated or external IDs
- [ ] **Validate resolved paths stay within workDir**: `resolvedPath.startsWith(resolve(workDir) + '/')`
- [ ] **Don't trust Content-Length**: It's advisory — enforce byte count during streaming
- [ ] **Isolate temp files**: Write to unique per-run directories, clean up in `finally` block

### Key Insight: Trust Boundary Bleed

The underlying pattern across findings is premature trust — validation happening at one boundary while application happens at another:

- Host validated *before fetch*, but fetch follows redirects *past* the validation
- Type asserted *before use*, but `as never` bypasses the assertion entirely
- Duration reported *at acquisition*, but actual duration differs *after encode*

**Prevention**: Validate → Early exit if invalid → Safe operation → Verify result.

## Todos Created

| # | Priority | Issue | Category |
|---|----------|-------|----------|
| 093 | P1 | Pexels host allowlist subdomain bypass | Security |
| 094 | P2 | Double FFmpeg encode per clip | Performance |
| 095 | P2 | `as never` type cast on Pexels stream | Type safety |
| 096 | P2 | ytBotBlocked reset per-scene not per-run | Performance |
| 097 | P2 | Pexels streaming byte limit + redirect | Security |
| 098 | P2 | Scene ID path sanitization | Security |
| 099 | P3 | CRF 18 for intermediate encodes | Performance |
| 100 | P3 | Dead DownloadResult fields | Code quality |
| 101 | P3 | replaceAudio -shortest contradiction | Known issue |

## Estimated Impact

Implementing P1-P2 fixes:
- **Security**: Closes SSRF vector, path traversal, redirect bypass
- **Performance**: Saves **3-5 minutes per video** (double encode elimination + CRF reduction + ytBotBlocked fix)
- **Current baseline**: 8-14 min per 6-scene presenter video
- **After fixes**: ~5-9 min per video (25-40% reduction)

## Related Documentation

### Existing Solutions
- `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md` — FFmpeg `-shortest` flag fails with `-c:v copy`
- `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md` — A/V sync drift and timing orchestrator
- `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md` — YouTube bot detection, Pexels nullability, fast-fail pattern
- `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` — Error sanitization patterns

### Existing Todos (Related)
- `todos/089-pending-p2-sequential-clip-normalization.md` — Superseded by #094
- `todos/091-pending-p3-acquired-clip-duration-is-target-not-actual.md` — Duration reporting inaccuracy
- `todos/092-complete-p3-unused-onprogress-and-minor-cleanup.md` — Unused callback cleanup

### Brainstorms
- `docs/brainstorms/2026-02-24-clip-acquisition-fixes-brainstorm.md` — YouTube cookie auth, Pexels schema, fast-fail design
- `docs/brainstorms/2026-02-24-youtube-broll-replacement-brainstorm.md` — Architecture for YouTube/Pexels/T2I fallback chain

## Environment

- **VPS**: `72.62.254.27:3100`, PM2 managed (`a47-video-worker`)
- **Node.js**: 20.x, TypeScript compiled to `dist/`
- **FFmpeg**: 4.4.2
- **yt-dlp**: Latest (auto-updates)
- **Pexels API**: Free tier, PEXELS_API_KEY env var
