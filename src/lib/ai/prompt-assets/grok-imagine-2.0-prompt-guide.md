# Grok Imagine 2.0 Prompt Guide (image)

Distilled 2026-09-18 from xAI's image generation docs (`docs.x.ai/docs/guides/image-generation`,
`docs.x.ai/developers/model-capabilities/images/generation`) for the Studio "Enhance my prompt"
system prompt; multi-picture editing added 2026-09-26 from `…/images/editing`,
`…/images/multi-image-editing` and the Image 2.0 launch post (ENG-829). Keep it tight; every line
spends prompt budget on every enhance.

## Hard constraints (our integration through Higgsfield)

- Endpoint takes `prompt`, `aspect_ratio` (auto, 1:1, 1:2, 2:1, 3:2, 2:3, 4:3, 3:4, 16:9, 9:16)
  and `resolution` (1k or 2k). Aspect ratio and resolution are settings, NOT prompt text —
  never write "16:9" or "4K" into the prompt.
- With reference pictures attached the same prompt becomes an EDIT instruction: describe the
  change to apply to the picture ("render this as a pencil sketch with detailed shading",
  "swap the background for a rainy Tokyo street at night"), not a new scene from scratch.
- One picture comes out per request. Up to 5 reference pictures go in reliably (Higgsfield
  accepts 10; xAI documents 5). No negative prompt field: say what you want, not what to avoid.

## Editing with reference pictures

- Name each attached picture as <IMAGE_0>, <IMAGE_1>, … in the order it is attached (0-based),
  written as plain text (never in code marks or quotes), and always add a plain description so
  the tag cannot be misread: "the dress in <IMAGE_1> (a beige linen midi dress)".
- Say the change, then say what must stay. For a variant of a real product, name every property
  that must not move: "Keep the dress from <IMAGE_0> exactly as it is — same cut, fabric,
  stitching, buttons and label — and change only its colour from beige to deep purple."
- To combine pictures, give each its job: "The woman from <IMAGE_0> wearing the dress from
  <IMAGE_1>, standing in a sunlit courtyard." To borrow a look: "…in the colour palette of
  <IMAGE_2>."
- The output follows the FIRST picture's framing unless a shape is set. Studio always sends the
  chosen shape, so compose for that shape and put the picture whose subject leads first.
- One hard change per pass. Five changes in one prompt edit worse than five passes.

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
