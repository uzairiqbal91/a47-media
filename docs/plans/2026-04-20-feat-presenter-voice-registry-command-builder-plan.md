---
title: Presenter & Voice Registry + Command Builder UI
type: feat
status: active
date: 2026-04-20
deepened: 2026-04-20
brainstorm: /Users/kenooimh/Documents/ComfyUI/docs/brainstorms/2026-04-20-custom-avatars-voices-brainstorm.md
---

# Presenter & Voice Registry + Command Builder UI

## Enhancement Summary

**Deepened on:** 2026-04-20
**Review agents used:** 14 (Security Sentinel, Architecture Strategist, Performance Oracle, TypeScript Reviewer, Data Migration Expert, Data Integrity Guardian, Code Simplicity Reviewer, Pattern Recognition, Frontend Races, Supabase Best Practices, shadcn/UI, Institutional Learnings, React Best Practices, Next.js App Router)

### Critical Fixes Required

| # | Finding | Source | Fix |
|---|---------|--------|-----|
| 1 | Storage RLS on `video_gen_A47` bucket is **wide open** — any auth user can overwrite any portrait | Security | Lock down bucket write policies; uploads ONLY via `createServiceClient()` |
| 2 | Portrait max 5MB **exceeds Vercel 4.5MB API route limit** | Security, Next.js, Pattern | Reduce to 4MB |
| 3 | `SELECT *` on `video_voices` **exposes `elevenlabs_voice_id`** (shared API credential) to client | Supabase, Security | Explicit column list, exclude voice ID |
| 4 | `ON DELETE CASCADE` on `created_by` — user deletion **kills shared default voices** | Data Integrity | Change to `ON DELETE SET NULL`, make `created_by` nullable |
| 5 | Seed data `SELECT id FROM auth.users LIMIT 1` is **non-deterministic** | Migration, Architecture, Supabase | Use `created_by = NULL` for system defaults (match `presenters.publisher_id` pattern) |
| 6 | ElevenLabs validation is an **API key oracle** — no rate limit, no format pre-validation | Security | Rate limit 10/hr, validate format `^[a-zA-Z0-9]{15,30}$` before API call |
| 7 | Dual-bucket upload is **not atomic** (plan falsely claims "transaction rolls back") | Data Integrity, Performance | Parallel upload + compensating cleanup on partial failure |
| 8 | Slug uniqueness check is **RLS-filtered** — returns false "available" for slugs owned by other users | Performance, Security | Check via `createServiceClient()` or API endpoint |

### Key Improvements Discovered

1. **Pipeline compatibility solved**: Command builder outputs resolved values (portrait URL + ElevenLabs ID), not slugs. Works immediately with existing SKILL.md — zero pipeline changes needed.
2. **Slug immutability**: No enforcement prevents slug changes after creation, breaking existing commands. Add DB trigger.
3. **Partial unique index on `is_default`**: Prevents accidental multiple defaults.
4. ~~Server-render user defaults~~ — DEFERRED to v2 (hardcode ali/liam for MVP).
5. **Use `Avatar` + `ring-2` for selection**: Handles fallbacks, avoids layout shift vs `border-2`.
6. **Install shadcn `Skeleton`**: Missing component needed for loading states.
7. **Single `<audio>` ref**: Don't create per-voice audio elements.

### MVP Simplifications (from Simplicity Review)

- **Defer user defaults** (`publishers.default_*_slug`) to v2 — hardcode ali/liam initial state
- **Cut audio preview** from VoiceSelector v1 — editors already know their voices
- **Cut debounced slug check** — submit-time validation with good error messaging is sufficient
- **Remove `safeSlug()`** — trust DB CHECK + API validation (3 layers already)
- **Merge into single migration file**

---

## Overview

Add a presenter and voice registry to the A47 platform so editors can register custom HeyGen presenter portraits and ElevenLabs voices with friendly names, select them from a visual web UI, and get ready-to-paste Claude Code commands.

**Key design decision:** The command builder outputs **resolved values** (portrait URL for `--presenter`, raw ElevenLabs ID for `--voice`) — NOT slugs. This means commands work immediately with the existing SKILL.md, which already accepts URLs for `--presenter` and raw ElevenLabs IDs for `--voice`. Slug-based resolution in the pipeline is a clean follow-up.

**Example generated command:**
```
/video news-presenter "https://example.com/article" \
  --presenter "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/sarah-chen/portrait.jpg" \
  --voice jsCqWAovK2LkecY7zXl4 \
  --overlay stat-callout \
  --broll ai \
  --layout black-bars
```

**Scope:** Web UI + Supabase schema changes only. CLI/pipeline slug resolution is a follow-up in the ComfyUI repo.

**Brainstorm:** `docs/brainstorms/2026-04-20-custom-avatars-voices-brainstorm.md` (ComfyUI repo)

---

## Pipeline Compatibility Analysis

After deep-diving into the video skill architecture (`SKILL.md`, `worker/presenters.ts`, `worker/tts.ts`), we identified **three compatibility gaps** and chose a hybrid approach that works immediately.

### The Three Systems

| System | Presenter Input | Voice Input | Source |
|--------|----------------|-------------|--------|
| **SKILL.md** (CLI) | URL or file path (downloads directly) | Raw ElevenLabs ID (`TX3LPaxmHKxFdv7VOQHJ`) | Hardcoded defaults, no Supabase access |
| **Worker** (`presenters.ts`) | Slug → hardcoded lookup (`ali`/`aisha` only) | `elevenlabs:ID` prefix or DashScope name | Hardcoded `PRESENTERS` object |
| **Web UI** (this plan) | Slug from `presenters` table | Slug from `video_voices` table | Supabase with RLS |

### Why slugs won't work with current SKILL.md

1. **`--presenter sarah-chen`** → SKILL.md has no Supabase query logic to resolve slugs. It only accepts URLs or defaults to Ali. The skill runs locally with only an anon key (no service role).
2. **`--voice emma`** → SKILL.md expects a raw ElevenLabs ID. The worker's `detectVoiceType()` checks for `elevenlabs:` prefix — a bare slug like `emma` would be routed to DashScope TTS (wrong provider).
3. **Worker hardcodes portraits** → `getPresenterFromPayload()` line 69: `portraitUrl: hardcoded.portraitUrl` — explicitly ignores the payload's URL for any slug not in the hardcoded map.

### Chosen Approach: Resolved Values (Hybrid)

The command builder resolves slugs to actual values at generation time:

- **Presenter** → outputs the portrait's Supabase Storage public URL (SKILL.md already downloads URLs)
- **Voice** → outputs the raw ElevenLabs voice ID (fetched via a secure API endpoint, never stored client-side)
- **Ali/Liam defaults** → flags omitted entirely (SKILL.md uses hardcoded defaults)

