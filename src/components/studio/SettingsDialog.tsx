'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { formatUsd, studioApi, timeAgo } from './api'
import { ui } from './theme'

/** Admin-only knobs. Saves apply on the next drain pass, within a minute. */
export function SettingsDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; onSaved: () => void }) {
  const [cap, setCap] = useState('50')
  const [perPerson, setPerPerson] = useState('4')
  const [concurrent, setConcurrent] = useState('20')
  /** Typed only when re-confirming; an empty field leaves the last confirmation alone (ENG-728). */
  const [balance, setBalance] = useState('')
  const [lastConfirmed, setLastConfirmed] = useState<{ usd: number; at: string } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setBalance('')
    studioApi
      .settings()
      .then((s) => {
        setCap(String(s.dailyCapUsd))
        setPerPerson(String(s.perPersonMaxActive))
        setConcurrent(String(s.maxConcurrent))
        setLastConfirmed(s.higgsfieldBalanceUsd !== null && s.higgsfieldBalanceConfirmedAt ? { usd: s.higgsfieldBalanceUsd, at: s.higgsfieldBalanceConfirmedAt } : null)
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Could not load settings.'))
  }, [open])

  async function save() {
    setSaving(true)
    try {
      await studioApi.saveSettings({
        dailyCapUsd: Number(cap),
        perPersonMaxActive: Number(perPerson),
        maxConcurrent: Number(concurrent),
        ...(balance.trim() !== '' && { higgsfieldBalanceUsd: Number(balance) }),
      })
      toast.success('Studio settings saved')
      onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  const field = 'w-full rounded-lg border border-[#E6DFD3] bg-[#FFFDF9] px-3 py-2 text-[14px] outline-none focus:border-[#B8451E]'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Studio settings</DialogTitle>
          <DialogDescription>Only admins see this. Changes apply within a minute.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className={ui.label}>Daily team cap (USD)</span>
            <input className={field} type="number" min={0} step={1} value={cap} onChange={(e) => setCap(e.target.value)} />
            <span className={cn('text-xs', ui.muted)}>Counted from midnight UTC (8:00 Kuala Lumpur). Failed and refused jobs are not counted.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={ui.label}>Max rendering per person</span>
            <input className={field} type="number" min={1} max={50} step={1} value={perPerson} onChange={(e) => setPerPerson(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={ui.label}>Higgsfield concurrency we assume</span>
            <input className={field} type="number" min={1} max={100} step={1} value={concurrent} onChange={(e) => setConcurrent(e.target.value)} />
            <span className={cn('text-xs', ui.muted)}>The limit on our key in the Higgsfield console. If Higgsfield still refuses, Studio assumes one fewer for an hour.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={ui.label}>Higgsfield balance right now (USD)</span>
            <input
              className={field}
              type="number"
              min={0}
              step={0.01}
              value={balance}
              placeholder={lastConfirmed ? formatUsd(lastConfirmed.usd) : 'e.g. 194.85'}
              onChange={(e) => setBalance(e.target.value)}
            />
            <span className={cn('text-xs', ui.muted)}>
              Copy the Balance from console.higgsfield.ai. Studio then subtracts each job as it finishes and shows the running figure to everyone. Leave blank to keep the last confirmation
              {lastConfirmed ? ` (${formatUsd(lastConfirmed.usd)}, ${timeAgo(lastConfirmed.at)})` : ''}.
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onOpenChange(false)} className={ui.button}>
              Cancel
            </button>
            <button type="button" onClick={() => void save()} disabled={saving} className={ui.buttonPrimary}>
              Save
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
