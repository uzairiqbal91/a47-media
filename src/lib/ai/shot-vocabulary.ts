/**
 * Shot vocabulary — a controlled cinematography vocabulary for planning b-roll shots.
 *
 * Source: AFI Screen Education, "Storyboard Glossary of Common Film Shots" (2004),
 * cross-checked against StudioBinder's shot-size guide. Four axes: SIZE, ANGLE, TYPE,
 * MOVEMENT. Used to constrain the LLM's b-roll shot prompts (src/lib/ai/reel/prompts.ts)
 * so cutaways read as directed coverage rather than random stock.
 *
 * Shared module (not reel-specific) — a future Story Studio storyboard upgrade can reuse it.
 *
 * Constraint: one keyframe = one shot. Size/angle/type/movement are chosen PER planned
 * b-roll shot; they do not describe cutting within a single render.
 */

/** How much of the subject fills the frame (widest → tightest). */
export type ShotSize =
  | 'ELS' // extreme long shot — subject tiny in a grand location
  | 'LS'  // long shot — subject at a distance, surroundings visible
  | 'MLS' // medium-long shot — wider than medium, tighter than long
  | 'FS'  // full shot — whole body head to toe
  | 'MS'  // medium shot — knees/waist up
  | 'CS'  // close shot — top of head to mid-waist
  | 'CU'  // close-up — head/hand fills the frame
  | 'ECU' // extreme close-up — a small detail (eyes, a number)

/** Vertical camera position relative to the subject. */
export type ShotAngle =
  | 'eye'     // neutral, at eye level
  | 'low'     // looking up — empowering, imposing
  | 'high'    // looking down — diminishing, observational
  | 'head-on' // action/subject comes straight at camera

/** The shot's narrative job. */
export type ShotType =
  | 'establishing' // sets location/context
  | 'insert'       // a detail (a screen, a hand, an object) cut into the scene
  | 'cutaway'      // a related shot away from the main action
  | 'two-shot'     // two subjects in frame
  | 'pov'          // the subject's point of view
  | 'cameo'        // subject on a clean neutral/black background (on-brand)
  | 'reaction'     // a subject reacting to something off-screen

/** Camera movement across the shot. */
export type ShotMovement =
  | 'static'   // locked off
  | 'pan'      // horizontal sweep
  | 'tilt'     // vertical sweep
  | 'dolly'    // camera tracks in/out/alongside
  | 'push-in'  // slow move toward the subject (builds energy)
  | 'follow'   // camera follows the subject

export const SHOT_SIZES: readonly ShotSize[] = ['ELS', 'LS', 'MLS', 'FS', 'MS', 'CS', 'CU', 'ECU'] as const
export const SHOT_ANGLES: readonly ShotAngle[] = ['eye', 'low', 'high', 'head-on'] as const
export const SHOT_TYPES: readonly ShotType[] = ['establishing', 'insert', 'cutaway', 'two-shot', 'pov', 'cameo', 'reaction'] as const
export const SHOT_MOVEMENTS: readonly ShotMovement[] = ['static', 'pan', 'tilt', 'dolly', 'push-in', 'follow'] as const

/**
 * Prompt guidance injected into the b-roll derivation prompt so the model names a
 * deliberate size/angle/type/movement per shot. Kept terse — this rides inside a
 * larger derivation prompt.
 */
export const SHOT_VOCABULARY_GUIDANCE = `Use this cinematography vocabulary for every b-roll shot:
- SIZE (how much fills the frame): ELS, LS, MLS, FS, MS, CS, CU, ECU. Tighter (CU/ECU) for a proof detail or a number; wider (LS/MLS) to establish context.
- ANGLE: eye (neutral), low (imposing), high (observational), head-on (comes at camera).
- TYPE (the shot's job): establishing, insert (a screen/object/hand), cutaway, two-shot, pov, cameo (clean neutral background), reaction.
- MOVEMENT: static, pan, tilt, dolly, push-in (builds energy), follow.
Prefer insert/cutaway/CU on proof beats; establishing/LS to open. One coherent moment per shot — do not stack multiple cuts into one shot.`
