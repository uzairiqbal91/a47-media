---
title: "feat: Video Studio Page Overhaul"
type: feat
status: completed
date: 2026-02-22
origin: docs/brainstorms/2026-02-22-video-page-overhaul-brainstorm.md
---

# feat: Video Studio Page Overhaul

## Overview

Full rebuild of `/dashboard/video` — the only dashboard page that doesn't meet the app's quality bar. The current page is a 1700-line monolith with ~40 `useState` hooks, a hardcoded user ID, no component decomposition, no navigation entry, missing auth on API routes, and no RLS on the `videos` table.

This plan decomposes it into 11 focused components following established ContentWizard patterns, adds it to sidebar navigation as a 7th item, fixes critical security gaps, and brings the design system into compliance.

## Problem Statement

1. **Undiscoverable**: Video page exists at `/dashboard/video` but has no sidebar link — users can only reach it by typing the URL directly
2. **Security holes**: No auth on 8 HeyGen proxy routes (anyone can burn API credits), no RLS on `videos` table, `/api/videos` accepts `user_id` from request body instead of session
3. **Code quality**: 1700-line monolithic component, hardcoded user ID (`ff1b521a-...`), debug `console.log` scattered throughout, function named `LibraryPage()` instead of `VideoPage`, ~40 individual `useState` calls
4. **Privacy leak**: Article query has no privacy filter (violates CLAUDE.md mandate)
5. **Design system violations**: Raw `bg-white` instead of `bg-card`, inline SVGs instead of Lucide icons, custom tab switcher instead of shadcn `Tabs`
6. **State bugs**: Polling not cancelled on modal close (React memory leak), no back navigation in wizard, no retry on save failure

## Proposed Solution

