---
title: "Figma-to-Code Workflow: MCP Limitations and REST API Workaround for Marketing Pages"
category: integration-issues
date: 2026-03-24
severity: medium
component: marketing-pages
module: figma-to-code
tags:
  - figma-mcp
  - figma-rest-api
  - marketing-landing-pages
  - asset-export
  - svg-fragmentation
  - next-image
  - tailwind-css
  - pixel-perfect
related_issues: []
related_docs:
  - docs/solutions/integration-issues/figma-mcp-html-capture-per-page-split.md
  - docs/solutions/ui-bugs/figma-to-code-marketing-landing-page.md
  - docs/solutions/architecture-issues/nextjs-marketing-route-group-figma-first-build.md
---

# Figma-to-Code Workflow: Exporting Illustrations for Marketing Pages

## Problem

When building 6 marketing platform pages pixel-perfect from Figma designs, the Figma MCP tools could not reliably export composed illustrations as usable image files. Each illustration was returned as 30-40 individual SVG fragments with complex CSS mask properties (`mask-alpha`, `mask-intersect`, `mask-no-clip`) that do not render correctly in browsers or Tailwind CSS.

### Symptoms

- `get_design_context` on illustration containers returns dozens of small SVGs, not a single image
- MCP asset URLs (`https://www.figma.com/api/mcp/asset/UUID`) return individual SVG/PNG pieces
- `get_screenshot` returns inline images that cannot be saved to files programmatically
- Sub-page illustrations use instance node IDs (`I123:456;789:012;345:678`) that the MCP nodeId pattern doesn't fully support
- Attempting to reassemble SVG fragments produces broken renders

### Root Cause

Figma MCP is designed for **design context inspection** (dimensions, colors, typography, spacing), not for **bulk asset export**. Complex illustrations composed of multiple vector layers, masks, and effects are decomposed into their constituent parts by the MCP's code generation pipeline. There is no MCP endpoint to export a node as a single composed raster image.

## Solution

Use the **Figma REST API** with a personal access token. The `/v1/images/:file_key` endpoint renders any node as a fully composed PNG at the requested scale.

### The Complete Pipeline

```
1. Figma MCP get_screenshot    → Visual reference (understand the design)
2. Figma MCP get_metadata      → Node IDs for top-level frames
3. Figma REST API /files/nodes → Discover instance node IDs for sub-pages
4. Figma REST API /images      → Export composed PNGs at @2x
5. curl to download            → Save to public/marketing/platform/
6. Next.js <Image> components  → Render in pages with exact Figma spacing
```

### Step 1: Visual Inspection via MCP

Use MCP tools for understanding the design — NOT for asset extraction.

- `get_screenshot` — see what each section looks like
- `get_design_context` — extract exact spacing, fonts, colors, layout structure
- `get_metadata` — get the node tree structure

### Step 2: Discover Instance Node IDs via REST API

For sub-pages that are component instances, the illustration nodes have compound IDs. Query the file tree to find them:

```python
import urllib.request, urllib.parse, json

TOKEN = "figd_YOUR_TOKEN"
FILE_KEY = "YOUR_FILE_KEY"
PAGE_ID = "2400:12910"  # The sub-page instance node ID

url = f"https://api.figma.com/v1/files/{FILE_KEY}/nodes?ids={urllib.parse.quote(PAGE_ID)}&depth=8"
req = urllib.request.Request(url, headers={"X-Figma-Token": TOKEN})
data = json.loads(urllib.request.urlopen(req).read())

# Walk the tree to find illustration containers by name
def find_nodes(node, target_names):
    results = []
    name = node.get('name', '')
    nid = node.get('id', '')
    if name in target_names:
        results.append((nid, name))
    for child in node.get('children', []):
        results.extend(find_nodes(child, target_names))
    return results

tree = data['nodes'][PAGE_ID]['document']
illustrations = find_nodes(tree, ['Pulse Studio', 'picture', 'Frame 91'])
# Returns: [('I2400:12910;2265:744;2400:12028', 'Pulse Studio'), ...]
```

Instance node IDs follow the format `I<parent>;<component>;<instance>`. These must be URL-encoded when passed to the API.

### Step 3: Batch Export Composed PNGs

