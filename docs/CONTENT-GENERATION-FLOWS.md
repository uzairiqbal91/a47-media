# Content Generation Flows — Developer Reference

This document summarizes the full content wizard (article → lens → format → storyboard → content) and how each content output format is generated: which API routes are used, which prompts drive the AI, and where final output is stored. Use it to onboard developers and to trace flows when debugging or adding new formats.

---

## Full Wizard: Start to End

End-to-end flow from article selection through to final content (and optional refinement / TTS / n8n images).

```mermaid
flowchart TB
  subgraph Step1["Step 1: Select Article"]
    S1A[Browse A47 feed or Search the Web]
    S1A --> S1B[User selects article]
    S1B --> S1C[Optional: POST /api/search/keyword]
    S1C --> S1D[Optional: POST /api/search/process]
  end

  subgraph Step2["Step 2: Select House Lens"]
    S2A[User selects lens]
    S2A --> S2B[Lens in wizard state only]
  end

  subgraph Step3["Step 3: Select Format"]
    S3A[User selects output format]
    S3A --> S3B[Create run: Supabase insert into runs]
    S3B --> S3C[runId set in wizard]
  end

  subgraph Step4["Step 4: Generate Angles"]
    S4A[POST /api/runs/:id/angles]
    S4A --> S4B[GENERATE_ANGLES prompt]
    S4B --> S4C[artifacts table: artifact_type = angles]
    S4C --> S4D[User selects one angle]
  end

  subgraph Step5["Step 5: Review Storyboard (skipped for text/audio)"]
    S5A[POST /api/runs/:id/storyboard]
    S5A --> S5B[GENERATE_STORYBOARD prompt]
    S5B --> S5C[artifacts table: artifact_type = storyboard]
    S5C --> S5D[User approves → run.status = complete]
  end

  subgraph Step6["Step 6: Generate Content"]
    S6A[POST /api/runs/:id/content]
    S6A --> S6B[Format-specific prompt]
    S6B --> S6C[content_outputs table]
    S6C --> S6D{Audio?}
    S6D -->|Yes| S6E[POST /api/runs/:id/audio]
    S6D -->|No| S6F{Carousel/Graphic?}
    S6E --> S6G[content_outputs.audio_file + audio-files bucket]
    S6F -->|Yes| S6H[n8n webhook → n8n-callback]
    S6H --> S6I[content_outputs.generated_image_urls]
    S6F -->|No| S6J[Done]
  end

  Step1 --> Step2
  Step2 --> Step3
  Step3 --> Step4
  Step4 --> Step5
  Step5 --> Step6
```

### Step-by-step summary

| Step | Wizard step | User action | API / DB | Prompt / logic | Where output is saved |
|------|-------------|-------------|----------|----------------|------------------------|
| **1** | Select Article | Browse A47 feed or use “Search the Web” | Optional: `POST /api/search/keyword`, then `POST /api/search/process` (Grok search → scrape → deep research → summarise → insert into `news`) | Search/research prompts (see search-prompts) | Article in wizard state; new articles in `news` |
| **2** | Select House Lens | Pick a lens | None (client state) | — | Lens in wizard state; run already has `lens_version_id` from Step 3 |
| **3** | Select Format | Pick output format (e.g. Newsletter, Carousel 7, Short audio) | **Create run:** Supabase `runs.insert({ publisher_id, lens_version_id, format_spec_id, news_id, status: 'draft' })` | — | `runs` table; `runId` stored in wizard |
| **4** | Generate Angles | Click “Generate angles”, then select one angle | `POST /api/runs/[id]/angles` | `GENERATE_ANGLES` (wizard-prompts) | `artifacts` (artifact_type `angles`, content = angle menu JSON) |
| **5** | Review Storyboard | Generate storyboard (if not text/audio), edit if needed, then “Approve” | `POST /api/runs/[id]/storyboard`; Approve = Supabase `runs.update({ status: 'complete' })` | `GENERATE_STORYBOARD` (wizard-prompts) | `artifacts` (artifact_type `storyboard`); run status → `complete` |
| **6** | Generate Content | Click “Generate”, then optionally refine / TTS / wait for images | `POST /api/runs/[id]/content`; optional `POST /api/runs/[id]/audio`; optional n8n webhook → `POST /api/webhook/n8n-callback` | Format-specific (see tables below) | `content_outputs`; optional `infographics` / `audio-files` storage; `generated_image_urls` for carousel |

**Notes:**

- **Text/audio formats** skip the storyboard step: steps 4 → 6 (angles → content). Storyboard step is hidden and content generation uses the selected angle as the creative brief.
- **Run creation** happens in Step 3 (Select Format) via Supabase client insert; there is no dedicated “create run” API route.
- **Storyboard approval** is required for non-text, non-audio formats before content can be generated; the content route checks `run.status === 'complete'` on first-time generation (regeneration is allowed even if status is not complete).

---

## High-Level Flow (All Formats)

