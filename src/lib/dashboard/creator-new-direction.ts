/**
 * Creator New Direction (Fish shell / Home / Image studio).
 *
 * Unset: on in `next dev` (`NODE_ENV=development`), off in production builds
 * (staging and prod both run `NODE_ENV=production`).
 * `CREATOR_NEW_DIRECTION_ENABLED=true|false` always wins.
 */
export interface CreatorNewDirectionEnv {
  NODE_ENV?: string
  CREATOR_NEW_DIRECTION_ENABLED?: string
}

export function isCreatorNewDirectionEnabled(
  env: CreatorNewDirectionEnv = process.env as CreatorNewDirectionEnv,
): boolean {
  if (env.CREATOR_NEW_DIRECTION_ENABLED === 'true') return true
  if (env.CREATOR_NEW_DIRECTION_ENABLED === 'false') return false
  return env.NODE_ENV === 'development'
}
