# Seedance 1.5 Pro — Prompt Guide Reference

> Source: [BytePlus ModelArk Docs](https://docs.byteplus.com/en/docs/ModelArk/2168087)

## Model Overview

Seedance 1.5 Pro is a foundational model for **native, joint audio-video generation**. Dual-branch Diffusion Transformer architecture with cross-modal fusion for exceptional audio-visual synchronization.

### Highlights
- **Audio-visual sync**: Environmental sounds, action effects, synthesized audio, instruments, BGM, vocals
- **Multi-person multi-language dialogue**: Millisecond-level lip-sync. Supports EN, CN (+ Cantonese, Sichuan, Shaanxi, Taiwanese), JP, KR, ES, ID
- **Cinematic quality**: Natural motion, rhythmic flow, nuanced character emotions

## API Parameters

Pass directly in request body (recommended over legacy `--param` suffix):

| Parameter | Type | Options | Default | Notes |
|-----------|------|---------|---------|-------|
| `resolution` | string | `"720p"`, `"480p"` | `"720p"` | 480p for fast iteration |
| `ratio` | string | `"21:9"`, `"16:9"`, `"4:3"`, `"1:1"`, `"3:4"`, `"9:16"` | `"16:9"` | |
| `duration` | integer | 4–12 | 5 | Seconds. Either `duration` or `frames` required |
| `frames` | integer | | | Alternative to duration |
| `seed` | integer | | random | For reproducibility |
| `camera_fixed` | boolean | | `false` | Locks camera position |
| `watermark` | boolean | | `true` | |

## Image Input Requirements (First Frame / Last Frame / Reference)

| Constraint | Limit | Notes |
|-----------|-------|-------|
| **Min dimensions** | 300 x 300 px | Both width AND height must be >= 300 |
| **Max dimensions** | 6000 x 6000 px | Both width AND height must be <= 6000 |
| **Max file size** | 10 MB (API), 4 MB (our upload limit) | Vercel body limit caps at 4 MB |
| **Formats** | JPEG, PNG | WebP accepted by our upload but not officially documented by BytePlus |
| **Aspect ratio** | Should match selected video ratio | Mismatched ratios cause awkward crops or stretched motion |

**Tips:**
- Use high-quality, clear images for best results
- If using `last_frame`, choose an end frame with similar framing and lighting to `first_frame` to reduce jumpy transitions
- When `first_frame` or `last_frame` is provided, the `width` and `height` API parameters are ignored — output matches the ratio setting

> Source: [BytePlus ModelArk Video Generation API](https://docs.byteplus.com/en/docs/ModelArk/1366799)

## Prompt Formula

**Subject + Movement + Environment (optional) + Camera movement (optional) + Aesthetic description (optional) + Sound (optional)**

> By detailing **dialogue content, language choices, emotional progression, camera movement, and narrative structure**, the model generates closely aligned audio-visual output.

## CRITICAL: Prompt Complexity vs Duration

The model handles a **limited amount of action per second**. Scale prompt complexity to video duration:

| Duration | Max subject actions | Max camera movements | Multi-shot? |
|----------|-------------------|---------------------|-------------|
| 4-5s | 1 clear action | 1 movement OR static | No — single continuous shot |
| 6-8s | 1-2 sequential actions | 1 movement | Only if simple (2 shots max) |
| 9-12s | 2-3 sequential actions | 1-2 movements | Yes (2-5 shots) |

**Golden rule**: If in doubt, describe LESS. The model produces better results with a clear, simple prompt than an overloaded one. A 5-second video with "a cat yawning at the camera" will look better than one with complex multi-action choreography.

**Anti-patterns to avoid:**
- Stacking multiple simultaneous actions ("walks forward while turning while reaching up while...")
- Multiple camera movements in one shot ("dolly-in while panning while rising")
- Physics-defying movements (360 orbit + zoom + subject doing complex action)
- Multi-shot structure for videos under 6 seconds

## Basic Principles

### 1. Describe Necessary Information
- **Subject & motion**: Clear, constrained descriptions of who/what and how they move
- **Key visual cues**: Specify what the scene should convey
- **Degree adverbs**: Use "slowly", "slightly", "powerfully" etc. effectively

**Example**: "A man with a weathered face dressed in medieval pirate costumes stands on the black reef by the sea. The man's expression is passionate, and he raises his hands powerfully toward the sky, revealing a desire for freedom."

### 2. Clearly Describe Information
- **Accurate alignment**: Prompt must match both visual content and audio
- **Feature-based subject descriptions**: Define characters consistently with personalized attributes (gender, age, clothing, actions)

**Example (multi-person dialogue)**:
> Inside a small street-side restaurant, four people squeeze around a small table: an Indian woman, a Black man, a white woman, and a Japanese man. Only drinks are placed on the table. The environment is noisy but warm, camera moves with a slight lateral slide.
>
> Indian woman: "This place looks sketchy, but the food smells amazing."
> Black man: "That's always a good sign."
> White woman: "I'm starving, I don't even care anymore."
> Japanese man: "Let's just order. Worst case, we laugh about it later."

## Sound Generation

### Dialogue / Voiceover

**Voice control pattern**: `In a [emotion] emotional state, with a [tone quality] tone and a [speed] speaking pace, say: "[dialogue]"`

Examples:
- `In a calm emotional state, with an even tone and a normal speaking pace, say: "Let's begin with what matters most."`
- `In a gentle emotional state, with a soft tone and a slow speaking pace, say: "You can take your time. I'm not rushing you."`
- `In a restrained emotional state, with a low tone and a very slow speaking pace, say: "If you want an answer, listen carefully."`

**Multi-speaker dialogue**: Describe each character's appearance, then assign labeled dialogue:
> English dialogue:
> Man: "Did you ever read this one before?"
> Woman: "No, but... I think I want to, with you."

**Voiceover pattern**: `Generate a video with voiceover: A [description] voice says, "[text]"`
- Documentary: "A deep, calm male voice says..."
- Commercial: "A clear, confident female commercial voice-over with a refined tone..."

### Sound Effects (SFX)
Describe the scene naturally — audio is generated to match visuals.
- "The rain outside the window getting slightly heavier, raindrops merging into streams..."
- "A large fuel depot exploded, with a fireball soaring into the sky."

### Background Music (BGM)
Auto-generated by default to match the prompt. Control via:
- **Style**: "accompanied by a heart-stirring symphony as background music"
- **Pacing**: "a fast-paced pop song" / "gentle, nostalgic guitar solo"
- **Mood**: "complex emotion of faint reminiscence intertwined with happiness"

## Shot Transitions

### Multi-shot sequences
Describe shot-by-shot with explicit cut points (USE ONLY FOR 6+ SECOND VIDEOS):
> Shot 1: Medium shot. Character raises her hand.
> Shot 2: Cut to close-up of the hand. Glowing particles appear.
> Shot 3: Cut to close-up of neck. Particles spread upward.
> Shot 4: Cut to medium shot. A Christmas hat appears.
> Shot 5: Cut to close-up of face. She smiles and says, "Merry Christmas."

### Reverse-shot dialogue
> The shot starts with a medium close-up of the detective: "You returned to that alley at 11:47."
> Cut to close-up of suspect, soft sneer: "Coincidences always seem well-planned in hindsight."
> Cut back to even closer close-up of detective, expression turns cold, silence.

### Style consistency
Prefix with style reference to maintain consistency across cuts:
- "Imitate the style of Hayao Miyazaki's anime..."
- "Referring to the style of Disney's 2D animated movies..."
- "Pixar-style animation..."

## Lens Control

### Perspective (Camera Angle)
- **Camera angles**: High angle / Low angle / Bird's eye / Eye-level
- **Narrative perspectives**: Over-the-shoulder, telescope view, surveillance/fisheye, subjective view, ant perspective, peeping perspective

### Subject Angle
- **Front** / **Profile** / **Half-profile** / **Back** / **Top** / **Bottom**
- Use standard grammar: `Subject's [angle]` (e.g., "The profile of a young woman opened the curtains")

### Shot Size
- **Wide/panoramic** > **Full shot** > **Medium shot** > **Close-up** > **Extreme close-up**
- Standard grammar: `Subject + Shot Size` (e.g., "Close-up of the man on the left", "A bust of the woman in red")

### Camera Movement
Formula: **Starting frame composition + Movement type + Amplitude + Ending frame composition**

Movement types:
- `dolly-in` / `dolly-out` — physical camera push/pull
- `pan` — horizontal rotation
- `track` / `follow` — lateral movement with subject
- `rise` / `fall` — vertical movement
- `whirl` / `rotate` / `surround` — orbital movement
- `zoom` — lens focal length change

Combinations:
- **Hitchcock zoom** = dolly-out + zoom-in (or reverse)
- **Bullet time** = time slowdown + surround

**IMPORTANT**: Use only ONE camera movement per shot for best results. Combining multiple movements degrades quality.

## Effects & Transformations

Structure effects prompts with four elements:
1. **Trigger timing**: "She inadvertently touched the Christmas ball..."
2. **Transformation process**: "Light spread out like ripples, vines grew at time-lapse speed..."
3. **Post-transform details**: "Deep black dragon scales, dark red sparks from gaps..."
4. **Audio design**: Describe accompanying sounds for the effect

## Aesthetic Style

Specify a clear aesthetic or stylistic reference to help the model capture the intended mood:
- "Imitate the style of the Japanese drama 'Little Forest'..."
- "Imitate the style of Hayao Miyazaki's anime..."
- "Referring to the style of Disney's 2D animated movies..."
- "Solarpunk, with a Ghibli content style..."
- "Dark Fantasy, Cthulhu style, body horror aesthetics..."

## Key Tips Summary

1. Be specific about subject appearance, clothing, and distinguishing features
2. Use photographic terminology for camera work (dolly-in, not "zoom in")
3. Describe emotions and tone for dialogue scenes
4. Label multi-speaker dialogue with character descriptions
5. Specify aesthetic/style references when needed
6. Use degree adverbs to control intensity
7. Structure shot transitions with explicit "Shot N:" or "Cut to..." markers (6+ second videos only)
8. For voiceover, specify voice gender, tone, emotion, and speaking pace
9. BGM is auto-generated; add style/mood keywords to influence it
10. Use `seed` parameter to iterate on promising results
11. **Keep prompts simple** — one clear action + one camera movement produces better results than complex choreography
12. **Scale complexity to duration** — 5s videos need simple prompts; 12s videos can handle multi-shot
