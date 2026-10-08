import TOS from '@volcengine/tos-sdk'

const DEFAULT_TOS_REGION = 'ap-southeast-1'
const DEFAULT_TOS_ENDPOINT = 'tos-ap-southeast-1.bytepluses.com'
const DEFAULT_TOS_BUCKET = 'a47-ai-videos'

function configuredTosValue(name: 'TOS_REGION' | 'TOS_ENDPOINT' | 'TOS_BUCKET', fallback: string): string {
  const value = process.env[name]?.trim()
  return value || fallback
}

/** Public object host: `{bucket}.{endpoint}`, including the built-in fallbacks. */
export function tosPublicHostname(): string | null {
  try {
    const hostname = new URL(buildTosPublicUrl('clip.mp4')).hostname.toLowerCase().replace(/\.$/, '')
    return hostname || null
  } catch {
    return null
  }
}

// Singleton — one client per cold start
let tosClient: TOS | null = null

export function getTosClient(): TOS {
  if (!tosClient) {
    const ak = process.env.TOS_ACCESS_KEY || process.env.BYTEPLUS_AK
    const sk = process.env.TOS_SECRET_KEY || process.env.BYTEPLUS_SK
    if (!ak || !sk) throw new Error('TOS credentials not configured')
    if (!process.env.TOS_ACCESS_KEY && process.env.BYTEPLUS_AK) {
      console.warn('[tos-client] Using BYTEPLUS_AK/SK fallback — set TOS_ACCESS_KEY/TOS_SECRET_KEY for independent credential rotation')
    }

    tosClient = new TOS({
      accessKeyId: ak,
      accessKeySecret: sk,
      region: configuredTosValue('TOS_REGION', DEFAULT_TOS_REGION),
      endpoint: configuredTosValue('TOS_ENDPOINT', DEFAULT_TOS_ENDPOINT),
      bucket: configuredTosValue('TOS_BUCKET', DEFAULT_TOS_BUCKET),
    })
  }
  return tosClient
}

export function buildTosPublicUrl(key: string): string {
  const bucket = configuredTosValue('TOS_BUCKET', DEFAULT_TOS_BUCKET)
  const endpoint = configuredTosValue('TOS_ENDPOINT', DEFAULT_TOS_ENDPOINT)
  return `https://${bucket}.${endpoint}/${key}`
}

export const TOS_BUCKET = process.env.TOS_BUCKET || DEFAULT_TOS_BUCKET
