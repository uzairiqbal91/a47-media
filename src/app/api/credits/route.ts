import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Try to get credits row
    const { data: credits, error } = await supabase
      .from('credits')
      .select('*')
      .eq('publisher_id', user.id)
      .single()

    if (error && error.code === 'PGRST116') {
      // No row exists — initialize with default balance via service role
      const serviceClient = await createServiceClient()
      const { data: newCredits, error: insertError } = await serviceClient
        .from('credits')
        .upsert(
          { publisher_id: user.id, balance: DEFAULT_CREDIT_BALANCE },
          { onConflict: 'publisher_id', ignoreDuplicates: true }
        )
        .select()
        .single()

      if (insertError) {
        console.error('[credits] Init error:', insertError)
        return NextResponse.json({ error: 'Failed to initialize credits' }, { status: 500 })
      }

      return NextResponse.json({ balance: newCredits.balance })
    }

    if (error) {
      console.error('[credits] Fetch error:', error)
      return NextResponse.json({ error: 'Failed to fetch credits' }, { status: 500 })
    }

    return NextResponse.json({ balance: credits.balance })
  } catch (error) {
    console.error('[credits] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
