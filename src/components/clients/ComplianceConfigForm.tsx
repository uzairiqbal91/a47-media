'use client'

import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import {
  APPROVER_ROLES,
  type ApproverRole,
  type ComplianceConfig,
} from '@/lib/clients/compliance-config'
import { JurisdictionPairPicker } from '@/components/compliance/JurisdictionPairPicker'

interface StaffMember {
  id: string
  name: string | null
  display_name: string | null
}

interface ComplianceConfigFormProps {
  workspaceId: string
  initialConfig: ComplianceConfig
  staff: StaffMember[]
}

const ROLE_LABELS: Record<ApproverRole, string> = {
  compliance_officer: 'Compliance officer',
  mlro: 'MLRO',
}

export function ComplianceConfigForm({
  workspaceId,
  initialConfig,
  staff,
}: ComplianceConfigFormProps) {
  const [config, setConfig] = useState<ComplianceConfig>(initialConfig)
  const [saving, setSaving] = useState(false)

  const approverRole = useCallback(
    (id: string): ApproverRole | null =>
      config.approvers.find((a) => a.approverId === id)?.role ?? null,
    [config.approvers],
  )

  const setApprover = useCallback((id: string, role: ApproverRole | null) => {
    setConfig((prev) => ({
      ...prev,
      approvers: role
        ? [...prev.approvers.filter((a) => a.approverId !== id), { approverId: id, role }]
        : prev.approvers.filter((a) => a.approverId !== id),
    }))
  }, [])

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/compliance-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save')

      setConfig(data.config)
      toast.success(
        data.config.jurisdiction
          ? 'Compliance configured — this workspace is now regulated.'
          : 'Compliance configuration saved.',
      )
    } catch (err) {
      // Includes the database's own refusal — e.g. "cannot configure jurisdiction while
      // not_regulated pieces exist". That message tells the operator what to do; a generic
      // one would not.
      toast.error(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }, [config, workspaceId])

  const isRegulated = Boolean(config.jurisdiction?.trim())

  return (
    <div className="space-y-6">
      <section className="bg-card border rounded-lg p-5">
        <h2 className="font-display text-base font-semibold text-foreground mb-1">
          Jurisdiction
        </h2>
        <p className="font-sans text-xs text-muted-foreground mb-4">
          Leave the country on &ldquo;Not regulated&rdquo; for an unregulated client. Setting it
          turns on the compliance gate:
          every piece this workspace produces enters an approval queue, and publishing is
          blocked until an independent human approves it.
        </p>

        <div className="space-y-4">
          {/* ENG-404 U4 (R5, KD4) — dropdowns, never free text. The value stored here is the rules
              LOOKUP KEY; a typed one that matches no rulebook is what left the only regulated
              client in production unable to resolve its rules at all. */}
          <JurisdictionPairPicker
            workspaceId={workspaceId}
            value={config.jurisdiction}
            onChange={(pair) =>
              setConfig((p) => ({
                ...p,
                jurisdiction: pair?.jurisdictionKey ?? null,
                regulator: pair?.regulatorName ?? null,
              }))
            }
          />
          <div>
            <Label className="font-sans text-sm mb-1.5 block">Data residency region</Label>
            <Input
              value={config.dataResidencyRegion ?? ''}
              onChange={(e) =>
                setConfig((p) => ({ ...p, dataResidencyRegion: e.target.value }))
              }
              placeholder="e.g. me-central-1"
            />
          </div>
          <div className="flex items-center justify-between pt-1">
            <div>
              <Label className="font-sans text-sm">Brand pack ready</Label>
              <p className="font-sans text-xs text-muted-foreground mt-0.5">
                The client&rsquo;s disclaimers and approved wording are in place.
              </p>
            </div>
            <Switch
              checked={config.brandPackReady}
              onCheckedChange={(checked) =>
                setConfig((p) => ({ ...p, brandPackReady: checked }))
              }
            />
          </div>
        </div>
      </section>

      <section className="bg-card border rounded-lg p-5">
        <h2 className="font-display text-base font-semibold text-foreground mb-1">Approvers</h2>
        <p className="font-sans text-xs text-muted-foreground mb-4">
          Who may give the binding approval. An approver cannot approve their own work —
          separation of duties is enforced in the database, not just here. A regulated
          workspace with no approver can never publish anything.
        </p>

        {/* ENG-288 — TWO is the working minimum, and the route only enforces ONE.
            `gate.ts` refuses an approver who is the piece's creator or last editor, so a single
            approver cannot clear their own work — and on a small team the approvers are the authors.
            One approver is therefore the configuration that PASSES validation and still cannot publish
            anything that person wrote. It is valid only when they never write; nothing distinguishes
            the two cases, so this warns and the operator judges. Daman Markets needed two. */}
        {config.jurisdiction && config.approvers.length < 2 && (
          <div className="mb-4 rounded-md border border-warning/30 bg-warning/[0.08] p-3 font-sans text-xs text-warning">
            {config.approvers.length === 0 ? (
              <>
                <strong>With no approver, nothing in this workspace can ever publish.</strong> A
                regulated piece needs an independent approval, and there is nobody who can give one.
              </>
            ) : (
              <>
                <strong>One approver is usually not enough.</strong> They cannot approve their own
                work, so anything they write or last edit will be unpublishable. Add a second unless
                this person never writes for this client.
              </>
            )}
          </div>
        )}

        <Separator className="mb-4" />

        <div className="space-y-3">
          {staff.length === 0 && (
            <p className="font-sans text-sm text-muted-foreground">
              No staff members found.
            </p>
          )}
          {staff.map((member) => {
            const role = approverRole(member.id)
            return (
              <div key={member.id} className="flex items-center justify-between gap-3">
                <span className="font-sans text-sm text-foreground">
                  {member.display_name || member.name || member.id}
                </span>
                <div className="flex gap-1.5">
                  {APPROVER_ROLES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setApprover(member.id, role === r ? null : r)}
                      className={`font-sans text-xs rounded-md border px-2.5 py-1 transition-colors ${
                        role === r
                          ? 'border-primary bg-primary/5 text-foreground font-medium'
                          : 'border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {ROLE_LABELS[r]}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>

        {isRegulated && config.approvers.length === 0 && (
          <p className="font-sans text-xs text-destructive mt-4">
            A regulated workspace needs at least one approver, or nothing in it can ever
            publish.
          </p>
        )}
      </section>

      <div className="flex justify-end">
        <Button
          onClick={handleSave}
          disabled={saving || (isRegulated && config.approvers.length === 0)}
          className="min-w-[120px]"
        >
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </div>
    </div>
  )
}