This approach:
- Works immediately with existing SKILL.md (zero pipeline changes)
- Bypasses the worker's hardcoded portrait override (SKILL.md handles portrait → HeyGen upload directly in Steps 5-6)
- Keeps `elevenlabs_voice_id` secure (fetched on-demand via authenticated API, not in client state)

### Follow-up: SKILL.md Slug Resolution (not in this plan)

A cleaner future enhancement would add Supabase REST queries to SKILL.md Step 1:
```bash
# If --presenter is not a URL, resolve slug via Supabase
curl -s "${SUPABASE_URL}/rest/v1/presenters?slug=eq.${presenter}" \
  -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}"
```
This requires adding `SUPABASE_SERVICE_ROLE_KEY` to the local CLI environment. Tracked separately.

---

## Problem Statement

Editors currently need raw HeyGen image keys and ElevenLabs voice IDs to use non-default presenters. Only Ali/Liam defaults work out of the box. Ken wants to scale to multiple editors with their own branded presenters — they shouldn't need to know API internals.

---

## Critical Architectural Decision: Extend Existing Tables

The brainstorm proposed creating NEW tables (`video_presenters`, `video_voices`). After analyzing the existing database schema, **we must NOT create `video_presenters`** — the existing `presenters` table already has the right structure and is referenced by FKs from `runs`, `presenter_composites`, and the content generation API route.

### What exists vs. what's needed

| Concern | Existing Table | Status | Action |
|---------|---------------|--------|--------|
| Presenter registry | `presenters` (slug, name, thumbnail_url, publisher_id, RLS, Ali/Aisha seeded) | Has everything except HeyGen cache columns | **ALTER** — add `heygen_image_key`, `heygen_talking_photo_id` |
| ElevenLabs voices | `voice_samples` (voice_id, voice_label, slug, provider, model) — system catalog only | No ownership model, no user-created entries | **CREATE** new `video_voices` table |
| DashScope stock voices | `tts_voices` (25 voices seeded) | Complete, read-only | No change |
| DashScope cloned voices | `cloned_voices` (publisher_id, dashscope_voice_id, status) | Complete, DashScope-specific | No change |
| User defaults | `publishers` | Missing default_presenter/voice columns | ~~ALTER~~ **DEFERRED to v2** — hardcode ali/liam for MVP |

### Why not `video_presenters`

1. **FK integrity**: `runs.presenter_id` references `presenters(id)`. Creating a parallel table means either duplicating FKs or migrating data.
2. **Missing pipeline data**: `video_presenters` omits `video_prompt_base`, `negative_prompt`, `gender` — all required by the worker for I2V generation.
3. **Dual registry confusion**: Two tables with overlapping slugs = bugs.
4. **RLS already exists**: The `presenters` table already has the dual-visibility pattern (system `publisher_id=NULL` visible to all, user-created visible to owner).

### Why a new `video_voices` table IS justified

- `voice_samples` is a system catalog with no ownership model — adding `created_by` changes its role
- `cloned_voices` is DashScope-specific (has `dashscope_voice_id`, `dashscope_model`, `preferred_name`, `ref_audio_path`)
- ElevenLabs voices need: `elevenlabs_voice_id`, `elevenlabs_model`, `sample_url`, `created_by` — distinct schema
- Naming: `video_voices` is clear and follows the `video_*` prefix convention

---

## Supabase Schema Changes

### Migration 1: Extend `presenters` table

```sql
-- 20260420_extend_presenters_heygen_cache.sql

-- Add HeyGen cache columns (populated by pipeline on first use)
ALTER TABLE presenters
  ADD COLUMN IF NOT EXISTS heygen_image_key TEXT,
  ADD COLUMN IF NOT EXISTS heygen_talking_photo_id TEXT;

-- Backfill existing presenters with known HeyGen IDs
UPDATE presenters SET heygen_talking_photo_id = '352f7fe68c6a4b63a53a187e3cee21ee'
  WHERE slug = 'ali' AND heygen_talking_photo_id IS NULL;

UPDATE presenters SET heygen_talking_photo_id = 'cddc5c1478e94d0cb7e7f661a4fae47a'
  WHERE slug = 'aisha' AND heygen_talking_photo_id IS NULL;

-- BUG FIX: Backfill thumbnail_url for system presenters (was NULL in original seed)
-- These URLs are needed for: PresenterSelector grid display AND command builder portrait URL
UPDATE presenters SET thumbnail_url = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/ali/studio.png'
  WHERE slug = 'ali' AND thumbnail_url IS NULL;

UPDATE presenters SET thumbnail_url = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/aisha/studio.png'
  WHERE slug = 'aisha' AND thumbnail_url IS NULL;
```

### Migration 2: Create `video_voices` table

> **FIXES APPLIED (from review):** `created_by` nullable + `ON DELETE SET NULL` (not CASCADE), removed duplicate UPDATE policy, seed uses `NULL` for system owner, added partial unique index on `is_default`, added slug immutability trigger, added composite index for RLS coverage.

```sql
-- 20260420_create_video_voices.sql

CREATE TABLE IF NOT EXISTS video_voices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  elevenlabs_voice_id TEXT NOT NULL,
  elevenlabs_model TEXT DEFAULT 'eleven_multilingual_v2',
  sample_url TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,  -- FIXED: nullable, SET NULL (not CASCADE)
  is_default BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),

  CONSTRAINT video_voices_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')
);

-- Indexes: composite for RLS + ORDER BY coverage
CREATE INDEX IF NOT EXISTS idx_video_voices_created_by ON video_voices(created_by);
CREATE INDEX IF NOT EXISTS idx_video_voices_active_lookup
  ON video_voices(status, is_default DESC, name) WHERE status = 'active';

-- Enforce at most ONE default voice
CREATE UNIQUE INDEX video_voices_single_default
  ON video_voices (is_default) WHERE is_default = true;

-- Trigger: auto-update updated_at
CREATE TRIGGER video_voices_updated_at
  BEFORE UPDATE ON video_voices
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Trigger: prevent slug changes after creation
CREATE OR REPLACE FUNCTION prevent_slug_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.slug IS DISTINCT FROM NEW.slug THEN
    RAISE EXCEPTION 'Slug cannot be changed after creation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER video_voices_prevent_slug_change
  BEFORE UPDATE ON video_voices
  FOR EACH ROW EXECUTE FUNCTION prevent_slug_change();

-- RLS
ALTER TABLE video_voices ENABLE ROW LEVEL SECURITY;

-- Read: system defaults (is_default OR created_by=NULL) visible to all, user-created visible to owner
CREATE POLICY "Read active voices"
  ON video_voices FOR SELECT
  TO authenticated
  USING (status = 'active' AND (is_default = true OR created_by IS NULL OR created_by = auth.uid()));

CREATE POLICY "Users create own voices"
  ON video_voices FOR INSERT
  TO authenticated
  WITH CHECK (created_by = auth.uid());

-- FIXED: single UPDATE policy with WITH CHECK (removed duplicate)
CREATE POLICY "Users update own voices"
  ON video_voices FOR UPDATE
  TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

-- No DELETE policy: soft-delete only via status='inactive'

-- Seed default: Liam (system-owned, created_by = NULL)
INSERT INTO video_voices (name, slug, elevenlabs_voice_id, elevenlabs_model, created_by, is_default)
VALUES (
  'Liam',
  'liam',
  'TX3LPaxmHKxFdv7VOQHJ',
  'eleven_multilingual_v2',
  NULL,  -- FIXED: system default has no owner (matches presenters.publisher_id=NULL pattern)
  true
) ON CONFLICT (slug) DO NOTHING;
```

