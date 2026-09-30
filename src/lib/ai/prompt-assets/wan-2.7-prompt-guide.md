---
name: "wan27-pe"
description: "Optimizes prompts for Wan 3.0 and Wan 2.7 (DashScope). The filename stays; both versions share this official guide."
source: "Alibaba Model Studio — Video generation prompt guide (https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt), updated 24 Sep 2026. Context7 library /websites/alibabacloud_help_en_model-studio returned a captcha the same week; this public page is the source."
---

# Wan video prompt guide (3.0 and 2.7)

The official page documents Wan 3.0 and Wan 2.7 with the same formulas. Do not treat 3.0 as 2.7-only shorthand, and do not borrow Seedance @-tokens.

## Formulas

- **Basic:** Entity + Scene + Motion.
- **Advanced:** Entity (appearance) + Scene (detail) + Motion (speed and amplitude) + aesthetic control (light, shot size, camera) + stylization.
- **Image-to-video:** Motion + camera movement. The uploaded picture already holds the subject, scene, and style.
- **Sound (3.0 / 2.7 / 2.6 / 2.5):** add voice, sound effects, or background music. To suppress speech write "No dialogue." To suppress music write "No background music."
- **Multi-shot (3.0 / 2.7 / 2.6):** overall description, then Shot 1 [0–3 s], Shot 2 [4–6 s], and so on. Preserve a timecoded list the person already wrote.
- **Reference-to-video (3.0 / 2.7):** "Image 1", "Video 1", in upload order, images and videos numbered separately. English uses a capital and a space. One reference can drop the number ("reference image").

## Rules

- Prompt Extend (`prompt_extend`) is DashScope's own expander. This guide is the structured prompt, not a second expander.
- Wan 2.7 no longer takes a `shot_type` parameter. A single shot is the words "Generate single shot."
- No contradictions (a fixed camera and a fast pan in the same shot).
