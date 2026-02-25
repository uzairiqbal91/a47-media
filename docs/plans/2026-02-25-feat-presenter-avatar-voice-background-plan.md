---
title: "feat: Add Presenter Avatar, Voice & Background Selection"
type: feat
status: active
date: 2026-02-25
brainstorm: docs/brainstorms/2026-02-25-presenter-avatar-voice-background-brainstorm.md
---

# feat: Add Presenter Avatar, Voice & Background Selection

## Overview

Let users customize their video presenter by choosing an **avatar** (AI character), **background** (scene), and **voice** (TTS) in Step 3 of the wizard. Currently hardcoded to 2 presenters (Ali/Aisha) with AI auto-selection. This feature makes it user-controlled and data-driven from Supabase.

## Problem Statement

- Only 2 hardcoded presenters (`worker/presenters.ts:12-31`) with fixed voices and a fixed "quiet indoor room" background
- Users have no control over presenter appearance or setting
- Adding new presenters requires VPS code changes and redeployment
- AI auto-selects presenter in `worker/script-expander.ts:399` — no user agency

## Proposed Solution

- **4 new Supabase tables**: `presenters`, `presenter_backgrounds`, `presenter_composites`, `tts_voices`
- **3 new columns** on `runs`: `presenter_id`, `background_id`, `voice_name`
- **Step 3 UI**: After selecting video type, show avatar → background → voice selectors
- **Pre-composited images**: Each presenter+background combo has a pre-made portrait uploaded to Supabase storage
- **VPS worker refactor**: Replace hardcoded `presenters.ts` with Supabase-driven config passed via job payload

## Data Model

```mermaid
erDiagram
    presenters ||--o{ presenter_composites : "has composites"
    presenter_backgrounds ||--o{ presenter_composites : "has composites"
    presenters ||--o{ runs : "selected for"
    presenter_backgrounds ||--o{ runs : "selected for"
    tts_voices ||--o{ presenters : "default voice"

    presenters {
        uuid id PK
        uuid publisher_id FK "nullable: NULL=system, UUID=user-owned"
        text slug UK "ali, aisha, omar"
        text name "Ali"
        text gender "male/female"
        text default_voice "Neil"
        text video_prompt_base "appearance + framing prompt"
        text negative_prompt "I2V quality control"
        text thumbnail_url "wizard preview"
        boolean is_active
        integer sort_order
    }

    presenter_backgrounds {
        uuid id PK
        uuid publisher_id FK "nullable: NULL=system, UUID=user-owned"
        text slug UK "studio, cafe, office"
        text name "News Studio"
        text description "Short description"
        text thumbnail_url "wizard preview"
        text prompt_fragment "environment text for I2V"
        boolean is_active
        integer sort_order
    }

    presenter_composites {
        uuid id PK
        uuid presenter_id FK
        uuid background_id FK
        text composite_url "Supabase storage URL"
        boolean is_active
    }

    tts_voices {
        uuid id PK
        text name UK "Neil, Chelsie"
        text gender "male/female"
        text description "Warm, conversational"
        text sample_url "optional audio preview"
        boolean is_active
    }

    runs {
        uuid presenter_id FK "nullable"
        uuid background_id FK "nullable"
        text voice_name "nullable"
    }
```

## Ownership Model

Follows the existing `news` table dual-visibility pattern (`source_type` + `publisher_id`):

| `publisher_id` | Meaning | Visibility | Example |
|----------------|---------|-----------|---------|
| `NULL` | System/shared | All users | Ali, Aisha, Studio, Cafe |
| `<user-uuid>` | User-owned | Only that user | Custom avatar uploaded by user |

**RLS enforcement**: Supabase RLS policies handle filtering automatically — the frontend just queries `SELECT * FROM presenters WHERE is_active = true` and each user sees system presenters + their own.

**Tables with ownership**:
- `presenters` — `publisher_id` nullable FK to `publishers(id)`
- `presenter_backgrounds` — `publisher_id` nullable FK to `publishers(id)`
- `presenter_composites` — inherits visibility via EXISTS on linked presenter
- `tts_voices` — no ownership (system-managed; user voice cloning uses separate `cloned_voices` table)