### Add slug format CHECK + immutability to existing `presenters` table

> **FIX (from review):** Use `NOT VALID` + `VALIDATE CONSTRAINT` to avoid ACCESS EXCLUSIVE lock during scan.

```sql
-- In the same migration file as Migration 1
ALTER TABLE presenters
  ADD CONSTRAINT presenters_slug_format
  CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')
  NOT VALID;

ALTER TABLE presenters VALIDATE CONSTRAINT presenters_slug_format;

-- Prevent slug changes on existing presenters too
CREATE TRIGGER presenters_prevent_slug_change
  BEFORE UPDATE ON presenters
  FOR EACH ROW EXECUTE FUNCTION prevent_slug_change();

-- Add updated_at to presenters (missing from original migration)
ALTER TABLE presenters
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

CREATE TRIGGER presenters_updated_at
  BEFORE UPDATE ON presenters
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
```

### ~~Migration 3: Add user defaults to `publishers`~~ (DEFERRED to v2)

> **MVP simplification:** User defaults (`default_presenter_slug`, `default_voice_slug`) add a DB read on every page load, write endpoint, and stale detection logic. For 2-5 editors, hardcoding ali/liam as initial state is sufficient. Add when users request persistent defaults.

### ERD

```mermaid
erDiagram
    publishers ||--o{ presenters : "creates (publisher_id)"
    auth_users ||--o{ video_voices : "creates (created_by)"
    publishers {
        uuid id PK
    }
    presenters {
        uuid id PK
        uuid publisher_id FK "NULL=system"
        text slug UK
        text name
        text gender
        text default_voice
        text video_prompt_base
        text negative_prompt
        text thumbnail_url
        text heygen_image_key "NEW - cached"
        text heygen_talking_photo_id "NEW - cached"
        timestamptz updated_at "NEW"
        boolean is_active
        int sort_order
    }
    video_voices {
        uuid id PK "NEW TABLE"
        text name
        text slug UK
        text elevenlabs_voice_id
        text elevenlabs_model
        text sample_url
        uuid created_by FK "NULL=system default"
        boolean is_default
        text status
    }
    runs }o--|| presenters : "presenter_id FK"
    presenter_composites }o--|| presenters : "presenter_id FK"
```

---

## Storage

Portrait images: `video_gen_A47/presenters/{slug}/portrait.{ext}`
Voice samples: `video_gen_A47/voices/{slug}/sample.{ext}`

Both in the existing public `video_gen_A47` bucket.

**CRITICAL**: Per CLAUDE.md, presenter portraits must also exist in the `A47` bucket. The upload API route must write to BOTH buckets.

**Storage RLS**: Uploads go through an API route (not direct client upload) to enforce:
- Ownership validation (user owns the presenter slug)
- File type/size validation server-side
- Dual-bucket write

### Research Insights: Storage Security

> **CRITICAL (Security Review):** The `video_gen_A47` bucket currently has **NO write-restricting storage RLS policies**. Any authenticated user can bypass the API route and upload directly to `video_gen_A47/presenters/{any-slug}/`, overwriting any presenter's portrait — including system defaults like Ali. This is the same P1 pattern from `docs/solutions/security-issues/video-template-catalog-admin-gating-and-storage-rls.md`.

**Required:** Lock down storage write policies. Only `createServiceClient()` (service_role) should write to presenter/voice paths. Remove or restrict any authenticated-user INSERT policies on these bucket paths.

> **CRITICAL (Performance + Next.js Review):** Dual-bucket uploads are NOT transactional. Use parallel upload with compensating cleanup:

```typescript
const serviceClient = await createServiceClient()
const buffer = new Uint8Array(await file.arrayBuffer())

const [r1, r2] = await Promise.all([
  serviceClient.storage.from('video_gen_A47').upload(path, buffer, { contentType: file.type, upsert: true }),
  serviceClient.storage.from('A47').upload(path, buffer, { contentType: file.type, upsert: true }),
])

if (r1.error || r2.error) {
  // Compensate: clean up whichever succeeded
  if (!r1.error) await serviceClient.storage.from('video_gen_A47').remove([path])
  if (!r2.error) await serviceClient.storage.from('A47').remove([path])
  return NextResponse.json({ error: 'Failed to upload portrait' }, { status: 500 })
}
```

---

## TypeScript Types

Add to `src/types/database.ts`:

```typescript
// ============================================
// VIDEO VOICES (ElevenLabs voice registry)
// ============================================

export type ElevenLabsModel = 'eleven_multilingual_v2' | 'eleven_flash_v2_5'  // FIXED: string union, not bare string

export interface VideoVoice {
  id: string
  name: string
  slug: string
  elevenlabs_voice_id: string
  elevenlabs_model: ElevenLabsModel
  sample_url: string | null
  created_by: string | null  // FIXED: nullable (NULL = system default)
  is_default: boolean
  status: 'active' | 'inactive'
  created_at: string
  updated_at: string
}
```

Extend existing `Presenter` interface in `src/types/database.ts`:

```typescript
export interface Presenter {
  // ... existing fields ...
  heygen_image_key: string | null    // NEW
  heygen_talking_photo_id: string | null  // NEW
  updated_at: string  // NEW
}
```

Re-export `VideoVoice`, `ElevenLabsModel` from `src/types/index.ts`. Also add existing `Presenter`, `TtsVoice`, `PresenterBackground` to barrel exports (currently missing from `index.ts`).

### Research Insights: Types

> **TypeScript Review:** Supabase `.from().select()` returns untyped `any[] | null`. MUST cast results:

```typescript
const { data, error } = await supabase
  .from('video_voices')
  .select('id, name, slug, elevenlabs_model, sample_url, is_default, created_by')  // NEVER select *, exclude elevenlabs_voice_id
  .eq('status', 'active')
if (data) return data as Pick<VideoVoice, 'id' | 'name' | 'slug' | 'elevenlabs_model' | 'sample_url' | 'is_default' | 'created_by'>[]
```

> **Security Review:** `elevenlabs_voice_id` is an API credential for the shared ElevenLabs account. **NEVER send it to the client.** Only the pipeline needs it (via `createServiceClient()`).