```python
# Map node IDs to output file paths
exports = {
    "I2400:12910;2265:744;2423:35661": "corecast/hero-picture.png",
    "I2400:12910;2265:744;2400:12028": "corecast/illust-feature-1.png",
    "I2400:12910;2265:744;2400:12321": "corecast/illust-feature-2.png",
}

# Batch in groups of 10
all_ids = list(exports.keys())
for i in range(0, len(all_ids), 10):
    chunk = all_ids[i:i+10]
    ids_param = ",".join(chunk)
    url = f"https://api.figma.com/v1/images/{FILE_KEY}?ids={urllib.parse.quote(ids_param)}&format=png&scale=2"
    req = urllib.request.Request(url, headers={"X-Figma-Token": TOKEN})
    data = json.loads(urllib.request.urlopen(req).read())

    for nid, img_url in data.get('images', {}).items():
        if img_url:
            outpath = f"public/marketing/platform/{exports[nid]}"
            subprocess.run(['curl', '-sL', '-o', outpath, img_url])
```

**Key parameters:**
- `format=png` for illustrations with transparency; `svg` for simple vector icons
- `scale=2` for retina displays
- Batch in groups of ~10 node IDs to avoid URL length limits
- S3 URLs are temporary (~14 days) — download immediately

### Step 4: Simple Assets via MCP URLs

For photos and individual icons, MCP asset URLs work fine:

```bash
curl -sL "https://www.figma.com/api/mcp/asset/UUID" -o public/marketing/platform/icon.svg
```

Do NOT use MCP URLs for multi-layer illustrations.

## Design System Reference

### Layout
- Max content width: `1571px` with `px-[100px]` side padding
- Feature rows: two `655.5px` columns with `60px` gap
- Hero: `721px` text + `621px` image with `116px` gap

### Typography
- Headings: `font-['Saira_Semi_Condensed',sans-serif]` — 64px bold, leading-[67px]
- Body: `font-['Montserrat',sans-serif]` — 16px medium, leading-[28px]
- Tracking on h1: `tracking-[-1.7664px]`

### Color Themes
| Route | Background | Accent | Grid Pattern |
|-------|-----------|--------|-------------|
| Content & Video | `#F4EDFF` | `#D5BAFF` / `#7C3AED` | 60px, navy lines |
| Social Branding | `#FFEEED` | `#FFB3B0` / `#FF3C51` | 24px, red lines |

### CTA Multi-line Headlines

Use `box-decoration-clone` to prevent background highlight overlap:

```tsx
<h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[1.4] text-black">
  <span
    className="box-decoration-clone bg-white px-[29px] py-[8px]"
    style={{ WebkitBoxDecorationBreak: 'clone' }}
  >
    See what Corecast would surface<br />for your industry.
  </span>
</h2>
```

Without `box-decoration-clone`, each line's background padding overlaps the adjacent line.

### Illustration Images

Use `object-contain` (NOT `object-cover`) for illustrations — they have intentional aspect ratios and transparent backgrounds. Reserve `object-cover` for photos.

```tsx
<div className="relative h-[400px] w-[655.5px] overflow-hidden rounded-[10px] bg-[#F4EDFF]">
  <Image src="/marketing/platform/corecast/illust-feature-1.png" alt="..." fill className="object-contain" />
</div>
```

## Method Selection Guide

| Asset Type | Method | Why |
|-----------|--------|-----|
| Complex illustrations | REST API `/images` as PNG @2x | Only way to get composed output |
| Simple icons/logos | MCP asset URLs or REST API as SVG | MCP works for single-layer assets |
| Photos | MCP asset URLs | Direct download works fine |
| Layout/spacing values | MCP `get_design_context` | Accurate metadata extraction |
| Visual reference | MCP `get_screenshot` | Quick visual inspection |
| Instance node discovery | REST API `/files/.../nodes` | MCP doesn't expose instance internals |

## Prevention Checklist

- [ ] Export all illustrations via Figma REST API in batches of 10
- [ ] Verify node IDs using REST API file tree traversal (not MCP metadata alone)
- [ ] Save exports to `public/marketing/platform/<sub-page>/`
- [ ] Apply correct color theme (purple for Content & Video, pink/red for Social Branding)
- [ ] Test multi-line CTAs with `box-decoration-clone`
- [ ] Use `object-contain` for illustrations, `object-cover` for photos
- [ ] Store Figma token in `.env.local` only — never commit
- [ ] Re-export if S3 URLs expire (they last ~14 days)