## Technical Approach

### Phase 1: Database Migration + Seed Data

**Create 4 tables + add columns to `runs`.**

#### File: `supabase/migrations/2026-02-25-presenters.sql`

```sql
-- Presenters table
-- publisher_id NULL = system presenter (visible to all), UUID = user-owned (visible only to owner)
CREATE TABLE presenters (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  publisher_id uuid REFERENCES publishers(id) ON DELETE CASCADE,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  default_voice text NOT NULL,
  video_prompt_base text NOT NULL,
  negative_prompt text NOT NULL DEFAULT '',
  thumbnail_url text,
  is_active boolean DEFAULT true,
  sort_order integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- Backgrounds table
-- publisher_id NULL = system background (visible to all), UUID = user-owned
CREATE TABLE presenter_backgrounds (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  publisher_id uuid REFERENCES publishers(id) ON DELETE CASCADE,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  description text,
  thumbnail_url text,
  prompt_fragment text NOT NULL,
  is_active boolean DEFAULT true,
  sort_order integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- Composite images (presenter + background)
CREATE TABLE presenter_composites (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  presenter_id uuid NOT NULL REFERENCES presenters(id) ON DELETE CASCADE,
  background_id uuid NOT NULL REFERENCES presenter_backgrounds(id) ON DELETE CASCADE,
  composite_url text NOT NULL,
  is_active boolean DEFAULT true,
  UNIQUE(presenter_id, background_id)
);

-- TTS voices
CREATE TABLE tts_voices (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  name text UNIQUE NOT NULL,
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  description text,
  sample_url text,
  is_active boolean DEFAULT true
);

-- Add columns to runs (ON DELETE SET NULL so deleting a presenter doesn't break old runs)
ALTER TABLE runs ADD COLUMN presenter_id uuid REFERENCES presenters(id) ON DELETE SET NULL;
ALTER TABLE runs ADD COLUMN background_id uuid REFERENCES presenter_backgrounds(id) ON DELETE SET NULL;
ALTER TABLE runs ADD COLUMN voice_name text;

-- ============================================
-- RLS Policies — Dual-visibility pattern
-- (follows news table pattern: NULL publisher_id = system/shared, UUID = user-owned)
-- ============================================

ALTER TABLE presenters ENABLE ROW LEVEL SECURITY;
ALTER TABLE presenter_backgrounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE presenter_composites ENABLE ROW LEVEL SECURITY;
ALTER TABLE tts_voices ENABLE ROW LEVEL SECURITY;

-- Presenters: system (publisher_id IS NULL) visible to all, user-owned visible only to owner
CREATE POLICY "Read presenters" ON presenters FOR SELECT
USING (publisher_id IS NULL OR publisher_id = auth.uid());

CREATE POLICY "Users create own presenters" ON presenters FOR INSERT
WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users update own presenters" ON presenters FOR UPDATE
USING (publisher_id = auth.uid());

CREATE POLICY "Users delete own presenters" ON presenters FOR DELETE
USING (publisher_id = auth.uid());

-- Backgrounds: same dual-visibility pattern
CREATE POLICY "Read backgrounds" ON presenter_backgrounds FOR SELECT
USING (publisher_id IS NULL OR publisher_id = auth.uid());

CREATE POLICY "Users create own backgrounds" ON presenter_backgrounds FOR INSERT
WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users update own backgrounds" ON presenter_backgrounds FOR UPDATE
USING (publisher_id = auth.uid());

CREATE POLICY "Users delete own backgrounds" ON presenter_backgrounds FOR DELETE
USING (publisher_id = auth.uid());

-- Composites: visible if the linked presenter is visible to the user
CREATE POLICY "Read composites" ON presenter_composites FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM presenters p
    WHERE p.id = presenter_id
    AND (p.publisher_id IS NULL OR p.publisher_id = auth.uid())
  )
);

CREATE POLICY "Users manage own composites" ON presenter_composites FOR INSERT
WITH CHECK (
  EXISTS (
    SELECT 1 FROM presenters p
    WHERE p.id = presenter_id AND p.publisher_id = auth.uid()
  )
);

CREATE POLICY "Users delete own composites" ON presenter_composites FOR DELETE
USING (
  EXISTS (
    SELECT 1 FROM presenters p
    WHERE p.id = presenter_id AND p.publisher_id = auth.uid()
  )
);

-- TTS voices: public read (system-managed, no user ownership needed — voice cloning uses separate cloned_voices table)
CREATE POLICY "Public read voices" ON tts_voices FOR SELECT USING (true);
```

