# Brainstorm: User Template Carousel Generation

**Date:** 2026-03-10
**Status:** Draft
**Participants:** Ken (product), Claude (facilitator)

---

## What We're Building

Allow users to apply their own Figma-exported templates to carousel generation, on a per-slide basis, as an alternative (not replacement) to the A47 system templates.

**The default pipeline remains unchanged** — A47 system templates + ComfyUI/n8n rendering for users who don't select a custom template. User templates are an opt-in overlay on top of the existing flow.

---

## Context: Two Separate Systems Today

The codebase has two template systems that currently don't talk to each other:

| | System Templates | User Figma Templates |
|---|---|---|
| Table | `templates` | `user_templates` + VPS storage |
| Used for | Carousel generation (AI-selected) | Custom design export/render |
| Renderer | n8n + ComfyUI | VPS `/api/a47/render` |
| Layer info | `template-layers.ts` (hardcoded) | Stored in JSON in Supabase bucket |

The feature bridges these two worlds. When a user selects their own template for a slide, the rendering path switches from ComfyUI to the Figma VPS backend.

---

## Key Design Decisions

### 1. Selection UX: Explicit, Before Generation
Users will choose their template before the carousel run starts — not via AI auto-selection. The wizard is the entry point.

**Where:** A new step or panel in the wizard (likely between Step 6 storyboard approval and Step 7 generation), or within the storyboard review itself.

**Granularity:** Full per-slide control — users can assign a different template to each slide position. This mirrors the existing per-slide template assignment the AI does, but puts it in user hands.

**Default:** If the user doesn't touch a slide's template assignment, it falls back to the A47 system template selection pipeline (AI picks from `templates` table).

### 2. Text Limits: Auto-Detected from Figma Layer Names
When the Figma plugin exports a template, text layer names are already preserved in the JSON. The system will:

1. Parse layer names at upload time and attempt to infer field types:
   - Layers named `headline`, `title`, `h1`, `h2` → short text (≤15 words, ≤80 chars)
   - Layers named `body`, `content`, `summary`, `description` → medium text (10–40 words, ≤200 chars)
   - Layers named `credit`, `source`, `byline`, `tag`, `label` → very short (1–5 words, ≤30 chars)
   - Unknown names → default medium limits, flagged for user review
2. User can edit the inferred limits in the template editor at `/dashboard/templates/[id]`
3. Limits are stored alongside the template JSON in the VPS backend (need a new field, or use `input_fields[].constraints`)
4. At generation time, `enforceTextLimits()` applies these limits the same way it does for system templates

**Risk:** Figma designers don't follow naming conventions. Layer names like `Rectangle 12`, `Frame 3`, `Group 7` are common. The auto-detection will miss these entirely. We need a clear fallback UI in the template editor to name/label unlabeled layers before a template is "carousel-ready."

### 3. Rendering: Figma VPS Backend (`/api/a47/render`)
For slides that use a user template, the render call goes to `POST /api/a47/render` instead of the n8n/ComfyUI webhook. The content fields from `carousel_copy.slides[i].content` are mapped to the template's `input_fields` by name.

**This means:** The carousel n8n webhook only fires for slides still using system templates. User-template slides are rendered synchronously (or near-synchronously) via the Figma VPS.

**Open question:** Does `POST /api/a47/render` support rendering a single slide (one frame from a template) with specific content values injected? Or does it render the whole template? This needs VPS backend verification.

### 4. Dimensions: No Enforcement, User's Responsibility
User templates can be any dimension. No validation or rejection. The Konva carousel editor and the post-generation display layer will need to handle variable-size slides gracefully (likely by constraining the preview container).

**Warning surfaced to users:** If slides in a carousel have mixed dimensions, Instagram/LinkedIn/etc. may reject or crop the carousel. The UI should show a dimension badge per slide (e.g. "1080×1350" vs "1080×1080") and a warning banner if dimensions are inconsistent across the carousel.

---

## The Proposed Flow

```
Wizard Step 6 (Storyboard Review)
  └── New "Template" column per slide row
        ├── Default: [System — AI selects] (current behavior)
        └── User can open a picker → see their uploaded templates
              └── Selects template → thumbnail shown, dimension badge shown

Step 7 generation (POST /api/runs/[id]/content)
  ├── Reads per-slide template assignments (new field on runs table?)
  ├── For slides with system template → existing AI selection + ComfyUI path
  └── For slides with user template:
        ├── Map carousel_copy content fields → user template input_fields
        ├── Enforce user-defined text limits
        └── Call POST /api/figma/render with { template_id, content_fields }
              └── Renders via /api/a47/render on VPS

Carousel Editor (/dashboard/carousel/[runId]/edit)
  ├── System-template slides: existing Konva canvas behavior
  └── User-template slides: show rendered image (read-only) or custom editor?
```

---

## Risk Points

### High Risk