---

## UI Components

### 1. PresenterSelector (`src/components/video-templates/PresenterSelector.tsx`)

Visual grid for selecting a presenter.

**Props:**
```typescript
interface PresenterSelectorProps {
  selected: string              // Current slug (always initialized to 'ali')
  onSelect: (slug: string, thumbnailUrl: string | null) => void  // Pass URL for command builder
  userId: string
}
```

**Features:**
- Grid of presenter cards: `Avatar` component (64x64) + name below (handles fallback gracefully)
- Selected state: `ring-2 ring-primary` (FIXED: avoids layout shift vs `border-2`)
- System default badge: `Badge variant="secondary"` under Ali
- "**+ Add New**" card at end → opens AddPresenterDialog
- Extract `PresenterCard` as a separate `memo()`'d component (avoid inline render in `.map()`)
- Use `aria-pressed` on card buttons for screen reader support
- Show `Skeleton` loading state while data loads (install: `npx shadcn@latest add skeleton`)

**Data fetching (with cleanup + error handling + typing):**
```typescript
const loadPresenters = useCallback(async () => {
  setIsLoading(true)
  const supabase = createClient()
  const { data, error } = await supabase
    .from('presenters')
    .select('id, slug, name, thumbnail_url, is_active, publisher_id')
    .eq('is_active', true)
    .order('sort_order')
    .order('name')
    .limit(100)
  if (error) { console.warn('[PresenterSelector] Fetch error:', error.message); return }
  setPresenters(data as Pick<Presenter, 'id' | 'slug' | 'name' | 'thumbnail_url' | 'is_active' | 'publisher_id'>[])
  setIsLoading(false)
}, [])

useEffect(() => {
  let cancelled = false
  loadPresenters().then(() => { if (cancelled) return })
  return () => { cancelled = true }
}, [loadPresenters])
```

**Layout:**
```
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│[img] │ │[img] │ │[img] │ │  +   │
│ Ali  │ │Sarah │ │ Tom  │ │ Add  │
│⭐def │ │      │ │      │ │ New  │
└──────┘ └──────┘ └──────┘ └──────┘
```

### 2. VoiceSelector (`src/components/video-templates/VoiceSelector.tsx`)

List for selecting an ElevenLabs voice.

**Props:**
```typescript
interface VoiceSelectorProps {
  selected: string              // Current slug
  onSelect: (slug: string) => void
  userId: string
}
```

**Features:**
- List items: name + model badge (`eleven_multilingual_v2` → "v2")
- Selected state: `ring-2 ring-primary` highlight (consistent with PresenterSelector)
- "(default)" badge on Liam (system default)
- "**+ Add New**" row → opens AddVoiceDialog
- ~~Play/pause audio preview~~ — DEFERRED to v2
- ~~"Your default" badge / "Set as my default"~~ — DEFERRED to v2

**Data fetching (FIXED: explicit columns, exclude `elevenlabs_voice_id`):**
```typescript
const { data: voices } = await supabase
  .from('video_voices')
  .select('id, name, slug, elevenlabs_model, sample_url, is_default, created_by')  // NEVER select *
  .eq('status', 'active')
  .order('is_default', { ascending: false })
  .order('name')
  .limit(50)
```

**Audio preview (MVP: DEFERRED):** Cut for v1 — editors already know what their voices sound like (they chose them in ElevenLabs). Add in v2 with single shared `<audio>` ref pattern (not per-voice elements).

### 3. AddPresenterDialog (`src/components/video-templates/AddPresenterDialog.tsx`)

> **RENAMED** from `AddPresenterModal` to `AddPresenterDialog` per codebase convention (shadcn component is `Dialog`, recent components use `*Dialog`).

Dialog for registering a new presenter.

**Props:**
```typescript
interface AddPresenterDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: (presenter: { slug: string; name: string; thumbnail_url: string }) => void  // Refresh + auto-select
  userId: string
}
```

**shadcn structure:** Use `DialogDescription` (Radix a11y requirement) + `DialogFooter` for action buttons. Add `useEffect` to reset form state when `open` changes to `false`.

**Fields:**
- **Name** (shadcn `Input`, required) — e.g., "Sarah Chen"
- **Slug** (shadcn `Input`, auto-generated from name, editable) — e.g., "sarah-chen"
  - Auto-generate: `name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30)`
  - Validate min length 2 client-side (CHECK constraint requires 2+ chars)
  - ~~Debounced uniqueness check~~ **(MVP: DEFERRED)** — submit-time validation is sufficient. API route catches UNIQUE violation and returns sanitized "slug taken" error.
- **Portrait photo** (drag-and-drop upload area — follow `TemplateUploadForm.tsx` pattern)
  - Show image preview via `Avatar` + `URL.createObjectURL(file)` when selected
  - Accept: `image/jpeg, image/png, image/webp` only — validate extension too (no `.php`)
  - Add `tabIndex={0}` + `onKeyDown` for keyboard accessibility on dropzone

**Photo guidelines** (shown below upload area, not inside — avoids clutter):
- Clear, front-facing headshot
- Good lighting, neutral/plain background
- No glasses, hats, or masks
- Minimum 512x512px, square aspect ratio preferred
- JPG, PNG, or WebP, **max 4MB** (FIXED: Vercel API route limit is 4.5MB; 4MB with margin for FormData overhead)

**Validation:**
- Client-side: file type + **extension** (jpg/png/webp), max 4MB, name non-empty, slug format + min length 2
- Server-side (API route): re-validate type+size, check slug uniqueness via `createServiceClient()` (global, not RLS-filtered), upload to both buckets

**Submit flow:**
1. POST `/api/presenters` with FormData (name, slug, portrait file)
2. API route validates → uploads portrait to both `video_gen_A47` and `A47` buckets
3. Inserts row into `presenters` table with `publisher_id = user.id`
4. Returns created presenter (slug, name, thumbnail_url)
5. Dialog closes, `onSuccess({ slug, name, thumbnail_url })` auto-selects the new presenter + refreshes list, toast: "Presenter registered"

**Error states:**
- Slug taken → inline error on slug field
- Upload failed → toast error
- Network error → toast error with retry option

### 4. AddVoiceDialog (`src/components/video-templates/AddVoiceDialog.tsx`)

> **RENAMED** from `AddVoiceModal` to `AddVoiceDialog`.

Dialog for registering a new ElevenLabs voice.

**Props:**
```typescript
interface AddVoiceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  userId: string
}
```

**Fields:**
- **Name** (Input, required) — e.g., "Emma (British)"
- **Slug** (Input, auto-generated, editable) — e.g., "emma"
  - Same auto-generation + uniqueness check as presenter
