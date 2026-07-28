/**
 * Caption length ceilings, in a module with no dependencies.
 *
 * `GRAPHIC_CAPTION_MAX_CHARS` lived in `infographic-image.ts`, which imports `sharp` at module
 * scope. The compliance gate needs the same number (ENG-185 clamps a disclaimer-bearing caption to
 * it), and importing it from there would pull the image pipeline into the module graph of every
 * API route that touches the gate. One constant, one home, no renderer.
 */

/** Instagram's caption ceiling, and the clamp the graphic copy pass applies. */
export const GRAPHIC_CAPTION_MAX_CHARS = 2200
