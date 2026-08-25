---
title: "feat: Add Seedream 5.0 AI Image Studio"
type: feat
status: active
date: 2026-03-16
brainstorm: docs/brainstorms/2026-03-16-seedream-image-studio-brainstorm.md
---

# feat: Add Seedream 5.0 AI Image Studio

## Overview

Standalone AI image generation page at `/dashboard/ai-images` powered by BytePlus Seedream 5.0 Lite. Gallery-first layout with sticky prompt bar, masonry image grid, full lightbox viewer, batch generation (1-4), and image-to-image via reference upload. Target: ready for hackathon (Mar 28, ~600 users).

## Architecture

Follows the AI Video Studio pattern: SSR page → client orchestrator → API routes → DB table + Supabase Storage. Synchronous API calls (Seedream responds in ~5-15s) with async polling for batch jobs.

### Data Flow

```
User → POST /api/ai-images (validate, rate-limit, insert rows as pending)
  → For each image in batch: call Seedream API (parallel via Promise.allSettled)
  → Download temp URL → SSRF validate → re-upload to Supabase Storage
  → Update DB row: status=completed, image_url=permanent URL
  → Return results array

Client polls GET /api/ai-images?status=pending,processing on mount (resume after refresh)
```

### ERD

```mermaid
erDiagram
    ai_image_generations {
        uuid id PK
        uuid publisher_id FK
        text prompt
        text negative_prompt
        text size
        text status
        text image_url
        text reference_image_url
        uuid batch_id
        text error_message
        timestamptz created_at
        timestamptz updated_at
    }
    ai_image_generations }o--|| auth_users : publisher_id
```

## Technical Approach

### Phase 1: Database & API (Backend)

#### 1.1 Migration: `supabase/migrations/YYYYMMDD_create_ai_image_generations.sql`

```sql
CREATE TABLE IF NOT EXISTS public.ai_image_generations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prompt              TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 1000),
  negative_prompt     TEXT CHECK (char_length(negative_prompt) <= 500),
  size                TEXT NOT NULL DEFAULT '2K'
                        CHECK (size IN ('1024x1024', '1440x720', '720x1440', '2K')),
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  image_url           TEXT,
  reference_image_url TEXT,
  batch_id            UUID,
  error_message       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for user history queries
CREATE INDEX idx_ai_image_generations_publisher
  ON public.ai_image_generations (publisher_id, created_at DESC);

-- Index for batch grouping
CREATE INDEX idx_ai_image_generations_batch
  ON public.ai_image_generations (batch_id) WHERE batch_id IS NOT NULL;

-- Reuse existing trigger
DROP TRIGGER IF EXISTS ai_image_generations_updated_at ON public.ai_image_generations;
CREATE TRIGGER ai_image_generations_updated_at
  BEFORE UPDATE ON public.ai_image_generations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS
ALTER TABLE public.ai_image_generations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own ai images"
  ON public.ai_image_generations FOR SELECT
  USING (auth.uid() = publisher_id);

CREATE POLICY "Users can insert own ai images"
  ON public.ai_image_generations FOR INSERT
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can update own ai images"
  ON public.ai_image_generations FOR UPDATE
  USING (auth.uid() = publisher_id)
  WITH CHECK (auth.uid() = publisher_id);

CREATE POLICY "Users can delete own ai images"
  ON public.ai_image_generations FOR DELETE
  USING (auth.uid() = publisher_id);
```

#### 1.2 Type definitions: `src/lib/ai/ai-image-models.ts`

```typescript
export type ImageSize = '1024x1024' | '1440x720' | '720x1440' | '2K'
export type ImageStatus = 'pending' | 'processing' | 'completed' | 'failed'

export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  '1024x1024': 'Square (1024×1024)',
  '1440x720': 'Landscape (1440×720)',
  '720x1440': 'Portrait (720×1440)',
  '2K': '2K',
}

export interface AiImageGeneration {
  id: string
  publisher_id: string
  prompt: string
  negative_prompt?: string | null
  size: ImageSize
  status: ImageStatus
  image_url?: string | null
  reference_image_url?: string | null
  batch_id?: string | null
  error_message?: string | null
  created_at: string
  updated_at: string
}

export const SEEDREAM_MODEL = 'seedream-5-0-260128'
export const MAX_DAILY_GENERATIONS = 20
export const MAX_PROMPT_LENGTH = 1000
export const MAX_NEGATIVE_PROMPT_LENGTH = 500
export const MAX_REFERENCE_IMAGE_SIZE = 10 * 1024 * 1024 // 10MB
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
```

