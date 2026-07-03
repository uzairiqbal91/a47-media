'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { FileText, Copy, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'

// Copy-prompt dialog for a finished reel. Mirrors Story Studio's NarrationPanel handover
// dialog: fetch the markdown assembly prompt, show it, copy it. The final stitch runs on
// the user's own laptop with a coding agent (Claude Code / Codex) + ffmpeg — no server render.
export function ReelHandoverPanel({ reelId, className }: { reelId: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [promptText, setPromptText] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  async function openPrompt() {
    setLoading(true)
    try {
      const res = await fetch(`/api/reels/${reelId}/handover`)
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast.error(j.error ?? 'Could not build the assembly prompt')
        return
      }
      setPromptText(await res.text())
      setCopied(false)
      setOpen(true)
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setLoading(false)
    }
  }

  async function copyPrompt() {
    if (!promptText) return
    try {
      await navigator.clipboard.writeText(promptText)
      setCopied(true)
      toast.success('Copied — paste it into a coding agent on your laptop')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not access clipboard — select the text and copy manually')
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={openPrompt} disabled={loading} className={className}>
        {loading ? <Spinner className="mr-2 h-4 w-4" /> : <FileText className="mr-2 h-4 w-4" />}
        Preview &amp; copy prompt
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col">
          <DialogHeader>
            <DialogTitle>Assembly prompt</DialogTitle>
            <DialogDescription>
              Copy this and paste it into a coding agent (e.g. Claude Code) on your laptop. It checks for
              the right packages, then stitches your presenter, b-roll, and voiceover into the final reel
              locally with ffmpeg. No server render.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span>Works with</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><ClaudeMark className="h-3.5 w-3.5" /> Claude Code</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><OpenAIMark className="h-3.5 w-3.5" /> Codex</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">+ ffmpeg</span>
            </div>
            <Button size="sm" onClick={copyPrompt}>
              {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
              {copied ? 'Copied' : 'Copy prompt'}
            </Button>
          </div>
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-foreground">
            {promptText}
          </pre>
        </DialogContent>
      </Dialog>
    </>
  )
}

// Brand marks (monochrome, inherit currentColor) for the agent-compatibility row.
function ClaudeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-label="Claude" role="img">
      <path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.541Zm-.3712 10.2232 2.2932-5.9456 2.2932 5.9456Z" />
    </svg>
  )
}

function OpenAIMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-label="OpenAI Codex" role="img">
      <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0805.0805 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654 2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
    </svg>
  )
}