1. **VPS render API compatibility** — The current `/api/a47/render` API signature may not support injecting arbitrary content values per-render call. It may be designed for full-template preview, not slide-by-slide content injection. This is the biggest unknown and should be validated first.

2. **Mixed render paths within one carousel** — Some slides render via ComfyUI (async, webhook-based), others via Figma VPS (synchronous?). The status/polling model in `content_outputs` will need to handle partial completion states cleanly.

3. **Layer name chaos** — Real-world Figma files have messy layer names. A template with no recognizable text layer names will produce no text limits and the AI will generate unconstrained copy that won't fit the design.

### Medium Risk

4. **Carousel editor mismatch** — The Konva editor is built around `template-layers.ts` hardcoded layer definitions. User templates have dynamic layer definitions. The editor would need to either: (a) fall back to image-only display for user-template slides, or (b) rebuild layer awareness from the user template's JSON. Option (b) is significant work.

5. **Storage of per-slide template assignments** — Where does the user's slide-to-template mapping live? Options: (a) new column on `runs` table, (b) stored in `carousel_structure`, (c) separate junction table. Need to decide before implementation.

6. **Multi-template export bug** — MEMORY.md notes an existing bug: when users export multiple Figma frames in one JSON, the VPS backend overwrites templates in storage because `path_prefix` doesn't include `template_id`. This must be fixed before user templates are carousel-eligible, or multi-frame exports will corrupt each other.

### Lower Risk

7. **Dimension display in carousel editor** — Minor frontend work to show variable-size slide previews correctly.

8. **"Carousel-ready" template state** — Templates with unnamed/unlabeled layers shouldn't be selectable for carousel use until the user has reviewed them. Need a `carousel_ready: boolean` flag or similar gate.

---

## What's Out of Scope (MVP)

- AI auto-selection of user templates (user picks explicitly)
- Mixing user templates with ComfyUI-generated backgrounds on the same slide
- User templates for non-carousel formats (single image posts, video)
- Publishing/sharing user templates with other users
- Template versioning

---

## Data Flow Verification (from code audit)

### Render API — Content Injection Already Supported ✅
`renderTemplate()` in `src/lib/figma/api.ts` (line 353) calls:
```
POST /api/figma/render with { template_id, inputs: Record<string, string> }
```
The `inputs` object maps field names to string values. This already supports per-render content injection — exactly what carousel generation needs. No backend changes required for this part.

### Content Mapper Already Exists ✅
`src/lib/figma/content-mapper.ts` has `mapSlideToTemplateInputs(slide, template)` which maps carousel slide content fields to template `inputName` fields using alias resolution. This function is ready to use in the carousel generation path.

### Text Limits Already in Backend Format ✅
`BackendTemplate.word_limits` and `BackendLayer.word_count_guideline` in `src/lib/figma/api.ts` already carry per-field min/max/max_characters. The `mapBackendToTemplate()` mapper reads these into `layer.minWords/maxWords/maxCharacters`. The missing piece is surfacing these in the carousel's `templateLimitsLookup` format.

### The Ownership Check in the Render Route ✅
`/api/figma/render/route.ts` verifies `user_templates.publisher_id = user.id` before proxying to VPS. For carousel generation (server-side, no user session), this check won't pass — the content route runs as a server process. A new server-to-VPS render path (bypassing the ownership check, using service role) will be needed for carousel rendering.

### Slide→Template Storage Decision
The `carousel_structure.slides[i].template_id` field already exists and is the natural place to store the user's template assignment. No schema change needed — just populate this field with the user's Figma template ID instead of a system template ID. The distinction (system vs user template) can be inferred by checking if the ID exists in the `templates` table or `user_templates` table.

---

## Open Questions

*None — all questions resolved.*

---

## Resolved Questions

- **Default pipeline**: A47 system templates remain default. User templates are explicit opt-in per slide.
- **Granularity**: Full per-slide control (any mix).
- **Text limits source**: Auto-detected from Figma layer names, user-editable.
- **Dimension enforcement**: None — user's responsibility. Show dimension warnings in UI.
- **Render backend for user templates**: VPS `/api/a47/render` (not ComfyUI).
- **Template gate**: Warn but allow — show "unlabeled layers" warning in picker, don't block.
- **Content injection API**: Already exists — `renderTemplate(templateId, inputs)` in `api.ts`.
- **Content mapper**: Already exists — `mapSlideToTemplateInputs()` in `content-mapper.ts`.
- **Slide assignment storage**: Reuse `carousel_structure.slides[i].template_id` — no schema change needed.
- **Server-side render auth**: Call VPS `/api/a47/render` directly from content route (has service role creds). Ownership pre-verified when user assigned template. No new auth route needed.
- **Carousel editor**: Full Konva support — dynamically load layer definitions from Figma template JSON.
- **n8n hybrid**: Skip n8n entirely if all slides use user templates. Mixed carousels: send all slides, flag pre-rendered user-template slides in payload so n8n skips them.
