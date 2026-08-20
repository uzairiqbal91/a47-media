# A47 Stitch Worker (U7)

Combines an **approved** multi-scene agent video into one **9:16 MP4** with the voiceover mixed in, and
reports it back into the workspace feed. This is the server-side equivalent of the local-ffmpeg handover
originally shared with `src/lib/story-studio/build-handover.ts` — the recipe is matched exactly. Story Studio is retired and unsupported; this worker remains supported for the separate agent-native multi-scene video pipeline. Do not infer Story Studio support from the legacy recipe dependency.

Vercel has no ffmpeg, so this runs as a tiny standalone service (Node + ffmpeg) on a managed platform
(Railway). It is **separate from** the legacy VPS presenter worker (`../worker/`) and does not touch it.

## What it does

1. `POST /stitch` with the ordered clip + narration URLs (see contract).
2. Downloads each scene clip + its narration WAV.
3. Combines: per-scene normalize to 720×1280/30fps, **hard cuts** between scenes (no cross-dissolve),
   narration mixed over the clip's ambience (ducked to 0.25) with a 0.7s lead-in on scene 1, 0.3s fades,
   and a 2s held-frame tail; a scene's last frame is held if its narration runs longer than its clip so
   the voiceover is never cut. Un-narrated scenes keep their own audio. (No speed changes anywhere.)
4. Uploads the final MP4 to Supabase Storage (`ai_videos/agent-stitched/{contentOutputId}.mp4`).
5. `PATCH`es `content_outputs` → `video_status='completed'`, `video_url=<permanent URL>` (the feed polls
   this — no callback endpoint needed). On failure → `video_status='failed'`.

## API contract

```
POST /stitch
Authorization: Bearer <STITCH_WORKER_SECRET>
Content-Type: application/json

{
  "contentOutputId": "uuid",
  "aspectRatio": "9:16",            // optional, default 9:16
  "scenes": [                        // ordered
    { "clipUrl": "https://…/clip0.mp4", "narrationUrl": "https://…/narr0.wav" },
    { "clipUrl": "https://…/clip1.mp4", "narrationUrl": null }
  ]
}

→ 202 { "accepted": true, ... }   // processed async; poll content_outputs.video_status
→ 401 unauthorized  |  400 bad request
```

`GET /health` → `{ ok: true }`.

## Environment (set on Railway → Variables)

| var | value |
|---|---|
| `SUPABASE_URL` | `https://<project>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | the service-role key (server-only) |
| `STITCH_WORKER_SECRET` | a long random string; the Next app sends it as the Bearer token |
| `STITCH_OUTPUT_BUCKET` | `ai_videos` (default) |
| `PORT` | injected by Railway |

## Deploy to Railway

1. Push this repo (the `stitch-worker/` folder is the service root).
2. Railway → New Project → Deploy from GitHub repo → set **Root Directory** to `stitch-worker`.
   Railway detects the `Dockerfile` and builds it (ffmpeg is installed in the image).
3. Add the environment variables above.
4. Railway assigns a public URL, e.g. `https://a47-stitch-worker.up.railway.app`.
5. In the Next app (Vercel), set `VIDEO_STITCH_WORKER_URL` = that URL and `VIDEO_STITCH_WORKER_SECRET` =
   the same secret. The app POSTs `<url>/stitch` when all approved scenes have rendered.

## Local run

`npm install && npm start` (requires local `ffmpeg`) starts the service on `:8080`; POST a `/stitch` job
per the contract above with local env vars set.