#### 1.3 API route: `src/app/api/ai-images/route.ts`

**POST** — Generate images (batch-aware)

Logic:
1. Auth check (`createClient` → `getUser`)
2. Validate body: `prompt` (1-1000 chars), `size` (enum), `count` (1-4), optional `negative_prompt`, optional `reference_image_url`
3. Rate limit check: query DB for images created in last 24h by this user. If `count + existing >= 20`, reject entire batch with message: "This batch of N would exceed your daily limit. You have X remaining."
4. SSRF validate `reference_image_url` if provided (must be from Supabase storage)
5. Generate `batch_id` (UUID) for grouping
6. Insert N rows as `status: 'pending'`
7. Fire all N Seedream API calls via `Promise.allSettled()` (parallel)
8. For each settled result:
   - **fulfilled**: SSRF validate temp URL → download → re-upload to Supabase `ai-generated-images/{publisher_id}/{id}.{ext}` → update row to `completed`
   - **rejected**: update row to `failed` with `error_message`
9. Return array of row IDs + statuses

API call shape (from curl reference):
```typescript
fetch('https://ark.ap-southeast.bytepluses.com/api/v3/images/generations', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${BYTEPLUS_MODELARK_API_KEY}`,
  },
  body: JSON.stringify({
    model: 'seedream-5-0-260128',
    prompt: prompt.trim(),
    size,
    response_format: 'url',
    sequential_image_generation: 'disabled',
    stream: false,
    watermark,
    // reference image TBD — check Seedream 5.0 API docs for img2img param
  }),
})
```

**GET** — Fetch user's image history

Logic:
1. Auth check
2. Query `ai_image_generations` where `publisher_id = user.id`, ordered by `created_at DESC`, limit 50
3. Return array

**DELETE** — Delete an image

Logic:
1. Auth check
2. Verify ownership via RLS
3. Delete from storage bucket
4. Delete DB row
5. Return success

#### 1.4 Storage bucket policies

Reuse existing `ai-generated-images` bucket. Add user-scoped folder policies if not already present:

```sql
-- Upload to own folder only
CREATE POLICY "Users can upload to own folder in ai-generated-images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'ai-generated-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Delete own files only
CREATE POLICY "Users can delete own files in ai-generated-images"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'ai-generated-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Public read
CREATE POLICY "Public read for ai-generated-images"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'ai-generated-images');
```

**Note**: Current `generate-image` endpoint uses flat paths (`gen_{userId}_{ts}.ext`). New studio uses folder paths (`{userId}/{id}.ext`). Both can coexist in the same bucket.

---

### Phase 2: Frontend — Page & Gallery

#### 2.1 Navigation: `src/components/dashboard/NavSheetContent.tsx`

Add to `navItems` array (after "AI Videos"):
```typescript
{ label: 'AI Images', href: '/dashboard/ai-images', icon: ImageIcon }
```

Also add to `PAGE_TITLES` map in the header component.

#### 2.2 Page: `src/app/dashboard/ai-images/page.tsx`

SSR pattern (mirror AI Videos):
```typescript
// Auth check
// Fetch initial images: supabase.from('ai_image_generations').select('*').eq('publisher_id', user.id).order('created_at', { ascending: false }).limit(50)
// Fetch daily usage count: count where created_at > 24h ago
// Return <AiImageStudio initialImages={images} initialRemaining={20 - count} />
```

#### 2.3 Orchestrator: `src/components/ai-images/AiImageStudio.tsx`

Gallery-first layout:
```
┌─────────────────────────────────────────────────────┐
│  Sticky Prompt Bar (top)                            │
│  ┌─────────────────────────────────────────────────┐│
│  │ [Prompt textarea] [Size ▾] [×1-4] [Generate·18]││
│  │ ▸ Advanced: negative prompt, watermark          ││
│  │ [Reference image thumbnail if set]              ││
│  └─────────────────────────────────────────────────┘│
│                                                     │
│  Masonry Grid (scrollable)                          │
│  ┌───┐ ┌─────┐ ┌───┐ ┌─────┐                       │
│  │   │ │     │ │   │ │     │  4 cols desktop       │
│  │   │ │     │ │   │ │     │  3 cols tablet        │
│  └───┘ │     │ └───┘ │     │  2 cols mobile        │
│  ┌─────┘─────┘ ┌───┐ └─────┘                       │
│  │     │ ┌───┐ │   │                               │
│  │     │ │   │ │   │                               │
│  └─────┘ └───┘ └───┘                               │
└─────────────────────────────────────────────────────┘
```

State management:
- `images: AiImageGeneration[]` — initialized from SSR
- `remaining: number` — daily quota counter
- `isGenerating: boolean` — disables Generate while batch in-flight
- `lightboxImage: AiImageGeneration | null` — currently viewed image
- `referenceImage: { url: string; file?: File } | null` — reference for img2img

Key behaviors:
- **Optimistic insert**: On submit, prepend N shimmer placeholders (status: 'processing') to grid
- **Parallel resolution**: Each API result updates its specific row in state
- **Page refresh recovery**: On mount, check for `pending`/`processing` rows and poll until resolved
- **Remaining counter**: Decrement on submit, increment on failure/delete

#### 2.4 Prompt bar: `src/components/ai-images/ImagePromptBar.tsx`

- Auto-growing textarea (max 3 visible lines)
- Character counter: `240 / 1000`
- Size dropdown: presets from `IMAGE_SIZE_LABELS`
- Batch count dropdown: 1, 2, 3, 4
- Generate button: shows remaining count badge, disabled when `isGenerating` or `remaining < count` or prompt empty
- Collapsible "Advanced" accordion:
  - Negative prompt textarea (500 char limit)
  - Watermark toggle (default off)
- Reference image zone:
  - Small upload area / drag-and-drop
  - Shows thumbnail when set, with X to remove
  - 10MB max, JPEG/PNG/WebP
  - Validates client-side before upload

#### 2.5 Image grid: `src/components/ai-images/ImageGrid.tsx`

CSS columns masonry (no library needed):
```css
.masonry-grid {
  columns: 4;        /* desktop */
  column-gap: 12px;
}
@media (max-width: 1024px) { .masonry-grid { columns: 3; } }
@media (max-width: 640px) { .masonry-grid { columns: 2; } }
```

Each item uses `break-inside: avoid` + natural aspect ratio from image dimensions.

#### 2.6 Image card: `src/components/ai-images/ImageCard.tsx`

States:
- **Processing**: Shimmer placeholder with spinning indicator
- **Completed**: Image with lazy loading + blur-up. Hover overlay with quick actions (download, delete, retry)
- **Failed**: Red-tinted placeholder with error message + retry button

Click → opens lightbox.

#### 2.7 Lightbox: `src/components/ai-images/ImageLightbox.tsx`

- Dark overlay (bg-black/80)
- Centered image, max 90vh/90vw
- Below image: prompt text, size, timestamp
- Action bar: Download, Copy URL, Delete (with confirm), Retry (re-fills prompt bar), Use as Reference
- Arrow navigation (keyboard + click + swipe)
- Esc to close
- Failed images: show prompt + retry only, no image

#### 2.8 Empty state

Centered in grid area:
- Icon: `ImageIcon` (lucide)
- Heading: "Create your first image"
- Body: "Type a prompt above to generate AI images with Seedream 5.0"
- No CTA button (prompt bar is always visible)

---

### Phase 3: Image-to-Image (Reference)

#### 3.1 Upload flow

1. User drops/selects image in reference zone
2. Client validates: size ≤ 10MB, type ∈ JPEG/PNG/WebP
3. Upload to Supabase `ai-generated-images/{userId}/ref_{timestamp}.{ext}` via client SDK
4. Set `referenceImage.url` to permanent Supabase URL
5. Show thumbnail + X button

#### 3.2 API integration

- Pass `reference_image_url` in POST body
- API includes it in Seedream request (exact param name TBD — need to check Seedream 5.0 docs for image-to-image support)
- If Seedream doesn't support img2img natively, defer this to post-hackathon
- Store `reference_image_url` in DB row for history

#### 3.3 "Use as Reference" from lightbox

- Click action → sets `referenceImage.url` to that image's `image_url`
- Close lightbox
- Scroll to prompt bar (smooth)
- Show reference thumbnail

---

## Acceptance Criteria

### Functional

- [ ] User can navigate to `/dashboard/ai-images` via sidebar
- [ ] User can enter a prompt and generate 1-4 images
- [ ] Images appear in masonry grid with shimmer while loading
- [ ] Each image in a batch resolves independently
- [ ] User can select size: Square, Landscape, Portrait, 2K
- [ ] Collapsible advanced options: negative prompt + watermark toggle
- [ ] Full lightbox with: download, copy URL, delete, retry, use as reference
- [ ] Lightbox keyboard navigation (Esc, arrow keys)
- [ ] Reference image upload with validation (10MB, JPEG/PNG/WebP)
- [ ] "Use as Reference" from lightbox populates reference input
- [ ] Rate limit: 20/day per user, visible counter on Generate button
- [ ] Rate limit rejects entire batch if `count + used > 20`
- [ ] Generate button disabled while batch in-flight (max 1 active batch)
- [ ] Page refresh recovers in-progress generations
- [ ] Delete removes image from storage + DB
- [ ] Empty state shown when no history
- [ ] Responsive: 4→3→2 columns

### Non-Functional

- [ ] SSRF guard on all external URLs (Seedream temp URLs + reference images)
- [ ] Storage uses user-scoped folders with RLS
- [ ] Rate limiting queries DB (not in-memory) for persistence across deploys
- [ ] No secrets in client code
- [ ] Prompt length validated both client and server (1000 chars)

---

## Files to Create

| File | Purpose |
|------|---------|
| `supabase/migrations/YYYYMMDD_create_ai_image_generations.sql` | DB table + RLS |
| `supabase/migrations/YYYYMMDD_ai_images_storage_policies.sql` | Storage bucket RLS |
| `src/lib/ai/ai-image-models.ts` | Types, constants, size labels |
| `src/app/api/ai-images/route.ts` | POST (generate), GET (history) |
| `src/app/api/ai-images/[id]/route.ts` | DELETE (single image) |
| `src/app/dashboard/ai-images/page.tsx` | SSR page |
| `src/components/ai-images/AiImageStudio.tsx` | Client orchestrator |
| `src/components/ai-images/ImagePromptBar.tsx` | Sticky prompt bar |
| `src/components/ai-images/ImageGrid.tsx` | Masonry grid |
| `src/components/ai-images/ImageCard.tsx` | Individual image card |
| `src/components/ai-images/ImageLightbox.tsx` | Full-screen viewer |

## Files to Modify

| File | Change |
|------|--------|
| `src/components/dashboard/NavSheetContent.tsx` | Add "AI Images" nav item |
| Header component (PAGE_TITLES) | Add "AI Images" title |

## Gotchas from Institutional Learnings

1. **SSRF**: Always validate URLs via `isAllowedHost()` before downloading from Seedream CDN
2. **TypeScript**: Use `Array.from(new Set(...))` not `[...new Set(...)]`
3. **Supabase**: Use `.maybeSingle()` not `.single()` when row may not exist
4. **RLS bypass**: Use `createServiceClient()` for server-side status updates
5. **Design system**: `rounded-[4px]` cards, semantic color tokens, no glassmorphism

## Open Items

1. **Seedream 5.0 img2img**: Need to verify API supports reference image parameter. If not, defer to post-hackathon.
2. **Existing `/api/generate-image` endpoint**: Keep as-is (used by carousel editor). New `/api/ai-images` is separate.
3. **Credits**: Using flat 20/day rate limit (no credit deduction) for hackathon simplicity.

## References

- Brainstorm: `docs/brainstorms/2026-03-16-seedream-image-studio-brainstorm.md`
- AI Video pattern: `src/components/ai-videos/AiVideoStudio.tsx`
- Existing image gen: `src/app/api/generate-image/route.ts`
- Navigation: `src/components/dashboard/NavSheetContent.tsx`
- Seedream API: `https://ark.ap-southeast.bytepluses.com/api/v3/images/generations`
- Model ID: `seedream-5-0-260128`
