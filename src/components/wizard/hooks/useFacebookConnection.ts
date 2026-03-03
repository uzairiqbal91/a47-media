'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'

interface UseFacebookConnectionReturn {
  isConnected: boolean
  isLoading: boolean
}

export function useFacebookConnection(): UseFacebookConnectionReturn {
  const [isConnected, setIsConnected] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    async function checkConnection() {
      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('social_connections')
          .select('connected')
          .eq('platform', 'facebook')
          .maybeSingle()

        setIsConnected(data?.connected ?? false)
      } catch (err) {
        console.error('[useFacebookConnection] Error:', err)
      } finally {
        setIsLoading(false)
      }
    }
    checkConnection()
  }, [])

  return { isConnected, isLoading }
}
