import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ transactionId: string }> },
) {
  const { transactionId } = await params
  if (!UUID_PATTERN.test(transactionId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data: transaction, error: transactionError } = await supabase
      .from('credit_transactions')
      .select('media_request_id')
      .eq('id', transactionId)
      .eq('publisher_id', user.id)
      .maybeSingle()
    if (transactionError || !transaction) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    if (!transaction.media_request_id) return NextResponse.json({ request: null })

    const { data: mediaRequest, error: requestError } = await supabase
      .from('media_generation_requests')
      .select('kind,prompt,negative_prompt,settings')
      .eq('id', transaction.media_request_id)
      .eq('publisher_id', user.id)
      .maybeSingle()
    if (requestError || !mediaRequest) return NextResponse.json({ request: null })

    return NextResponse.json({
      request: {
        kind: mediaRequest.kind,
        prompt: mediaRequest.prompt,
        negativePrompt: mediaRequest.negative_prompt,
        settings: mediaRequest.settings,
      },
    })
  } catch (error) {
    console.error('[credit_transactions] Detail error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