```mermaid
flowchart TB
  subgraph Wizard["Wizard Step 7: Generate Content"]
    A[User clicks Generate] --> B{Format type?}
  end

  B -->|Infographic| C[POST /api/runs/:id/content]
  B -->|Carousel 5/7/10, Quote Card, Single-page| C
  B -->|Text: Newsletter, Blog, LinkedIn, Tweet Thread| C
  B -->|Audio: Short audio < 3 min| C
  B -->|Other e.g. Video| C

  C --> D[Content saved to content_outputs]

  D --> E{Audio format?}
  E -->|Yes| F[POST /api/runs/:id/audio]
  F --> G[Audio WAVs in storage + audio_file in content_outputs]
  E -->|No| H[Done]

  D --> I{Carousel/Graphic with slides?}
  I -->|Yes| J[Trigger n8n webhook]
  J --> K[n8n calls POST /api/webhook/n8n-callback]
  K --> L[generated_image_urls on content_outputs]
  I -->|No| H
```

---

## Format → Route → Prompt → Output (Detail)

```mermaid
flowchart LR
  subgraph Infographic["Infographic"]
    I1[POST /api/runs/:id/content] --> I2[GENERATE_INFOGRAPHIC_PROMPT]
    I2 --> I3[callOpenRouterImageGen]
    I3 --> I4[content_outputs.infographic_image]
    I3 --> I5[(Storage: infographics bucket)]
    I4 --> I6[PNG/JPEG URL]
    I5 --> I6
  end

  subgraph Carousel["Carousel 5/7/10, Quote Card, Single-page"]
    C1[POST /api/runs/:id/content] --> C2[GENERATE_CAROUSEL_STRUCTURE_DYNAMIC]
    C2 --> C3[GENERATE_CAROUSEL_COPY]
    C3 --> C4[content_outputs.carousel_structure + carousel_copy]
    C4 --> C5[JSON]
    C1 -.-> C6[Later: n8n webhook]
    C6 --> C7[content_outputs.generated_image_urls]
    C7 --> C8[Image URLs]
  end

  subgraph Text["Text: Newsletter, Blog, LinkedIn, Tweet Thread"]
    T1[POST /api/runs/:id/content] --> T2[getTextFormatPrompt]
    T2 --> T3[Format-specific prompt]
    T3 --> T4[content_outputs.content]
    T4 --> T5[JSON]
  end

  subgraph Audio["Audio: Short audio (< 3 min)"]
    A1[POST /api/runs/:id/content] --> A2[getAudioFormatPrompt → GENERATE_SHORT_AUDIO]
    A2 --> A3[content_outputs.content = script JSON]
    A3 --> A4[POST /api/runs/:id/audio]
    A4 --> A5[DashScope TTS]
    A5 --> A6[content_outputs.audio_file]
    A5 --> A7[(Storage: audio-files bucket)]
    A6 --> A8[WAV segment URLs]
    A7 --> A8
  end

  subgraph Other["Other e.g. Video"]
    O1[POST /api/runs/:id/content] --> O2[GENERATE_CONTENT]
    O2 --> O3[content_outputs.content]
    O3 --> O4[JSON / structure]
  end
```

---

## Prompt and Route Reference Table

| Format / spec_name | Category | API route(s) | Prompt / logic | Where output is saved | Output format |
|-------------------|----------|--------------|----------------|------------------------|---------------|
| **Infographic** | graphic | `POST /api/runs/[id]/content` | `GENERATE_INFOGRAPHIC_PROMPT` (graphic_structure, title, summary) → `callOpenRouterImageGen` | `content_outputs.infographic_image` + **Storage:** `infographics` bucket `{runId}/v{N}.png\|jpg` | Image URL + metadata (PNG/JPEG) |
| **Carousel 5**, **Carousel 7**, **Carousel 10**, **Quote Card**, **Single-page carousel** | graphic | `POST /api/runs/[id]/content` then (async) n8n | Step 1: `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateContext)` → structure JSON<br>Step 2: `GENERATE_CAROUSEL_COPY` → copy JSON | `content_outputs.carousel_structure`, `content_outputs.carousel_copy`<br>Later: `content_outputs.generated_image_urls` via n8n callback | JSON (structure + copy); image URLs (from n8n) |
| **Newsletter** | text | `POST /api/runs/[id]/content` | `getTextFormatPrompt('Newsletter')` → `GENERATE_NEWSLETTER` | `content_outputs.content` | JSON (subject_line, preview_text, sections[], etc.) |
| **Blog Post Long** | text | `POST /api/runs/[id]/content` | `getTextFormatPrompt('Blog Post Long')` → `GENERATE_BLOG_POST_LONG` | `content_outputs.content` | JSON (sections, meta_description, tags) |
| **Blog Post Short** | text | `POST /api/runs/[id]/content` | `getTextFormatPrompt('Blog Post Short')` → `GENERATE_BLOG_POST_SHORT` | `content_outputs.content` | JSON |
| **LinkedIn Post** | text | `POST /api/runs/[id]/content` | `getTextFormatPrompt('LinkedIn Post')` → `GENERATE_LINKEDIN_POST` | `content_outputs.content` | JSON (hook, body, closing, full_text) |
| **Tweet Thread N** (e.g. Tweet Thread 5) | text | `POST /api/runs/[id]/content` | `getTextFormatPrompt(spec_name)` → `GENERATE_TWEET_THREAD(count)` | `content_outputs.content` | JSON (tweets[] with position, text, character_count) |
| **Short audio (< 3 min)** | audio | `POST /api/runs/[id]/content` then `POST /api/runs/[id]/audio` | Content: `getAudioFormatPrompt` → `GENERATE_SHORT_AUDIO`<br>Audio: DashScope TTS (Qwen3-TTS-Instruct-Flash) | Script: `content_outputs.content`<br>Audio: `content_outputs.audio_file` + **Storage:** `audio-files` bucket `{userId}/{runId}/v{N}/segment-{i}.wav` | Script: JSON (segments, pacing_cues). Audio: WAV URLs |
| **Other** (e.g. video, unknown spec) | other | `POST /api/runs/[id]/content` | `GENERATE_CONTENT` (generic) | `content_outputs.content` | JSON (format-dependent) |

