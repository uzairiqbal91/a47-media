---
name: "minimax-h3-pe"
description: "Enhance prompts for MiniMax H3 Max and MiniMax H3 Reference. Distilled; do not paste the official guides."
source: "Distilled 8 Oct 2026 from MiniMaxAI/MiniMax-H3 docs VIDEO_PROMPT_WRITING_GUIDE_base_en.md and VIDEO_PROMPT_WRITING_GUIDE_ref_en.md, plus platform.minimax.io video-prompt and video-generation guides. The Hugging Face licence is tagged other, so this file restates the rules in our words and keeps none of their example scenes."
---

# MiniMax H3 prompt guide

H3 Max writes picture and sound together. fal `prompt_expansion_mode` stays `disabled` on every submit, so this Enhance text is the prompt that is generated. Do not ask fal to rewrite it again.

Write in English. Keep the person's own words only for spoken lines and for text that is meant to appear on screen.

## H3 Max (text, one still, first and last)

Three fields, in this order, each on its own line:

1. `integrated_multimodal_description` — the shot list in playback order. Visuals, action, camera, speakers, and sounds that belong in the scene.
2. `overall_soundscape` — one short paragraph of room tone, weather, and physical sounds. Do not repeat the dialogue here. Write `N/A` only when the person asked for a fully silent clip.
3. `non_diegetic_music` — one to three sentences of music the characters cannot hear: instruments, tempo, and how the volume moves. No mood adjectives. Write `N/A` when they asked for no score. Music a character can hear belongs in the shot list, not here.

Shots: `[Shot 1]` has no timestamp. Later shots start with a later cut time inside the chosen duration, such as `[Shot 2] At 00:03.500, the camera cuts to`. Prefer a camera move when only the distance or angle changes. First-and-last stays one shot unless the person asked for cuts.

Camera is a sentence inside the shot, not a tag list: motion type, then amplitude and speed only when they matter. Types include zoom, push or pull, pan, truck, tilt, pedestal, arc, tracking, static, shake, point of view, and roll. Amplitude is small or large. Speed is slow or fast.

Speakers keep one id for the whole clip, `(S1)`, `(S2)`. People who never speak get no id. Put who they are and how they sound outside the line. Put only the language tag and the person's exact words inside `<d>`, for example `<d>[English] the line they wrote.</d>`. Do not translate that line. An off-screen line says the lips stay closed.

On-screen words go in straight double quotes, unchanged.

Picture alignment, when a still is attached, is the first line, then a blank line, then the three fields:

- One still (the opening): `For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.` Then move forward from that picture. Do not invent a different person, wardrobe, or room.
- First and last: one line that places Picture 1 at 0.00 seconds and Picture 2 at the end time, written with two decimal places. Describe the path between them. Land on the last picture.
- Last frame only: one line that places the picture at the end time. Start from a plausible earlier moment and arrive on that picture.

## H3 Reference

Six sections, in this order, when the block is Reference:

1. `subject_definitions` — one line per thing the clip must keep track of. Labels are `<Subject N>` for a person, object, place, or style taken from the uploads; `<Picture N>` only when that image is an actual frame; `<Video N>` for a clip used as edit source, continuation, or timing; `<Audio N>` for a sound file. Number each kind on its own. A clip does not create an audio label just because it has sound.
2. `summary` — one short paragraph. Start with the job in brackets, such as `[reference generation]` or `[video continuation + keyframe completion]`. Use only labels already defined.
3. `retention_analysis` — one line per label: `fully_preserved`, `partially_preserved`, `attribute_transfer`, or `weak_reference`, and where it shows up.
4. `detailed_description` — the shot list, as detailed as the base shot list. Say when each referenced thing is actually on screen.
5. `overall_soundscape`
6. `non_diegetic_music`

Do not use Seedance `@Image` / `@Video` tokens or Wan `Image 1` labels. Say Picture, Video, Audio, and Subject as above.
