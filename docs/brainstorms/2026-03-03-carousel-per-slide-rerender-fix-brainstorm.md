---
title: "fix: Per-Slide Carousel Re-render — Migrate ComfyUI Rendering from n8n"
type: fix
status: final
date: 2026-03-03
related_plan: docs/plans/2026-03-03-feat-carousel-slide-editing-and-ai-image-gen-plan.md
---

# fix: Per-Slide Carousel Re-render — Migrate ComfyUI Rendering from n8n

## What We're Fixing

The per-slide re-render feature (from the carousel editing plan) returns 502 because it calls the **wrong rendering backend**. The `render-slide` API route sends carousel `template_id` values (like `breaking_news_neutral`) to the Figma VPS at `:8200`, but carousel slides are rendered by **ComfyUI** at `:8188` via n8n.

### Current Architecture (Broken)

```
SlideEditModal → POST /api/carousel/[runId]/render-slide
  → VPS :8200 /api/a47/render (Figma templates only)
  → 502 — VPS doesn't know "breaking_news_neutral"
```

### Correct Architecture (What n8n Does)

```
n8n workflow:
  1. Parse carousel_copy → per-slide items
  2. If1: requires_image? → scrape images → Seedream AI prompt → logo detection → workflow builder v4
                          → no image needed → workflow builder v (text-only path)
  3. workflow builder: maps template_id → ComfyUI workflow JSON
     - Uses FigmaLayerLoader, FigmaTextWrapper, FigmaTemplateProcessor custom nodes
     - Fetches Figma frame layers directly via Figma API token
     - Composites text + images + logos at pixel-precise positions
  4. POST http://72.62.254.27:8188/prompt → ComfyUI renders → poll history → get image
  5. Upload to Supabase → callback with imageUrls array
```

### Key Discovery: ComfyUI Workflow Builder

The n8n workflow contains a **144KB JavaScript function** ("workflow builder v") that:

- Defines **21 template configurations** with exact Figma node IDs, positions, dimensions
- Maps each `template_id` to a `workflow_type` (13 types: `masked_image`, `image_with_gradient`, `speaker_quote`, `timeline_slide`, `end_slide`, etc.)
- Builds a ComfyUI prompt JSON with custom nodes: `FigmaLayerLoader`, `FigmaTextWrapper`, `FigmaTemplateProcessor`, `HTTPImageLoader`, `ImageCompositeWithOffset`, `EmptyImage`, `SaveImage`
- Uses a hardcoded Figma API token + file key to fetch template layers at render time
- Two paths: "workflow builder v" (text-only/no-image slides) and "workflow builder v4" (image-based slides with Seedream AI image generation + logo brightness detection)

### ComfyUI Custom Nodes Used

| Node | Purpose |
|------|---------|
| `FigmaLayerLoader` | Fetches specific Figma layers by node_id via Figma API |
| `FigmaTextWrapper` | Renders text with font, size, color, wrapping, alignment |
| `FigmaTemplateProcessor` | Composites layers at specified positions |
| `ImageCompositeWithOffset` | Overlays images at pixel offsets |
| `HTTPImageLoader` | Loads images from URLs (logos, base images) |
| `EmptyImage` | Creates solid color backgrounds |
| `SaveImage` | Saves rendered output |

## Why This Approach

**Migrate the ComfyUI workflow builder logic into a server-side module** that the `render-slide` API route can call directly, bypassing n8n entirely.

Reasons:
1. **ComfyUI is already on the VPS** at `:8188` — no new infrastructure needed
2. **The workflow builder is pure JavaScript** (144KB) — directly portable to a Node.js module
3. **Per-slide rendering becomes instant** (~2-5s per slide via ComfyUI, vs 30-60s full n8n pipeline)
4. **Eliminates n8n as a dependency** for carousel rendering over time
5. **Same VPS, same ComfyUI, same custom nodes** — just cutting out the n8n middleman

## Key Decisions

1. **Call ComfyUI directly from Next.js API route** — the `render-slide` route builds the ComfyUI workflow JSON and POSTs to `:8188/prompt`, then polls `/history/{id}` for the result.

2. **Port the workflow builder JS as-is** — the 144KB function is self-contained JavaScript. Extract it into a module (`src/lib/comfyui/workflow-builder.ts`) with the TEMPLATES config and all 13 `build*Workflow()` functions.

3. **Image path for per-slide edits**: For `requires_image` templates, the user can either keep the existing scraped image OR generate a new one via Seedream (already working in the plan's Phase 1). The workflow builder just needs the `image_url` input.

4. **Two rendering paths remain**:
   - **Initial full carousel**: n8n (unchanged for now — handles scraping, AI image prompting, batch rendering)
   - **Per-slide edit re-render**: Direct ComfyUI call from Next.js (new)

5. **Figma API token**: The workflow builder uses a hardcoded Figma token to fetch layers. This needs to be moved to an environment variable. The token fetches frame layers from a specific Figma file at render time.

## Resolved Questions

1. **ComfyUI accessibility from Vercel**: Unknown if port 8188 is publicly accessible. **Decision**: Build a proxy endpoint on the VPS (at `:8200` alongside the existing Figma backend, or as a new route on the video worker at `:3100`) that forwards to ComfyUI. This is the safe approach regardless of firewall config.

2. **Full n8n migration scope**: **Per-slide now, full migration later.** Ship direct ComfyUI rendering for per-slide edits first. Plan full n8n migration as a separate follow-up project.

3. **Workflow builder v vs v4**: **Use v4 as-is.** Port the full v4 logic including Seedream image path and logo brightness detection for completeness. The user already has images from the initial render or from the new Seedream feature — v4 handles both paths correctly.

4. **Figma API token**: Long-lived personal access token, doesn't expire. Move to environment variable (`FIGMA_TOKEN`) but no refresh mechanism needed.

## Open Questions

None — all questions resolved.
