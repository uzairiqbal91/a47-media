---
title: "Figma Templates Code Review: PR #147 (16 findings) + PR #151 (8 findings)"
category: code-review
date_occurred: "2026-03-25"
date_documented: "2026-03-25"
last_updated: "2026-03-25"
severity: high
tags:
  - security
  - ssrf
  - input-validation
  - performance
  - typescript
  - supabase-storage
  - rls
  - code-review
  - figma-templates
  - konva
  - cross-tenant
  - staging-protocol
  - silent-failure
modules:
  - figma
  - api/figma
  - components/figma
related_issues:
  - "PR #147"
  - "PR #151"
---

# PR #147 Code Review: Client-side Konva Template Rendering

**PR**: feat: Client-side Konva template rendering with multi-format export
**Scope**: 40 files, +6343/-1376
**Review date**: 2026-03-25
**Outcome**: 16 issues found (3 P1, 7 P2, 6 P3). All fixed before merge.

---

## Problem

PR #147 replaced the VPS/ComfyUI template rendering dependency with client-side Konva.js canvas rendering. A multi-agent code review (Security Sentinel, Performance Oracle, Architecture Strategist, TypeScript Reviewer, Code Simplicity Reviewer, Data Migration Expert, Learnings Researcher) identified 16 issues spanning security, performance, type safety, architecture, and data integrity.

---

## Root Cause Analysis

The issues fell into predictable categories for a large feature PR:

1. **Security boundaries not hardened** — Image proxy added for CORS bypass but SSRF protections were hostname-string-based (bypassable). Storage bucket created manually without RLS. API endpoint accepted raw JSON without validation.
2. **Performance shortcuts during prototyping** — Sequential DB updates, no memoization caching, debug logging left in.
3. **Type definitions grew organically** — Same interfaces copy-pasted across 3 files as the pipeline evolved, with `[key: string]: any` escape hatches.

---

## Findings & Fixes

### P1-1: SSRF Bypass in Image Proxy

**File**: `src/app/api/figma/image-proxy/route.ts`

**Problem**: Hostname-string prefix checks bypassed by IPv6 (`[::1]`), DNS rebinding, decimal/octal IPs. SVG content type allowed (XSS vector). `http:` allowed in production. Wildcard CORS.

**Fix**: DNS-resolution-based IP validation:

```typescript
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

function isPrivateIP(ip: string): boolean {
  // IPv6 loopback and link-local
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc00:') || ip.startsWith('fd00:')) return true
  // IPv4-mapped IPv6 — extract IPv4 part
  const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  const v4 = v4Mapped ? v4Mapped[1] : ip
  const parts = v4.split('.').map(Number)
  if (parts.length !== 4 || parts.some(p => isNaN(p))) return !v4Mapped
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true       // 0/8, 10/8, 127/8
  if (a === 169 && b === 254) return true                  // 169.254/16 (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true         // 172.16/12
  if (a === 192 && b === 168) return true                  // 192.168/16
  return false
}

// Resolve DNS then validate the actual IP
let resolvedIP: string
if (isIP(hostname)) { resolvedIP = hostname }
else { resolvedIP = (await lookup(hostname)).address }
if (isPrivateIP(resolvedIP)) return NextResponse.json({ error: 'Internal URLs not allowed' }, { status: 400 })
```

Also: removed SVG from allowed types, restricted `http:` to `NODE_ENV === 'development'`, removed wildcard CORS header.

### P1-2: Missing Storage Bucket Migration

**Problem**: `figma_templates` storage bucket used by 3+ code paths but never created in migration. No storage RLS policies. **Known pattern** — AI Videos bucket had the same P1 issue (see `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`).

**Fix**: New migration (`20260325_figma_templates_storage_and_constraints.sql`):
- Bucket creation: `INSERT INTO storage.buckets ... ON CONFLICT DO NOTHING`
- 4 storage RLS policies using `(storage.foldername(name))[1]` ownership pattern
- 3 CHECK constraints on enum columns (`background_type`, `layer_type`, `text_align`)

### P1-3: PUT Endpoint Zero Input Validation

**File**: `src/app/api/figma/templates/[id]/route.ts`

