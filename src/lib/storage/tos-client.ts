import TOS from '@volcengine/tos-sdk'

const TOS_REGION = process.env.TOS_REGION || 'ap-southeast-1'
const TOS_ENDPOINT = process.env.TOS_ENDPOINT || 'tos-ap-southeast-1.bytepluses.com'
const TOS_BUCKET = process.env.TOS_BUCKET || 'a47-ai-videos'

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
      region: TOS_REGION,
      endpoint: TOS_ENDPOINT,
      bucket: TOS_BUCKET,
    })
  }
  return tosClient
}

export function buildTosPublicUrl(key: string): string {
  return `https://${TOS_BUCKET}.${TOS_ENDPOINT}/${key}`
}

export { TOS_BUCKET }