#### Seed Data

```sql
-- Seed presenters (existing Ali + Aisha — system presenters, publisher_id = NULL)
INSERT INTO presenters (publisher_id, slug, name, gender, default_voice, video_prompt_base, negative_prompt, sort_order) VALUES
(NULL, 'ali', 'Ali', 'male', 'Neil',
 'A young Arab man with short black hair and neat fade, wearing a dark charcoal crew-neck t-shirt, speaking directly to camera, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
 'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
 1),
(NULL, 'aisha', 'Aisha', 'female', 'Chelsie',
 'A young Arab woman with dark brown eyes and black hair in a low neat bun, wearing a cream off-white crew-neck top, speaking directly to camera, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
 'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, frame skipping, identity drift between frames, morphing face, warping background, temporal noise, abrupt motion, blurry transitions, phone visible, hand visible, selfie stick',
 2);

-- Seed backgrounds (system backgrounds, publisher_id = NULL)
INSERT INTO presenter_backgrounds (publisher_id, slug, name, description, prompt_fragment, sort_order) VALUES
(NULL, 'studio', 'News Studio', 'Professional broadcast setting',
 'professional broadcast studio, soft key lights, dark backdrop, on-air atmosphere', 1),
(NULL, 'cafe', 'Casual Cafe', 'Warm, relaxed cafe interior',
 'modern cafe interior, warm ambient lighting, blurred background with plants and wooden tables', 2),
(NULL, 'office', 'Modern Office', 'Sleek office with city views',
 'sleek modern office, floor-to-ceiling windows, city skyline in background, natural light', 3),
(NULL, 'outdoor', 'Outdoor Urban', 'City street at golden hour',
 'outdoor urban setting, modern city street, soft golden hour light, shallow depth of field', 4);

-- Seed TTS voices — ALL 25 voices from DashScope qwen3-tts-instruct-flash
-- Full catalog: https://www.alibabacloud.com/help/en/model-studio/qwen-tts
-- Future: users add custom cloned voices via voice cloning feature
INSERT INTO tts_voices (name, gender, description) VALUES
('Neil', 'male', 'Professional news anchor'),
('Cherry', 'female', 'Sunny, friendly, natural'),
('Ethan', 'male', 'Warm and energetic'),
('Chelsie', 'female', 'Composed, articulate'),
('Serena', 'female', 'Gentle young woman'),
('Maia', 'female', 'Intellect and gentleness'),
('Kai', 'male', 'Soothing'),
('Elias', 'female', 'Academic storytelling style'),
('Arthur', 'male', 'Earthy, time-worn storyteller'),
('Eldric Sage', 'male', 'Calm, wise elder'),
('Moon', 'male', 'Bold and handsome'),
('Momo', 'female', 'Playful and mischievous'),
('Vivian', 'female', 'Confident and slightly feisty'),
('Nofish', 'male', 'Designer with unique pronunciation'),
('Bella', 'female', 'Casual and spirited'),
('Mia', 'female', 'Gentle as spring water'),
('Mochi', 'male', 'Clever, quick-witted young adult'),
('Bellona', 'female', 'Powerful, clear voice'),
('Vincent', 'male', 'Uniquely raspy, smoky voice'),
('Bunny', 'female', 'Cute and playful'),
('Nini', 'female', 'Soft and sweet'),
('Ebona', 'female', 'Whispery, mysterious'),
('Seren', 'female', 'Gentle and soothing'),
('Pip', 'male', 'Playful, childlike wonder'),
('Stella', 'female', 'Sweet, youthful');

-- Seed composites (8 images: 2 presenters x 4 backgrounds)
-- URLs to be filled after uploading pre-composited images to Supabase storage
-- Path pattern: video_gen_A47/presenters/{presenter_slug}/{background_slug}.png
INSERT INTO presenter_composites (presenter_id, background_id, composite_url)
SELECT p.id, b.id,
  'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/' || p.slug || '/' || b.slug || '.png'
FROM presenters p CROSS JOIN presenter_backgrounds b;
```