- **ElevenLabs Voice ID** (Input, required) — e.g., "TX3LPaxmHKxFdv7VOQHJ"
  - Help text: "Find this in your ElevenLabs dashboard under Voices > Voice Settings"
  - Format hint: "20-character alphanumeric string"
- **Model** (Select dropdown) — `eleven_multilingual_v2` (default), `eleven_flash_v2_5`
- ~~**Audio sample** (optional file upload)~~ — DEFERRED to v2 (API route is JSON-only; audio preview also deferred)

**Validation at registration — ElevenLabs API check:**
On submit, call ElevenLabs API to verify the voice ID exists:
```typescript
// In the API route
const res = await fetch(`https://api.elevenlabs.io/v1/voices/${voiceId}`, {
  headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY! }
})
if (!res.ok) {
  return NextResponse.json({ error: 'Voice ID not found or inaccessible with platform API key' }, { status: 400 })
}
```
This confirms the voice is accessible via the platform's shared ElevenLabs API key. If the user pastes a voice ID from their personal account that isn't shared, this catches it at registration time — not hours later during pipeline execution.

**Submit flow:**
1. POST `/api/video-voices` with JSON body (name, slug, elevenlabs_voice_id, elevenlabs_model)
2. API route validates voice ID format + ElevenLabs API check (10s timeout)
3. Insert row into `video_voices`
4. Dialog closes, `onSuccess()` refreshes list, toast: "Voice registered"

### 5. Extend VideoTemplateCatalog

Modify `src/components/video-templates/VideoTemplateCatalog.tsx`.

**New state:**
```typescript
const [selectedPresenter, setSelectedPresenter] = useState<string>('ali')
const [selectedPresenterUrl, setSelectedPresenterUrl] = useState<string | null>(null)  // Portrait URL for command
const [selectedVoice, setSelectedVoice] = useState<string>('liam')
const [resolvedVoiceId, setResolvedVoiceId] = useState<string | null>(null)  // ElevenLabs ID for command
```

> **User defaults loading DEFERRED to v2.** For MVP, hardcode 'ali'/'liam' as initial state.

**Voice ID resolution (on selection change):**
```typescript
// When voice selection changes, fetch the resolved ElevenLabs ID
useEffect(() => {
  if (!selectedVoice || selectedVoice === 'liam') {
    setResolvedVoiceId(null) // Default Liam — omit flag, SKILL.md uses hardcoded default
    return
  }
  let cancelled = false
  async function resolve() {
    const res = await fetch(`/api/video-voices/${selectedVoice}/resolve`)
    if (cancelled) return
    if (res.ok) {
      const { voiceId } = await res.json()
      setResolvedVoiceId(voiceId)
    }
  }
  resolve()
  return () => { cancelled = true }
}, [selectedVoice])
```

**Command generation — outputs RESOLVED VALUES, not slugs:**

> **Key design decision:** The command outputs the presenter's portrait URL (SKILL.md already accepts URLs) and the raw ElevenLabs voice ID (SKILL.md already accepts these). This means commands work immediately with zero pipeline changes.

```typescript
// System presenters that SKILL.md knows by slug (have full config: prompts, HeyGen IDs)
const SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])

