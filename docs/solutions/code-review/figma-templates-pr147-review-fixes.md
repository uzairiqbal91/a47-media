---
title: "PR #147 Code Review: Client-side Konva Template Rendering — 16 Findings"
category: code-review
date_occurred: "2026-03-25"
date_documented: "2026-03-25"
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
modules:
  - figma
  - api/figma
  - components/figma
related_issues:
  - "PR #147"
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
- [ ] Test that policies are idempotent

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
- [ ] If PUT/PATCH endpoint → field-by-field input validation
- [ ] If accepting base64 → size check before `Buffer.from()` decoding
- [ ] If accepting file paths/IDs → UUID format validation (path traversal prevention)

### Performance
- [ ] If updating multiple rows → `Promise.all()`, not sequential `for/await`
- [ ] If canvas/GPU operations in `useMemo` → per-item cache with stable keys
- [ ] If long-running route → `export const maxDuration = N`

### Code Quality
- [ ] No `console.log()` in production code (use `console.error()` with `[Module]` prefix)
- [ ] No duplicated type definitions across files
- [ ] No `[key: string]: any` index signatures
- [ ] No unused props or dead code branches

---

## Related Documentation

- [AI Videos storage bucket P1](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Same storage bucket pattern
- [BytePlus SSRF allowlist](../integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — Earlier static-hostname SSRF approach (superseded by DNS-resolution pattern for proxy endpoints)
- [Axios SSRF CVE-2025-27152](../security-issues/axios-ssrf-cve-2025-27152-npm-overrides-fix.md) — Transitive SSRF via axios
- [Wizard type safety refactoring](../code-quality/wizard-component-refactoring-type-safety-duplication.md) — Similar type consolidation pattern
- [PR #106 RAG review fixes](../code-review/pr106-rag-vector-buckets-review-fixes.md) — Parallel API calls, `any` removal
