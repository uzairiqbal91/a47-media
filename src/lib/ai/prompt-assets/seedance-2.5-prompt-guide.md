# Seedance 2.5 prompt guide

Distilled from the official Dreamina Seedance 2.5 prompt guide
(https://docs.byteplus.com/en/docs/ModelArk/2607689) and the 2.5 API page
(https://docs.byteplus.com/en/docs/ModelArk/2607688), checked 28 Sep 2026 via Context7
library `/websites/byteplus_en_modelark`. This is not the Seedance 2.0 optimizer.
2.5 adds a 30-second ceiling, integer-second timestamps, multi-view subject references,
and combined image, video, and audio references.

## What 2.5 accepts

- Duration is an integer from 4 to 30 seconds, or automatic. Do not write a 2.0-style 15-second ceiling into the prompt.
- References can combine images, video, and audio. Multi-view images are subject references.
- Address uploads in order as @Image N, @Video N, and @Audio N. Say what each one supplies (subject, voice, action, scene, motion, camera, lighting, or style).
- Locked tasks (edit, extend, first frame, last frame) keep the input's aspect ratio and duration. Do not invent a conflicting shape or length.
- Unlocked references (semantic reference, storyboard, keyframes) keep the length and shape the person asked for. A reference clip's length is not the output length.
- When timing helps, use continuous integer-second ranges with no gaps. Do not timestamp motion the model cannot hit that fast.
- Edits name the change from A to B and what must stay. Keyframes name the ordered image range in the first sentence.
- Negative lines are for subtitles and audio ("no subtitles", "no BGM", "environmental sounds only"), not a dump of visual negatives.
- Prefer a short summary, then a shot or timeline only when the idea needs one. Positive and concise beats a second narration of a reference.

## Output

Return only the prompt the model should see. No questions, no principles section.