**Problem**: `request.json()` trusted entirely — `layer_type` could be `<script>`, `font_size` could be `-999`.

**Fix**: `validateLayerUpdate()` function with field-by-field validation:
- **Integers**: `Number()` + `Number.isFinite()` + `Math.round()`
- **Floats**: `Number()` + `Number.isFinite()`
- **Booleans**: `Boolean()` coercion
- **Strings**: `String()` + `.slice(0, 10000)` truncation
- **Enums**: Validated against `VALID_LAYER_TYPES` / `VALID_TEXT_ALIGNS` allowlists
- **JSONB**: Only pass through if `null` or `typeof === 'object'`
- **Base64 preview**: 5MB size limit checked *before* `Buffer.from()` decoding

### P2-4: Sequential Layer Updates → Promise.all

**Problem**: `for` loop with `await` per layer = O(n) round-trips. 15 layers = 750-1500ms.

**Fix**: Map to promise array, `Promise.all()`. Reduces to ~1 round-trip time.

### P2-5: maskedImages Recomputes All Layers

**Problem**: `getImageData()` (GPU-CPU sync) for every image layer when any image loads.

**Fix**: Per-layer cache ref keyed on `layerId:imgSrc:assetSrc:width:height`. Only recomputes changed layers.

### P2-6: Console.log Spam

**Problem**: Recursive `logChildTree()` and per-node logging in production code.

**Fix**: Removed all debug logging from `flatten-plugin-json.ts` and `template-converter.ts`.

### P2-7: Triplicated Type Definitions

**Problem**: `PluginChild`, `PluginFrame`, `PluginJson`, `rgbaToHex()` defined identically in 3 files.

**Fix**: Consolidated into `src/lib/figma/types.ts`. All consumers import from there. (auto memory [claude]: Follows the existing project lesson about splitting monolithic files by domain with barrel exports.)

### P2-8: `[key: string]: any` Index Signature

**Problem**: Defeated all TypeScript checking on `PluginChild`.

**Fix**: Removed index signature. All 30+ fields now explicitly typed with proper optional markers.

### P2-9: Missing maxDuration Exports

**Fix**: Added `export const maxDuration = 30` to image-proxy and templates CRUD routes.

### P2-10: Unbounded Base64 Processing

**Fix**: 5MB size limit on base64 strings checked *before* `Buffer.from()` decoding. Also added UUID validation on `template_id` in render route (path traversal prevention).

### P3: Nice-to-Have (6 items)

| # | Finding | Fix |
|---|---------|-----|
| 11 | Dead `isUserInput` ternary (both branches identical) | Removed |
| 12 | Unused `previewUrl` prop on KonvaTemplateRenderer | Removed from interface |
| 13 | `overlayProps: any` + canvas monkey-patching | Typed `MaskedImage` interface; typed overlayProps |
| 14 | Duplicated clip bounds calculation | Shared `computeClipArea()` helper in types.ts |
| 15 | Missing overlay/shape in `getTypeBadgeStyle` | Added both cases |
| 16 | No runtime `layer_type` validation in `mapDbToTemplate` | Fallback to `'decorative'` for invalid values |

---

---

## PR #151: Client-side Image Extraction — 8 Findings

**PR**: feat: client-side image extraction for Vercel upload + template rendering improvements
**Scope**: 8 files, +189/-18 (before review fixes)
**Review date**: 2026-03-25
**Outcome**: 2 P1, 3 P2, 3 P3. All fixed before merge.

### Context

PR #151 added client-side image extraction to bypass Vercel's 4.5MB API route body limit. Large base64 images in the Figma plugin JSON are extracted in the browser, uploaded directly to Supabase storage, and replaced with `__staged__:path` references. The server-side converter resolves these references back to buffers during template processing.

### Root Cause Analysis

1. **Service client used with user-supplied paths** — `resolveBase64()` accepted arbitrary storage paths from the client payload and downloaded them via service client (RLS bypass). No ownership validation.
2. **Error handling that hides data corruption** — Upload failures logged `console.warn` but left broken `__staged__:` references in the JSON. Templates were created with silently missing images.
3. **Regression of PR #147 fixes** — `[key: string]: any` index signatures re-added to `PluginChild`/`PluginFrame` (was removed in P2-8 above). Duplicate storage policies migration created (checklist item from P1-2 not followed).

