# Wan Prompt Guide

**Last updated:** 2026-04-04
**Source:** Alibaba Cloud Model Studio docs

---

## Text-to-Image Prompt Structure

### Basic Formula
`Prompt = Subject + Setting + Style`

| Element | What it controls | Examples |
|---------|-----------------|----------|
| Subject | Main object | "a golden retriever", "a medieval castle" |
| Setting | Where the subject is | "in a snowy forest", "at sunset on a beach" |
| Style | Artistic look | "watercolor style", "cinematic photography" |

### Advanced Formula
`Prompt = Subject + Setting + Style + Camera + Atmosphere + Detail modifiers`

| Element | What it controls | Examples |
|---------|-----------------|----------|
| Subject | Main object with characteristics and actions | "a cute 10-year-old girl wearing a red dress" |
| Setting | Detailed environmental characteristics | "surrounded by animal kingdom city street shops" |
| Style | Specific artistic style or visual technique | "watercolor style", "Pixar style", "felt style" |
| Camera | Shot size, angle, lens type, composition | "close-up", "centered composition", "photographic lens" |
| Atmosphere | Mood and emotional tone | "dreamy", "lonely", "majestic", "childlike wonder" |
| Detail modifiers | Refinements for quality and aesthetics | "4K", "high resolution", "backlight", "natural" |

### Prompt Parameters

| Parameter | Description |
|-----------|-------------|
| `prompt` | Describes the image/video to generate. Supports Chinese and English. |
| `negative_prompt` | Content to exclude from output. |
| `prompt_extend` | LLM rewrites prompt intelligently. Default: true. Keep default for best results. |

---

## Text-to-Video / Image-to-Video Prompt Structure

### Basic Formula
`Prompt = Entity + Scene + Motion`

| Element | What it controls | Description |
|---------|-----------------|-------------|
| Entity | Main subject | Person, animal, plant, object, or imaginary object |
| Scene | Environment | Background/foreground, real or imaginary setting |
| Motion | Movement | Still scene, slight/large/local/overall movement |

### Advanced Formula
`Prompt = Entity (description) + Scene (description) + Motion (description) + Aesthetic control + Stylization`

| Element | What it controls | Description |
|---------|-----------------|-------------|
| Entity description | Subject appearance details | Adjectives or short phrases, e.g. "a young Miao girl with black hair in ethnic costume" |
| Scene description | Environment details | Adjectives or short phrases for setting |
| Motion description | Movement details | Amplitude, speed, effect. E.g. "swaying violently", "moving slowly", "shattering the glass" |
| Aesthetic control | Cinematic look | Light source, lighting, shot size, camera angle, lens, camera movement |
| Stylization | Visual style | "cyberpunk", "line art illustration", "wasteland style" |

### Image-to-Video Formula
The image defines the entity, scene, and style — describe the desired motion and camera movements.

`Prompt = Motion + Camera movement`

| Element | Description |
|---------|-------------|
| Motion | Describe movement of elements in the image (people running, animals waving). Use adjectives like "quickly" or "slowly" to control speed/intensity. |
| Camera movement | Specific camera movement requirements: "camera pushes in", "camera moves left". Use "fixed camera" to keep camera still. |

### Sound Formula (Wan 2.5/2.6+)
Add descriptions for voices, sound effects, and background music to your prompts for sound control.

`Prompt = Entity + Scene + Motion + Sound description (voice/sound effect/background music)`

**Sound description sub-formulas:**

| Type | Formula | Example |
|------|---------|---------|
| Voice | Character's lines + Emotion + Tone + Speed + Timbre + Accent | `He says "Study hard" in a relaxed tone, moderate speed, clear voice, American English` |
| Sound effect | Source material + Action + Ambient sound | `A small glass ball falls from a table onto a wooden floor, making a "thud" sound in a quiet indoor environment` |
| Background music | Background music/score + Style | `On a rainy night, a spooky corridor with suspenseful background music` |

### Reference-to-Video Formula (Wan 2.6/2.7)
Generate videos by referencing a character (person, cartoon, pet, or prop) from an input video — preserving appearance, motion, and voice timbre.

`Prompt = Character + Action + Lines + Scene`

| Element | Description |
|---------|-------------|
| Character | Reference using identifiers (`character1` for wan2.6, `Image1`/`Video1` for wan2.7). Up to 3 characters, each referenceable multiple times. |
| Action | Motion of the character — static states, expression changes, body movements, displacement. |
| Lines | Character's spoken content. Supports single speaker or multi-character dialogue. |
| Scene | Environment (background/foreground, real or imaginary). |

**Example:** `This is a whimsical fairytale scene. character1 is jumping and playing on the grass. character2 is playing the piano under an apple tree. An apple falls on character2's head. character1 points at character2 and says happily, "You're going to become a scientist!"`

