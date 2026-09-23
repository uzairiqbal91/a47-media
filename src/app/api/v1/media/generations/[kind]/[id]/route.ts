import { NextRequest } from 'next/server'
import { readPublisherGeneration } from '@/lib/api/v1/generation-status'
import { handleV1DeskGet } from '@/lib/api/v1/handle-desk-get'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ kind: string; id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { kind, id } = await params
  return handleV1DeskGet(req, {
    route: '/api/v1/media/generations/[kind]/[id]',
    id,
    idField: 'generation_id',
    read: (supabase, generationId) => readPublisherGeneration(supabase, kind, generationId),
  })
}
