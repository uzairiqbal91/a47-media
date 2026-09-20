'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PREVIEW_AUTOMATION_CADENCES, PREVIEW_CONNECTOR_PLATFORMS } from '@/lib/mission-control/preview/types'
import type { PreviewAutomation, PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { usePreviewSession } from './PreviewSessionProvider'
import { usePreviewDialogFocus } from './usePreviewDialogFocus'

export function PreviewAutomations({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  return <AutomationList key={clientSlug} clientSlug={clientSlug} />
}

function AutomationList({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { state, commitPatch } = usePreviewSession()
  const [editing, setEditing] = useState<PreviewAutomation | null>(null)
  const [creating, setCreating] = useState(false)
  const client = state.clients[clientSlug]

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-foreground">Automations</h2>
          <p className="mt-2 text-sm text-muted-foreground">Set a rhythm for {client.name}. Automations are simulated and changes stay in this preview session.</p>
        </div>
        <Button className="min-h-11" onClick={() => {
          setCreating(true)
          setEditing({ id: `${clientSlug}-automation-${crypto.randomUUID()}`, clientSlug, name: '', cadence: 'weekly', channel: 'linkedin', enabled: true })
        }}>New automation</Button>
      </div>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-5 sm:px-6">
        {client.automations.map((automation) => (
          <li key={automation.id} className="flex flex-wrap items-center justify-between gap-4 py-5">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-medium text-foreground">{automation.name}</h3>
              <p className="mt-1 text-xs text-muted-foreground"><span className="capitalize">{automation.cadence}</span> · {automation.channel === 'linkedin' ? 'LinkedIn' : 'Instagram'} · {automation.enabled ? 'Enabled' : 'Disabled'}</p>
            </div>
            <div className="flex items-center gap-4">
              <label className="flex min-h-11 min-w-11 items-center justify-center">
                <span className="sr-only">Enable {automation.name}</span>
                <Switch checked={automation.enabled} onCheckedChange={(enabled) => {
                  void commitPatch({ type: 'automation.enabled.set', clientSlug, automationId: automation.id, enabled })
                }} />
              </label>
              <Button variant="outline" className="min-h-11" aria-label={`Edit ${automation.name}`} onClick={() => { setCreating(false); setEditing(automation) }}>Edit</Button>
            </div>
          </li>
        ))}
      </ul>
      {editing && <AutomationEditor key={editing.id} automation={editing} creating={creating} onClose={() => setEditing(null)} />}
    </div>
  )
}

function AutomationEditor({ automation, creating, onClose }: { automation: PreviewAutomation; creating: boolean; onClose: () => void }) {
  const dialogFocus = usePreviewDialogFocus()
  const { commitPatch } = usePreviewSession()
  const [name, setName] = useState(automation.name)
  const [cadenceInput, setCadenceInput] = useState<string>(automation.cadence)
  const [channelInput, setChannelInput] = useState<string>(automation.channel)
  const [enabled, setEnabled] = useState(automation.enabled)
  const cadence = PREVIEW_AUTOMATION_CADENCES.find((value) => value === cadenceInput)
  const channel = PREVIEW_CONNECTOR_PLATFORMS.find((value) => value === channelInput)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent {...dialogFocus} className="theme-creator max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{creating ? 'New automation' : 'Edit automation'}</DialogTitle>
          <DialogDescription>Choose when this automation runs and where the work should go.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={async (event) => {
          event.preventDefault()
          if (!name.trim() || !cadence || !channel) return
          await commitPatch({ type: 'automation.saved', clientSlug: automation.clientSlug, automation: { ...automation, name: name.trim(), cadence, channel, enabled } })
          onClose()
        }}>
          <div className="space-y-2">
            <label htmlFor="preview-automation-name" className="text-sm font-medium">Name</label>
            <Input id="preview-automation-name" value={name} onChange={(event) => setName(event.target.value)} required />
          </div>
          <div className="space-y-2">
            <label htmlFor="preview-automation-cadence" className="text-sm font-medium">Cadence</label>
            <select id="preview-automation-cadence" value={cadenceInput} onChange={(event) => setCadenceInput(event.target.value)} className="min-h-11 w-full rounded-sm border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {PREVIEW_AUTOMATION_CADENCES.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <label htmlFor="preview-automation-channel" className="text-sm font-medium">Channel</label>
            <select id="preview-automation-channel" value={channelInput} onChange={(event) => setChannelInput(event.target.value)} className="min-h-11 w-full rounded-sm border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {PREVIEW_CONNECTOR_PLATFORMS.map((value) => <option key={value} value={value}>{value === 'linkedin' ? 'LinkedIn' : 'Instagram'}</option>)}
            </select>
          </div>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
            Enabled
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
          <Button type="submit" className="min-h-11" disabled={!name.trim() || !cadence || !channel}>Save automation</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
