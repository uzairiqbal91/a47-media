# Kling Prompt Guide (3.0 / Turbo / Omni / Motion Control)

Distilled from Kling's official guides, 2026-07-31: the VIDEO 3.0 Model User Guide
(`kling.ai/quickstart/klingai-video-3-model-user-guide`) and the Motion Control User Guide
(`kling.ai/quickstart/motion-control-user-guide`). Consumed by the enhance-prompt route's
Kling system prompt — keep it tight; every line here spends prompt budget on every enhance.

## Hard constraints (our integration)

- Prompt cap: **2500 characters** (Kling hard cap 3072; negatives fold in after validation).
- We always submit `multi_shot: false` (3.0/Omni) — so every prompt must describe **ONE
  continuous single take**. NEVER use the "shot 1, …; shot 2, …" multi-shot grammar and never
  describe cuts, scene transitions, or shot lists: with multi-shot off they are noise at best.
- The single continuous clip runs 3–15 seconds — a full story arc in one take is the model's
  signature strength; pacing should fit the selected duration.
- No `negative_prompt` field exists — negatives ride inline as a trailing "Avoid:" line
  (handled by our prompt kit; do not write negatives into the main body).

## Prompt structure that Kling's own showcases follow (3.0 / Turbo / Omni)

One continuous-take description, in roughly this order:

1. **Scene + atmosphere** — location, time of day, light, weather, tone
   ("By the window of a Parisian apartment, gilded afternoon sunlight through the shutters…")
2. **Subject with concrete appearance** — clothing, colours, physical details
   ("a young woman in a dark green long dress")
3. **Action as one continuous flow** — what happens across the take, in sequence, without cuts
   ("she runs across the moonlit lawn, her skirt billowing; the camera tracks her and freezes
   when she pauses")
4. **Camera as part of the take** — tracking, orbit, push-in, macro, low-angle; continuous
   moves, not cut-separated setups ("the camera orbits the bottle in slow motion")
5. **Audio, when enabled** — see below.

Kling's guide stresses the camera-follows-subject long take: "one continuous long take
without any cuts… the camera tracks her as she walks and freezes instantly when she pauses."

## Audio (3.0/Omni with audio on; Turbo always)

- **Dialogue by speaker with tone tags**: `Mom (softly, surprised): Wow, I didn't expect
  this.` — the model matches each character to their line; 3+ speakers supported.
- **Languages**: Chinese, English, Japanese, Korean, Spanish — code-switching mid-video
  works. Any OTHER language is silently translated to English; warn rather than fight it.
- **Dialects/accents by tag**: Cantonese, Sichuanese, Beijing, Taiwanese, Northeastern;
  American/British/Indian English — name them in the prompt ("said in Cantonese: …",
  "lazy French female voice, British accent").
- **Ambient + BGM are promptable**: "soft French piano BGM", "faint hum of the air
  conditioner". Voiceover works: `Voiceover (voice description): line`.
- Audio OFF: write purely visual prompts; no dialogue lines (they would render as mouthing).

## Frames and references

- **First/last frame present** (3.0/Omni): the frames pin composition and geometry — do NOT
  re-describe the frame content in detail; describe the MOTION between the frames.
- **Omni `refer_image`s**: they carry style/scene/subject identity — describe the action and
  let the images carry the look; native text (signs, logos) in a source image is preserved
  automatically, so mention text only when it should change or animate.

## Motion Control — a different contract entirely

**The prompt does not drive motion.** The motion reference video owns movement, expressions,
and timing. The prompt controls only:

- **Wardrobe/appearance details** — official example: "A girl wearing a white tank top and a
  denim skirt."
- **Background/scene** — where the performance happens.
- **Added elements** — official example: "A corgi runs in, circling around a girl's feet."
- **Camera movement ONLY in image-orientation** (`character_orientation: image`): zoom
  in/out, camera up/down, fixed. In video-orientation the camera follows the reference
  video and camera language in the prompt is ignored.

Never write motion or action verbs for the main character into an MC prompt — "dancing
energetically" does nothing the video doesn't already do, and wastes the 2500-char budget.

## Craft notes from the guides

- Simple and concrete beats elaborate: appearance details are colours and garments, not
  adjectives ("emerald green suit", not "stylish outfit").
- Prompts can be templated: scene → subject → action → camera → audio, dropping any block
  that does not apply.
- Do not use Element `@name` references — Elements are not part of this integration.
