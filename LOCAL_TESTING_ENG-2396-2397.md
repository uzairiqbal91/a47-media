# Local / staging testing for ENG-2396 + ENG-2397

Honest guide for what this PR actually ships. Point localhost at the staging DB (Vercel cron only runs on production).

## What works

| Feature | Behaviour |
|---------|-----------|
| **Story video** (`output_type: 'story'`) | Third automation type in UI + MCP. No product URL. Create/activate/Run now require `confirm_spend`. Cron/Run now call `executeStoryAutomation` (Seedance + that brand's photos as references + series theme + brand voice when saved). Variety is on by default. After start, the same Instagram caption path as ads/Reels runs so a finished story appears in `list_ready_posts` / `post_it` / Autopilot. |
| **Variety** | Flag on posts/ads; always on for story. Agent/story runner receive recent concepts (hooks, prompts, titles, captions) and a note to avoid them. |
| **Post / ad** | Unchanged when you leave story/variety alone. Ads still need a product page (or brand website). |

Story video is fully generic: characters, style, theme and rules come from each brand's saved data and the automation instruction. Nothing is hardcoded for one channel.

## What you need

- Staging DB credentials in `.env.local` (same as `npm run dev:staging`)
- `CRON_SECRET` in `.env.local` (for the cron driver)
- A brand workspace with **usable brand photos** (Story video refuses without them)
- Usage credit for video starts

No DB migration required. Flags and type live in existing `automations` columns / `selection_criteria` JSON.

## MCP: create a Story video (price-first)

Exact tool: `create_automation` on `a47-staging` (or local MCP).

```json
{
  "workspace_id": "<uuid>",
  "name": "Daily story series",
  "instruction": "Daily character adventures from this brand's world. Soft share line at the end. No shop pitch.",
  "output_type": "story",
  "duration_sec": 15,
  "schedule_type": "daily",
  "schedule_time": "09:00",
  "status": "paused"
}
```

First reply is price-first (nothing saved):

```json
{ "needs_confirm": true, "line": "This story video uses $X.XX each run. Say yes to continue.", "usage_cents": <n> }
```

Confirm and save:

```json
{
  "workspace_id": "<uuid>",
  "name": "Daily story series",
  "instruction": "Daily character adventures from this brand's world. Soft share line at the end. No shop pitch.",
  "output_type": "story",
  "duration_sec": 15,
  "schedule_type": "daily",
  "schedule_time": "09:00",
  "status": "active",
  "confirm_spend": true
}
```

Notes:

- Do **not** pass `product_url` or `story_mode` (removed).
- `variety` defaults on for story; you can pass `variety: true` explicitly.
- Optional: `template`, `style`, `duration_sec` (same video length bounds as ads).

## MCP: variety on a post (optional)

```json
{
  "workspace_id": "<uuid>",
  "name": "Variety post",
  "instruction": "Write a short daily note in our house voice",
  "output_type": "post",
  "variety": true,
  "schedule_type": "daily",
  "schedule_time": "09:00",
  "status": "active"
}
```

## UI

1. Open `/w/<workspaceId>/automations`
2. New automation → **Story video**
3. Fill **Series theme**, confirm the shown price, save
4. Brand must already have photos on the Brand screen

## Drive the cron (staging or localhost)

Vercel does **not** tick preview/staging crons. Use the preview cron driver. It reads `CRON_SECRET` from `.env.local` and sends `Authorization: Bearer …`. Do not print that value.

**One automation tick on staging:**

```bash
npx tsx scripts/drive-preview-crons.ts https://stg.a47media.com --only /api/cron/automation
```

**Against a local next server (already running on :3000):**

```bash
npx tsx scripts/drive-preview-crons.ts http://localhost:3000 --only /api/cron/automation
```

**Watch every 60s:**

```bash
npx tsx scripts/drive-preview-crons.ts https://stg.a47media.com --only /api/cron/automation --watch
```

The script refuses production hosts (`a47media.com`). A 401 is a failure (missing/wrong `CRON_SECRET`).

Optional: Run now from the automation card (still asks for spend confirm on story/ad).

## How to verify

1. Story create without `confirm_spend` → `needs_confirm`, no row inserted
2. Story create with `confirm_spend: true` → row with `output_type: 'story'`, `ad_product_url` null, `selection_criteria.variety: true`
3. After a successful run: `last_result_id` set, video in the brand library, Instagram caption saved on the video's post draft (brand voice; no Shop now / product CTA / brackets), notification “Story video started”
4. When the video finishes rendering (`status: completed`), it appears in `list_ready_posts` like an ad/Reel and can be posted with `post_it` / Autopilot
5. Second run’s prompt / agent instruction includes prior hooks/titles under “Recent concepts to avoid”
6. Post and product-ad automations with no new flags still create and run as before

## If a story run fails

Check `automations.last_run_note`:

- no series theme instruction
- brand has no usable photos
- out of usage / unpriced / video slot wait (same as ads)
- `Post caption: …` when the caption path refused or cut a sentence (same note as ads)