### Findings & Fixes

#### P1-1: Cross-tenant File Read via Unvalidated `__staged__` Path

**File**: `src/lib/figma/template-converter.ts`

**Problem**: `resolveBase64()` stripped the `__staged__:` prefix and passed the remainder to `serviceClient.storage.download()` without validating the path belonged to the authenticated user. A malicious client could craft `__staged__:other-user-id/template-id/preview.png` to read another user's files.

**Fix**: Added `expectedUserId` parameter with prefix validation:

```typescript
// types.ts — shared constant
export const STAGED_PREFIX = '__staged__:'

// template-converter.ts
async function resolveBase64(
  serviceClient: SupabaseClient,
  base64OrStaged: string,
  expectedUserId?: string,
): Promise<Buffer> {
  if (base64OrStaged.startsWith(STAGED_PREFIX)) {
    const storagePath = base64OrStaged.slice(STAGED_PREFIX.length)
    if (expectedUserId && !storagePath.startsWith(`${expectedUserId}/`)) {
      throw new Error(`Access denied: staged path does not belong to user ${expectedUserId}`)
    }
    // ... download from storage
  }
}
```

All 3 callsites (`uploadAsset`, `uploadPreview`, composite upload) updated to pass `userId`.

#### P1-2: Silent Upload Failure Creates Templates with Missing Images

**File**: `src/lib/figma/api.ts`

**Problem**: `extractAndUploadImages()` logged `console.warn` on upload failure but left `__staged__:path` in the JSON. Server's `resolveBase64()` threw on download → `uploadAsset` caught and returned `null` → template saved with missing images. No user feedback.

**Fix**: Collect failures and throw after all batches complete:

```typescript
const failures: string[] = []

await Promise.all(
  batch.map(async (blob) => {
    try {
      const { error } = await supabase.storage.from('figma_templates').upload(...)
      if (error) { failures.push(blob.path) }
    } catch {
      failures.push(blob.path)
    }
  })
)

if (failures.length > 0) {
  throw new ApiError(500, `Failed to upload ${failures.length} image(s) to storage. Please try again.`)
}
```

#### P2-3: Duplicate Storage Policies Migration

**Problem**: New `20260325_figma_templates_storage_policies.sql` re-created all 4 RLS policies already in `20260325_figma_templates_storage_and_constraints.sql`. Would result in 8 redundant policies.

**Fix**: Deleted the duplicate migration. **Lesson**: Each storage bucket gets exactly one migration file. Never re-declare policies in a subsequent migration (strengthens the Storage Bucket Checklist below).

#### P2-4: `[key: string]: any` Index Signatures Re-introduced (Regression)

**Problem**: Index signatures added to both `PluginChild` and `PluginFrame`, defeating TypeScript checking on 30+ typed fields. This was already removed in PR #147 (finding P2-8 above).

**Fix**: Removed both index signatures. The `walk()` function already uses `any` for its parameter type.

#### P2-5: `atob()` DOMException Crashes Entire Upload Batch

**File**: `src/lib/figma/api.ts`

**Problem**: `atob()` inside `Promise.all` batch with no per-item try/catch. One corrupt base64 string kills all concurrent uploads in that batch.

**Fix**: Per-blob try/catch (same block as P1-2 fix). Failed blobs push to `failures` array; batch continues.

#### P3: Nice-to-Have (3 items)

| # | Finding | Fix |
|---|---------|-----|
| 6 | Magic string `__staged__:` duplicated in client and server | Extracted `STAGED_PREFIX` constant in `types.ts`, imported by both |
| 7 | Unused `path` parameter threaded through recursive `walk()` | Removed parameter and all recursive call arguments |
| 8 | Double `JSON.stringify` on multi-MB payloads (size check + fetch body) | Cached first stringify result, reused when extraction not needed |

---

## Reusable Patterns

### 1. SSRF Protection (DNS-Resolution Based)

