---
title: "Figma MCP HTML Capture — Per-Page Split for Reliable Multi-Frame Capture"
category: integration-issues
date: 2026-03-17
tags:
  - figma-mcp
  - html-to-figma
  - design-mockups
  - capture-tool
  - mission-control
components:
  - Figma MCP generate_figma_design tool
  - docs/figma-capture/*.html
  - npx http-server
severity: none
resolution_time: ~45 minutes
---

# Figma MCP HTML Capture — Per-Page Split

## Problem

The Figma MCP `generate_figma_design` tool captures live web pages into Figma files. When attempting to capture a single HTML page containing 7 design frames (each 1440x900px, ~6300px total height), the capture stayed in "pending" status indefinitely through 10+ polling attempts.

## Root Cause

The Figma capture script has undocumented size/complexity limits. A single HTML page with multiple full-sized frames overwhelms the serializer. Additionally, the capture process takes 20-30+ seconds, significantly longer than the 5-10 second polling intervals typically used.

## Investigation Steps

1. **Single HTML with all 7 frames** — hash URL params only. Stayed pending through 6+ polls. Failed.
2. **Added capture script tag directly to `<head>`** — Still pending after multiple retries.
3. **New capture ID + retry** — Still pending.
4. **Split into individual per-page HTML files** — Each at exactly 1440x900px. **This worked.**

## Working Solution

### 1. Create Individual HTML Files

One self-contained HTML file per page/frame at exactly 1440x900px:

```html
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async></script>
  <link href="https://fonts.googleapis.com/css2?family=Saira+Semi+Condensed:wght@600;700&family=Montserrat:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    .frame { width: 1440px; height: 900px; overflow: hidden; }
  </style>
</head>
<body>
  <div class="frame"><!-- Page content --></div>
</body>
</html>
```

### 2. Serve Locally

```bash
npx http-server ./docs/figma-capture -p 8090 --cors
```

### 3. Capture First Page (Creates the Figma File)

Call `generate_figma_design` with:
- `outputMode: 'newFile'`
- `planKey: 'team::...'`
- `fileName: 'Design Name'`

Open the URL with hash params:
```
http://localhost:8090/page1.html#figmacapture={captureId}&figmaendpoint=...&figmadelay=3000
```

**Wait 30 seconds**, then poll with `captureId`. This returns a `fileKey`.

### 4. Capture Remaining Pages in Parallel

For pages 2-N, call `generate_figma_design` with:
- `outputMode: 'existingFile'`
- `fileKey` from step 3

Generate all capture IDs at once (parallel OK since file exists), open all URLs simultaneously, wait 30 seconds, then poll all.

## Key Constraints

| Constraint | Detail |
|-----------|--------|
| **One frame per file** | Never combine multiple frames in one HTML file |
| **Script tag in `<head>`** | `<script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async></script>` |
| **First page sequential** | `newFile` must complete before `existingFile` captures |
| **Subsequent pages parallel** | Capture IDs for pages 2+ can be generated and opened simultaneously |
| **Poll timing: 30s minimum** | 5-10s polling returns "pending" prematurely |
| **figmadelay=3000** | Gives time for Google Fonts and external CSS to load |
| **HTTP server required** | `file://` URLs do not work |
| **Capture IDs single-use** | One ID per page, never reuse |

## Common Failure Modes

| Failure | Cause | Fix |
|---------|-------|-----|
| Capture stays "pending" forever | Page too large/complex | Split into individual pages |
| Missing fonts in Figma | Font not loaded before capture | Use `<link>` tag + `figmadelay=3000` |
| Polling gives up too early | 5-10s intervals | Wait 30s+ before first poll |
| Styles missing | External CSS race condition | Inline critical CSS |

## Prevention Best Practices

1. **Always use per-page HTML files** — never combine multiple frames
2. **Always embed the capture script tag** in HTML `<head>`
3. **Use Google Fonts via `<link>` tag**, not `@import` in CSS
4. **Wait 30 seconds** before first poll, not 5-10s
5. **Use `figmadelay=3000`** for pages with external resources
6. **Keep pages at standard sizes** (1440x900, 1920x1080)
7. **Capture first page sequentially**, then remaining pages in parallel

## Related Documents

- [Mission Control UX Redesign Plan](../../plans/2026-03-16-002-feat-mission-control-ux-redesign-plan.md)
- [Mission Control Brainstorm](../../brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md)
- [v0 Mission Control Prompt](../../v0-mission-control-prompt.md)
- [HTML capture files](../../figma-capture/) — 7 per-page HTML files
- CLAUDE.md — Design System section (colors, fonts, component patterns)
- CLAUDE.md — Figma section (body size limits, Server Action for large uploads)
