# Presenter Avatars, Voices & Backgrounds

**Date**: 2026-02-25
**Status**: Brainstorm
**Author**: Ken + Claude

---

## What We're Building

Let users customize their video presenter by choosing from:
1. **Avatar** — pre-made AI presenter characters (2-4 to start)
2. **Voice** — gender-matched TTS voice list with a default suggestion per avatar
3. **Background** — pre-composited scene images (3-5 to start, e.g., cafe, studio, newsroom)

Currently, the AI auto-selects Ali or Aisha based on story beat. This feature gives the user control over the look, voice, and setting of their video presenter — all selected in Step 3 of the wizard.

---

## Why This Approach

### Problem
- Only 2 hardcoded presenters (Ali, Aisha) with fixed voices and a fixed "quiet indoor room" background
- Users have no control over presenter appearance or setting
- Adding new presenters requires VPS code changes and redeployment

### Solution
- **Supabase `presenters` table** — add/edit presenters without deploying
- **Pre-composited images** per presenter+background combo in Supabase storage — highest visual quality, no runtime image processing
- **Gender-matched voice lists** — prevent mismatches (male avatar + female voice)
- **Step 3 inline UI** — after picking video type, user picks avatar → background → voice. Compact, no extra wizard step.

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| UI placement | Step 3 (inline, after video type) | Compact flow, no extra step |
| Data storage | Supabase `presenters` table | No deploy to add/edit presenters |
| Background approach | Pre-composited images | Highest quality, simplest pipeline |
| Background scope | Same for entire video | Consistent look, matches current behavior |
| Voice selection | Gender-matched curated list | Prevents mismatches, guided UX |
| Scale | 2-4 presenters, 3-5 backgrounds | Small curated set to start |

---

## Data Model

### `presenters` table (new)
| Column | Type | Description |
|--------|------|-------------|
| id | uuid | PK |
| slug | text | Unique key (e.g., `ali`, `aisha`, `omar`) |
| name | text | Display name |
| gender | text | `male` / `female` — used for voice filtering |
| default_voice | text | Suggested TTS voice (e.g., `Neil`) |
| video_prompt_base | text | Base I2V prompt (appearance + expression + framing) |
| negative_prompt | text | I2V negative prompt for quality control |
| thumbnail_url | text | Small preview image for wizard card |
| is_active | boolean | Soft-disable without deleting |
| sort_order | integer | Display order in wizard |
| created_at | timestamptz | |

### `presenter_backgrounds` table (new)
| Column | Type | Description |
|--------|------|-------------|
| id | uuid | PK |
| slug | text | Unique key (e.g., `studio`, `cafe`, `newsroom`) |
| name | text | Display name |
| description | text | Short description for wizard |
| thumbnail_url | text | Small preview for wizard card |
| prompt_fragment | text | Environment text appended to video prompt (e.g., `professional broadcast studio, soft key lights, dark backdrop`) |
| is_active | boolean | Soft-disable |
| sort_order | integer | Display order |

### `presenter_composites` table (new)
| Column | Type | Description |
|--------|------|-------------|
| id | uuid | PK |
| presenter_id | uuid | FK → presenters |
| background_id | uuid | FK → presenter_backgrounds |
| composite_url | text | Supabase storage URL for the pre-made composite image |
| is_active | boolean | |

Each presenter+background combo has one pre-composited portrait image uploaded to Supabase storage. The I2V model receives this image + the combined video prompt.

### `tts_voices` table (new)
| Column | Type | Description |
|--------|------|-------------|
| id | uuid | PK |
| name | text | Voice name (e.g., `Neil`, `Chelsie`, `Ethan`) |
| gender | text | `male` / `female` |
| description | text | Brief character (e.g., `Warm, conversational`) |
| sample_url | text | Optional audio preview URL |
| is_active | boolean | |

---

## User Flow

