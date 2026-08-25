---
title: "feat: Internal Templates Selection UX + Voice Preview"
type: feat
status: active
date: 2026-04-20
brainstorm: docs/brainstorms/2026-04-20-internal-templates-ux-overhaul-brainstorm.md
---

# feat: Internal Templates Selection UX + Voice Preview

## Overview

Two connected UX improvements to the Video Templates tab:

1. **Internal Templates Selection Flow** — Cards become selectable. Download ZIP moves to the section header (server-side password validation). Article URL + Presenter + Voice sub-section appears only after a template is selected.
2. **Voice Preview** — Each voice row gets a play button so users can hear a sample before selecting.

> ⚠️ **Note**: The looping hover-to-play video fix on `InternalTemplateCard.tsx` is already shipped (2026-04-20). This plan covers everything else.

---

## Problem Statement

- Currently, `VideoCommandBuilder` (Article URL, Presenter, Voice) is always visible below the catalog — users see it even before they've picked a template, creating confusion about what command they're building.
- The Download ZIP button is per-card with the password in `NEXT_PUBLIC_TEMPLATE_DOWNLOAD_PASSWORD` (visible in the client bundle). Moving it server-side keeps the secret out of the bundle.
- The Voice selector shows names and model badges but gives no way to audition a voice before choosing it.

---

## Proposed Solution

### Part A: Internal Templates Selection UX

**UX Flow after this change:**
```
User expands "A47 Internal Templates"
  → Sees template cards (overlay-style, hover-to-play video — already done)
  → Clicks a card to SELECT it (ring border, bg-primary/5)
  → "Download ZIP" button appears/activates in the section header
  → Sub-section expands below grid:
      ARTICLE URL  [ input ]
      PRESENTER    [ grid ]    VOICE  [ list + play buttons ]
      GENERATED COMMAND  [ /video weekly-replay "url" ... ]
  → Clicking "Download ZIP" in header opens a modal
  → User enters password → POST /api/internal-templates/download
  → Server validates INTERNAL_TEMPLATE_PASSWORD → redirects to ZIP
```

### Part B: Voice Preview

Each `VoiceRow` gets a small speaker icon button. Clicking it plays a short audio sample. Only one voice plays at a time.

**Data source**: ElevenLabs voices already come with a public `preview_url` field in their API response. We store it in the DB when the voice is added. Safe to return to client (public Google Cloud Storage URL — does not expose the `elevenlabs_voice_id`).

---

## Implementation Plan

### Step 1 — No Migration Needed ✅

The `video_voices` table already has a `sample_url TEXT` column (in `supabase/migrations/20260420_presenter_voice_registry.sql` line ~79). We'll use this existing column instead of adding `preview_url`.

Only data seeding is required (Step 13 below covers Liam).

---

### Step 2 — Update `POST /api/video-voices` to store `sample_url`

**File**: `src/app/api/video-voices/route.ts`

The current handler validates against ElevenLabs but **never calls `res.json()`** (line 60: comment says "DO NOT return res.json() to client" — but storing it server-side is fine). ElevenLabs returns a `preview_url` field in its voice metadata. Extract and store it as `sample_url`.

> ⚠️ **Risk fix**: Must add `const voiceData = await elRes.json()` — if omitted, all voices silently get `sample_url = null` and no play buttons appear.

```typescript
// Lines 48-66: ElevenLabs validation (already fetches voice metadata)
const elRes = await fetch(`https://api.elevenlabs.io/v1/voices/${elevenlabs_voice_id}`, {
  headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY! },
  signal: AbortSignal.timeout(10000),
})
if (!elRes.ok) return NextResponse.json({ error: 'Invalid ElevenLabs voice ID' }, { status: 422 })
const voiceData = await elRes.json()
const sampleUrl: string | null = voiceData.preview_url ?? null  // public GCS URL — safe for client

// Lines 68-75: INSERT — add sample_url
await supabase.from('video_voices').insert({
  name, slug, elevenlabs_voice_id, elevenlabs_model,
  created_by: user.id,
  sample_url: sampleUrl,   // add this
})
```

Also update the SELECT in the return to include `sample_url` (safe to expose — it's a public CDN URL that does not reveal `elevenlabs_voice_id`).

---

### Step 3 — `VoiceRow` + `VoiceSelector`: Play Button

**File**: `src/components/video-templates/VoiceSelector.tsx`

- Update `VoiceListItem` type to include `sample_url`
- Update `.select('id, name, slug, elevenlabs_model, is_default, created_by')` → add `sample_url`
- Add `playingSlug` state + shared `audioRef` at `VoiceSelector` level (only one voice plays at a time)
- `VoiceRow` renders a small `Volume2` / `Square` icon button when `sample_url` is set
- On click: stop any current audio, create `new Audio(sample_url)`, play it

```typescript
// VoiceSelector (sketch)
const [playingSlug, setPlayingSlug] = useState<string | null>(null)
const audioRef = useRef<HTMLAudioElement | null>(null)

