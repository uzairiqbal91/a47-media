# Wan 2.7 Video API Reference

**Last updated:** 2026-04-04
**Source:** Alibaba Cloud Model Studio / DashScope API docs

## General Info

- **Provider:** DashScope (Alibaba Cloud)
- **Region:** Singapore (`dashscope-intl.aliyuncs.com`)
- **Auth:** `Authorization: Bearer $DASHSCOPE_API_KEY`
- **Flow:** Async — POST creates task → poll GET for result
- **SDK:** wan2.7 models are **HTTP only** (no Python/Java SDK support yet)
- **Video URL expiry:** 24 hours after task completion

## Endpoints

| Action | Method | URL |
|--------|--------|-----|
| Create task | POST | `https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis` |
| Poll result | GET | `https://dashscope-intl.aliyuncs.com/api/v1/tasks/{task_id}` |

### Required Headers

```
Content-Type: application/json
Authorization: Bearer $DASHSCOPE_API_KEY
X-DashScope-Async: enable
```

## Pricing (all wan2.7 video models)

| Resolution | Cost per second |
|-----------|----------------|
| 720P | $0.10 |
| 1080P | $0.15 |

Billing: `Cost = price_per_second × duration`. Only successful generations are charged.

---

## wan2.7-t2v (Text-to-Video)

**Description:** Creates video sequences from text descriptions with smooth motion generation and cinematic aesthetics control.

### Key Differences from wan2.6-t2v

| Feature | wan2.6-t2v | wan2.7-t2v |
|---------|-----------|-----------|
| Resolution control | `size: "1280*720"` | `resolution: "720P"` + `ratio: "16:9"` |
| Multi-shot | `shot_type: "multi"` param | Describe shots in prompt text (param **removed**) |
| Prompt limit | 1,500 chars | **5,000 chars** |
| SDK support | Python/Java SDK | HTTP only |

### Request Body

```json
{
  "model": "wan2.7-t2v",
  "input": {
    "prompt": "string (required, max 5000 chars)",
    "negative_prompt": "string (optional, max 500 chars)",
    "audio_url": "string (optional, WAV/MP3, 2-30s, max 15MB)"
  },
  "parameters": {
    "resolution": "720P | 1080P (default: 1080P)",
    "ratio": "16:9 (default) | 9:16 | 1:1 | 4:3 | 3:4",
    "duration": "integer 2-15 (default: 5)",
    "prompt_extend": "boolean (default: true)",
    "watermark": "boolean (default: false)",
    "seed": "integer 0-2147483647 (optional)"
  }
}
```

### Resolution × Ratio Output Table

| Resolution | Ratio | Output (width×height) |
|-----------|-------|----------------------|
| 720P | 16:9 | 1280×720 |
| 720P | 9:16 | 720×1280 |
| 720P | 1:1 | 960×960 |
| 720P | 4:3 | 1104×832 |
| 720P | 3:4 | 832×1104 |
| 1080P | 16:9 | 1920×1080 |
| 1080P | 9:16 | 1080×1920 |
| 1080P | 1:1 | 1440×1440 |
| 1080P | 4:3 | 1648×1248 |
| 1080P | 3:4 | 1248×1648 |

### Multi-shot (in wan2.7)

`shot_type` param is **removed**. Control via prompt text instead:
- Single shot: Include "Generate a single-shot video" in prompt
- Multi-shot: Describe shots with timestamps, e.g.:
  ```
  Shot 1 [0–3 seconds] wide shot: Rainy New York street at night...
  Shot 2 [3–6 seconds] medium shot: The detective enters an old building...
  ```
- Default: Model interprets prompt content automatically

### Audio Handling

- `audio_url`: Public HTTP/HTTPS URL to WAV/MP3 file
- Duration: 2-30 seconds, max 15MB
- If audio > video duration: audio truncated to video length
- If audio < video duration: remaining video is silent

### Example curl

```bash
curl --location 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis' \
    -H 'X-DashScope-Async: enable' \
    -H "Authorization: Bearer $DASHSCOPE_API_KEY" \
    -H 'Content-Type: application/json' \
    -d '{
    "model": "wan2.7-t2v",
    "input": {
        "prompt": "A cinematic scene of a fox detective in an office..."
    },
    "parameters": {
        "resolution": "720P",
        "ratio": "16:9",
        "prompt_extend": true,
        "duration": 10
    }
}'
```