1. User picks **Video** format in Step 3
2. User picks video type (presenter / voiceover / kinetic)
3. **If presenter or voiceover mode** → show customization panel:
   - **Avatar cards** — grid of presenter thumbnails (2-4). Click to select.
   - **Background cards** — grid of background thumbnails (3-5). Click to select. Shows the selected presenter composited in each background.
   - **Voice selector** — dropdown or pill list of gender-matched voices. Default pre-selected.
4. Selections saved to `runs` table (`presenter_id`, `background_id`, `voice_id`)
5. Storyboard + content routes pass these to VPS worker
6. Worker uses composite image + voice for I2V + TTS

**For voiceover mode**: Only voice selector shown (no avatar/background — voiceover has no on-camera presenter).

**For kinetic mode**: No customization panel (no presenter, no voice).

---

## Pipeline Changes

### Frontend (Vercel)
- **Step3SelectFormat.tsx** — Add presenter/background/voice selectors after video type
- **ContentWizard.tsx** — Pass `presenterId`, `backgroundId`, `voiceId` through state
- **Storyboard route** — Include presenter config in prompt (name, voice)
- **Content route** — Pass presenter/background/voice to VPS worker payload

### VPS Worker
- **server.ts** — Receive presenter config from job payload, fetch composite from Supabase
- **script-expander.ts** — Use presenter's `video_prompt_base` + background `prompt_fragment` instead of hardcoded templates
- **scene-processor.ts** — Use composite image URL for I2V, selected voice for TTS
- **presenters.ts** — Refactor to fetch from Supabase (with cache) instead of hardcoded config

### Database
- Create 4 new tables: `presenters`, `presenter_backgrounds`, `presenter_composites`, `tts_voices`
- Add columns to `runs`: `presenter_id`, `background_id`, `voice_id`
- Seed with existing Ali/Aisha data + new backgrounds

---

## Open Questions

*None — all key decisions resolved through brainstorming.*

---

## Seed Data (Ready to Test)

Ali and Aisha are pre-seeded as working presenters from day one:

### Presenters
| Slug | Name | Gender | Default Voice | Portrait Source |
|------|------|--------|---------------|----------------|
| `ali` | Ali | male | Neil | Existing `A47/Ali/portrait.png` |
| `aisha` | Aisha | female | Chelsie | Existing `A47/Aisha/portrait.png` |

### Backgrounds (initial set)
| Slug | Name | Prompt Fragment |
|------|------|----------------|
| `studio` | News Studio | `professional broadcast studio, soft key lights, dark backdrop, on-air atmosphere` |
| `cafe` | Casual Cafe | `modern cafe interior, warm ambient lighting, blurred background with plants and wooden tables` |
| `office` | Modern Office | `sleek modern office, floor-to-ceiling windows, city skyline in background, natural light` |
| `outdoor` | Outdoor Urban | `outdoor urban setting, modern city street, soft golden hour light, shallow depth of field` |

### Pre-composited Images Needed
- Ali x 4 backgrounds = 4 composite images
- Aisha x 4 backgrounds = 4 composite images
- **Total: 8 images** to create and upload to Supabase storage

These 8 composites are created manually (Photoshop/Figma) using the existing Ali and Aisha portraits placed on each background, then uploaded to `video_gen_A47/presenters/{slug}/{background_slug}.png`.

### TTS Voices (initial set)
| Name | Gender | Notes |
|------|--------|-------|
| Neil | male | Ali's default — warm, authoritative |
| Chelsie | female | Aisha's default — composed, articulate |
| Ethan | male | Alternate male — energetic, younger |
| Cherry | female | Alternate female — bright, conversational |

*(Exact available voices depend on DashScope Qwen3-TTS-Instruct-Flash — need to verify full voice list)*

---

## Out of Scope (Future)
- User-uploadable custom presenter images
- Per-scene background switching
- Voice cloning (separate feature, needs qwen3-tts-vc enrollment)
- AI auto-selecting presenter based on story beat (removed in favor of user choice)