function handlePlay(slug: string, sampleUrl: string) {
  if (playingSlug === slug) {
    audioRef.current?.pause()
    setPlayingSlug(null)
    return
  }
  audioRef.current?.pause()
  const audio = new Audio(sampleUrl)
  audioRef.current = audio
  audio.play()
  audio.onended = () => setPlayingSlug(null)
  setPlayingSlug(slug)
}
```

UI: Show `Volume2` (idle) / `Square` (playing) icon button only when `sample_url` is non-null. Position it to the right of the voice row, before the model badge.

---

### Step 4 — New API Route: `POST /api/internal-templates/download`

**File**: `src/app/api/internal-templates/download/route.ts`

> ⚠️ **Risk fix**: Do NOT use 307 redirect — `window.open(res.url)` from an async fetch callback is blocked by popup blockers in Chrome. Return JSON with the URL instead; the client triggers the download via `<a download>` click.

```typescript
import { NextRequest, NextResponse } from 'next/server'
import { A47_INTERNAL_TEMPLATES } from '@/components/video-templates/a47-internal-templates'

export async function POST(req: NextRequest) {
  const { templateId, password } = await req.json()

  const expectedPassword = process.env.INTERNAL_TEMPLATE_PASSWORD
  if (!expectedPassword || password !== expectedPassword) {
    return NextResponse.json({ error: 'Incorrect password' }, { status: 401 })
  }

  const template = A47_INTERNAL_TEMPLATES.find(t => t.id === templateId)
  if (!template) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404 })
  }

  // Return URL as JSON — client triggers <a download> click (avoids popup blocker)
  return NextResponse.json({ downloadUrl: template.downloadUrl })
}
```

**Client-side download trigger** (in `DownloadPasswordModal.tsx`):
```typescript
const res = await fetch('/api/internal-templates/download', { method: 'POST', ... })
if (res.ok) {
  const { downloadUrl } = await res.json()
  const a = document.createElement('a')
  a.href = downloadUrl
  a.download = ''
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  onClose()
} else {
  const { error } = await res.json()
  setError(error)
}
```

> The ZIP URL is in the public client bundle (`a47-internal-templates.ts`), so this is UX access control, not URL secrecy. The `downloadUrl` being in the JSON response is not a security regression.

**Env var to add**:
- `INTERNAL_TEMPLATE_PASSWORD=a47media` (no `NEXT_PUBLIC_` prefix)
- Remove old `NEXT_PUBLIC_TEMPLATE_DOWNLOAD_PASSWORD` from `.env.local` and Vercel

---

### Step 5 — `InternalTemplateCard.tsx`: Become a Selectable Button

**File**: `src/components/video-templates/InternalTemplateCard.tsx`

- Remove the download button and all password prompt state (moved to section level)
- Remove `showPasswordPrompt`, `password`, `error`, `correctPassword`, form logic
- Add `isSelected: boolean` and `onSelect: () => void` props
- Card becomes a `<button>` element
- Apply same selected/unselected classes as overlay catalog cards

```typescript
// Selected state classes (matching VideoTemplateCatalog pattern)
const cardClass = isSelected
  ? 'ring-2 ring-primary bg-primary/5 border-primary'
  : 'border-border hover:bg-muted/50 hover:border-muted-foreground/20'
```

Keep: preview area (hover-to-play — already done), name, description, tags, command block.
Remove: download button, copy button (copy moves to sub-section generated command).

---

### Step 6 — `InternalTemplatesSection.tsx`: Selection State + Modal + Sub-section

**File**: `src/components/video-templates/InternalTemplatesSection.tsx`

Add props:
```typescript
interface InternalTemplatesSectionProps {
  userId: string
}
```

Add state:
```typescript
const [selectedId, setSelectedId] = useState<string | null>(null)
const [showDownloadModal, setShowDownloadModal] = useState(false)

const selectedTemplate = A47_INTERNAL_TEMPLATES.find(t => t.id === selectedId) ?? null
```

Header changes:
```
[ ∨ A47 Internal Templates ]         [ Download ZIP ↓ ]  ← disabled if no template selected
```

The Download ZIP button:
- `disabled={!selectedId}`
- `onClick={() => setShowDownloadModal(true)}`

After card grid: render `<DownloadPasswordModal>` and (when selected) the sub-section.

```tsx
{selectedTemplate && (
  <InternalTemplateSubSection
    template={selectedTemplate}
    userId={userId}
  />
)}