### Response (task creation)

```json
{
  "output": {
    "task_status": "PENDING",
    "task_id": "0385dc79-5ff8-4d82-bcb6-xxxxxx"
  },
  "request_id": "4909100c-7b5a-9f92-bfe5-xxxxxx"
}
```

### Response (poll — success)

```json
{
  "request_id": "caa62a12-...",
  "output": {
    "task_id": "eff1443c-...",
    "task_status": "SUCCEEDED",
    "submit_time": "2025-09-29 14:18:52.331",
    "scheduled_time": "2025-09-29 14:18:59.290",
    "end_time": "2025-09-29 14:23:39.407",
    "orig_prompt": "...",
    "video_url": "https://dashscope-result-sh.oss-accelerate.aliyuncs.com/xxx.mp4?Expires=xxx"
  },
  "usage": {
    "duration": 10,
    "input_video_duration": 0,
    "output_video_duration": 10,
    "video_count": 1,
    "ratio": "16:9",
    "SR": 720
  }
}
```

### Task Status Values

- `PENDING` → `RUNNING` → `SUCCEEDED` | `FAILED` | `CANCELED` | `UNKNOWN`
- Poll interval: ~15 seconds recommended
- Generation time: 1-5 minutes typical

---

## wan2.7-i2v (Image-to-Video)

**Description:** Generates video content from images while stably preserving details such as subject, style, and text elements. Ensures visual consistency and information fidelity throughout dynamic transitions.

### Key Differences from T2V

- **No `ratio` param** — aspect ratio is determined by the input image (`img_url`)
- **`img_url` required** — first-frame image (JPEG/PNG/BMP/WEBP, 240-8000px, max 10MB)
- Output resolution adapts to input image aspect ratio (width/height rounded to nearest multiples of 16)
- `shot_type` supported for wan2.6 models only (likely removed in wan2.7, same as T2V)

### Request Body

```json
{
  "model": "wan2.7-i2v",
  "input": {
    "prompt": "string (optional, max 1500 chars for wan2.6, TBD for wan2.7)",
    "negative_prompt": "string (optional, max 500 chars)",
    "img_url": "string (required — public URL or base64 data:image/...;base64,...)",
    "audio_url": "string (optional, WAV/MP3, 3-30s, max 15MB)"
  },
  "parameters": {
    "resolution": "720P | 1080P (default: 1080P)",
    "duration": "integer 2-15 (default: 5)",
    "prompt_extend": "boolean (default: true)",
    "audio": "boolean (default: true) — wan2.6-i2v-flash only, controls sound generation",
    "watermark": "boolean (default: false)",
    "seed": "integer 0-2147483647 (optional)"
  }
}
```

### Image Input Formats

1. **Public URL**: `https://example.com/image.png` (HTTP/HTTPS)
2. **Base64**: `data:image/png;base64,GDU7MtCZzEbTbm...`
3. **Local file** (SDK only): `file:///path/to/image.png`

### Image Constraints

| Property | Requirement |
|----------|------------|
| Formats | JPEG, JPG, PNG (no alpha), BMP, WEBP |
| Resolution | 240-8000px (both width and height) |
| File size | Max 10 MB |

### Aspect Ratio Behavior

The output video aspect ratio matches the input image, NOT a `ratio` parameter:
- Model calculates nearest valid resolution based on `resolution` tier target pixels
- Width and height rounded to multiples of 16
- Example: Input 750×1000 (3:4) + `resolution: "720P"` → Output 816×1104 (~3:4, ~900K pixels)

### Audio Params

- `audio_url`: External audio file (WAV/MP3, 3-30s, max 15MB)
- `audio`: Boolean toggle (wan2.6-i2v-flash). If `false`, output is silent even if `audio_url` provided. Billing uses silent rate.
- Priority: `audio` > `audio_url`

### Example curl

```bash
curl --location 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis' \
    -H 'X-DashScope-Async: enable' \
    -H "Authorization: Bearer $DASHSCOPE_API_KEY" \
    -H 'Content-Type: application/json' \
    -d '{
    "model": "wan2.7-i2v",
    "input": {
        "prompt": "A graffiti character comes to life from a wall, rapping energetically...",
        "img_url": "https://example.com/first-frame.png"
    },
    "parameters": {
        "resolution": "720P",
        "prompt_extend": true,
        "duration": 10
    }
}'
```

