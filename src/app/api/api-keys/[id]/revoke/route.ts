import { NextResponse } from 'next/server'
import { publicApiKeyRow } from '@/lib/api-keys/studio-api-keys'
import type { StudioApiKeyPublic } from '@/lib/api-keys/types'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type Params = { params: Promise<{ id: string }> }

export async function POST(_request: Request, { params }: Params) {
  const { id } = await params
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  const service = await createServiceClient()
  const { data, error } = await service
    .from('api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id)
    .eq('publisher_id', user.id)
    .is('revoked_at', null)
    .select('id, name, prefix, scopes, last_used_at, created_at, revoked_at')
    .maybeSingle()

  if (error) {
    console.error('[api-keys] revoke failed', error)
    return NextResponse.json({ error: 'Failed to revoke API key' }, { status: 500 })
  }

  if (!data) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  return NextResponse.json({ key: publicApiKeyRow(data as StudioApiKeyPublic) })
}
