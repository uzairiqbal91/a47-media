/**
 * How long a video copy may hold `reupload_status = uploading`.
 *
 * The reupload cron and the on-demand copy (get_generation_link, persist) must
 * share this one number. A longer cron window let a second copy start while the
 * first claim was still treated as live, and both wrote the row.
 */
export const REUPLOAD_CLAIM_STALE_MS = 2 * 60 * 1000

export const REUPLOAD_UPLOADING = 'uploading' as const
export const REUPLOAD_COMPLETED = 'completed' as const
