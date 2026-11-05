/**
 * ENG-1936 step 2 — `find_video_stills` is offered only where switched on (staging first). Hidden,
 * not retired, when off: an effect already recorded still settles. Dependency-free, so the tool
 * catalog and the prompt builder can read it.
 */
export function videoStillsEnabled(): boolean {
  return process.env.FIND_VIDEO_STILLS_ENABLED === 'true'
}
