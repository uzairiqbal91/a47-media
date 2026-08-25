# HeyGen API Integration — Full Capabilities & Comparison Plan

**Date:** 2026-04-06
**Status:** Brainstorm
**Author:** Ken

## What We're Building

A standalone comparison script to evaluate HeyGen's Photo Avatar (Engine IV) against OmniHuman I2V for presenter video quality (lip sync, realism, speed). If HeyGen wins, plan integration as a replacement for the OmniHuman side of the video pipeline.

## Why This Comparison

- **Pain point:** OmniHuman I2V quality (lip sync, realism, consistency) isn't meeting expectations
- **HeyGen value prop:** Managed avatar service with Avatar IV engine — industry-leading lip sync, micro-expressions, hand gestures
- **Decision needed:** Whether to replace OmniHuman entirely, keep as fallback, or let users choose

---

## HeyGen Full API Capabilities

### 1. Avatar Video Generation (Primary Interest)

**Endpoint:** `POST https://api.heygen.com/v2/video/generate`
**Auth:** `x-api-key` header
**Polling:** `GET https://api.heygen.com/v1/video_status.get?video_id=...`
**Webhook:** `callback_url` parameter for push notifications

**Avatar Types:**
| Type | Input | Key Param |
|------|-------|-----------|
| **Talking Photo** | Single photo | `talking_photo_id`, `use_avatar_iv_model: true` |
| **Digital Twin** | 2-5 min video + consent video | `avatar_id` |
| **Public Avatar** | Pre-built HeyGen avatars | `avatar_id` |

**For our use case:** Talking Photo with `use_avatar_iv_model: true` = best match for OmniHuman replacement (photo + audio in, video out).

**Voice Input Options:**
- `type: "audio"` + `audio_url` — pass our TTS audio directly (what we need)
- `type: "text"` + `voice_id` — HeyGen generates TTS (alternative)
- `type: "silence"` + `duration` — silent scenes

**Avatar IV Quality Features:**
- Full-body motion with timing-aware hand gestures
- Micro-expressions (natural blinks, subtle smiles)
- Industry-leading lip-sync accuracy across 175+ languages
- Styles: `normal`, `closeUp`, `circle`
- `talking_style`: `stable` or `expressive`
- `expression`: `default` or `happy`
- `super_resolution`: image quality enhancement
- `prompt`: motion instruction for Avatar IV

**Video Options:**
- Dimensions: 128-4096px (default 1920x1080)
- Up to 50 scenes per video
- Background: color, image, or video
- Text overlays supported
- Output: 25fps, URLs valid 7 days

**Request Body Example:**
```json
{
  "video_inputs": [{
    "character": {
      "type": "talking_photo",
      "talking_photo_id": "<id>",
      "talking_style": "expressive",
      "use_avatar_iv_model": true,
      "super_resolution": true
    },
    "voice": {
      "type": "audio",
      "audio_url": "https://storage.example.com/tts-output.wav"
    },
    "background": {
      "type": "color",
      "value": "#FFFFFF"
    }
  }],
  "dimension": { "width": 1080, "height": 1920 },
  "callback_url": "https://example.com/webhook"
}
```

**Status Response (completed):**
```json
{
  "code": 100,
  "data": {
    "video_id": "...",
    "status": "completed",
    "video_url": "https://...",
    "thumbnail_url": "https://...",
    "video_url_caption": "https://..."
  }
}
```

### 2. Video Translation (175+ Languages)

**Endpoint:** `POST https://api.heygen.com/v2/video_translate`
**Modes:**
- **Speed Mode:** $0.05/sec — fast, good quality
- **Precision Mode:** $0.10/sec — best quality lip-sync
- **Proofread:** $0.0083/sec — review SRT before final render (Enterprise)

**Features:**
- Lip-sync preservation across languages
- Natural-sounding voice generation
- Brand glossaries for terminology consistency
- Bulk translation support
- Caption/SRT export

**A47 use case:** Translate generated news videos into multiple languages automatically. Could be a premium feature for publishers targeting international audiences.

### 3. Video Agent (One-Shot Prompt → Video)

**Endpoint:** `POST https://api.heygen.com/v1/video_agent/generate`
**Cost:** $0.0333/sec (~$2/min)

One prompt → full video with avatar, no manual setup. Could simplify the entire pipeline for simple use cases.

### 4. Starfish TTS

**Cost:** $0.000333/sec (~$0.02/min) — extremely cheap
Could replace current TTS provider if quality is comparable.

---

## Photo Avatar vs Digital Twin vs OmniHuman

| Feature | **Photo Avatar (IV)** | **Digital Twin (IV)** | **OmniHuman I2V** |
|---------|----------------------|----------------------|-------------------|
| **Input** | 1 photo | 2-5 min video + consent | 1 photo + audio |
| **Setup time** | Minutes | Hours (training) | None (per-run) |
| **Lip sync** | Excellent (Avatar IV) | Best (trained on you) | Variable |
| **Body motion** | AI-generated gestures | Your actual mannerisms | Limited |
| **Consistency** | High (same avatar ID) | Highest | Low (regenerates) |
| **Cost** | $0.10/sec ($6/min) | $0.10/sec ($6/min) | $0.12/sec ($7.20/min) |
| **Infra** | Managed (HeyGen) | Managed (HeyGen) | Self-hosted VPS |
| **Latency** | ~30-120s typical | ~30-120s typical | ~60-300s |

