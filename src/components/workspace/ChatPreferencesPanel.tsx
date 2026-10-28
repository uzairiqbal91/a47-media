'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

import { useWorkspace } from './WorkspaceProvider'
import { LearnedHabitList, type LearnedHabitRow } from './LearnedHabitList'

export function ChatPreferencesPanel({ workspaceId }: { workspaceId: string }) {
  const { isStaffViewer, isExternalUser } = useWorkspace()
  const [preferences, setPreferences] = useState<LearnedHabitRow[]>([])
  const [loading, setLoading] = useState(true)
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
          toast.success(`Quiet check ran on ${n} chats. No new habit`)
        }
      } else if (result.status === 'preview' && result.keep && result.rule_text) {
        setLastCheck(`Would save (${result.source}): ${result.rule_text}`)
        toast.success('Quiet check found a desk habit')
      } else if (result.status === 'preview') {
        const why = result.drop_reason || 'nothing to save'
        setLastCheck(`Nothing to save (${why}).`)
        toast.success('Quiet check ran. No new habit')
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
      <h2 className="text-base font-semibold text-foreground mb-1">
        Memory
      </h2>
      <p className="font-sans text-xs text-muted-foreground mb-4">
        Desk habits saved from chat. Saying remember / from now on still saves immediately.
        Every 10 messages, and at most once every 6 hours, a quiet pass may add a line.
        Once a day each live desk gets its own dream job, which reads only the chats
        that changed, looking for high-quality production habits (format, platform,
        length, language). Nothing is auto-deleted. New lines wait under Review until you
        keep or remove them. After 24 hours with no answer, they stay. Only you can
        remove a line. Custom
        Instructions above stays the note you type yourself.
      </p>
      {isStaffViewer && (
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
              Looks at every open thread. Does not wait for 10 messages. Does not write.
            </p>
          )}
        </div>
      )}

      <LearnedHabitList
        workspaceId={workspaceId}
        habits={preferences}
        loading={loading}
        error={null}
        canRemove={!isExternalUser}
        onRemoved={(id) => setPreferences((current) => current.filter((habit) => habit.id !== id))}
      />
    </section>
  )
}
