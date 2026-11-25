import { NextResponse } from 'next/server'
import {
  generateStudioApiKey,
  publicApiKeyRow,
  STUDIO_API_KEY_SCOPES,
} from '@/lib/api-keys/studio-api-keys'
import type { StudioApiKeyPublic } from '@/lib/api-keys/types'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'

const MAX_NAME_LENGTH = 80
const DEFAULT_NAME = 'Studio'

function sanitizeName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_NAME
  const trimmed = value.trim().slice(0, MAX_NAME_LENGTH)
  return trimmed.length > 0 ? trimmed : DEFAULT_NAME
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('api_keys')
    .select('id, name, prefix, scopes, last_used_at, created_at, revoked_at')
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[api-keys] list failed', error)
    return NextResponse.json({ error: 'Failed to list API keys' }, { status: 500 })
  }

  return NextResponse.json({
    keys: (data ?? []).map((row) => publicApiKeyRow(row as StudioApiKeyPublic)),
  })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  let body: unknown = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const name = sanitizeName(
    body && typeof body === 'object' && 'name' in body ? (body as { name: unknown }).name : undefined,
  )

  const credits = await getCreditsWithAutoInit(user.id, supabase)
  if (credits === null) {
    return NextResponse.json({ error: 'Failed to initialize credits' }, { status: 500 })
  }

  const { rawKey, prefix, keyHash } = generateStudioApiKey()
  const service = await createServiceClient()
  const { data, error } = await service
    .from('api_keys')
    .insert({
      publisher_id: user.id,
      name,
      prefix,
      key_hash: keyHash,
      scopes: [...STUDIO_API_KEY_SCOPES],
    })
    .select('id, name, prefix, scopes, last_used_at, created_at, revoked_at')
    .single()

  if (error || !data) {
    console.error('[api-keys] mint failed', error)
    return NextResponse.json({ error: 'Failed to create API key' }, { status: 500 })
  }

  return NextResponse.json({
    key: publicApiKeyRow(data as StudioApiKeyPublic),
    secret: rawKey,
  })
}
