# House Lens Card Summary Enhancement

**Date**: 2026-02-21
**Status**: Ready for planning
**Author**: Andre + Claude

## What We're Building

A unified lens card experience across three surfaces: the home listing page, the Q&A creation wizard, and the Samples creation wizard. The same card component — showing audience, tone, topics, and a prose summary — appears everywhere a lens is displayed.

Currently, cards display auto-extracted keyword fragments (bigrams/trigrams) that are essentially meaningless. The new cards will display **AI-generated summary data** that tells a publisher at a glance:
- Who the lens is for (audience)
- How the lens sounds (tone)
- What topics it covers
- What the lens is about (prose summary)

This lets publishers quickly match a news story to the right brand voice without clicking into each lens.

## Why This Approach

**First-principles reasoning**: When a publisher has 5 lenses and a story to tell, their decision process is:
1. **Audience** — Who should this story reach? (primary filter)
2. **Tone** — How should it sound? (secondary filter)
3. **Topics** — Is this lens in the right domain? (elimination filter)
4. **Identity** — What does this lens actually do? (confirmation)

The remaining lens sections (editorial perspective, content goals, brand voice details) are useful depth — but not card-level information.

## Key Decisions

### Card Content (new)
| Field | Type | Example | Source |
|---|---|---|---|
| Audience | Short label | "Parents & Young Families" | AI-generated from `target_audience` section |
| Tone | Short label | "Warm & Educational" | AI-generated from `tone_style` section |
| Topics | 2-3 tag chips | [Education] [Parenting] [Stories] | AI-generated from `topics_covered` section |
| Summary | 1-2 sentences | "Playful children's content that makes learning fun through imaginative storytelling." | AI-generated from all sections |

### Card Layout (Front — Lens Summary)
```
┌─────────────────────────────────────┐
│  🧬  Lens Name             ACTIVE  │
│                                     │
│  Audience  Parents & Young Families │
│  Tone      Warm & Educational       │
│                                     │
│  [Education] [Parenting] [Stories]  │
│                                     │
│  Playful children's content that    │
│  makes learning fun through         │
│  imaginative storytelling.          │
│                                     │
│  [👁 View]        [✏️ Edit]          │
└─────────────────────────────────────┘
```

### Card Layout (Back — Test Output)
```
┌─────────────────────────────────────┐
│                                     │
│  "The new playground initiative     │
│  brings joy to families across the  │
│  neighborhood, turning empty lots   │
│  into spaces where children's       │
│  laughter fills the air and         │
│  parents find community."           │
│                                     │
│  (click to flip back)               │
│                                     │
└─────────────────────────────────────┘
```

### Removed Elements
- **Creation date**: Removed — not useful for lens selection decisions
- **Section tags**: Replaced entirely by the new structured fields
- **Section cards on right panel**: The interactive section-by-section cards from the earlier UX improvement are replaced by this single summary card

### Kept Elements
- DNA icon (colored, rotating through brand colors)
- Lens name (Saira Semi Condensed heading)
- Active/Draft badge
- View and Edit action buttons

---

## Three Surfaces

### 1. Home Page (`/dashboard/lens`)

Cards display the full summary (audience, tone, topics, summary) with View/Edit buttons. This is the primary selection surface where publishers choose which lens to use.

### 2. Q&A Wizard (Right Panel)

The right panel shows a single card throughout the wizard flow:

- **During Q&A steps (1-5)**: Card shows **only the lens title**. Nothing else updates as the user answers questions. The card is a quiet placeholder.
- **After "Generate" (step 6)**: Card populates with the full summary data (audience, tone, topics, summary). Fields **animate in sequentially** — audience first, then tone, then topics, then summary — staggered cascade that gives a sense of the lens identity "building up."
- **During test writing sample**: Card **flips like a trading card** (3D flip animation) to reveal the test output on the back. Output is the transformed writing sample, **capped at 60 words** (enforced via system prompt). Click the card to flip back to the summary side.

This replaces the previous section-by-section card design on the right panel.

### 3. Samples Wizard (Right Panel)

Same behavior as Q&A:

- **While pasting samples**: Card shows **only the lens title**.
- **After "Generate Lens"**: Card populates with full summary, animated sequentially.
- **During test writing sample**: Same trading card flip to show test output (60 words max). Click to flip back.

---

## Data & Storage

### Storage Location
- Stored inside existing `json_payload` JSONB column on `lens_versions` table
- New sibling field: `json_payload.card_summary`
- Structure:
  ```json
  {
    "card_summary": {
      "audience": "Parents & Young Families",
      "tone": "Warm & Educational",
      "topics": ["Education", "Parenting", "Stories"],
      "summary": "Playful children's content that makes learning fun through imaginative storytelling."
    }
  }
  ```
- No schema migration needed

### Generation Strategy
- **New lenses**: AI generates `card_summary` at lens finalization time (same point where `section_tags` are currently generated)
- **Existing lenses**: One-time backfill script processes all existing lenses through AI
- **Fallback**: If AI generation fails, lens saves without `card_summary` — card falls back to showing lens name + badge only (no meaningless tags)

### Test Output Constraint
- System prompt for test transform must enforce **60-word maximum** output
- This ensures the output fits cleanly on the back of the card

---

## Scope

### In Scope
- AI prompt to generate card summary data from lens sections
- Reusable lens card component (used on home page + both wizard right panels)
- Card flip animation for test writing sample output
- Update test transform prompt to enforce 60-word limit
- Sequential field animation on card populate (after generation)
- Replace section cards on wizard right panels with single summary card
- Integration into both lens creation flows (Q&A wizard + Samples wizard)
- Backfill script for existing lenses
- Client-side fallback for lenses without summary data

### Out of Scope
- Changes to the lens detail page (`/dashboard/lens/[id]`)
- Changes to the left panel of the creation wizards (Q&A questions / sample input)
- Changes to how lenses are used in the content wizard (Step 2)
- Changes to the lens data model beyond the new `card_summary` field

## Open Questions

None — all key decisions resolved during brainstorming.
