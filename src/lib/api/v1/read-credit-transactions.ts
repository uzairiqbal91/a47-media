import type {
  CreditTransactionDetail,
  CreditTransactions,
  DeskReadResult,
} from '@/lib/api/v1/desk-read-schemas'
import {
  CREDIT_TRANSACTION_TYPES,
  creditTransactionDetailSchema,
  creditTransactionsSchema,
} from '@/lib/api/v1/desk-read-schemas'
import type { createServiceClient } from '@/lib/supabase/server'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

const TRANSACTION_COLUMNS =
  'id, publisher_id, type, amount, description, related_run_id, stripe_payment_id, balance_after, created_at, workspace_id, dedupe_id, media_request_id'

function parsePageLimit(searchParams: URLSearchParams): { page: number; limit: number } {
  const rawPage = Number.parseInt(searchParams.get('page') || '1', 10)
  const rawLimit = Number.parseInt(searchParams.get('limit') || '20', 10)
  const page = Number.isFinite(rawPage) ? Math.min(10_000, Math.max(1, rawPage)) : 1
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 20
  return { page, limit }
}

function parseTypeFilter(searchParams: URLSearchParams): string | null {
  const type = searchParams.get('type')
  if (!type) return null
  if ((CREDIT_TRANSACTION_TYPES as readonly string[]).includes(type)) return type
  return type
}

export async function readCreditTransactions(
  supabase: ServiceClient,
  publisherId: string,
  searchParams: URLSearchParams,
): Promise<DeskReadResult<CreditTransactions>> {
  const { page, limit } = parsePageLimit(searchParams)
  const type = parseTypeFilter(searchParams)
  const offset = (page - 1) * limit

  let query = supabase
    .from('credit_transactions')
    .select(TRANSACTION_COLUMNS, { count: 'exact' })
    .eq('publisher_id', publisherId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (type) query = query.eq('type', type)

  const { data, count, error } = await query
  if (error) {
    console.error('[api/v1] credit transactions lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }

  const parsed = creditTransactionsSchema.safeParse({
    transactions: data ?? [],
    total: count ?? 0,
    page,
    limit,
  })
  if (!parsed.success) {
    console.error('[api/v1] credit transactions failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

export async function readCreditTransactionDetail(
  supabase: ServiceClient,
  publisherId: string,
  transactionId: string,
): Promise<DeskReadResult<CreditTransactionDetail>> {
  const { data: transaction, error: transactionError } = await supabase
    .from('credit_transactions')
    .select('media_request_id')
    .eq('id', transactionId)
    .eq('publisher_id', publisherId)
    .maybeSingle()

  if (transactionError) {
    console.error('[api/v1] credit transaction detail lookup failed', transactionError)
    return { ok: false, reason: 'server_error' }
  }
  if (!transaction) return { ok: false, reason: 'not_found' }
  if (!transaction.media_request_id) {
    return { ok: true, data: { request: null } }
  }

  const { data: mediaRequest, error: requestError } = await supabase
    .from('media_generation_requests')
    .select('kind,prompt,negative_prompt,settings')
    .eq('id', transaction.media_request_id)
    .eq('publisher_id', publisherId)
    .maybeSingle()

  if (requestError) {
    console.error('[api/v1] media generation request lookup failed', requestError)
    return { ok: false, reason: 'server_error' }
  }

  const parsed = creditTransactionDetailSchema.safeParse({
    request: mediaRequest
      ? {
          kind: mediaRequest.kind,
          prompt: mediaRequest.prompt,
          negativePrompt: mediaRequest.negative_prompt,
          settings: mediaRequest.settings,
        }
      : null,
  })
  if (!parsed.success) {
    console.error('[api/v1] credit transaction detail failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}
