import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"

interface SocialConnection {
  platform: string
  connected: boolean
  connected_at: string | null
  postforme_account_id: string | null
  platform_username: string | null
}

export function useSocialConnections() {
  const [connections, setConnections] = useState<Record<string, SocialConnection>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchConnections = async () => {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) return

      const { data, error } = await supabase
        .from("social_connections")
        .select("platform, connected, connected_at, postforme_account_id, platform_username")
        .eq("publisher_id", user.id)

      if (!error && data) {
        const map = data.reduce(
          (acc, row) => {
            acc[row.platform] = row
            return acc
          },
          {} as Record<string, SocialConnection>,
        )
        setConnections(map)
      }

      setLoading(false)
    }

    fetchConnections()
  }, [])

  const isConnected = (platform: string) => connections[platform]?.connected ?? false

  return { connections, isConnected, loading }
}