### Response (poll — success)

```json
{
  "request_id": "2ca1c497-...",
  "output": {
    "task_id": "af6efbc0-...",
    "task_status": "SUCCEEDED",
    "submit_time": "2025-09-25 11:07:28.590",
    "scheduled_time": "2025-09-25 11:07:35.349",
    "end_time": "2025-09-25 11:17:11.650",
    "orig_prompt": "...",
    "video_url": "https://dashscope-result-sh.oss-cn-shanghai.aliyuncs.com/xxx.mp4?Expires=xxx"
  },
  "usage": {
    "duration": 10,
    "input_video_duration": 0,
    "output_video_duration": 10,
    "video_count": 1,
    "SR": 720
  }
}

---

## wan2.7-r2v (Reference-to-Video)

**Description:** Generates videos featuring single or multiple interacting characters, preserving appearance and voice from reference assets. Supports up to 5 mixed image/video inputs and audio timbre cloning.

### Key Differences from wan2.6-r2v

| Feature | wan2.6-r2v | wan2.7-r2v |
|---------|-----------|-----------|
| Reference input | `reference_urls` (flat array) | `media` (typed array with `type` + `url`) |
| Character naming | `character1, character2` | `Image1, Image2` (images) / `Video1, Video2` (videos) |
| Resolution control | `size: "1280*720"` | `resolution: "720P"` + `ratio: "16:9"` |
| Prompt limit | 1,500 chars | **5,000 chars** |
| First frame support | No | Yes (`type: "first_frame"`) |
| Voice reference | From video audio only | Separate `reference_voice` field + video audio |
| `shot_type` | Supported | **Removed** |
| `audio` toggle | Yes (wan2.6-r2v-flash) | **Removed** |
| Image size limit | 10 MB | **20 MB** |

### Request Body

```json
{
  "model": "wan2.7-r2v",
  "input": {
    "prompt": "string (required, max 5000 chars). Use Image1/Video1 to reference characters.",
    "negative_prompt": "string (optional, max 500 chars)",
    "media": [
      {
        "type": "reference_video | reference_image | first_frame",
        "url": "string (required)",
        "reference_voice": "string (optional — audio URL for voice cloning)"
      }
    ]
  },
  "parameters": {
    "resolution": "720P | 1080P (default: 1080P)",
    "ratio": "16:9 (default) | 9:16 | 1:1 | 4:3 | 3:4",
    "duration": "integer 2-10 (default: 5) — NOTE: max 10s, not 15s like T2V",
    "prompt_extend": "boolean (default: true)",
    "watermark": "boolean (default: false)",
    "seed": "integer 0-2147483647 (optional)"
  }
}
```

### Media Array

The `media` array defines reference assets. **Order matters** — it defines character numbering:
- 1st `reference_video` → `Video1`, 2nd → `Video2`, etc.
- 1st `reference_image` → `Image1`, 2nd → `Image2`, etc.

| type | Purpose | Limits |
|------|---------|--------|
| `reference_image` | Character/object/scene reference | JPEG/PNG/BMP/WEBP, 240-8000px, max 20MB |
| `reference_video` | Character/object + voice timbre | MP4/MOV, 1-30s, 240-4096px, max 100MB |
| `first_frame` | Opening frame for video generation | Same as image limits. Max 1. |

**Constraints:**
- First frame: max 1
- Images + videos combined: at least 1, max 5
- Each asset must contain **only one main character**

### Voice Reference

- `reference_voice` field on media objects: WAV/MP3, 1-10s, max 15MB
- **Default:** If `reference_video` has audio and no `reference_voice`, video audio is used
- **Priority:** `reference_voice` overrides `reference_video` audio

### Prompt Character References

```
"Video2 holds Image3 and plays a song, while Video1 smiles at Video2"
```
- `Video1` = 1st reference_video in media array
- `Video2` = 2nd reference_video
- `Image3` = 3rd reference_image

### Ratio Behavior

- If **no first_frame** is passed: `ratio` param controls aspect ratio
- If **first_frame** is passed: `ratio` is **ignored**, video matches first frame aspect ratio

### Billing (IMPORTANT)

R2V bills for **both input and output video duration**:
```
cost = price_per_second × (input_video_duration + output_video_duration)
```
Example: 5s reference video + 10s output at 720P = 15s × $0.10 = $1.50

### Duration

- **Max 10 seconds** (shorter than T2V/I2V's 15s max)
- Integer from 2 to 10, default 5

### Example curl

```bash
curl --location 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis' \
    -H 'X-DashScope-Async: enable' \
    -H "Authorization: Bearer $DASHSCOPE_API_KEY" \
    -H 'Content-Type: application/json' \
    -d '{
    "model": "wan2.7-r2v",
    "input": {
        "prompt": "Video2 holds Image3 and plays a soothing song in a coffee shop, while Video1 smiles at Video2",
        "media": [
            {
                "type": "reference_video",
                "url": "https://example.com/person1.mp4"
            },
            {
                "type": "reference_video",
                "url": "https://example.com/person2.mp4"
            },
            {
                "type": "reference_image",
                "url": "https://example.com/guitar.png"
            }
        ]
    },
    "parameters": {
        "resolution": "720P",
        "duration": 10,
        "prompt_extend": false,
        "watermark": false
    }
}'
```

### Response (poll — success)

```json
{
  "request_id": "52cade0d-...",
  "output": {
    "task_id": "18814247-...",
    "task_status": "SUCCEEDED",
    "submit_time": "2026-04-02 22:53:19.537",
    "scheduled_time": "2026-04-02 22:53:30.427",
    "end_time": "2026-04-02 23:00:39.287",
    "orig_prompt": "...",
    "video_url": "https://dashscope-a717.oss-accelerate.aliyuncs.com/xxx.mp4?xxxx"
  },
  "usage": {
    "duration": 15,
    "input_video_duration": 5,
    "output_video_duration": 10,
    "video_count": 1,
    "SR": 720,
    "ratio": "16:9"
  }
}
```

---

## wan2.7-videoedit (Video Editing)

**Description:** Edit videos via prompts, supports local/global editing, video reshaping, and video transfer.

**Status:** API docs NOT YET PUBLISHED (as of 2026-04-04). Model appeared in catalog on 2026-04-03 but no API reference exists yet.

**WARNING:** Do NOT confuse with `wanx2.1-imageedit` — that is an IMAGE editing model (Beijing region only, different endpoint, different capabilities). The video editing model `wan2.7-videoedit` is a separate product.

### Known Info (from model catalog only)
- Input: Text + Image + Video + Audio
- Output: Text + Image + Video + Audio
- Pricing: $0.10/s (720P), $0.15/s (1080P)
- Capabilities: local/global editing, video reshaping, style transfer
- Likely endpoint: Same as other wan2.7 models (`/api/v1/services/aigc/video-generation/video-synthesis`)
- Likely params: `video_url` (source video) + `prompt` (edit instructions)

### Recommendation
- **Skip for V1** — wait for official API docs before implementing
- Monitor: https://www.alibabacloud.com/help/en/model-studio/ for updates
- Test with a simple curl once docs appear

---

## Migration Notes (wan2.6 → wan2.7)

From the official FAQ:

1. **Resolution control changed:** wan2.7 uses `resolution` (tier) + `ratio` (aspect ratio) instead of `size` (pixel dimensions)
2. **`shot_type` removed:** Describe shot structure in the prompt text instead
3. **Prompt limit increased:** 1,500 → 5,000 characters
4. **HTTP only:** SDK does not support wan2.7 yet — use HTTP API directly

## Comparison with Seedance 1.5

| Feature | Seedance 1.5 | Wan 2.7 |
|---------|-------------|---------|
| Provider | BytePlus ModelArk | DashScope (Alibaba) |
| Pricing (720P 5s) | $0.13 (no audio) / $0.26 (audio) | $0.50 |
| Pricing (1080P 5s) | $0.29 (no audio) / $0.58 (audio) | $0.75 |
| Max duration | 12s | 15s |
| Prompt limit | 1,500 chars | 5,000 chars |
| Modes | T2V + swap-frame | T2V, I2V, R2V, VideoEdit |
| Multi-shot | N/A | Via prompt (up to 15s) |
| Native audio gen | Yes | Yes |
| Webhook support | Yes | No (polling only) |
| Queue management | Global queue + multi-account | DashScope handles queuing |
| Resolution format | `ratio` + `resolution` | `resolution` + `ratio` |