Rebuild from scratch following established patterns:
- **Navigation**: Add "Video" as 7th sidebar item (see brainstorm: decision #1)
- **Architecture**: Orchestrator + step components pattern (matching ContentWizard)
- **State**: Single `useState<VideoWizardData>` with partial updater callback
- **Security**: Auth on all HeyGen routes, RLS on `videos` table, session-derived user_id
- **Design**: shadcn/ui components, semantic tokens, Lucide icons throughout
- **UX**: Simplified article picker, back navigation in wizard, polling cancellation, save retry

## Technical Approach

### Architecture

```
/src/app/dashboard/video/page.tsx          (server component — auth gate + data fetch)
  └─ VideoStudio.tsx                        (client — tab orchestrator)
       ├─ VideoCreateTab.tsx                (simplified article picker + search)
       ├─ VideoLibraryGrid.tsx              (thumbnail grid of generated videos)
       ├─ VideoPreviewModal.tsx             (video playback + download)
       └─ VideoWizardModal.tsx              (wizard orchestrator + state)
            ├─ steps/LanguageStep.tsx
            ├─ steps/ScriptStep.tsx
            ├─ steps/AvatarStep.tsx
            ├─ steps/SettingsStep.tsx
            ├─ steps/BackgroundStep.tsx
            ├─ steps/VoiceStep.tsx
            └─ steps/GenerateStep.tsx
```

**Types file**: `/src/types/video.ts` — shared interfaces for Avatar, Locale, Voice, VideoWizardData, VideoRecord, etc.

**Component location**: `/src/components/video/` for all components, `/src/components/video/steps/` for wizard step components.

### Implementation Phases

#### Phase 1: Foundation (Types, Schema, Security)

**Goal**: Lay groundwork before any UI work.

**Tasks:**

1. **Create `/src/types/video.ts`** with typed interfaces:
   ```typescript
   interface Avatar { avatar_id: string; avatar_name: string; preview_image_url?: string; preview_video_url?: string }
   interface Locale { locale: string; locale_name: string; language: string; language_name: string }
   interface Voice { voice_id: string; language: string; gender: 'male' | 'female'; name: string; preview_audio: string }
   interface VideoWizardData {
     articleId: string | null; article: NewsArticle | null;
     locale: string | null; script: string; scriptLimit: boolean;
     avatarId: string | null; expression: 'default' | 'happy'; talkingStyle: 'stable' | 'expressive';
     aspectRatio: { width: number; height: number };
     backgroundUrl: string | null; backgroundFile: File | null;
     voiceId: string | null; gender: 'male' | 'female';
     emotion: string; pitch: number; offsetX: number; offsetY: number;
   }
   interface VideoRecord { id: string; created_at: string; title: string; video_url: string; thumbnail_url: string | null; status: 'processing' | 'completed' | 'failed'; avatar: string; platform: string; news_id: string; user_id: string; heygen_video_id: string | null; aspect_ratio: string | null; language: string | null; }
   type WizardStep = 'language' | 'script' | 'avatar' | 'settings' | 'background' | 'voice' | 'generate'
   ```

2. **Database migration**: Enable RLS + add columns to `videos` table:
   ```sql
   -- Enable RLS
   ALTER TABLE videos ENABLE ROW LEVEL SECURITY;

   -- Policies
   CREATE POLICY "Users can view own videos" ON videos FOR SELECT USING (user_id = auth.uid());
   CREATE POLICY "Users can insert own videos" ON videos FOR INSERT WITH CHECK (user_id = auth.uid());
   CREATE POLICY "Users can update own videos" ON videos FOR UPDATE USING (user_id = auth.uid());
   CREATE POLICY "Users can delete own videos" ON videos FOR DELETE USING (user_id = auth.uid());

   -- Add missing columns
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS status text DEFAULT 'processing';
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS thumbnail_url text;
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS heygen_video_id text;
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS aspect_ratio text;
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS language text;
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS voice_id text;
   ALTER TABLE videos ADD COLUMN IF NOT EXISTS script_text text;
   ```

3. **Add auth to HeyGen proxy routes**: Create a shared auth helper or add session verification to each of the 8 routes in `/src/app/api/video-generation/heygen/`:
   ```typescript
   // At the top of each route handler:
   const supabase = await createClient()
   const { data: { user } } = await supabase.auth.getUser()
   if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
   ```

4. **Fix `/api/videos/route.ts`**: Derive `user_id` from session instead of request body. Use `createServiceClient()` for RLS-bypassed operations (downloading/storing the video file) but validate the authenticated user owns the request.

**Files created/modified:**
- `src/types/video.ts` (new)
- `supabase/migrations/XXXXXXXX_add_video_rls_and_columns.sql` (new, via `apply_migration`)
- `src/app/api/video-generation/heygen/avatars/route.ts` (add auth)
- `src/app/api/video-generation/heygen/languages/route.ts` (add auth)
- `src/app/api/video-generation/heygen/voice/route.ts` (add auth)
- `src/app/api/video-generation/heygen/script/route.ts` (add auth)
- `src/app/api/video-generation/heygen/generate-video/route.ts` (add auth)
- `src/app/api/video-generation/heygen/poll-video/route.ts` (add auth)
- `src/app/api/video-generation/heygen/upload-background/route.ts` (add auth)
- `src/app/api/video-generation/heygen/get-videos/route.ts` (add auth)
- `src/app/api/videos/route.ts` (fix user_id derivation)

#### Phase 2: Navigation Integration

**Goal**: Make the video page discoverable.

**Tasks:**

1. **Add to sidebar** (`src/components/dashboard/DashboardNav.tsx`):
   - Import `Video` (or `Film` / `Clapperboard`) icon from `lucide-react`
   - Add to `navItems` array: `{ label: 'Video', href: '/dashboard/video', icon: Video }`
   - Position: After "Automations" (last item) or between "Create" and "My Library"

2. **Add to header titles** (`src/components/dashboard/DashboardHeader.tsx`):
   - Add `'/dashboard/video': 'Video Studio'` to `PAGE_TITLES`

3. **Update CLAUDE.md** sidebar rule:
   - Change "Exactly 6 items" to "7 items" and add Video to the list

**Files modified:**
- `src/components/dashboard/DashboardNav.tsx`
- `src/components/dashboard/DashboardHeader.tsx`
- `CLAUDE.md`

#### Phase 3: Page Shell + Article Picker

**Goal**: Build the page structure and "Create" tab.

**Tasks:**

1. **Server page** (`src/app/dashboard/video/page.tsx`):
   - Auth check (redirect to login if no user)
   - Fetch recent articles with privacy filter: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`
   - Fetch user's videos from `videos` table
   - Pass data to `VideoStudio` client component

2. **VideoStudio** (`src/components/video/VideoStudio.tsx`):
   - Two-tab layout using shadcn `Tabs`: "Create" and "My Videos"
   - Page header: "Video Studio" title + description
   - Manages which tab is active, holds modal open/close state

3. **VideoCreateTab** (`src/components/video/VideoCreateTab.tsx`):
   - Search bar (shadcn `Input`) for filtering articles
   - Article grid (3-column on desktop, 2 on tablet, 1 on mobile)
   - Each article card: hero image, title, category badge, date, "Generate Video" button
   - Load more pagination (9 articles per page)
   - Clicking "Generate Video" opens the wizard modal with the article pre-selected

**Files created:**
- `src/app/dashboard/video/page.tsx` (rewrite from scratch)
- `src/components/video/VideoStudio.tsx` (new)
- `src/components/video/VideoCreateTab.tsx` (new)

#### Phase 4: Video Wizard Modal

**Goal**: Decompose the 7-step wizard into clean components.

**Tasks:**

1. **VideoWizardModal** (`src/components/video/VideoWizardModal.tsx`):
   - Uses shadcn `Dialog` (not a raw div with backdrop)
   - Manages single `useState<VideoWizardData>` + `updateWizardData` callback
   - Tracks `currentStep` and `maxStepReached`
   - Step indicator pills (1-7) in header
   - Back/Next footer navigation with step validation
   - `closeModal()` resets all state cleanly
   - **Polling cancellation**: `useRef<AbortController>` cleared on close
   - `renderStepContent(step)` switch delegates to step components

2. **LanguageStep** (`src/components/video/steps/LanguageStep.tsx`):
   - Fetches locales from `/api/video-generation/heygen/languages`
   - Search filter for languages
   - Selection card grid (2-col) with checkmark on selected
   - Loading/error/empty states
   - Props: `wizardData`, `updateWizardData`, `locales`, `loadingLocales`, `localeError`

3. **ScriptStep** (`src/components/video/steps/ScriptStep.tsx`):
   - Generates script via `/api/video-generation/heygen/script`
   - Editable textarea with character/word count
   - Short mode toggle (700 chars)
   - Copy button + Regenerate button + Reset to AI generated
   - Loading/error states

4. **AvatarStep** (`src/components/video/steps/AvatarStep.tsx`):
   - Fetches avatars from `/api/video-generation/heygen/avatars`
   - Grid of avatar cards (4-col desktop, 3 tablet, 2 mobile)
   - Preview image + name + selection checkmark
   - Loading/error/empty states

5. **SettingsStep** (`src/components/video/steps/SettingsStep.tsx`):
   - Aspect ratio selector with visual preview (existing pattern is good, keep it)
   - Expression dropdown (default/happy)
   - Talking style dropdown (stable/expressive)
   - Selected avatar preview card at top

6. **BackgroundStep** (`src/components/video/steps/BackgroundStep.tsx`):
   - File input (JPEG/PNG only, max 10MB)
   - Image preview after selection
   - Upload button → calls `/api/video-generation/heygen/upload-background`
   - Skip option (optional step)
   - Upload progress/error states

7. **VoiceStep** (`src/components/video/steps/VoiceStep.tsx`):
   - Gender toggle (Male/Female)
   - Voice list with play preview buttons
   - Audio playback management (stop previous when playing new)
   - Handle empty `preview_audio` gracefully
   - Warning when selected language has limited voice support
   - Loading/error states

8. **GenerateStep** (`src/components/video/steps/GenerateStep.tsx`):
   - Summary card showing all selections (language, article, avatar, settings, voice)
   - "Generate Video" button
   - Generation states: submitting → polling (with status updates) → completed/failed
   - On completion: show video thumbnail + "View in Library" link
   - On failure: show error + retry button
   - Save-to-database failure: show HeyGen URL directly + "Retry Save" button

**Files created:**
- `src/components/video/VideoWizardModal.tsx` (new)
- `src/components/video/steps/LanguageStep.tsx` (new)
- `src/components/video/steps/ScriptStep.tsx` (new)
- `src/components/video/steps/AvatarStep.tsx` (new)
- `src/components/video/steps/SettingsStep.tsx` (new)
- `src/components/video/steps/BackgroundStep.tsx` (new)
- `src/components/video/steps/VoiceStep.tsx` (new)
- `src/components/video/steps/GenerateStep.tsx` (new)

#### Phase 5: Video Library + Preview

**Goal**: Build the "My Videos" tab with grid and preview.

**Tasks:**

1. **VideoLibraryGrid** (`src/components/video/VideoLibraryGrid.tsx`):
   - Grid of video cards (3-col desktop, 2 tablet, 1 mobile)
   - Each card: thumbnail (or article hero fallback), title, avatar name, date, status badge
   - Status badges: Processing (amber), Completed (green), Failed (red) using shadcn `Badge`
   - Click card → open preview modal
   - Empty state with CTA to create tab
   - Auto-refresh: poll for processing videos every 10s

2. **VideoPreviewModal** (`src/components/video/VideoPreviewModal.tsx`):
   - shadcn `Dialog` with HTML5 `<video>` player
   - Video metadata: title, article, avatar, date, aspect ratio, language
   - Download button
   - Delete button with confirmation
   - Close button

3. **Delete video API**: Add DELETE handler to `/api/videos/route.ts` (or `/api/videos/[id]/route.ts`)
   - Verify ownership via session
   - Delete from Supabase storage bucket
   - Delete row from `videos` table

**Files created/modified:**
- `src/components/video/VideoLibraryGrid.tsx` (new)
- `src/components/video/VideoPreviewModal.tsx` (new)
- `src/app/api/videos/route.ts` or `src/app/api/videos/[id]/route.ts` (add DELETE)

#### Phase 6: Polish + Cleanup

**Goal**: Final quality pass.

**Tasks:**

1. **Design system audit**: Verify all components use:
   - `bg-card` not `bg-white`
   - `text-foreground` not `text-gray-900`
   - `bg-muted` not `bg-gray-100`
   - `border` not `border-gray-200`
   - Lucide icons not inline SVGs
   - shadcn Button/Input/Badge/Tabs not raw HTML elements
   - Font classes: `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body

2. **Remove all `console.log`** statements from video-related code

3. **Remove old monolithic page**: Delete the original `page.tsx` content (it's being replaced by the server component + VideoStudio import)

4. **Accessibility pass**:
   - shadcn Dialog handles focus trap and `aria-modal` automatically
   - Add `aria-label` to avatar selection buttons
   - Ensure voice preview has stop functionality (track Audio ref, call `.pause()`)
   - Keyboard navigation for grids

5. **Error sanitization**: Ensure HeyGen proxy routes return generic error messages, not raw API responses

6. **Run Supabase advisors**: Check for security/performance issues after RLS changes

## System-Wide Impact

### Interaction Graph
- Adding to sidebar nav: `DashboardNav.tsx` renders new item → `isRouteActive()` handles `/dashboard/video` prefix matching
- Video generation: Client → HeyGen proxy routes (auth check) → HeyGen API → poll → save to Supabase storage + `videos` table
- Article picker: Shares same `news` table query pattern as `/dashboard`, `/dashboard/articles`, `/dashboard/library` (with privacy filter)

### Error Propagation
- HeyGen API errors → caught in proxy routes → returned as JSON `{ error: string }` → displayed in step component error state
- Supabase errors → caught in server page or API routes → logged server-side, generic message to client
- Polling errors → retry on transient failures (3s delay), abort after 100 attempts (5 min timeout)

### State Lifecycle Risks
- **Polling after close**: Mitigated with `AbortController` ref; cleared in `closeModal()`
- **Save failure after generation**: Show HeyGen URL directly + retry mechanism
- **Multiple generations**: Only one wizard instance can be open at a time (Dialog is exclusive)

### API Surface Parity
- 8 HeyGen proxy routes all get the same auth pattern
- `/api/videos` GET/POST/DELETE all derive user from session
- Article query uses the same privacy filter as all other dashboard pages

## Acceptance Criteria

### Functional Requirements

- [x] Video appears as 7th item in sidebar navigation (desktop + mobile)
- [x] Video page has two tabs: "Create" and "My Videos"
- [x] "Create" tab shows simplified article picker with search (no category/region filters)
- [x] Articles respect privacy filter (editorial + user's own)
- [x] Clicking "Generate Video" opens 7-step modal wizard
- [x] Wizard supports back navigation to previous steps
- [x] Each wizard step fetches data from authenticated HeyGen proxy routes
- [x] Script is editable, copyable, regeneratable with short/long toggle
- [x] Video generation polls until completion/failure/timeout
- [x] Closing modal during polling cancels the polling loop cleanly
- [x] Completed videos appear in "My Videos" grid with thumbnails
- [x] Videos can be previewed in a modal player and downloaded
- [x] Videos can be deleted with confirmation
- [x] If save-to-database fails, HeyGen URL is shown with retry option

### Non-Functional Requirements

- [x] All HeyGen proxy routes require authenticated session
- [x] `videos` table has RLS enabled with owner-only policies
- [x] `/api/videos` derives `user_id` from session, not request body
- [x] No hardcoded user IDs, no `console.log`, no `any` types
- [x] All components use semantic design tokens (no raw colors)
- [x] All components use shadcn/ui primitives (Dialog, Tabs, Badge, Button, Input)
- [x] All icons use Lucide-react (no inline SVGs)
- [x] Headings use Saira Semi Condensed, body uses Montserrat

### Quality Gates

- [x] `npm run build` passes with no TypeScript errors
- [x] No security advisors flagged after RLS migration
- [x] Modal focus trap works (keyboard accessibility)
- [ ] Mobile responsive (tested at 375px, 768px, 1024px+ breakpoints)

## Dependencies & Prerequisites

- HeyGen API key must be configured in environment (`HEYGEN_API_KEY`)
- Supabase `videos` storage bucket must exist
- Existing 8 HeyGen API routes are functional (reused as-is, auth added)
- No dependency on other in-progress features

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| HeyGen API changes break proxy routes | Low | High | Routes are thin proxies; changes isolated to route files |
| RLS migration breaks existing video queries | Medium | Medium | Only 1 video row exists; test after migration |
| Large file (background upload) fails | Medium | Low | Client-side 10MB validation + server-side check |
| Polling race condition on rapid open/close | Medium | Medium | AbortController ref + cleanup in useEffect return |
| Voice availability mismatch (language → voices) | High | Low | Show warning text; fallback to multilingual voices |

## Future Considerations

- **Format spec integration**: AI Avatar will eventually become a selectable format in the main content wizard (Step 3: Select Format). The `VideoWizardData` type and step components should be designed so they can be embedded within the content wizard flow later.
- **Short Video / Long Video**: The `video_types` table already has 3 presets (presenter, voiceover, kinetic). The video page architecture should accommodate additional video generation backends beyond HeyGen.
- **House Lens in scripts**: The script generation prompt currently uses a generic "news script writer" persona. A future enhancement would pass the user's House Lens to the script route for brand-voice-consistent video scripts.

## Sources & References

### Origin

- **Brainstorm document**: [docs/brainstorms/2026-02-22-video-page-overhaul-brainstorm.md](../brainstorms/2026-02-22-video-page-overhaul-brainstorm.md) — Key decisions: 7th sidebar item, simplified article picker, modal wizard kept, thumbnail grid library, full rebuild scope.

### Internal References

- ContentWizard pattern: `src/components/wizard/ContentWizard.tsx` (orchestrator + step decomposition)
- ScheduleAutomationWizard: `src/components/automations/ScheduleAutomationWizard.tsx` (step indicator + validation)
- DashboardNav: `src/components/dashboard/DashboardNav.tsx` (navItems array)
- DashboardHeader: `src/components/dashboard/DashboardHeader.tsx` (PAGE_TITLES)
- Existing video page: `src/app/dashboard/video/page.tsx` (source for business logic extraction)
- HeyGen API routes: `src/app/api/video-generation/heygen/` (8 routes to add auth to)
- Video storage route: `src/app/api/videos/route.ts` (fix user_id)
- Design tokens: `src/app/globals.css` (semantic color variables)
- shadcn Dialog: `src/components/ui/dialog.tsx` (modal primitive)
- shadcn Tabs: `src/components/ui/tabs.tsx` (tab primitive)

### Institutional Learnings

- Polling cancellation: Use `useRef<AbortController>` pattern (from SpecFlow analysis)
- Async after unmount: Synchronous save or persist to DB before redirect (from `docs/solutions/ui-bugs/house-lens-creation-ux-interactive-feedback.md`)
- Server/client split: Server fetches data, client handles interactivity (from `docs/solutions/ui-bugs/lens-detail-two-panel-editor-redesign.md`)
- Auth null guards: Always null-guard `user?.id` before DB operations (from `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`)
- Error sanitization: Generic messages to client, detailed logs server-side (from same security doc)

### Database Schema

- `videos` table: existing (needs RLS + new columns)
- `video_types` table: exists with 3 presets (presenter, voiceover, kinetic) — not used in this phase but relevant for future
- `content_outputs` table: has `video_url`, `video_status`, `video_progress`, `video_stage` columns — pipeline integration point for future
