import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"

/**
 * Browser-visible shape only. `postforme_account_id` is a provider identifier
 * and is deliberately absent — nothing in the client reads it, and shipping it
 * would expose a Post for Me account handle to the page.
 */
interface SocialConnection {
  platform: string
  connected: boolean
  connected_at: string | null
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

      // Personal scope ONLY. `client_workspace_id` is non-NULL for per-client
      // Mission Control bindings (ENG-89); without the IS NULL half of the
      // predicate this hook would report a client's connected account as the
      // operator's own, and the personal publish path — which filters
      // `.is('client_workspace_id', null)` — would then 400 "not connected".
      // `postforme_account_id` is a provider identifier and never reaches the browser.
      const { data, error } = await supabase
        .from("social_connections")
        .select("platform, connected, connected_at, platform_username")
        .eq("publisher_id", user.id)
        .is("client_workspace_id", null)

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