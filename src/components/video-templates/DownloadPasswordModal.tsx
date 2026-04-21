'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface DownloadPasswordModalProps {
  open: boolean
  templateId: string | null
  templateName?: string
  onClose: () => void
}

export function DownloadPasswordModal({ open, templateId, templateName, onClose }: DownloadPasswordModalProps) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(false)

  function handleClose() {
    setPassword('')
    setError('')
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!templateId) return
    setIsLoading(true)
    setError('')

    try {
      const res = await fetch('/api/internal-templates/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId, password }),
      })

      if (res.ok) {
        const { downloadUrl } = await res.json()
        // Trigger <a download> click — avoids popup blocker from window.open in async context
        const a = document.createElement('a')
        a.href = downloadUrl
        a.download = ''
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error ?? 'Download failed')
      }
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-display">
            Download {templateName ?? 'Template'}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          <div className="space-y-1.5">
            <label htmlFor="dl-password" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide font-sans">
              Access password
            </label>
            <input
              id="dl-password"
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError('') }}
              placeholder="Enter password"
              autoFocus
              className="w-full h-10 px-3 rounded-lg border border-border bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
            {error && (
              <p className="text-xs text-destructive font-sans">{error}</p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={handleClose} disabled={isLoading}>
              Cancel
            </Button>
            <Button type="submit" disabled={!password || isLoading}>
              <Download className="w-4 h-4 mr-1.5" />
              {isLoading ? 'Downloading…' : 'Download'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
