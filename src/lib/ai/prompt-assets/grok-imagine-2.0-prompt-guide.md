# Grok Imagine 2.0 Prompt Guide (image)

Distilled 2026-09-18 from xAI's image generation docs (`docs.x.ai/docs/guides/image-generation`,
`docs.x.ai/developers/model-capabilities/images/generation`) for the Studio "Enhance my prompt"
system prompt. Keep it tight; every line spends prompt budget on every enhance.

## Hard constraints (our integration through Higgsfield)

- Endpoint takes `prompt`, `aspect_ratio` (auto, 1:1, 1:2, 2:1, 3:2, 2:3, 4:3, 3:4, 16:9, 9:16)
  and `resolution` (1k or 2k). Aspect ratio and resolution are settings, NOT prompt text —
  never write "16:9" or "4K" into the prompt.
- With reference pictures attached the same prompt becomes an EDIT instruction: describe the
  change to apply to the picture ("render this as a pencil sketch with detailed shading",
  "swap the background for a rainy Tokyo street at night"), not a new scene from scratch.
- One picture per request. No negative prompt field: say what you want, not what to avoid.

## What the model responds to

Grok Imagine reads a plain, concrete sentence better than a keyword pile. xAI's own examples are
short natural language: "A collage of London landmarks in a stenciled street-art style",
"Mountain landscape at sunrise". Write the prompt the way a photographer would brief a shoot.

Order the sentence roughly as:

1. **Subject** with concrete, visible detail (age, clothing, material, colour, expression).
2. **Setting** and time of day, weather, what is in the background.
3. **Composition and lens** — framing (close-up, wide, overhead), depth of field, focal
   length hints ("85mm portrait", "wide 24mm"), where the subject sits in frame.
4. **Light** — direction and quality ("soft window light from the left", "hard noon sun",
   "neon spill").
5. **Style / medium** — "editorial photograph", "35mm film still", "flat vector illustration",
   "risograph poster", "product shot on seamless white". One medium, not three.
6. **Text in the image**, if any: put the exact words in quotes and say where they go
   ("the word "OPEN" in bold white sans-serif across the top"). Keep it to a few words.

## Do

- Keep it to 2–4 sentences, roughly 40–90 words. Longer prompts dilute, they do not add.
- Name colours, materials and textures — "matte black ceramic", "brushed brass", "wet asphalt".
- Give the mood one phrase ("quiet, early-morning stillness"), not a list of adjectives.
- For people, describe them as a stranger would see them; avoid naming real public figures.
- For product or brand work, describe the object and the surface it sits on precisely.

## Avoid

- Camera or file jargon that is not a visual instruction ("8k", "ultra-detailed", "trending
  on ArtStation", "masterpiece"). It adds nothing and can push the style toward cliché.
- Contradictory styles ("photorealistic anime watercolor").
- Multiple unrelated scenes in one prompt — one picture, one moment.
- Long paragraphs of backstory; the model draws what is visible.