<DownloadPasswordModal
  open={showDownloadModal}
  templateId={selectedId}
  onClose={() => setShowDownloadModal(false)}
/>
```

---

### Step 7 — New: `DownloadPasswordModal.tsx`

**File**: `src/components/video-templates/DownloadPasswordModal.tsx`

Uses `Dialog` from `@/components/ui/dialog`.

```typescript
interface DownloadPasswordModalProps {
  open: boolean
  templateId: string | null
  onClose: () => void
}
```

UI:
```
┌────────────────────────────────────┐
│  Download Template                 │
│                                    │
│  Enter access password:            │
│  [ ••••••••                    ]   │
│  [error message if wrong]          │
│                                    │
│           [Cancel]  [Download ↓]   │
└────────────────────────────────────┘
```

On submit:
```typescript
const res = await fetch('/api/internal-templates/download', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ templateId, password }),
})

if (res.ok) {
  // API returns 307 redirect to ZIP — open in new tab to trigger download
  window.open(res.url, '_blank')
  onClose()
} else {
  const { error } = await res.json()
  setError(error)
}
```

> **Note on redirect handling**: `fetch` follows redirects automatically. `res.url` will be the final redirected URL (the Supabase ZIP URL). Open it with `window.open` to trigger browser download. Alternatively, return the URL in the JSON response and trigger `<a download>` click.

---

### Step 8 — New: `InternalTemplateSubSection.tsx`

**File**: `src/components/video-templates/InternalTemplateSubSection.tsx`

Thin wrapper that renders `VideoCommandBuilder` with a `baseCommand` prop.

```typescript
interface InternalTemplateSubSectionProps {
  template: DownloadableTemplate
  userId: string
}

export function InternalTemplateSubSection({ template, userId }: InternalTemplateSubSectionProps) {
  return (
    <div className="mt-6 rounded-xl border border-border bg-muted/20 p-6 space-y-6">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans">
        Configure — {template.name}
      </p>
      <VideoCommandBuilder userId={userId} baseCommand={template.command} />
    </div>
  )
}
```

---

### Step 9 — `VideoCommandBuilder.tsx`: Add `baseCommand` + `trailingFlags` Props

**File**: `src/components/video-templates/VideoCommandBuilder.tsx`

> ⚠️ **Risk fix**: `VideoCommandBuilder` currently always appends `--broll ai --layout black-bars`. These flags are specific to `/video news-presenter`. The `/video weekly-replay` template may not support them. Make trailing flags configurable per template via a `trailingFlags` prop.

Add optional props:
```typescript
interface VideoCommandBuilderProps {
  userId: string
  baseCommand?: string      // defaults to '/video news-presenter'
  trailingFlags?: string[]  // defaults to ['--broll ai', '--layout black-bars']
}
```

In command assembly:
```typescript
const BASE = baseCommand ?? '/video news-presenter'
const DEFAULT_TRAILING = ['--broll ai', '--layout black-bars']
const trailing = trailingFlags ?? DEFAULT_TRAILING
const parts = [BASE, `"${safeUrl}"`, ...presenterParts, ...voiceParts, ...trailing]
```

In `a47-internal-templates.ts`, add a `commandTrailingFlags?: string[]` field:
```typescript
{
  id: 'weekly-replay',
  command: '/video weekly-replay',
  commandTrailingFlags: [],  // weekly-replay doesn't need broll/layout flags
  ...
}
```

`InternalTemplateSubSection` passes `template.commandTrailingFlags` as `trailingFlags` to `VideoCommandBuilder`.

---

### Step 10 — `VideoTemplateCatalog.tsx`: Pass `userId` Down

**File**: `src/components/video-templates/VideoTemplateCatalog.tsx`  
**Line ~119**: `<InternalTemplatesSection />`

Change to:
```tsx
<InternalTemplatesSection userId={userId} />
```

`userId` is already a prop on `VideoTemplateCatalog` — just thread it down.

---

### Step 11 — `templates/page.tsx`: Remove Standalone `VideoCommandBuilder`

**File**: `src/app/dashboard/templates/page.tsx`  
**Lines ~416-418**:

```tsx
<div className="border-t pt-8">
  <VideoCommandBuilder userId={userId} />
