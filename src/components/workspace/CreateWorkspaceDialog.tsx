'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { generateSlug } from '@/lib/workspace/workspace-types'
import { Loader2 } from 'lucide-react'

interface LensOption {
  id: string
  name: string
}

interface BrandKitOption {
  id: string
  name: string
}

interface CreateWorkspaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  lenses: LensOption[]
  brandKits: BrandKitOption[]
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  lenses,
  brandKits,
}: CreateWorkspaceDialogProps) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugManual, setSlugManual] = useState(false)
  const [lensId, setLensId] = useState<string>('')
  const [brandKitId, setBrandKitId] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)

  const handleNameChange = (value: string) => {
    setName(value)
    if (!slugManual) {
      setSlug(generateSlug(value))
    }
  }

  const handleSlugChange = (value: string) => {
    setSlugManual(true)
    setSlug(value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return

    setSubmitting(true)
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug || generateSlug(name),
          lens_id: lensId || undefined,
          brand_kit_id: brandKitId || undefined,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || 'Failed to create workspace')
        return
      }

      const { workspace } = await res.json()
      toast.success(`Workspace "${workspace.name}" created`)
      onOpenChange(false)
      resetForm()
      router.push(`/w/${workspace.id}`)
      router.refresh()
    } catch {
      toast.error('Failed to create workspace')
    } finally {
      setSubmitting(false)
    }
  }

  const resetForm = () => {
    setName('')
    setSlug('')
    setSlugManual(false)
    setLensId('')
    setBrandKitId('')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-lg">
            Add Client Workspace
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            Create a workspace to manage a client&apos;s content, brand voice, and AI agent.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="ws-name" className="text-[13px] font-medium">
              Client Name
            </Label>
            <Input
              id="ws-name"
              placeholder="e.g. Fashion Brand X"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              className="text-[13px]"
              autoFocus
            />
          </div>

          {/* Slug */}
          <div className="space-y-1.5">
            <Label htmlFor="ws-slug" className="text-[13px] font-medium">
              URL Slug
            </Label>
            <Input
              id="ws-slug"
              placeholder="fashion-brand-x"
              value={slug}
              onChange={(e) => handleSlugChange(e.target.value)}
              className="text-[13px] font-mono"
            />
            <p className="text-[11px] text-muted-foreground">
              Lowercase letters, numbers, and hyphens only
            </p>
          </div>

          {/* House Lens */}
          <div className="space-y-1.5">
            <Label className="text-[13px] font-medium">House Lens</Label>
            <Select value={lensId} onValueChange={setLensId}>
              <SelectTrigger className="text-[13px]">
                <SelectValue placeholder="Select a lens (optional)" />
              </SelectTrigger>
              <SelectContent>
                {lenses.map((lens) => (
                  <SelectItem key={lens.id} value={lens.id} className="text-[13px]">
                    {lens.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Brand Kit */}
          {brandKits.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-[13px] font-medium">Brand Kit</Label>
              <Select value={brandKitId} onValueChange={setBrandKitId}>
                <SelectTrigger className="text-[13px]">
                  <SelectValue placeholder="Select a brand kit (optional)" />
                </SelectTrigger>
                <SelectContent>
                  {brandKits.map((kit) => (
                    <SelectItem key={kit.id} value={kit.id} className="text-[13px]">
                      {kit.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="text-[13px]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!name.trim() || submitting}
              className="text-[13px]"
            >
              {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Create Workspace
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