### Phase 2: Frontend — Step 3 UI

**Add presenter/background/voice selectors to `Step3SelectFormat.tsx` after video type selection.**

#### Changes to `src/types/wizard.ts`

Add new fields to `WizardData`:

```typescript
// In WizardData interface:
presenterConfig: {
  presenterId: string
  backgroundId: string
  voiceName: string
} | null
```

Add to `STEP_DOWNSTREAM_FIELDS.format`:
```typescript
format: ['angles', 'storyboard', 'content', 'runId', 'generatedImages', 'videoType', 'presenterConfig'],
```

#### Changes to `src/types/database.ts`

Add new interfaces:

```typescript
export interface Presenter {
  id: string
  publisher_id: string | null  // NULL = system, UUID = user-owned
  slug: string
  name: string
  gender: 'male' | 'female'
  default_voice: string
  video_prompt_base: string
  negative_prompt: string
  thumbnail_url: string | null
  is_active: boolean
  sort_order: number
}

export interface PresenterBackground {
  id: string
  publisher_id: string | null  // NULL = system, UUID = user-owned
  slug: string
  name: string
  description: string | null
  thumbnail_url: string | null
  prompt_fragment: string
  is_active: boolean
  sort_order: number
}

export interface PresenterComposite {
  id: string
  presenter_id: string
  background_id: string
  composite_url: string
  is_active: boolean
}

export interface TtsVoice {
  id: string
  name: string
  gender: 'male' | 'female'
  description: string | null
  sample_url: string | null
  is_active: boolean
}
```

#### Changes to `src/components/wizard/Step3SelectFormat.tsx`

After the user selects a video type (presenter or voiceover), show an inline customization panel:

1. **Fetch data**: Query `presenters`, `presenter_backgrounds`, `presenter_composites`, `tts_voices` from Supabase on mount (or when video category is selected)
2. **Avatar grid**: Small thumbnail cards for each active presenter. Click to select. Pre-select first presenter.
3. **Background grid** (presenter mode only): Small thumbnail cards showing the selected presenter composited in each background. Updates when avatar changes. Pre-select first background.
4. **Voice dropdown/pills**: Gender-matched voices only (filter by selected presenter's gender). Pre-select presenter's `default_voice`.
5. **Conditional visibility**:
   - `presenter` mode → show avatar + background + voice
   - `voiceover` mode → show voice only (no avatar/background)
   - `kinetic` mode → show nothing (no presenter, no voice)

6. **canContinue**: For video, also require `presenterConfig` to be set (for presenter/voiceover modes)

#### Changes to `src/components/wizard/Step3SelectFormat.tsx` — `handleContinue`

Add `presenter_id`, `background_id`, `voice_name` to the `runs` insert:

```typescript
const { data: run, error: runError } = await supabase
  .from('runs')
  .insert({
    publisher_id: userId,
    lens_version_id: wizardData.lens?.lens_versions?.[0]?.id,
    format_spec_id: format.id,
    news_id: wizardData.article?.news_id,
    status: 'draft',
    ...(videoType ? { video_type_id: videoType.id } : {}),
    // NEW: presenter config
    ...(presenterConfig ? {
      presenter_id: presenterConfig.presenterId,
      background_id: presenterConfig.backgroundId,
      voice_name: presenterConfig.voiceName,
    } : {}),
  })
```

Update `wizardData` with `presenterConfig`.

#### Parent: `ContentWizard.tsx`

- Fetch presenter data alongside formats/video types in the parent and pass as props to Step3
- Or let Step3 fetch internally (simpler, follows existing pattern where Step3 already creates `supabase` client)

### Phase 3: API Routes — Pass Presenter Config to Worker

#### Changes to `src/app/api/runs/[id]/content/route.ts`

**Line ~103**: Add presenter joins to the `runs` SELECT query:

```typescript
.select(`
  *,
  lens_versions!runs_lens_version_id_fkey (...),
  format_specs!runs_format_spec_id_fkey (...),
  news!runs_news_id_fkey (...),
  video_types (*),
  presenters (*),
  presenter_backgrounds (*)
`)
```

**Line ~654**: Add presenter config to `workerPayload`:

```typescript
const workerPayload = {
  runId,
  contentOutputId: output.id,
  videoStructure,
  storyboard,
  newsTitle: news?.title || '',
  newsContent: news?.deep_research_article || news?.summary || '',
  lensMarkdown,
  formatSpec: format,
  durationSec,
  selectedAngle,
  videoType: videoTypePayload,
  // NEW: presenter config
  presenterConfig: run.presenters ? {
    slug: run.presenters.slug,
    name: run.presenters.name,
    voice: run.voice_name || run.presenters.default_voice,
    videoPromptBase: run.presenters.video_prompt_base,
    negativePrompt: run.presenters.negative_prompt,
    backgroundPromptFragment: run.presenter_backgrounds?.prompt_fragment || '',
    compositeUrl: null, // fetched on VPS from presenter_composites
  } : null,
}
```

#### Changes to `src/app/api/runs/[id]/storyboard/route.ts`

In the storyboard prompt, replace AI presenter auto-selection with user-selected presenter name (if available). The storyboard only needs the presenter name for narrative references — visual config is handled by the worker.

### Phase 4: VPS Worker — Use Presenter Config from Payload

#### Changes to `worker/types.ts`

Add `presenterConfig` to `WorkerJob`:

```typescript
export interface PresenterPayload {
  slug: string;
  name: string;
  voice: string;
  videoPromptBase: string;
  negativePrompt: string;
  backgroundPromptFragment: string;
  compositeUrl: string | null;
}

// In WorkerJob:
presenterConfig?: PresenterPayload | null;
```

#### Changes to `worker/presenters.ts`

Refactor to work with both old hardcoded config AND new payload-driven config:

```typescript
export function getPresenterFromPayload(payload: PresenterPayload | null | undefined): PresenterConfig {
  if (!payload) {
    // Fallback to Ali for backwards compatibility
    return PRESENTERS.ali;
  }
  return {
    name: payload.name,
    voice: payload.voice,
    portraitUrl: payload.compositeUrl || PRESENTERS.ali.portraitUrl,
    videoPromptBase: payload.videoPromptBase + (payload.backgroundPromptFragment
      ? `, ${payload.backgroundPromptFragment}`
      : ', quiet indoor room, soft window light from left'),
    negativePrompt: payload.negativePrompt || PRESENTERS.ali.negativePrompt,
  };
}
```

**Key detail**: The `videoPromptBase` from the DB stores only the person description (appearance + framing). The `backgroundPromptFragment` is appended at runtime to form the full I2V prompt. This means the same presenter works with any background — we just swap the fragment.

#### Changes to `worker/script-expander.ts`

**Lines 398-409**: Replace hardcoded presenter logic with payload-driven:

```typescript
// BEFORE (hardcoded):
const storyboardPresenter = (input.videoStructure as any)?.generation_meta?.presenter || 'ali';
const presenterVoice = storyboardPresenter === 'aisha' ? 'Chelsie' : 'Neil';

// AFTER (payload-driven):
const presenter = getPresenterFromPayload(input.presenterConfig);
const presenterName = presenter.name;
const presenterVoice = presenter.voice;
```

**Lines 402-409**: Replace hardcoded PRESENTER TEMPLATES block:

```typescript
// BEFORE:
const presenterSection = workerMode === 'presenter' ? `
ASSIGNED PRESENTER: ${storyboardPresenter} (voice: ${presenterVoice})
PRESENTER TEMPLATES:
Ali: ${PRESENTERS.ali.videoPromptBase}
Aisha: ${PRESENTERS.aisha.videoPromptBase}
` : '';

// AFTER:
const presenterSection = workerMode === 'presenter' ? `
ASSIGNED PRESENTER: ${presenterName} (voice: ${presenterVoice})
PRESENTER VISUAL PROMPT: ${presenter.videoPromptBase}
Use this EXACT visual description for ALL scenes. Do NOT switch presenters mid-video.
` : '';
```

#### Changes to `worker/scene-processor.ts`

In `processPresenterScene()`: Use `presenter.portraitUrl` (which is now the composite URL with background) instead of fetching from hardcoded storage path.

In `processVoiceoverScene()`: Use `presenter.voice` from payload instead of hardcoded voice.

#### Changes to `worker/server.ts`

**Line ~168**: Pass `presenterConfig` through to `expandStoryboard`:

```typescript
const { scenes, expansionLog } = await expandStoryboard({
  videoStructure: job.videoStructure,
  newsTitle: job.newsTitle,
  newsContent: job.newsContent,
  lensMarkdown: job.lensMarkdown,
  durationSec: job.durationSec,
  selectedAngle: job.selectedAngle || null,
  videoType: job.videoType || undefined,
  presenterConfig: job.presenterConfig || null,  // NEW
});
```

Also pass presenter config to `processScene()` for I2V and TTS.

#### Composite URL Resolution

The content route sends `presenterConfig` without `compositeUrl` (it doesn't have the cross-join). The VPS worker needs to either:

**Option A (simpler)**: Content route queries `presenter_composites` to get the URL and includes it in the payload.

**Option B**: Worker constructs the storage URL from convention: `video_gen_A47/presenters/{slug}/{background_slug}.png`.

**Recommended: Option A** — add a query in the content route:

```typescript
// In content route, after extracting run data:
let compositeUrl: string | null = null;
if (run.presenter_id && run.background_id) {
  const { data: composite } = await supabase
    .from('presenter_composites')
    .select('composite_url')
    .eq('presenter_id', run.presenter_id)
    .eq('background_id', run.background_id)
    .eq('is_active', true)
    .maybeSingle();
  compositeUrl = composite?.composite_url || null;
}
```

### Phase 5: Edge Cases & Backwards Compatibility

| Edge Case | Handling |
|-----------|----------|
| Old runs without presenter columns | `presenter_id`, `background_id`, `voice_name` are nullable — worker falls back to Ali/quiet room |
| Worker receives no `presenterConfig` | `getPresenterFromPayload(null)` returns Ali defaults |
| Missing composite image | Fall back to presenter's original portrait URL (no background) |
| User goes back from Step 4+ | `STEP_DOWNSTREAM_FIELDS` clears `presenterConfig` alongside other fields |
| Voiceover mode | Only voice selector shown; `presenter_id` and `background_id` not set |
| Kinetic mode | No presenter UI shown; all three columns remain null |
| Voice not found in TTS | Worker falls back to presenter's `default_voice` |
| Deactivated presenter/background | `is_active = false` hides from wizard but doesn't break existing runs |
| User adds custom presenter | `publisher_id = auth.uid()` — visible only to owner via RLS |
| System presenters | `publisher_id = NULL` — visible to all users via RLS |
| Deleting a presenter used by old runs | `ON DELETE SET NULL` on `runs.presenter_id` — run keeps working via Ali fallback |
| User's custom presenter composites | Cascading visibility via EXISTS subquery on `presenter_composites` RLS |

## Acceptance Criteria

### Functional Requirements
- [ ] User can select avatar from grid of presenters in Step 3 (presenter mode)
- [ ] User can select background from grid in Step 3 (presenter mode)
- [ ] User can select voice from gender-matched list in Step 3 (presenter + voiceover modes)
- [ ] Selected presenter/background/voice are saved to `runs` table
- [ ] Video worker uses selected presenter's prompt + background fragment for I2V
- [ ] Video worker uses selected voice for TTS
- [ ] Voiceover mode shows only voice selector
- [ ] Kinetic mode shows no presenter UI
- [ ] Ali + Aisha pre-seeded and working from day one
- [ ] Defaults pre-selected (first presenter, first background, default voice)

### Non-Functional Requirements
- [ ] Adding new presenters requires only Supabase inserts (no code deploy)
- [ ] Adding new backgrounds requires only Supabase inserts + uploading composite images
- [ ] Old runs without presenter config still work (Ali fallback)

## Implementation Order

1. **Database migration** — Run SQL, seed data, upload 8 composite images
2. **TypeScript types** — `database.ts` + `wizard.ts` updates
3. **Step 3 UI** — Presenter/background/voice selectors
4. **Content route** — Join presenter data, add to worker payload
5. **VPS worker** — `types.ts`, `presenters.ts`, `script-expander.ts`, `scene-processor.ts`, `server.ts`
6. **Test** — End-to-end: select presenter → generate video → verify correct I2V prompt + voice

## Files to Modify

### Frontend (Vercel — auto-deploys on push)
| File | Changes |
|------|---------|
| `src/types/database.ts` | Add `Presenter`, `PresenterBackground`, `PresenterComposite`, `TtsVoice` interfaces |
| `src/types/wizard.ts` | Add `presenterConfig` to `WizardData`, update downstream fields |
| `src/components/wizard/Step3SelectFormat.tsx` | Add presenter/background/voice UI, fetch data, update `handleContinue` |
| `src/app/api/runs/[id]/content/route.ts` | Join presenter tables, query composite URL, add to worker payload |
| `src/app/api/runs/[id]/storyboard/route.ts` | Use selected presenter name instead of AI auto-selection |

### VPS Worker (manual SCP + build + PM2 restart)
| File | Changes |
|------|---------|
| `worker/types.ts` | Add `PresenterPayload` interface, add to `WorkerJob` |
| `worker/presenters.ts` | Add `getPresenterFromPayload()`, keep old `getPresenter()` as fallback |
| `worker/script-expander.ts` | Replace hardcoded presenter logic with payload-driven |
| `worker/scene-processor.ts` | Use presenter config for I2V portrait URL and TTS voice |
| `worker/server.ts` | Pass `presenterConfig` through pipeline |

### Database
| File | Changes |
|------|---------|
| `supabase/migrations/2026-02-25-presenters.sql` | Create 4 tables, alter `runs`, seed data, RLS policies |

### Manual Tasks (not code)
| Task | Details |
|------|---------|
| Create 8 composite images | Ali x 4 backgrounds + Aisha x 4 backgrounds (Photoshop/Figma) |
| Upload to Supabase storage | Path: `video_gen_A47/presenters/{slug}/{background_slug}.png` |
| Generate presenter thumbnails | Small preview images for wizard cards |

## Out of Scope (Future)
- User-uploadable custom presenter images
- Per-scene background switching
- Voice cloning (separate feature, needs qwen3-tts-vc enrollment)
- AI auto-selecting presenter (removed in favor of user choice)
- Audio preview playback for voice selection

## References

- **Brainstorm**: `docs/brainstorms/2026-02-25-presenter-avatar-voice-background-brainstorm.md`
- **Current presenter config**: `worker/presenters.ts:1-42`
- **Script expander presenter logic**: `worker/script-expander.ts:398-409`
- **Step 3 component**: `src/components/wizard/Step3SelectFormat.tsx`
- **Content route video dispatch**: `src/app/api/runs/[id]/content/route.ts:558-694`
- **Worker job processing**: `worker/server.ts:130-198`
- **Run type definition**: `src/types/database.ts:142-156`
- **Wizard data type**: `src/types/wizard.ts:80-91`