### Multi-Shot Formula (Wan 2.6+)
Generate coherent multi-shot narrative videos with precise control over shot structure, camera position, and duration. Key elements remain consistent across shots.

`Prompt = Overall description + Shot number + Timestamp + Shot content`

| Element | Description |
|---------|-------------|
| Overall description | Brief summary of entire video — theme, narrative style, main emotion, core event. |
| Shot number | Sequential number for each shot (Shot 1, Shot 2, etc.) |
| Timestamp | Time range for each shot: `[0–3 s]`, `[4–6 s]`, etc. |
| Shot content | Specific behavior per shot — actions, speech, expressions, posture. Follow single-shot prompt style. |

**Example:**
```
This story is a short play about giving up and regaining hope, told from a third-person perspective.

Shot 1 [0–3 s] A boy sits alone in a corner of a playground, looking down at a letter in his hand. He sighs softly, his eyes filled with confusion.

Shot 2 [4–6 s] Hard cut transition, fixed camera position, focusing on the boy's eyes, which are glistening with tears, showing loss and helplessness.

Shot 3 [7–10 s] Hard cut transition, the scene changes to a simple classroom. A girl with a gentle and firm gaze walks over to the boy with a warm and determined smile to comfort him.
```

### Prompt Optimization Techniques

1. **Automatic optimization**: Enable `prompt_extend` parameter — system optimizes short prompts automatically
2. **Manual formulas**: For precise control, write prompts using structured formulas above
3. **LLM-assisted**: Provide formulas as system messages to an LLM (e.g. qwen3.6-plus) to generate prompts

---

## Sound Generation (Wan 2.5/2.6+)

To generate videos with synchronized audio, describe human voices, ambient sounds, and other elements matching the video's visuals.

### Voice Types

| Type | Key technique | Example snippet |
|------|--------------|-----------------|
| Single speaker | Describe one person speaking with dialogue in quotes | `She whispers, "Is this freedom… or just another kind of frame?"` |
| Group conversation | Multiple speakers with distinct dialogue | `The man speaks: "We can't keep pretending..." The woman murmurs: "But what if..."` |
| Timbre | Describe voice quality + intimate speech | `voice barely above a breath: "I'm here."` |
| Singing | Describe singing with lyrics in quotes | `she softly hums: "Follow the light, where the wild flowers grow"` |

### Sound Effect Types

| Type | Key technique |
|------|--------------|
| Footsteps | Describe surface material + rhythm: `"clatter" of metal feet hitting the ground` |
| Knocking | Describe rhythm pattern: `two light taps, followed by a heavy one, repeated three times` |
| Object falling | Describe physics + diminishing bounces with synchronized sound |
| Impact sound | Describe collision + resulting sound: `a short, crisp impact sound` |
| Fire burning | Describe transformation + sound: `crackling sound mixed with a low hum` |
| Game sound effects | 8-bit style with specific SFX: `"clank" sound effect`, `crisp "ding!" sound effect` |
| Electronic sound effects | VHS/glitch aesthetic + `retro synth-wave music with a steady electronic pulse` |
| ASMR | Describe tactile interaction + subtle sounds: `slight 'hiss' and airflow` |
| Animal sounds | Natural ambient + specific calls: `a soft "baa"` |
| Keyboard sounds | Describe key mechanism + `crisp 'click-clack' sound` |

### Ambient Sound Types

| Type | Key technique |
|------|--------------|
| Natural environment | `no dialogue; ambient sounds include rustling of leaves, chirping of birds, breeze` |
| Urban environment | `rhythmic rumble of the train, distant hum of the city, screech of brakes` |
| Specific space | `low-frequency cosmic background radiation white noise, "click" deformation sounds` |

### Background Music Types

| Type | Key technique |
|------|--------------|
| Emotional music | `Warm and happy atmospheric music` + `soft acoustic guitar music` |
| Beat-synced music | `Beat-synced music` + describe rhythm matching: `raises his right arm to the rhythm` |
| Light music | `quiet piano melody, occasionally accompanied by crisp chimes` |

---

## Cinematic Aesthetic Control

### Light Source Types

| Type | Keyword | Best for |
|------|---------|----------|
| Daylight | `daylight`, `clear sky light` | Natural outdoor scenes |
| Firelight | `firelight` | Intimate indoor, warm glow |
| Overcast light | `overcast light` | Moody, even lighting |
| Clear sky light | `clear sky light`, `sunset` | Golden hour warmth |

### Light Types

| Type | Keyword | Effect |
|------|---------|--------|
| Soft light | `soft light` | Even, flattering illumination |
| Hard light | `hard light` | Strong shadows, dramatic contrast |
| Side light | `side light` | Depth, texture emphasis |
| High contrast | `high contrast` | Bold, dramatic look |
| Rim light | `rim light` | Glowing outline/silhouette edges |