---

## Refinement Flow (All Formats)

After initial generation, users can refine content via presets (Shorter, Longer, Casual, Formal, Add Data, More Story).

```mermaid
flowchart LR
  R1[User selects refinement preset] --> R2[POST /api/runs/:id/content/refine]
  R2 --> R3{Current content type?}
  R3 -->|Infographic| R4[Refined prompt → callOpenRouterImageGen]
  R4 --> R5[New version in content_outputs + infographics bucket]
  R3 -->|Text / Carousel / Audio / Other| R6[Refinement system prompt + getFormatConstraints]
  R6 --> R7[callOpenRouter]
  R7 --> R8[New version in content_outputs]
```

| Refinement path | Route | Prompt / logic | Output |
|-----------------|--------|----------------|--------|
| Infographic | `POST /api/runs/[id]/content/refine` | Original infographic prompt + instruction → `callOpenRouterImageGen` | New row in `content_outputs` with new `infographic_image`; new file in `infographics` bucket |
| Text, Carousel, Audio, Other | `POST /api/runs/[id]/content/refine` | Generic refinement system prompt + `getFormatConstraints(spec_name)` + current content + instruction | New row in `content_outputs` with updated `content` / carousel fields (same structure) |

---

## Supporting Routes (Not Primary Content Generation)

| Route | Purpose | When used |
|------|---------|-----------|
| `POST /api/runs/[id]/content` | **Main content generation** | Step 7 “Generate” for all formats |
| `POST /api/runs/[id]/content/refine` | Apply refinement preset to current content | Step 7 “Refine” (e.g. Shorter, Longer, Casual) |
| `POST /api/runs/[id]/audio` | TTS: script → WAV | After content generated for audio format; writes `content_outputs.audio_file` and uploads WAVs to `audio-files` |
| `POST /api/webhook/n8n-images` | Trigger n8n graphic workflow | Frontend after carousel/graphic content is saved (fire-and-forget) |
| `POST /api/webhook/n8n-callback` | n8n callback with image URLs | n8n when images are ready; updates `content_outputs.generated_image_urls` |
| `POST /api/runs/[id]/content/images` | Manually save image URLs to current output | Alternative way to set `content_outputs.generated_image_urls` |

---

## Prompt Source Files (for reference)

- **Infographic:** `@/lib/ai` → `GENERATE_INFOGRAPHIC_PROMPT` (infographic-prompts)
- **Carousel:** `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC`, `GENERATE_CAROUSEL_COPY` (carousel-prompts)
- **Text:** `getTextFormatPrompt` / `getTextFormatMaxTokens` → `TEXT_FORMAT_PROMPTS` + `GENERATE_TWEET_THREAD` (text-prompts)
- **Audio:** `getAudioFormatPrompt` / `getAudioFormatMaxTokens` → `AUDIO_FORMAT_PROMPTS` (e.g. `GENERATE_SHORT_AUDIO`) (audio-prompts)
- **Generic:** `GENERATE_CONTENT` (wizard-prompts)

---

## Quick Decision: “Which path does my format take?”

1. **Is `spec_name` exactly `"Infographic"`?** → Infographic path (image gen → infographics bucket).
2. **Is `spec_name` in Carousel 5/7/10, Quote Card, Single-page carousel?** → Carousel path (structure + copy → then n8n for images).
3. **Is `format.format === 'text'` and `getTextFormatPrompt(spec_name)` non-null?** → Text path (Newsletter, Blog, LinkedIn, Tweet Thread N).
4. **Is `format.format === 'audio'` and `getAudioFormatPrompt(spec_name)` non-null?** → Audio path (script in content, then `/audio` for WAVs).
5. **Otherwise** → Generic `GENERATE_CONTENT` path (e.g. video).

All of the above are triggered by the **same** route: `POST /api/runs/[id]/content`; the handler branches on `format_specs.spec_name` and `format_specs.format`.
