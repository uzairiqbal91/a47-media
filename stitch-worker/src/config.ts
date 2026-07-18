/** Environment for the stitch worker. Set these on Railway (see README). */
export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
export const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
/** Shared secret the caller (the Next app) sends as `Authorization: Bearer <secret>`. */
export const STITCH_SECRET = process.env.STITCH_WORKER_SECRET || ''
/** Public bucket the final MP4 is uploaded to (same bucket the scene clips live in). */
export const OUTPUT_BUCKET = process.env.STITCH_OUTPUT_BUCKET || 'ai_videos'
export const PORT = parseInt(process.env.PORT || '8080', 10)

export function assertConfig(): void {
  const missing = [
    ['SUPABASE_URL', SUPABASE_URL],
    ['SUPABASE_SERVICE_ROLE_KEY', SUPABASE_SERVICE_KEY],
    ['STITCH_WORKER_SECRET', STITCH_SECRET],
  ].filter(([, v]) => !v).map(([k]) => k)
  if (missing.length) throw new Error(`Missing required env: ${missing.join(', ')}`)
}