For any server-side URL fetch:
1. Parse URL, enforce HTTPS in production
2. Block `.local`/`localhost` hostnames
3. Resolve DNS with `node:dns/promises` `lookup()`
4. Validate resolved IP against comprehensive private range list (IPv4 + IPv6 + mapped)
5. Set `AbortSignal.timeout()` on fetch
6. Validate content-type against allowlist (no SVG)

### 2. Storage Bucket Checklist

For every new Supabase storage bucket:
- [ ] Migration creates bucket with `INSERT INTO storage.buckets ... ON CONFLICT DO NOTHING`
- [ ] 4 RLS policies: INSERT, SELECT, DELETE, UPDATE using `(storage.foldername(name))[1]`
- [ ] CHECK constraints on related table enum columns
- [ ] One migration file per bucket — never re-declare policies in a subsequent migration (PR #151 lesson)
- [ ] If service client reads from user-supplied paths → validate path starts with `userId/` before download (PR #151 P1-1)

### 3. API Input Validation Pattern

For PUT/PATCH endpoints:
- Validate by field type (integer, float, boolean, string, enum, JSONB)
- Use `Number.isFinite()` not `typeof === 'number'` (catches NaN, Infinity)
- Truncate strings to max length
- Validate enums against explicit allowlists
- Check base64/blob sizes *before* decoding

### 4. Parallel DB Updates

Replace `for/await` loops with `Promise.all()` for independent DB operations.

### 5. Type Consolidation

When 3+ files share type definitions: create canonical `types.ts`, remove local copies, import everywhere.

---

## Prevention Checklist

### Security
- [ ] If code fetches external URLs → DNS-resolution SSRF check (not hostname strings)
- [ ] If new storage bucket → migration with bucket creation + 4 RLS policies
- [ ] If service client downloads user-supplied paths → validate `path.startsWith(userId + '/')` (cross-tenant prevention)
- [ ] If PUT/PATCH endpoint → field-by-field input validation
- [ ] If accepting base64 → size check before `Buffer.from()` / `atob()` decoding
- [ ] If accepting file paths/IDs → UUID format validation (path traversal prevention)
- [ ] If using a staging/intermediary protocol → shared constant for the protocol marker (no magic strings across boundaries)

### Performance
- [ ] If updating multiple rows → `Promise.all()`, not sequential `for/await`
- [ ] If canvas/GPU operations in `useMemo` → per-item cache with stable keys
- [ ] If long-running route → `export const maxDuration = N`

### Reliability
- [ ] If upload/staging fails → throw before any DB write (never `console.warn` + continue — silent data corruption is a P1)
- [ ] If batch operations use `Promise.all` → per-item try/catch (one failure must not abort the entire batch)
- [ ] If `atob()` or `Buffer.from()` processes user data → wrap in try/catch (malformed input throws)

### Code Quality
- [ ] No `console.log()` in production code (use `console.error()` with `[Module]` prefix)
- [ ] No duplicated type definitions across files
- [ ] No `[key: string]: any` index signatures (use `any` on the function parameter instead)
- [ ] No unused props or dead code branches
- [ ] No magic strings shared across client/server boundary (extract shared constants)

---

## Related Documentation

- [AI Videos storage bucket P1](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Same storage bucket pattern
- [BytePlus SSRF allowlist](../integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — Earlier static-hostname SSRF approach (superseded by DNS-resolution pattern for proxy endpoints)
- [Axios SSRF CVE-2025-27152](../security-issues/axios-ssrf-cve-2025-27152-npm-overrides-fix.md) — Transitive SSRF via axios
- [Wizard type safety refactoring](../code-quality/wizard-component-refactoring-type-safety-duplication.md) — Similar type consolidation pattern
- [PR #106 RAG review fixes](../code-review/pr106-rag-vector-buckets-review-fixes.md) — Parallel API calls, `any` removal
- [Social media IDOR](../security-issues/social-media-posting-idor-cross-platform-hardening.md) — Same cross-tenant access pattern (client-supplied resource ID + service client bypass)
- [AI Images PR #121 review](../code-review/ai-image-studio-pr121-p1-p2-fixes.md) — Missing storage bucket in migration, cross-tenant via unvalidated paths
- [RAG code review fixes](../security-issues/brand-knowledge-rag-code-review-fixes.md) — Silent failure pattern on Vercel production
