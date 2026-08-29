'use client'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

/**
 * The "test client" switch, shared by the Add client and Edit client dialogs (ENG-436 R14).
 *
 * One component rather than the same block in both files, because the two halves that matter are
 * the ones most likely to drift: the LABEL text is what tells staff what the flag actually does
 * (it hides the client from the launchpad grid and every total on the page — not obvious from the
 * word "test"), and the `aria-label` is the only description a screen reader gets. Two copies means
 * one of them eventually says something the other does not, and nobody notices which is which.
 */
export function TestClientSwitch({
  id,
  checked,
  onCheckedChange,
  disabled,
}: {
  id: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={id}>Test client</Label>
        <p className="text-xs text-muted-foreground">Hide from the launchpad and totals.</p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label="Test client — hide from the launchpad and totals"
      />
    </div>
  )
}
