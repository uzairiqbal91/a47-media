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

function sourceLabel(source: string): string {
  switch (source) {
    case 'explicit':
      return 'you asked'
    case 'dreamed':
      return 'learned overnight'
    case 'elicited':
      return 'asked in chat'
    default:
      return source
  }
}

export function ChatPreferencesPanel({ workspaceId }: { workspaceId: string }) {
  const [preferences, setPreferences] = useState<ChatPreference[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [lastCheck, setLastCheck] = useState<string | null>(null)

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

  const checkAll = async () => {
    setChecking(true)
    setLastCheck(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/chat-preferences/nap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'passive', dryRun: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof data.error === 'string' ? data.error : 'Check failed')
        return
      }
      const result = data.result as {
        status?: string
        checked?: number
        capped?: boolean
        keeps?: Array<{ rule_text: string }>
        keep?: boolean
        reason?: string
        drop_reason?: string
        rule_text?: string
        source?: string
      } | undefined
      if (!result) {
        toast.error('Check returned nothing')
        return
      }
      if (result.status === 'scanned') {
        const n = result.checked ?? 0
        const capNote = result.capped ? ' (newest 20)' : ''
        const keeps = Array.isArray(result.keeps) ? result.keeps : []
        if (keeps.length > 0) {
          const lines = keeps.map((item) => item.rule_text).filter(Boolean).join(' · ')
          setLastCheck(`Checked ${n} chats${capNote}. Would save: ${lines}`)
          toast.success('Quiet check found a desk habit')
        } else {
          setLastCheck(`Checked ${n} chats${capNote}. Nothing new to save.`)
          toast.success(`Quiet check ran on ${n} chats — no new habit`)
        }
      } else if (result.status === 'preview' && result.keep && result.rule_text) {
        setLastCheck(`Would save (${result.source}): ${result.rule_text}`)
        toast.success('Quiet check found a desk habit')
      } else if (result.status === 'preview') {
        const why = result.drop_reason || 'nothing to save'
        setLastCheck(`Nothing to save (${why}).`)
        toast.success('Quiet check ran — no new habit')
      } else if (result.status === 'skipped') {
        setLastCheck(`Skipped (${result.reason || 'no trigger'}).`)
        toast.success('Quiet check ran')
      } else {
        setLastCheck(`Result: ${result.status}`)
      }
      await load()
    } catch {
      toast.error('Check failed')
    } finally {
      setChecking(false)
    }
  }

  return (
    <section className="bg-card border rounded-lg p-5 mb-8">
      <h2 className="font-display text-base font-semibold text-foreground mb-1">
        Memory
      </h2>
      <p className="font-sans text-xs text-muted-foreground mb-4">
        Desk habits saved from chat. Saying remember / from now on still saves immediately.
        Every few messages a quiet pass may add a dreamed line. Every few hours
        each live desk gets its own dream job, which walks that desk's open
        chats for high-quality production habits (format, platform, length,
        language). Nothing is auto-deleted — only you can remove a line. Custom
        Instructions above stays the note you type yourself.
      </p>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Button
          size="sm"
          variant="outline"
          disabled={checking}
          onClick={() => void checkAll()}
        >
          {checking ? 'Checking…' : 'Check all chats'}
        </Button>
        {lastCheck ? (
          <p className="font-sans text-xs text-muted-foreground">{lastCheck}</p>
        ) : (
          <p className="font-sans text-xs text-muted-foreground">
            Looks at every open thread. Does not wait for 4 messages. Does not write.
          </p>
        )}
      </div>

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
                  {sourceLabel(pref.source)} · {pref.signature}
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
