'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

interface ChatPreference {
  id: string
  rule_text: string
  signature: string
  source: string
  created_at: string
}

export function ChatPreferencesPanel({ workspaceId }: { workspaceId: string }) {
  const [preferences, setPreferences] = useState<ChatPreference[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/chat-preferences`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof data.error === 'string' ? data.error : 'Failed to load preferences')
        setPreferences([])
        return
      }
      setPreferences(Array.isArray(data.preferences) ? data.preferences : [])
    } catch {
      toast.error('Failed to load preferences')
      setPreferences([])
    } finally {
      setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  const remove = async (id: string) => {
    setBusyId(id)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/chat-preferences/${id}`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof data.error === 'string' ? data.error : 'Delete failed')
        return
      }
      toast.success('Preference removed')
      await load()
    } catch {
      toast.error('Delete failed')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="bg-card border rounded-lg p-5 mb-8">
      <h2 className="font-display text-base font-semibold text-foreground mb-1">
        Memory
      </h2>
      <p className="font-sans text-xs text-muted-foreground mb-4">
        Desk habits saved from chat. Saying remember / from now on still saves immediately.
        Every few messages a quiet pass may add a dreamed line. Custom Instructions above
        stays the note you type yourself. Delete a line here to undo.
      </p>

      {loading ? (
        <p className="font-sans text-sm text-muted-foreground">Loading…</p>
      ) : preferences.length === 0 ? (
        <p className="font-sans text-sm text-muted-foreground">
          None yet. In chat, try “From now on, always default to LinkedIn carousel.”
        </p>
      ) : (
        <ul className="space-y-3">
          {preferences.map((pref) => (
            <li
              key={pref.id}
              className="flex items-start justify-between gap-3 border border-editorial-rule rounded-md p-3"
            >
              <div className="min-w-0 space-y-1">
                <p className="font-sans text-sm text-foreground">{pref.rule_text}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {pref.source} · {pref.signature}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === pref.id}
                onClick={() => void remove(pref.id)}
              >
                {busyId === pref.id ? 'Removing…' : 'Delete'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