### Time of Day

| Time | Keyword | Mood |
|------|---------|------|
| Daytime | `daytime`, `sunrise` | Warm, natural |
| Night | `night`, `practical light` | Moody, atmospheric |
| Dawn | `dawn` | Cool tones, quiet tension |
| Dusk | `dusk`, `sunset` | Golden, contemplative |

### Shot Size

| Type | Keyword | Use |
|------|---------|-----|
| Close-up | `close-up` | Facial emotion, detail |
| Close shot | `close shot` | Character with some context |
| Medium shot | `medium shot`, `medium close-up` | Balance subject/environment |
| Wide-angle | `wide-angle`, `extreme full shot` | Environment emphasis |
| Medium full shot | `medium full shot` | Full body with context |

### Composition

| Type | Keyword |
|------|---------|
| Center composition | `center composition` |
| Left-weighted | `left-heavy composition` |
| Right-weighted | `right-heavy composition` |
| Symmetrical | `symmetrical composition` |
| Balanced | `balanced composition` |
| Short-side | `short-side composition` |

### Lens

| Type | Keyword | Effect |
|------|---------|--------|
| Long-focus | `long-focus lens` | Blurred background, subject isolation |
| Ultra-wide fisheye | `ultra-wide-angle fisheye` | Dramatic distortion, group shots |
| Medium-focus | `medium-focus` | Natural perspective |
| Wide-angle | `wide-angle` | Expansive scenes |

### Camera Angle

| Type | Keyword |
|------|---------|
| Over-the-shoulder | `over-the-shoulder shot` |
| High-angle | `high-angle shot` |
| Low-angle | `low-angle shot` |
| Aerial | `aerial shot` |
| Eye-level | `eye-level shot` |
| Top-down | `top-down shot` |

### Shot Type

| Type | Keyword | Use |
|------|---------|-----|
| Clean single shot | `clean single shot` | One subject, no distractions |
| Two-shot | `two-shot` | Two characters interacting |
| Group shot | `group shot` | Multiple characters |
| Establishing shot | `establishing shot` | Set the scene |

### Tone

| Type | Keyword |
|------|---------|
| Warm tones | `warm tones` |
| Cool tones | `cool tones` |
| Low saturation | `low saturation` |
| High saturation | `high saturation` |

---

## Dynamic Control

### Motion Types

| Type | Key prompt technique |
|------|---------------------|
| Street dance | Describe synchronized moves + `fast-paced camera work matches the beat` |
| Running | Describe physical effort + body mechanics in detail |
| Table tennis | Describe action + `fixed angle with no camera movement` |
| Skiing | `follow-cam perspective with a wide-angle lens` + describe aerial moves |

### Character Emotion

| Emotion | Technique |
|---------|-----------|
| Happiness | `very happy, eyes sparkling with pure joy` |
| Surprise | `surprised expression, seeing a completely unexpected scene` |

### Basic Camera Movement

| Movement | Keyword |
|----------|---------|
| Pull out / zoom out | `The camera pulls out to reveal...` |
| Pan left | `The camera moves left, slowly panning across...` |
| Push in | `The camera slowly pushes in...` |
| Pan right | `The camera slowly moves to the right...` |

### Advanced Camera Movement

| Movement | Keyword |
|----------|---------|
| Compound (drone fly-through) | `Drone shot, fast fly-through` + describe trajectory changes |
| Orbiting | `orbiting camera movement` + `The camera follows from behind to front` |
| Tracking | `tracking motion` |

---

## Stylization

### Visual Styles

| Style | Keyword |
|-------|---------|
| Felt / wool | `Felt style` + describe wool/fabric textures |
| 3D cartoon | `3D cartoon style` |
| Pixel / 8-bit | Describe pixel art + `retro yet futuristic` |
| Puppet animation | Describe puppets + `frame-by-frame animation` |
| Claymation | `Claymation style` |
| Black and white animation | `retro-style black and white animation` |
| Stop-motion | `Stop-motion animation` |
| Steampunk | `Steampunk style` + describe copper/steam/gear elements |

### Special Effect Shots

| Effect | Keyword |
|--------|---------|
| Tilt-shift (miniature) | `Tilt-shift photography` + high-angle view |
| Time-lapse | `Time-lapse photography` + describe time progression |

---

## Prompt Vocabulary Quick Reference (Text-to-Image)

### Shot Size
| Keyword | Use |
|---------|-----|
| `extreme close-up` | Facial details, textures |
| `close-up` | Single subject with context |
| `medium shot` | Balance subject and environment |
| `long shot` | Environment emphasis, scale |

### Perspective
| Keyword | Use |
|---------|-----|
| `eye level perspective` | Natural viewpoint |
| `bird's eye perspective` | Overview from above |
| `low angle` | Dramatic, powerful |
| `aerial perspective` | Landscape overview |

