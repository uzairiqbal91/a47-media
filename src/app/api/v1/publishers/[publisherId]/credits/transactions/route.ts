import { NextRequest } from 'next/server'
import { handleV1DeskQueryGet } from '@/lib/api/v1/handle-desk-get'
import { readCreditTransactions } from '@/lib/api/v1/read-credit-transactions'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ publisherId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { publisherId } = await params
  return handleV1DeskQueryGet(req, {
    route: '/api/v1/publishers/[publisherId]/credits/transactions',
    ids: { publisher_id: publisherId },
    read: (supabase, ids, searchParams) =>
      readCreditTransactions(supabase, ids.publisher_id, searchParams),
  })
}
