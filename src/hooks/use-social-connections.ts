import { useCallback, useEffect, useRef, useState } from "react"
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

async function loadStalePlatforms(): Promise<string[]> {
  if (typeof fetch !== "function") return []
  try {
    const response = await fetch("/api/social/connections/health")
    if (!response.ok) return []
    const body: unknown = await response.json()
    if (!body || typeof body !== "object" || !Array.isArray((body as { reconnect?: unknown }).reconnect)) return []
    return (body as { reconnect: unknown[] }).reconnect.filter((platform): platform is string => typeof platform === "string")
  } catch {
    return []
  }
}

export function useSocialConnections() {
  const [connections, setConnections] = useState<Record<string, SocialConnection>>({})
  const [stalePlatforms, setStalePlatforms] = useState<Record<string, true>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef(0)
  const listedRef = useRef(false)

  const refresh = useCallback(async () => {
    const request = ++requestRef.current
    // A later refresh keeps the accounts on screen. The provider health check must not hide them.
    if (!listedRef.current) setLoading(true)
    setError(null)
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        if (request === requestRef.current) {
          setConnections({})
          setStalePlatforms({})
          listedRef.current = false
        }
        return
      }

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

      if (error) throw error
      if (data && request === requestRef.current) {
        const map = data.reduce(
          (acc, row) => {
            acc[row.platform] = row
            return acc
          },
          {} as Record<string, SocialConnection>,
        )
        setConnections(map)
        listedRef.current = true
        setLoading(false)
      }
      const stale = await loadStalePlatforms()
      if (request === requestRef.current) {
        setStalePlatforms(Object.fromEntries(stale.map(platform => [platform, true as const])))
      }
    } catch {
      if (request === requestRef.current) {
        setConnections({})
        setStalePlatforms({})
        listedRef.current = false
        setError('Could not load connected accounts. Try again.')
      }
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    return () => { requestRef.current++ }
  }, [refresh])

  const isConnected = (platform: string) => connections[platform]?.connected ?? false
  const needsReconnect = (platform: string) => Boolean(stalePlatforms[platform])

  return { connections, isConnected, needsReconnect, loading, error, refresh }
}