### Lens Type
| Keyword | Use |
|---------|-----|
| `macro lens` | Tiny details |
| `ultra-wide angle lens` | Expansive landscapes |
| `telephoto lens` | Subject isolation |
| `fisheye lens` | Creative distortion |

### Image Style Keywords
| Style | Keyword |
|-------|---------|
| 3D cartoon | `3D cartoon style` |
| Post-apocalyptic | `post-apocalyptic style` |
| Pointillism | `pointillism` |
| Surrealism | `surrealist style` |
| Watercolor | `watercolor` |
| Clay | `clay style` |
| Realistic | `realistic` |
| Ceramic | `ceramic` |
| 3D rendered | `3D, C4D rendering` |
| Ink painting | `ink painting` |
| Origami | `origami` |
| Gongbi | `Gongbi painting` |
| Chinese ink | `Chinese ink style` |

### Lighting Keywords
| Keyword | Use |
|---------|-----|
| `sunlight`, `moonlight`, `starlight` | Natural light |
| `backlight` | Silhouettes, halo effects |
| `neon light` | Urban night, cyberpunk |
| `ambient light` | Soft, diffused glow |

---

## Full Prompt Examples

### Voice — Single Speaker
```
Single speaker, low angle shot, wide shot, daylight from large window, soft lighting, warm colors, center composition. A classical-faced female model with voluminous, flowing auburn hair is framed within an oversized ornate golden picture frame adorned with fresh yellow wildflowers such as rapeseed blooms. She wears a pale yellow dress embellished with shimmering circular yellow sequins and translucent lace long gloves. Her right hand rests on the edge of the frame while her left hand extends forward, fingertips pressing against an invisible barrier. Ambient audio: gentle orchestral strings swell faintly in the background. She whispers, "Is this freedom… or just another kind of frame?"
```

### Voice — Singing
```
Surreal style, medium full shot, daylight, clear sky light, soft lighting, side lighting, warm tones, center composition. Two young Caucasian female models are situated in a lush, rolling green grassland, set against a backdrop of a pure blue sky adorned with fluffy white clouds. The scene is accompanied by gentle folk guitar music. The foreground woman softly hums: "Follow the light, where the wild flowers grow," her voice clear and soft. In the background, bird calls and the distant rustling of leaves filter through.
```

### Sound Effects — Steampunk Footsteps
```
Steampunk style, dusk, mixed light (gaslight and neon intertwined), side light, cool tones with an orange-red glow, medium full shot, center composition. The camera pushes in slowly, revealing a dark, narrow railway alley in a Victorian city. A group of retro-styled robots marches through, emitting small puffs of steam from their joints. Footsteps, the rhythmic "clatter" of metal feet hitting the ground. The neon sign "WAN" flickers in the fog, accompanied by a low-frequency electrical hum.
```

### Ambient — Natural Environment
```
Daylight, warm tones, side light, close-up shot, center composition. A young woman with wavy chestnut hair stands gracefully in a sun-drenched garden. No dialogue or human voice; ambient sounds include the gentle rustling of leaves, the chirping of distant birds, and the sound of the breeze blowing through the petals.
```

### Background Music — Beat-Synced
```
Beat-synced music, disco ball reflected light, artificial light, soft light, side light, warm tones, medium shot, center composition, low-angle shot. An anthropomorphic character with a cat head stands in the center of a yellow stage. He raises his right arm and bends his left elbow to the rhythm. As the funk music starts, with a clear drum beat and a groovy bassline, he hums: "I'm the king of the night, groove under the light." The background sound is a mix of crowd cheers and retro synthesizer melodies.
```

### Dynamic — Compound Camera Movement
```
Drone shot, fast fly-through, looking up from inside a circular pipe covered with frost and cracks. Then, the camera quickly flies up and out of the pipe, revealing a vast polar snowfield. It is sunrise, and golden sunlight bathes the land. The camera tilts up. This perspective is from a hot air balloon that is ascending. Finally, the video shows the full view of the hot air balloon flying higher and higher in the magnificent polar landscape.
```

### Style — Felt/Wool
```
Golden hour sunlight, soft lighting, medium wide-angle, low-angle perspective, warm tones. A whimsical village is nestled at the bottom of a giant hollow tree trunk, surrounded by lush greenery and mushrooms. Small felt gnomes wearing wool hats drive a miniature wooden train on moss-covered tracks. Sunlight filters through the leaves above, casting soft shadows that highlight the rich textures of the bark and leaves.
```

### Style — Claymation
```
Claymation style. In a crevice of an ancient tree root, a miniature elf village is hidden, built from acorns, bark, dried flowers, and moss. Several elf residents made of small stones and tender shoots are busy. A ray of sunlight shines through a gap in the leaves, illuminating the village's central square like a stage spotlight.
```