</div>
```

Remove this block. The `VideoCommandBuilder` now lives inside `InternalTemplateSubSection`, which only renders after a template is selected.

---

### Step 12 — Env Var Cleanup

- Add to `.env.local`: `INTERNAL_TEMPLATE_PASSWORD=a47media`
- Remove from `.env.local`: `NEXT_PUBLIC_TEMPLATE_DOWNLOAD_PASSWORD`
- Update Vercel environment variables accordingly

---

### Step 13 — Seed Liam's `sample_url`

ElevenLabs Liam voice ID is `TX3LPaxmHKxFdv7VOQHJ`. The `sample_url` column exists but is likely NULL for the seeded Liam row. Fetch the preview URL from ElevenLabs and update:

```bash
curl -H "xi-api-key: $ELEVENLABS_API_KEY" \
  https://api.elevenlabs.io/v1/voices/TX3LPaxmHKxFdv7VOQHJ \
  | jq '.preview_url'
```

Then run in Supabase SQL editor:
```sql
UPDATE video_voices SET sample_url = '<url_from_above>' WHERE slug = 'liam';
```

Any custom voices added via the UI after Step 2 is deployed will automatically get `sample_url` populated.

---

## File Checklist

| File | Action |
|---|---|
| `supabase/migrations/20260420_voice_preview_url.sql` | SKIP — `sample_url` column already exists |
| `src/app/api/video-voices/route.ts` | MODIFY — fetch + store `preview_url` on POST |
| `src/components/video-templates/VoiceSelector.tsx` | MODIFY — add play button to VoiceRow |
| `src/app/api/internal-templates/download/route.ts` | NEW — server-side password validation |
| `src/components/video-templates/InternalTemplateCard.tsx` | MODIFY — become selectable button, remove download UI |
| `src/components/video-templates/InternalTemplatesSection.tsx` | MODIFY — selection state, header download button |
| `src/components/video-templates/DownloadPasswordModal.tsx` | NEW — Dialog-based password prompt |
| `src/components/video-templates/InternalTemplateSubSection.tsx` | NEW — sub-section wrapper |
| `src/components/video-templates/VideoCommandBuilder.tsx` | MODIFY — add `baseCommand` prop |
| `src/components/video-templates/VideoTemplateCatalog.tsx` | MODIFY — pass `userId` to InternalTemplatesSection |
| `src/app/dashboard/templates/page.tsx` | MODIFY — remove standalone VideoCommandBuilder block |
| `.env.local` | MODIFY — swap env vars |
| `CLAUDE.md` | MODIFY — update A47 Internal Templates section |

---

## Acceptance Criteria

- [ ] Template cards are selectable; selected card shows ring border + tinted bg
- [ ] "Download ZIP" in header is disabled until a template is selected
- [ ] Clicking Download ZIP opens a password modal (Dialog)
- [ ] Wrong password shows inline error; correct password triggers ZIP download
- [ ] Password is validated server-side only (`INTERNAL_TEMPLATE_PASSWORD`, no `NEXT_PUBLIC_`)
- [ ] Article URL + Presenter + Voice + Generated Command only appear after template selection
- [ ] Generated command uses the selected template's base command (e.g. `/video weekly-replay`)
- [ ] Voice rows with a `preview_url` show a speaker button
- [ ] Clicking the speaker button plays the voice sample audio
- [ ] Only one voice plays at a time; clicking again stops it
- [ ] Newly added voices automatically get `preview_url` from ElevenLabs
- [ ] Liam's `preview_url` is seeded in the DB
- [ ] Old `NEXT_PUBLIC_TEMPLATE_DOWNLOAD_PASSWORD` removed from env and code

---

## Risks & Mitigations (all addressed in plan above)

| Risk | Severity | Mitigation |
|---|---|---|
| `window.open()` popup blocker blocks ZIP download | HIGH | Return `{ downloadUrl }` as JSON; trigger `<a download>` click client-side (Step 4) |
| Removing standalone `VideoCommandBuilder` — confirmed intentional | HIGH | Confirmed with user: command builder only appears after template selection |
| `--broll ai --layout black-bars` appended to `/video weekly-replay` | MEDIUM | Added `trailingFlags` prop + `commandTrailingFlags` config field; Weekly Replay sets to `[]` (Step 9) |
| ElevenLabs `res.json()` never called in current code — `sample_url` would be null | MEDIUM | Explicitly add `res.json()` call in Step 2; flagged with ⚠️ comment |
| ElevenLabs `preview_url` may be null for some voices | LOW | Column is nullable; play button only renders when URL exists |
| Liam `sample_url` not seeded — no play button until Step 13 done | LOW | Manual DB step documented in Step 13 |
| Steps 4+5 should deploy together (old per-card password + new server route) | LOW | Implement all steps in one PR |
