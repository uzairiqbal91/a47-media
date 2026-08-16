'use client'

import { useState, useCallback } from 'react'
import { toast } from 'sonner'
import { Loader2, Link as LinkIcon, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

// Paper-Explainer input flow (U9): paste a news URL → fetch + draft (extract → suitability gate →
// 7-beat script), review the drafted script, provide a custom ElevenLabs voice id, then generate.
// Generation runs the cutsheet → stills → contact-sheet gate (approved separately in the history).

interface Suitability {
  ok: boolean
  reason: string
  signals: { numbers: boolean; conflict: boolean; stakes: boolean }
}

export function PaperExplainerForm({ onSubmitted }: { onSubmitted: (reel: { id: string; script: string }) => void }) {
  const [url, setUrl] = useState('')
  const [fetching, setFetching] = useState(false)
  const [title, setTitle] = useState<string | undefined>()
  const [script, setScript] = useState('')
  const [suitability, setSuitability] = useState<Suitability | null>(null)
  const [rejected, setRejected] = useState<string | null>(null)
  const [voiceId, setVoiceId] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleFetch = useCallback(async () => {
    if (!url.trim()) return toast.error('Paste a news article URL')
    setFetching(true)
    setRejected(null)
    setScript('')
    setSuitability(null)
    try {
      const res = await fetch('/api/reels/from-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      })
      const data = await res.json()
      if (res.status === 422) { setRejected(data.error || 'That article won’t make a good explainer'); return }
      if (!res.ok) { toast.error(data.error || 'Could not read that URL'); return }
      setTitle(typeof data.title === 'string' ? data.title : undefined)
      setScript(typeof data.script === 'string' ? data.script : '')
      setSuitability(data.suitability ?? null)
      toast.success('Drafted — review the script, then generate')
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setFetching(false)
    }
  }, [url])

  const handleGenerate = useCallback(async () => {
    if (!script.trim()) return toast.error('Fetch an article first')
    if (!voiceId.trim()) return toast.error('Paste an ElevenLabs voice ID')
    setSubmitting(true)
    try {
      const res = await fetch('/api/reels/paper-explainer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceUrl: url.trim(), script: script.trim(), elevenlabsVoiceId: voiceId.trim(), title }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not start generation'); return }
      onSubmitted({ id: data.id, script: script.trim() })
      setUrl(''); setScript(''); setSuitability(null); setTitle(undefined)
      toast.success('Generating — you’ll approve the stills before the clips render')
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setSubmitting(false)
    }
  }, [url, script, voiceId, title, onSubmitted])

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <label htmlFor="pe-url" className="text-sm font-medium">News article URL</label>
        <div className="flex gap-2">
          <input
            id="pe-url"
            type="url"
            value={url}
            onChange={e => setUrl(e.target.value)}
            placeholder="https://…/a-finance-or-business-story"
            className="border-editorial-rule w-full rounded-md border bg-background px-3 py-2 text-sm"
          />
          <Button variant="outline" onClick={handleFetch} disabled={fetching || !url.trim()}>
            {fetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <LinkIcon className="h-4 w-4" />}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">We read the page, check it’s worth an explainer, and draft a script.</p>
        {rejected && <p className="text-xs text-amber-700">{rejected}</p>}
      </div>

      {suitability && (
        <p className="text-muted-foreground text-xs">
          Signals — numbers {suitability.signals.numbers ? '✓' : '–'} · conflict {suitability.signals.conflict ? '✓' : '–'} · stakes {suitability.signals.stakes ? '✓' : '–'}
        </p>
      )}

      {script && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="text-primary h-3 w-3" />
            <label htmlFor="pe-script" className="text-sm font-medium">Drafted script — review &amp; edit</label>
          </div>
          <Textarea id="pe-script" value={script} onChange={e => setScript(e.target.value)} minRows={8} maxRows={22} expandLabel="Edit script" />
        </div>
      )}

      <div className="space-y-2">
        <label htmlFor="pe-voice" className="text-sm font-medium">ElevenLabs voice ID</label>
        <input
          id="pe-voice"
          value={voiceId}
          onChange={e => setVoiceId(e.target.value)}
          placeholder="e.g. 21m00Tcm4TlvDq8ikWAM"
          className="border-editorial-rule w-full rounded-md border bg-background px-3 py-2 text-sm font-mono"
        />
        <p className="text-muted-foreground text-xs">A voice available to the A47 ElevenLabs account (public library or a cloned voice).</p>
      </div>

      <Button onClick={handleGenerate} disabled={submitting || !script.trim() || !voiceId.trim()} className="w-full">
        {submitting ? 'Starting…' : 'Generate explainer'}
      </Button>
      <p className="text-muted-foreground text-xs">
        Est. ~40–70 credits (stills + hero clips). You’ll approve the stills before any clip renders.
      </p>
    </div>
  )
}