## Cost Comparison (At Scale)

**Scenario: 100 videos/month, 60 seconds each**

| Provider | Monthly Cost |
|----------|-------------|
| HeyGen Engine III (Photo) | 100 × 60 × $0.0167 = **$100** |
| HeyGen Engine IV (Photo) | 100 × 60 × $0.10 = **$600** |
| OmniHuman (API) | 100 × 60 × $0.12 = **$720** |

HeyGen Engine IV is cheaper than OmniHuman ($6/min vs $7.20/min), faster (72s vs 251s), higher resolution (1080x1920 vs 960x960), and has no concurrency limit.

## Integration Architecture (If HeyGen Wins)

### How It Fits Into Current Pipeline

```
Current:  Script → TTS → OmniHuman I2V → FFmpeg → Remotion overlays → Upload
                         ↓ (replace)
Proposed: Script → TTS → HeyGen Photo Avatar (audio_url) → Download → FFmpeg → Remotion overlays → Upload
```

**Changes needed:**
1. New provider file: `src/lib/ai/heygen-video-provider.ts` (mirrors dashscope pattern)
2. Upload TTS audio to public URL (Supabase bucket) before sending to HeyGen
3. Poll `video_status.get` or use `callback_url` webhook
4. Download result video, continue existing FFmpeg + Remotion pipeline
5. Add `HEYGEN_API_KEY` env var

**What stays the same:**
- TTS generation (keep current provider)
- FFmpeg concat/normalize
- Remotion overlays (captions, lower thirds, data cards, logo bug)
- Supabase storage + CDN pipeline

### For AI Videos Dashboard (Alternative)

Could also add as a model option in `/dashboard/ai-videos`:
- Add to `ai-video-models.ts` as new model entries
- Reuse existing async job pattern (submit → poll → download → reupload)
- Credit billing: map HeyGen costs to internal credits

---

## Comparison Test Design

### Inputs (Same for Both)
1. **Photo:** Single presenter image (existing from pipeline)
2. **Audio:** Pre-generated TTS audio clip (30-60 seconds)

### Test Matrix
| Run | Provider | Engine | Style |
|-----|----------|--------|-------|
| 1-3 | HeyGen | III | expressive |
| 4-6 | HeyGen | IV | expressive |
| 7-9 | HeyGen | IV | stable |
| 10-12 | OmniHuman | - | default |

### Metrics
| Metric | Method |
|--------|--------|
| Generation time | Wall clock (submit → video URL) |
| Lip sync quality | Visual inspection (1-5 scale) |
| Visual realism | Visual inspection (1-5 scale) |
| Consistency | Compare 3 runs of same config |
| Cost per minute | From API pricing |
| File size / resolution | Compare output specs |

### Script Flow
1. Upload photo to HeyGen → get `talking_photo_id`
2. Upload TTS audio to Supabase public URL
3. For each test config: submit job → poll → download → log timing
4. Run OmniHuman with same inputs
5. Output all videos to `comparison-results/` with metadata JSON

## Key Decisions

1. **Photo Avatar (not Digital Twin)** — matches OmniHuman input pattern (single photo)
2. **Avatar IV engine** — best quality for fair comparison
3. **Audio input mode** — pass our TTS audio directly, don't use HeyGen TTS
4. **Standalone script** — no codebase changes for the test
5. **Test both Engine III and IV** — understand cost/quality tradeoff

## Resolved Questions

1. **Which avatar type?** → Photo Avatar with `use_avatar_iv_model: true`
2. **Engine III vs IV?** → Test both, Engine IV is primary comparison target
3. **Audio source?** → Use existing TTS output from the pipeline

## Open Questions

*(None remaining — ready for implementation)*

## Cost Estimate

For the test (12 runs × 30 seconds):
- HeyGen Engine III (3 runs): $1.50
- HeyGen Engine IV (6 runs): $18.00
- OmniHuman (3 runs): VPS cost (already running)
- **Total HeyGen test cost: ~$19.50**

## Next Steps

1. Build comparison script
2. Run tests, evaluate results
3. Based on results:
   - HeyGen clearly better → plan integration to replace OmniHuman
   - Comparable → evaluate cost/maintenance tradeoff
   - Worse → stay with OmniHuman

## References

- [HeyGen API Docs](https://docs.heygen.com)
- [HeyGen API Pricing](https://www.heygen.com/api-pricing)
- [HeyGen API Limits](https://docs.heygen.com/reference/limits)
- [HeyGen Avatar IV Announcement](https://www.heygen.com/blog/announcing-the-avatar-iv-api)
- [HeyGen Avatar IV Guide](https://help.heygen.com/en/articles/11269603-heygen-avatar-iv-complete-guide)
- [Using Audio as Voice](https://docs.heygen.com/docs/using-audio-source-as-voice)
- [Digital Twin FAQ](https://help.heygen.com/en/articles/9380615-digital-twin-video-avatar-faq)
- Current OmniHuman pipeline: VPS at `72.62.254.27:3100`