const command = useMemo(() => {
  if (!canGenerate) return ''
  const safeUrl = articleUrl.replace(/[\\"`$]/g, c => '\\' + c)
  const parts = ['/video news-presenter', `"${safeUrl}"`]

  // Presenter:
  // - Ali (default) → omit flag entirely
  // - Aisha (system) → use slug: --presenter aisha (SKILL.md has full config for her)
  // - Custom (user-created) → use portrait URL: --presenter "https://..." (SKILL.md downloads it)
  if (selectedPresenter && selectedPresenter !== 'ali') {
    if (SYSTEM_PRESENTER_SLUGS.has(selectedPresenter)) {
      // System presenter: SKILL.md knows this slug, has prompts + HeyGen ID
      parts.push(`--presenter ${selectedPresenter}`)
    } else if (selectedPresenterUrl) {
      // Custom presenter: output portrait URL for SKILL.md to download
      const safePortraitUrl = selectedPresenterUrl.replace(/[\\"`$]/g, c => '\\' + c)
      parts.push(`--presenter "${safePortraitUrl}"`)
    }
  }

  // Voice: output resolved ElevenLabs ID for custom, omit for Liam (default)
  if (selectedVoice && selectedVoice !== 'liam' && resolvedVoiceId) {
    parts.push(`--voice ${resolvedVoiceId}`)
  }

  if (selections.overlay) parts.push(`--overlay ${selections.overlay}`)
  if (selections.caption) parts.push(`--caption-style ${selections.caption}`)
  if (selections.intro) parts.push(`--intro ${selections.intro}`)
  if (selections.outro) parts.push(`--outro ${selections.outro}`)
  parts.push('--broll ai')
  parts.push('--layout black-bars')
  return parts.join(' \\\n  ')
}, [articleUrl, selectedPresenter, selectedPresenterUrl, selectedVoice, resolvedVoiceId, selections, canGenerate])
```

**Why this works with existing SKILL.md:**
- `--presenter "https://...portrait.jpg"` → SKILL.md Step 1 detects URL → downloads portrait → uploads to HeyGen → lip sync. Bypasses `worker/presenters.ts` hardcoded lookup entirely.
- `--voice jsCqWAovK2LkecY7zXl4` → SKILL.md Step 4 uses this directly as the ElevenLabs voice ID for TTS. No slug resolution needed.
- Default Ali/Liam → flags omitted → SKILL.md uses hardcoded defaults. Zero behavior change.

**Layout (add above overlay template grid):**
```tsx
{/* Presenter & Voice Selection */}
<div className="grid grid-cols-1 md:grid-cols-2 gap-6">
  <PresenterSelector
    selected={selectedPresenter}
    onSelect={(slug, thumbnailUrl) => {
      setSelectedPresenter(slug)
      setSelectedPresenterUrl(thumbnailUrl)
    }}
    userId={userId}
  />
  <VoiceSelector
    selected={selectedVoice}
    onSelect={setSelectedVoice}
    userId={userId}
  />
</div>
```

---

## API Routes

### POST `/api/presenters` — Register new presenter

> **FIXES APPLIED:** `maxDuration`, `dynamic`, rate limit, 4MB limit, `NextRequest`, `createServiceClient()` for uploads + slug check, FormData type narrowing, error sanitization, file extension validation.

```typescript
// src/app/api/presenters/route.ts
import { NextRequest, NextResponse } from 'next/server'

export const maxDuration = 30
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  // 1. Auth check (cookie-based SSR client for auth, service client for writes)
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // 2. Rate limit: max 10 presenter registrations per hour per user
  //    (in-memory sliding window, per signed-url-uploads pattern)

  // 3. Parse FormData — type-narrow each field
  const formData = await req.formData()
  const name = formData.get('name')
  const slug = formData.get('slug')
  const portrait = formData.get('portrait')
  if (typeof name !== 'string' || typeof slug !== 'string') {
    return NextResponse.json({ error: 'Name and slug are required' }, { status: 400 })
  }
  if (!(portrait instanceof File)) {
    return NextResponse.json({ error: 'Portrait photo is required' }, { status: 400 })
  }

  // 4. Validate slug format
  if (!/^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/.test(slug)) {
    return NextResponse.json({ error: 'Invalid slug format' }, { status: 400 })
  }

  // 5. Validate file: type + EXTENSION + size (<4MB for Vercel body limit margin)
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
  const allowedExts = ['jpg', 'jpeg', 'png', 'webp']
  const ext = portrait.name.split('.').pop()?.toLowerCase() || ''
  if (!allowedTypes.includes(portrait.type) || !allowedExts.includes(ext)) {
    return NextResponse.json({ error: 'Portrait must be JPG, PNG, or WebP' }, { status: 400 })
  }
  if (portrait.size > 4 * 1024 * 1024) {
    return NextResponse.json({ error: 'Portrait must be under 4MB' }, { status: 400 })
  }

  // 6. Check slug uniqueness via createServiceClient() (global, not RLS-filtered!)
  const serviceClient = await createServiceClient()
  const { count } = await serviceClient.from('presenters').select('id', { count: 'exact', head: true }).eq('slug', slug)
  if (count && count > 0) {
    return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
  }

  // 7. Upload portrait to BOTH buckets (parallel + compensating cleanup)
  const buffer = new Uint8Array(await portrait.arrayBuffer())
  const storagePath = `presenters/${slug}/portrait.${ext}`
  const [r1, r2] = await Promise.all([
    serviceClient.storage.from('video_gen_A47').upload(storagePath, buffer, { contentType: portrait.type, upsert: true }),
    serviceClient.storage.from('A47').upload(storagePath, buffer, { contentType: portrait.type, upsert: true }),
  ])
  if (r1.error || r2.error) {
    if (!r1.error) await serviceClient.storage.from('video_gen_A47').remove([storagePath])
    if (!r2.error) await serviceClient.storage.from('A47').remove([storagePath])
    return NextResponse.json({ error: 'Failed to upload portrait' }, { status: 500 })
  }

  // 8. Get public URL + insert
  const { data: urlData } = serviceClient.storage.from('video_gen_A47').getPublicUrl(storagePath)

  try {
    const { data, error } = await supabase.from('presenters').insert({
      publisher_id: user.id, slug, name: name.trim(),
      thumbnail_url: urlData.publicUrl,
      video_prompt_base: 'A professional news presenter, front-facing, looking at camera, neutral expression, studio lighting, clean background',
      negative_prompt: 'over-sharpened skin, waxy skin, blurry, distorted',
      gender: 'male', default_voice: 'Neil', is_active: true,
    }).select('id, slug, name, thumbnail_url, is_active, publisher_id').single()
    if (error) {
      // BUG FIX: clean up uploaded portraits if INSERT fails (e.g., slug race condition)
      await Promise.allSettled([
        serviceClient.storage.from('video_gen_A47').remove([storagePath]),
        serviceClient.storage.from('A47').remove([storagePath]),
      ])
      if (error.code === '23505') return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
      throw error
    }
    return NextResponse.json({ presenter: data })
  } catch (err) {
    console.error('[presenters] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
```

### POST `/api/video-voices` — Register new voice

> **FIXES APPLIED:** `maxDuration`, `dynamic`, rate limit, Zod validation, ElevenLabs format pre-validation + `AbortSignal.timeout`, env var guard, never return ElevenLabs response body.

```typescript
// src/app/api/video-voices/route.ts
import { z } from 'zod'

export const maxDuration = 30
export const dynamic = 'force-dynamic'

const createVoiceSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/),
  elevenlabs_voice_id: z.string().regex(/^[a-zA-Z0-9]{15,30}$/, 'Invalid voice ID format'),
  elevenlabs_model: z.enum(['eleven_multilingual_v2', 'eleven_flash_v2_5']),
})

export async function POST(req: NextRequest) {
  // 1. Auth check (same pattern as presenters route)
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // 2. Rate limit: max 10 voice registrations per hour per user

  // 3. Env var guard
  if (!process.env.ELEVENLABS_API_KEY) {
    console.error('[video-voices] ELEVENLABS_API_KEY not configured')
    return NextResponse.json({ error: 'Voice validation service unavailable' }, { status: 503 })
  }

  // 4. Parse + validate with Zod (fully typed output)
  const parsed = createVoiceSchema.safeParse(await req.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten().fieldErrors }, { status: 400 })
  }
  const { name, slug, elevenlabs_voice_id, elevenlabs_model } = parsed.data

  // 5. Slug uniqueness via createServiceClient() (global, not RLS-filtered)
  const serviceClient = await createServiceClient()
  const { count } = await serviceClient.from('video_voices').select('id', { count: 'exact', head: true }).eq('slug', slug)
  if (count && count > 0) {
    return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
  }

  // 6. Validate voice ID with ElevenLabs API (with timeout, never return response body)
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/voices/${elevenlabs_voice_id}`, {
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(10_000),  // 10s timeout
    })
    if (!res.ok) {
      return NextResponse.json({ error: 'Voice ID not found or inaccessible with platform API key' }, { status: 400 })
    }
    // DO NOT return res.json() to client — it contains account metadata
  } catch (fetchError) {
    return NextResponse.json({ error: 'Could not reach ElevenLabs to validate voice ID. Try again.' }, { status: 502 })
  }

  // 7. Insert (catch unique violation)
  try {
    const { data, error } = await supabase.from('video_voices').insert({
      name: name.trim(), slug, elevenlabs_voice_id, elevenlabs_model,
      created_by: user.id,
    }).select('id, name, slug, elevenlabs_model, is_default, created_by').single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
      throw error
    }
    return NextResponse.json({ voice: data })  // NOTE: does NOT include elevenlabs_voice_id
  } catch (err) {
    console.error('[video-voices] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
```

### GET `/api/video-voices/[slug]/resolve` — Resolve voice slug to ElevenLabs ID

> **NEW ENDPOINT** — needed for the command builder to output resolved ElevenLabs IDs instead of slugs. The `elevenlabs_voice_id` is never stored in client state; it's fetched on-demand when the user selects a voice.

```typescript
// src/app/api/video-voices/[slug]/resolve/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  // 1. Auth check
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Validate slug format (prevent injection)
  const { slug } = params
  if (!/^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/.test(slug)) {
    return NextResponse.json({ error: 'Invalid slug' }, { status: 400 })
  }

  // 3. Fetch voice ID via service client (bypasses RLS to find any active voice)
  const serviceClient = await createServiceClient()
  const { data, error } = await serviceClient
    .from('video_voices')
    .select('elevenlabs_voice_id')
    .eq('slug', slug)
    .eq('status', 'active')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  }

  // 4. Return only the voice ID (minimal exposure)
  return NextResponse.json({ voiceId: data.elevenlabs_voice_id })
}
```

**Security notes:**
- Authenticated users only (not public)
- Returns only the voice ID string — no account metadata
- Uses `createServiceClient()` so it can find system defaults (`created_by = NULL`)
- Slug validated before query (no PostgREST injection)

---

## Security Considerations

### Shell injection prevention
Slug validation is the primary defense. Slugs are constrained to `[a-z0-9-]` by:
1. **DB CHECK constraint**: `slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$'`
2. **API route validation**: Same regex before insert (Zod for voices, manual for presenters)
3. **Client-side**: Auto-generated slugs only produce valid chars
4. **DB trigger**: Slugs are immutable after creation (`prevent_slug_change()` trigger)

> ~~Defensive `safeSlug()` in command builder~~ — REMOVED. Trust validated data (simplicity review).

### Portrait upload security
- Server-side file type + **extension** + size validation (don't trust client) — **max 4MB** (Vercel limit)
- Upload via API route using `createServiceClient()` (service_role) — NOT direct client-to-storage
- **Storage bucket RLS must be locked down** — remove/restrict INSERT policies on `video_gen_A47` for presenter paths. Only `createServiceClient()` should write.
- Validate extension: `jpg`, `jpeg`, `png`, `webp` only (block `.php`, `.svg`, etc.)
- Rate limit: max 10 registrations per hour per user

### ElevenLabs voice ID validation
- **Format pre-validation**: `^[a-zA-Z0-9]{15,30}$` regex BEFORE calling ElevenLabs API (avoid wasting API calls)
- API check with **10s timeout** (`AbortSignal.timeout(10_000)`) confirms ID works with platform's shared API key
- **Never return ElevenLabs response body** to client (contains account metadata)
- **Rate limit**: max 10 voice registrations per hour per user (prevents voice library enumeration)
- **Env var guard**: Fail fast with 503 if `ELEVENLABS_API_KEY` not set

### Soft-delete for deactivation
- `status = 'inactive'` instead of hard DELETE — no DELETE RLS policy on `video_voices`
- RLS filters by `status = 'active'` — inactive records invisible but data preserved
- `created_by` is nullable with `ON DELETE SET NULL` — user deletion orphans voices (they become system-owned), doesn't cascade-delete them

### Data integrity safeguards (from Data Integrity Review)
- **Slug immutability**: DB trigger prevents slug changes (breaks existing commands + storage paths)
- **Single default**: Partial unique index on `is_default WHERE is_default = true` — prevents multiple defaults
- **HeyGen cache CAS**: Pipeline should UPDATE with `WHERE heygen_talking_photo_id IS NULL` to avoid duplicate uploads

---

## Edge Cases Handled

| Edge Case | Handling |
|-----------|----------|
| Slug collision ("ali" already exists) | DB UNIQUE constraint + API route catches error code `23505` → returns sanitized "slug taken" |
| Bad portrait (too small, wrong format) | Client validation (type+ext, 4MB) + server re-validation. HeyGen rejection surfaces at pipeline time |
| Invalid ElevenLabs voice ID | Format pre-validation (`^[a-zA-Z0-9]{15,30}$`) + API check with 10s timeout |
| Two users create same slug simultaneously | DB UNIQUE constraint rejects second insert → API sanitizes error → UI shows "slug taken" |
| Portrait not in both buckets | Parallel upload to both buckets. On partial failure: compensating cleanup of the succeeded one |
| Shell metacharacters in slug | CHECK constraint only allows `[a-z0-9-]` — enforced at DB + API layers |
| Clipboard API unavailable | Existing fallback in VideoTemplateCatalog: textarea for manual copy |
| No presenters exist (data corruption) | Seed data ensures Ali always exists. UI shows empty state with "Add New" CTA if somehow empty |
| User deleted who created a shared voice | `ON DELETE SET NULL` on `created_by` — voice becomes system-owned, not deleted |
| Slug changed after creation | DB trigger `prevent_slug_change()` raises exception — slugs are immutable |
| Multiple voices marked as default | Partial unique index `WHERE is_default = true` — DB enforces single default |
| Custom presenter used in command | Command outputs the **portrait URL directly** — SKILL.md already accepts URLs. Works immediately, no pipeline changes needed |
| Custom voice used in command | Command outputs the **raw ElevenLabs ID** — SKILL.md already accepts these. Works immediately |
| ElevenLabs API down during registration | `AbortSignal.timeout(10s)` catches hang → returns 502 "Try again" |

### Pipeline Compatibility (Resolved)

The command builder now outputs **resolved values** (portrait URL + raw ElevenLabs ID) instead of slugs. This means:

- **Custom presenters work immediately** — SKILL.md already accepts `--presenter "https://...portrait.jpg"` (downloads the image, uploads to HeyGen, generates lip-sync video). This path bypasses `worker/presenters.ts` entirely.
- **Custom voices work immediately** — SKILL.md already accepts `--voice TX3LPaxmHKxFdv7VOQHJ` (uses it directly as ElevenLabs voice ID for TTS).
- **No pipeline changes needed for MVP.** Slug-based resolution in SKILL.md is a follow-up enhancement that makes commands prettier but is not required.

**One limitation:** When SKILL.md receives a portrait URL (not a known slug like "ali"), it won't have `video_prompt_base` or `negative_prompt` from the database. It will use its own generic defaults for B-roll scene generation. This is acceptable — HeyGen lip-sync quality depends on the portrait photo, not the prompt. The prompt only affects T2I B-roll cutaway scenes, which use a generic "news presenter" description.

---

## Acceptance Criteria

### Functional Requirements

- [ ] Existing `presenters` table extended with `heygen_image_key`, `heygen_talking_photo_id`, `updated_at` columns
- [ ] Slug immutability trigger on `presenters` and `video_voices`
- [ ] New `video_voices` table with RLS, seed Liam (`created_by=NULL`), slug CHECK, single-default index
- [ ] PresenterSelector shows active presenters with `Avatar` thumbnails in a grid + Skeleton loading state
- [ ] VoiceSelector shows active voices in a list (audio preview deferred to v2)
- [ ] AddPresenterDialog: name + slug (auto-generated, editable) + portrait upload (drag-and-drop)
- [ ] AddPresenterDialog: file type+ext+size validation (4MB max), portrait uploaded to BOTH buckets in parallel
- [ ] AddVoiceDialog: name + slug + ElevenLabs voice ID (format pre-validated) + model dropdown
- [ ] AddVoiceDialog: voice ID validated against ElevenLabs API with 10s timeout
- [ ] VideoTemplateCatalog generates `--presenter "{portrait_url}"` and `--voice {elevenlabs_id}` in command (resolved values, not slugs)
- [ ] Voice ID fetched on-demand via `GET /api/video-voices/[slug]/resolve` (never stored in client state)
- [ ] Flags omitted when default values selected (ali/liam) — SKILL.md uses hardcoded defaults
- [ ] Generated commands work immediately with existing SKILL.md (zero pipeline changes needed)

### Non-Functional Requirements

- [ ] Slug format enforced: `^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$` (DB CHECK + API regex + client)
- [ ] Slugs immutable after creation (DB trigger prevents UPDATE)
- [ ] Portrait upload via API route using `createServiceClient()` — NOT direct client-to-storage
- [ ] Storage bucket write policies locked down for presenter/voice paths
- [ ] `elevenlabs_voice_id` NEVER sent to client — excluded from all SELECT queries
- [ ] Both API routes: `maxDuration = 30`, `dynamic = 'force-dynamic'`, rate limited (10/hr/user)
- [ ] ElevenLabs fetch uses `AbortSignal.timeout(10_000)` + env var guard
- [ ] DB UNIQUE violation errors (code `23505`) caught and sanitized
- [ ] Soft-delete: `status = 'inactive'`, no DELETE policy, `ON DELETE SET NULL` on `created_by`
- [ ] UI: shadcn `Dialog`+`DialogDescription`+`DialogFooter`, `Avatar`, `Skeleton`, `ring-2` selection, Sonner toasts
- [ ] Components: `memo()` on selectors, `useCallback` for handlers, `cancelled` flag cleanup on effects
- [ ] Typography: `font-display` for headings, `font-sans` for body

---

## Implementation Order

### Phase 1: Database + Prerequisites

1. **Install shadcn Skeleton**: `npx shadcn@latest add skeleton`
2. **Single migration file** — extend `presenters` (add columns + CHECK + trigger + backfill) + create `video_voices` (table + RLS + indexes + triggers + seed)
3. **Verify existing data**: `SELECT slug FROM presenters WHERE NOT (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')` before running CHECK
4. **Lock down storage RLS** on `video_gen_A47` bucket for presenter/voice write paths
5. **Run migration** on Supabase dashboard (SQL Editor)

### Phase 2: Types + API Routes

6. **TypeScript types** — extend `Presenter`, add `VideoVoice` + `ElevenLabsModel`, barrel exports
7. **API: `POST /api/presenters`** — FormData handler, rate limit, validate, dual-bucket upload via `createServiceClient()`, insert
8. **API: `POST /api/video-voices`** — Zod validation, rate limit, ElevenLabs check with timeout, insert
9. **API: `GET /api/video-voices/[slug]/resolve`** — returns `elevenlabs_voice_id` for command builder (authenticated, slug-validated)

### Phase 3: UI Components

10. **PresenterSelector** + `PresenterCard` (memo'd) — grid with Avatar thumbnails, Skeleton loading, ring-2 selection
11. **VoiceSelector** + `VoiceRow` (memo'd) — list, selection state, "Add New" row (audio preview deferred)
12. **AddPresenterDialog** — Dialog with name/slug/portrait upload, DialogDescription+DialogFooter, form reset on close
13. **AddVoiceDialog** — Dialog with name/slug/voice ID/model, Zod-typed form

### Phase 4: Integration

14. **Wire into VideoTemplateCatalog** — state, voice ID resolution effect, `useCallback` for handlers, command generation with resolved values, memo'd selectors

### Phase 5: Test

15. **E2E test** — register presenter → select → verify command output includes `--presenter "{portrait_url}"`
16. **E2E test** — register voice → select → verify command output includes `--voice {elevenlabs_id}`
17. **Security test** — duplicate slug (409), invalid voice ID format (400), oversized portrait (400), `elevenlabs_voice_id` NOT in client list queries
18. **Command test** — verify generated command uses portrait URL (not slug) for custom presenter, raw ElevenLabs ID (not slug) for custom voice, and omits flags for ali/liam defaults
19. **Resolve endpoint test** — `GET /api/video-voices/liam/resolve` returns voice ID, unauthenticated request returns 401, invalid slug returns 400

---

## What's NOT in Scope

- **SKILL.md slug resolution** — a follow-up enhancement that adds Supabase REST queries to SKILL.md so commands can use `--presenter sarah-chen` instead of the full portrait URL. Requires adding `SUPABASE_SERVICE_ROLE_KEY` to local CLI env. Not needed for MVP — commands work with resolved URLs/IDs today.
- **HeyGen auto-upload + image_key caching** — when SKILL.md receives a portrait URL, it uploads to HeyGen on-the-fly (already supported). Caching the `heygen_talking_photo_id` back to Supabase for reuse is a pipeline-side optimization. Use CAS pattern: `UPDATE WHERE heygen_talking_photo_id IS NULL`.
- **Worker `presenters.ts` sync** — worker reads from hardcoded file; Supabase lookup added to SKILL.md separately
- **Voice cloning via API** — editors clone in ElevenLabs dashboard, paste ID here
- **Edit/rename flow** — v2 (delete + re-create for now). Slug immutability trigger prevents accidental renames.
- **User defaults** (`publishers.default_presenter_slug`) — deferred to v2. Hardcode ali/liam for MVP.
- **Audio preview in VoiceSelector** — deferred to v2. Use single `<audio>` ref pattern when implemented.
- **Team/workspace scoping** — owner-only visibility for now; team-visible when workspaces are mature
- **DashScope voice selection** — VoiceSelector shows ElevenLabs only; DashScope via existing Voices Hub
- **Per-user slug scoping** — slugs are globally unique. Scoped uniqueness (per-owner) is a v2 consideration if collisions become an issue.

---

## References

### Internal

- Brainstorm: `/Users/kenooimh/Documents/ComfyUI/docs/brainstorms/2026-04-20-custom-avatars-voices-brainstorm.md`
- Existing presenters migration: `supabase/migrations/2026-02-25-presenters.sql`
- Existing cloned voices migration: `supabase/migrations/20260223_create_cloned_voices.sql`
- Presenter types: `src/types/database.ts:288-334`
- VideoTemplateCatalog: `src/components/video-templates/VideoTemplateCatalog.tsx`
- TemplateUploadForm (upload pattern): `src/components/video-templates/TemplateUploadForm.tsx`
- VoiceUploader (voice pattern): `src/components/voices/VoiceUploader.tsx`
- Worker presenters: `worker/presenters.ts`
- HeyGen migration doc: `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-migration.md`
- Signed URL security: `docs/solutions/integration-issues/signed-url-uploads-server-side-invariants-pr-review.md`
- Template catalog security: `docs/solutions/security-issues/video-template-catalog-admin-gating-and-storage-rls.md`

### Design System

- DESIGN.md: Colors, typography, spacing, component patterns
- CLAUDE.md: Gotchas, constraints, conventions
