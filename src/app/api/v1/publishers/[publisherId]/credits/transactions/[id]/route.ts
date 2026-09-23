import { NextRequest } from 'next/server'
import { handleV1DeskQueryGet } from '@/lib/api/v1/handle-desk-get'
import { readCreditTransactionDetail } from '@/lib/api/v1/read-credit-transactions'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ publisherId: string; id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { publisherId, id } = await params
  return handleV1DeskQueryGet(req, {
    route: '/api/v1/publishers/[publisherId]/credits/transactions/[id]',
    ids: { publisher_id: publisherId, transaction_id: id },
    read: (supabase, ids) =>
      readCreditTransactionDetail(supabase, ids.publisher_id, ids.transaction_id),
  })
}
