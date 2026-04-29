# Video Template Handbook Page — Brainstorm

**Date:** April 28, 2026
**Status:** Complete
**Author:** Ken + Claude

---

## What We're Building

A dedicated **handbook page** in the A47 dashboard (`/dashboard/handbook`) that gives end-user publishers a comprehensive guide for each video template. The page is:

- **Tabbed** — one tab per template (Weekly Replay, Daily Highlight, future templates)
- **Manifest-driven** — guide content lives as a structured `guide` object in `manifest.json` (plugin repo), fetched at build time alongside template metadata. Zero code changes to update content.
- **Linked from template cards** — a "View Guide" button on each `InternalTemplateCard` deep-links to the handbook page with the correct tab selected

### Why This, Not Something Else

The existing **VIDEO_EDITOR_ONBOARDING_HANDBOOK.md** (v4.0, 18 parts, ~1,000 lines) is a comprehensive setup + usage guide, but it lives as a markdown file in the plugin repo — invisible to dashboard users. The existing `/dashboard/help` page has general FAQs but nothing template-specific.

Publishers need to understand **what each template does, what inputs it needs, what each option means, and tips for best results** — without reading a technical markdown file or the 5,000-line SKILL.md.

### Existing Content to Draw From

1. **`~/Documents/a47-10x-team/docs/VIDEO_EDITOR_ONBOARDING_HANDBOOK.md`** (v4.0) — Parts 4-6 cover producing a video, B-roll options, and editing in Premiere. Parts 13 (Best Practices) and 15 (FAQ) are also relevant.
2. **`~/Documents/a47-10x-team/docs/meeting_2026-04-14_editor_onboarding_session.md`** — Real user feedback from first onboarding session. Key pain points: non-technical editors struggle, B-roll source selection wasn't obvious, documentation clarity matters.
3. **`~/.claude/skills/video/SKILL.md`** — The authoritative pipeline reference (internal, not user-facing). Source of truth for what each flag/option actually does.

---

## Why This Approach

### Manifest-driven (structured `guide` field in manifest.json)

**Reasoning:** The template system is already manifest-driven — template metadata, pipeline flags, preview URLs all come from `manifest.json` in the plugin repo and are fetched at build time via `fetch-manifest.ts`. Adding guide content to the same flow means:

- **One source of truth** — guide content lives next to the template definition it describes
- **Same update workflow** — edit `manifest.json` → PR to master → merge → rebuild fetches it
- **Type-safe** — TypeScript types enforce guide completeness (can't ship a template without a guide)
- **No new infrastructure** — no CMS, no Supabase table, no markdown renderer needed

**Trade-off accepted:** Structured format limits free-form prose. But for user guides, consistent structure (overview → what you need → steps → options → tips → FAQ) is actually better than free-form — users know where to find things.

---

## Key Decisions

### 1. Page location: `/handbook` (public, no auth)

Single public page with tabs — one tab per template, plus a "Getting Started" tab. Accessed via:
- Direct navigation (public URL, shareable with prospects)
- "View Guide" link on each `InternalTemplateCard` (from dashboard)
- Optionally linked from sidebar for logged-in users
- URL with tab parameter: `/handbook?tab=weekly-replay`

Since it's public, it lives outside the `/dashboard/` route group (which requires auth). Uses a simpler layout without sidebar.

### 2. Guide content structure (per template)

Each template's `guide` object in manifest.json:

```json
{
  "guide": {
    "overview": "One paragraph: what this template produces and who it's for",
    "whatYouNeed": [
      { "item": "1-4 news article URLs", "detail": "Published articles with enough content for a script" },
      { "item": "A presenter selection", "detail": "Choose which AI presenter appears in your video" }
    ],
    "steps": [
      { "title": "Select your template", "description": "Go to Video Templates and click Weekly Replay" },
      { "title": "Paste your article URLs", "description": "Add 2-4 article URLs. More articles = longer video." }
    ],
    "optionsExplained": [
      {
        "name": "B-Roll Source",
        "flag": "--broll",
        "description": "Where the background footage comes from",
        "choices": [
          { "value": "ai", "explanation": "AI-generated scenes matching the news topic. Best for abstract or sensitive topics." },
          { "value": "youtube", "explanation": "Real footage from YouTube. Best for concrete events with available coverage." },
          { "value": "hybrid", "explanation": "Mix of both. Good default choice." }
        ]
      }
    ],
    "tips": [
      "Use 'Checkpoint' mode your first few times — it lets you review the script before video generation",
      "YouTube B-roll is free but AI B-roll costs ~$0.10-0.40 per clip"
    ],
    "exampleOutputs": [
      { "label": "Iran sanctions recap", "url": "https://www.instagram.com/reel/..." }
    ],
    "faq": [
      { "question": "How long does it take?", "answer": "About 5-10 minutes for a 30-60 second video." },
      { "question": "Can I edit the script before generation?", "answer": "Yes — use Checkpoint mode. Claude will show you the script and wait for your approval." }
    ]
  }
}
```

### 3. Navigation: linked from template cards + sidebar

- Add a "View Guide" button/link to `InternalTemplateCard.tsx`
- Optionally add "Handbook" as a sub-item under the existing sidebar navigation
- Deep-link format: `/dashboard/handbook?tab={templateId}`

### 4. Content sourced from existing handbook

The initial guide content will be distilled from the existing `VIDEO_EDITOR_ONBOARDING_HANDBOOK.md` Parts 4-6, 13, 15 — translated from "CLI/Claude Code operator" language to "dashboard user" language. The meeting transcript feedback (especially about B-roll confusion and non-technical user struggles) will inform which options need extra explanation.

---

## Resolved Questions

1. **Public page (no auth required)** — The handbook will be a public route (e.g., `/handbook` not `/dashboard/handbook`) so prospects and non-logged-in users can see what the platform offers. This doubles as a marketing/sales page.

2. **Help page stays separate** — `/dashboard/help` and the handbook serve different purposes. No cross-linking needed.

3. **Include condensed Getting Started tab** — The handbook will include a simplified "Getting Started" section for dashboard users (not the full CLI onboarding). This covers account setup and basic orientation, distilled from the existing handbook Parts 1-3.

4. **Link-only for example outputs** — Link to example videos (Instagram reels, etc.) rather than embedding video players inline. Keeps page lightweight.

---

## Out of Scope

- The existing `VIDEO_EDITOR_ONBOARDING_HANDBOOK.md` for CLI/Claude Code users — that stays as-is
- Editing the SKILL.md — that's the pipeline execution guide for Claude, not users
- Building a CMS or admin UI for editing guide content
- Internationalisation / multi-language support
