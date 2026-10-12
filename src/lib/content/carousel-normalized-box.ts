/**
 * A box on a slide or video page, as fractions of the canvas. Its own module so client code (the
 * video style presets, ENG-1265) can use it without importing the carousel style profile, which
 * pulls in sharp and the vision client.
 */
import { z } from 'zod'

export const carouselNormalizedBoxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).refine((box) => box.x + box.width <= 1.001 && box.y + box.height <= 1.001, {
  message: 'slot box must remain inside the canvas',
})
