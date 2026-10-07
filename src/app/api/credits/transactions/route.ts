import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { readUsageSwitchedAt } from '@/lib/usage/usage-switch'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type')
    const limit = parseInt(searchParams.get('limit') || '20', 10)
    const page = parseInt(searchParams.get('page') || '1', 10)
    const offset = (page - 1) * limit

    let query = supabase
      .from('credit_transactions')
      .select('*', { count: 'exact' })
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)

    if (type) {
      query = query.eq('type', type)
    }

    const { data: transactions, count, error } = await query

    if (error) {
      console.error('[credit_transactions] Fetch error:', error)
      return NextResponse.json({ error: 'Failed to fetch transactions' }, { status: 500 })
    }

    // ENG-1142: rows before this time are old credits, not cents.
    const switchedAt = await readUsageSwitchedAt(await createServiceClient())

    return NextResponse.json({
      switchedAt,
      transactions: transactions || [],
      total: count || 0,
      page,
      limit,
    })
  } catch (error) {
    console.error('[credit_transactions] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
