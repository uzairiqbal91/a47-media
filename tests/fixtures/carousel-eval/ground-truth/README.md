# Carousel analysis ground truth

These files score reference analysis independently from copy generation and HTML rendering.

- Boxes use normalized `x`, `y`, `width`, and `height` values from `0` to `1`.
- `evaluation: "score"` evaluates slide type, component presence, geometry, alignment, and case.
- `evaluation: "classifier_only"` is for references that should teach presence/absence without contributing typography fidelity.
- `evaluation: "exclude"` keeps an invalid reference visible without affecting aggregate metrics.
- Human annotations are dashed pink boxes in the offline review. Detected boxes are solid and colour-coded.

Do not change annotations merely to make a detector pass. Update them only when visual review shows the ground truth itself is wrong.
