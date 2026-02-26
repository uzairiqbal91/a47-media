'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'

interface UseTikTokConnectionReturn {
  isConnected: boolean
  isLoading: boolean
}

export function useTikTokConnection(): UseTikTokConnectionReturn {
  const [isConnected, setIsConnected] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    async function checkConnection() {
      try {
        const supabase = createClient()
        const { data } = await supabase
          .from('social_connections')
          .select('connected')
          .eq('platform', 'tiktok')
          .maybeSingle()

        setIsConnected(data?.connected ?? false)
      } catch (err) {
        console.error('[useTikTokConnection] Error:', err)
      } finally {
        setIsLoading(false)
      }
    }
    checkConnection()
  }, [])

  return { isConnected, isLoading }
}
