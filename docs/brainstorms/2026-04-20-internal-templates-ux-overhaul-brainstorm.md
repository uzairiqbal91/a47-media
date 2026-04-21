# Brainstorm: A47 Internal Templates UX Overhaul

**Date:** 2026-04-20
**Status:** Ready for planning

---

## What We're Building

Three interconnected UX improvements to the A47 Internal Templates section in the Video Templates tab:

1. **Template preview cards** — Replace the current text-only cards with overlay-style thumbnail cards (hover-to-play video, thumbnail image, tags). Match `VideoTemplateCatalog.tsx`'s existing card style exactly.

2. **Template selection flow** — Cards become selectable (click to highlight, ring border). The Article URL / Presenter / Voice / Command sub-section only appears *after* the user selects a template. Currently `VideoCommandBuilder` is always visible below.

3. **Password-gated ZIP download** — A "Download ZIP" button in the section header (not per-card) downloads the *selected* template's ZIP. Clicking it opens a modal dialog asking for a password. Password is validated server-side via `POST /api/internal-templates/download`.

---

## Why This Approach

### Preview cards: match existing overlay style
The `VideoTemplateCatalog.tsx` already has a polished card pattern (hover-to-play video, thumbnail overlay fade, duration/tag badges). Reusing this pattern gives visual consistency and avoids a second card style. The `DownloadableTemplate` interface already has `previewVideoUrl` and `previewImageUrl` fields — they just aren't being rendered yet.

### Selection-gated sub-section
Showing Article URL + Presenter + Voice only after template selection reduces cognitive load. It mirrors how the overlay catalog works (select a template → command builds). It also makes the "Download ZIP" button semantically clear: you're downloading *the template you selected*.

### Server-side password validation
`NEXT_PUBLIC_` env vars are visible in the browser bundle — anyone who inspects the JS source can read the password. A server-side API route keeps the secret server-only and lets the password be rotated in Vercel env vars without a code change. The route validates the password and issues a redirect to the Supabase ZIP URL.

---

## Key Decisions

| Decision | Choice | Reason |
|---|---|---|
| Password storage | `INTERNAL_TEMPLATE_PASSWORD` (server env var only) | Keeps secret out of client bundle |
| Password UX | Modal dialog | Matches design system, clear Cancel/Download CTAs |
| Download CTA location | Section header only (no per-card button) | One clear path; header button targets selected template |
| Card style | Match `VideoTemplateCatalog` overlay cards exactly | Visual consistency, code reuse |
| Sub-section visibility | Hidden until template is selected | Reduces noise, matches overlay catalog pattern |
| Template config | Stay hardcoded in `a47-internal-templates.ts` | No DB needed for internal-only templates |

---

## Component Changes

### `a47-internal-templates.ts`
- No interface changes needed (`previewVideoUrl` + `previewImageUrl` already exist)
- Add preview URLs to the Weekly Replay entry (user will supply video/image)

### `InternalTemplatesSection.tsx` (major refactor)
- Add `selectedId` state
- Render cards as clickable (selected = ring border + `bg-primary/5`, like overlay catalog)
- Add "Download ZIP" button to section header, disabled when no template selected
- On Download click → open password modal
- After selection → render `<InternalTemplateSubSection template={selected} userId={userId} />`

### `InternalTemplateCard.tsx` (refactor to overlay style)
- Remove current text-only layout (title + description + tags + command block + download button)
- Add `aspect-video` preview area with hover-to-play video + thumbnail overlay fade
- Add info area below (name, tags) matching overlay card
- Remove the Download ZIP button (moved to header)
- Card is now a `<button>` not a `<div>` (for selection)

### New: `InternalTemplateSubSection.tsx`
- Renders below the card grid when a template is selected
- Contains: Article URL input, Presenter selector, Voice selector, Generated command
- Essentially wraps `VideoCommandBuilder`'s internals, scoped to the selected template
- Could reuse `VideoCommandBuilder` directly with a `show` prop, or extract its internals

### New: `PasswordModal.tsx` (or inline in `InternalTemplatesSection`)
- Simple dialog: title "Download Template", password input (type=password), Cancel + Download buttons
- On submit → `POST /api/internal-templates/download` with `{ templateId, password }`
- 401 response → show "Incorrect password" inline error
- 200/redirect → browser initiates download

### New: `src/app/api/internal-templates/download/route.ts`
- `POST` handler
- Reads `INTERNAL_TEMPLATE_PASSWORD` from `process.env`
- Validates body `{ templateId, password }`
- Looks up template by ID from a shared config (same data as `a47-internal-templates.ts` — may need a server-side version or just hardcode URLs)
- On match → `redirect(zipUrl)` (307)
- On mismatch → `Response.json({ error: 'Incorrect password' }, { status: 401 })`

---

## UX Flow (Final)

```
User opens Video Templates tab
  └─ "A47 Internal Templates" section is collapsed

User clicks to expand
  └─ Sees template cards in overlay style (thumbnail / hover-to-play)
     └─ Weekly Replay card: preview image + hover video

User clicks a card
  └─ Card gets selected state (ring border, bg-primary/5)
  └─ Header "Download ZIP" button becomes active
  └─ Sub-section expands below the grid:
       ┌─────────────────────────────────────────┐
       │ ARTICLE URL                             │
       │ [ https://example.com/article ]         │
       │                                         │
       │ PRESENTER          VOICE                │
       │ [Ali] [Aisha] [+]  [Liam] [+]          │
       │                                         │
       │ GENERATED COMMAND                       │
       │ /video weekly-replay "url" \            │
       │   --presenter ali ...                   │
       └─────────────────────────────────────────┘

User clicks "Download ZIP" in header
  └─ Modal opens:
       ┌───────────────────────────────┐
       │  Download Template            │
       │                               │
       │  Enter access password:       │
       │  [ ••••••••           ]       │
       │                               │
       │       [Cancel]  [Download]    │
       └───────────────────────────────┘

User enters password → POST /api/internal-templates/download
  └─ Correct → redirect to ZIP → browser downloads
  └─ Wrong   → "Incorrect password" error under input
```

---

## Open Questions

*None — all resolved during brainstorm.*

---

## Resolved Questions

| Question | Decision |
|---|---|
| Password check: client vs server? | Server-side API route (`INTERNAL_TEMPLATE_PASSWORD` env var) |
| Download button: header vs per-card? | Header only; targets selected template; removes per-card button |
| Password UX: modal vs inline? | Modal dialog |
| Template selection state: where does it live? | In `InternalTemplatesSection` (lifting state up, passes `userId` down to sub-section) |
| Preview fields: add to interface? | Already exist in interface (`previewVideoUrl`, `previewImageUrl`); just add values |
