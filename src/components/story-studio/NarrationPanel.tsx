'use client'

import { useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Mic, FileText, Copy, Check, Play, Square, RefreshCw } from 'lucide-react'
import { ExpandableText } from './ExpandableText'
import {
  STORY_NARRATION_VOICES, DEFAULT_NARRATION_VOICE,
  type StorySceneWithMeta, type NarrationVoice, type NarrationStatus,
} from '@/types/story-studio'

// Finalize-step panel: voice the scene scripts (continuous narration that bridges
// the shots) and download the agent-handover assembly prompt. The full stitch runs
// on the user's own laptop via that prompt — no server/VPS render.
export function NarrationPanel({ episodeId, projectId, scenes, setScenes, initialVoice, sceneIdsWithShots }: {
  episodeId: string
  projectId: string
  scenes: StorySceneWithMeta[]
  setScenes: Dispatch<SetStateAction<StorySceneWithMeta[]>>
  initialVoice: NarrationVoice | null
  // scenes that have ≥1 shot — only these have a locked video length to fit the
  // narration to. Voicing a scene before it's storyboarded would size the audio
  // to a guess, so the button is gated until every scripted scene is covered.
  sceneIdsWithShots: Set<string>
}) {
  const [voiceId, setVoiceId] = useState(initialVoice?.voiceId ?? DEFAULT_NARRATION_VOICE.voiceId)
  const [generating, setGenerating] = useState(false)
  const [loadingPrompt, setLoadingPrompt] = useState(false)
  const [promptText, setPromptText] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  // play-all sequencer: index into voicedScenes, or null when not playing.
  const [playAllIndex, setPlayAllIndex] = useState<number | null>(null)
  // scene id whose spoken script is being regenerated (the decouple), or null.
  const [rewritingId, setRewritingId] = useState<string | null>(null)
  // scene ids currently being voiced (per-scene or batch), for button spinners.
  const [voicingIds, setVoicingIds] = useState<Set<string>>(new Set())

  const withScript = scenes.filter(s => s.script_text?.trim())
  const voiced = withScript.filter(s => s.narration_status === 'ready').length
  // scenes that still need voicing (never voiced, or re-scripted → reset). The
  // primary button targets only these so good takes aren't needlessly re-TTS'd.
  const unvoicedIds = withScript.filter(s => s.narration_status !== 'ready').map(s => s.id)
  // scripted scenes that aren't storyboarded yet → their video length isn't
  // locked, so narration can't be fit-checked. Gate voicing until none remain.
  const unstoryboarded = withScript.filter(s => !sceneIdsWithShots.has(s.id))
  const blockedByStoryboard = unstoryboarded.length > 0
  // ready scenes with audio, in narrative order — drives the preview players.
  const voicedScenes = scenes
    .filter(s => s.narration_status === 'ready' && !!s.narration_audio_url)
    .sort((a, b) => a.scene_number - b.scene_number)

  function togglePlayAll() {
    setPlayAllIndex(i => (i === null ? 0 : null))
  }
  function onPlayAllEnded() {
    setPlayAllIndex(i => {
      if (i === null) return null
      const next = i + 1
      return next < voicedScenes.length ? next : null
    })
  }

  async function changeVoice(v: string) {
    const prev = voiceId
    setVoiceId(v)
    try {
      const res = await fetch(`/api/story-studio/projects/${projectId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ narrationVoice: { type: 'stock', voiceId: v } }),
      })
      if (!res.ok) {
        setVoiceId(prev) // revert — narration synthesis reads the voice from the DB
        toast.error('Could not save the narrator voice — please try again')
      }
    } catch {
      setVoiceId(prev)
      toast.error('Could not save the narrator voice — please try again')
    }
  }

  // Voice a set of scenes. `targetIds` omitted → voice every scripted scene
  // (a full re-voice); otherwise only the named scenes (e.g. the un-voiced ones
  // or a single re-scripted scene), so good takes aren't re-TTS'd.
  async function generate(targetIds?: string[]) {
    const ids = targetIds ?? withScript.map(s => s.id)
    if (ids.length === 0) return
    const idSet = new Set(ids)
    setGenerating(true)
    setVoicingIds(idSet)
    setPlayAllIndex(null) // stop any preview; the audio is about to change
    setScenes(prev => prev.map(s => (idSet.has(s.id) ? { ...s, narration_status: 'generating' } : s)))
    try {
      const res = await fetch(`/api/story-studio/episodes/${episodeId}/narration`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneIds: ids }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Voiceover failed')
        setScenes(prev => prev.map(s => (idSet.has(s.id) && s.narration_status === 'generating' ? { ...s, narration_status: 'none' } : s)))
        return
      }
      const results = json.results as { sceneId: string; status: NarrationStatus; audioUrl?: string }[]
      const byId = new Map(results.map(r => [r.sceneId, r]))
      setScenes(prev => prev.map(s => {
        const r = byId.get(s.id)
        return r ? { ...s, narration_status: r.status, narration_audio_url: r.audioUrl ?? s.narration_audio_url } : s
      }))
      const ok = results.filter(r => r.status === 'ready').length
      if (ok === 0) toast.error('Voiceover failed — please retry')
      else toast.success(`Voiced ${ok} scene${ok === 1 ? '' : 's'}`)
    } catch {
      toast.error('Network error — please retry')
      setScenes(prev => prev.map(s => (idSet.has(s.id) && s.narration_status === 'generating' ? { ...s, narration_status: 'none' } : s)))
    } finally {
      setGenerating(false)
      setVoicingIds(new Set())
    }
  }

  // The decouple: rewrite ONLY this scene's spoken script (visuals/shots stay
  // put), sized to its real shot timing. Resets its narration → re-voice needed.
  async function rewriteScript(scene: StorySceneWithMeta) {
    setRewritingId(scene.id)
    try {
      const res = await fetch(`/api/story-studio/scenes/${scene.id}/script`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Could not rewrite the script')
        return
      }
      setScenes(prev => prev.map(s => (s.id === scene.id ? { ...s, ...json.scene } : s)))
      toast.success(`Rewrote Scene ${scene.scene_number}'s script — re-voice to hear it`)
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setRewritingId(null)
    }
  }

  async function openPrompt() {
    setLoadingPrompt(true)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episodeId}/handover`)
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
      setLoadingPrompt(false)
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
    <div className="mb-4 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">Voiceover &amp; final assembly</p>
          <p className="text-xs text-muted-foreground">
            {voiced}/{withScript.length} scenes voiced · narration bridges the shots in the final cut
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={voiceId} onChange={e => changeVoice(e.target.value)} disabled={generating}
            title="Narrator voice"
            className="rounded-md border border-border bg-background px-2 py-2 text-xs text-foreground"
          >
            {STORY_NARRATION_VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
          {/* Primary: voice only the scenes that need it (un-voiced / re-scripted).
              When everything's already voiced it becomes a full re-voice. */}
          {unvoicedIds.length > 0 ? (
            <Button
              variant="outline" onClick={() => generate(unvoicedIds)}
              disabled={generating || blockedByStoryboard}
              title={blockedByStoryboard ? 'Storyboard every scene first — narration is sized to the shot timing' : 'Voice the scenes that aren’t voiced yet'}
            >
              {generating ? <Spinner className="mr-2 h-4 w-4" /> : <Mic className="mr-2 h-4 w-4" />}
              {voiced > 0 ? `Voice ${unvoicedIds.length} remaining` : 'Generate voiceover'}
            </Button>
          ) : (
            <Button
              variant="outline" onClick={() => generate()}
              disabled={generating || withScript.length === 0 || blockedByStoryboard}
            >
              {generating ? <Spinner className="mr-2 h-4 w-4" /> : <Mic className="mr-2 h-4 w-4" />}
              Re-voice all
            </Button>
          )}
          {voiced > 0 && unvoicedIds.length > 0 && (
            <Button
              variant="ghost" onClick={() => generate()}
              disabled={generating || blockedByStoryboard}
              title="Re-voice every scene, including ones already voiced"
            >
              Re-voice all
            </Button>
          )}
          <Button variant="outline" onClick={openPrompt} disabled={loadingPrompt}>
            {loadingPrompt ? <Spinner className="mr-2 h-4 w-4" /> : <FileText className="mr-2 h-4 w-4" />}
            Preview &amp; copy prompt
          </Button>
        </div>
      </div>
      {blockedByStoryboard ? (
        <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-500">
          Storyboard {unstoryboarded.length === 1 ? 'scene' : 'scenes'} {unstoryboarded.map(s => s.scene_number).join(', ')} before voicing — narration is sized to each scene&apos;s shot timing, which isn&apos;t locked until it has shots.
        </p>
      ) : (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Stitch the final film on your own computer: the assembly prompt includes a package preflight + every clip and voice link, for a coding agent to run locally. No server render.
        </p>
      )}

      {/* Per-scene narration: read each scene's spoken script, rewrite JUST the
          script (the decouple — visuals stay put), and preview/scrub the voiced
          audio. Play-all sequences the voiced scenes in order. */}
      {withScript.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">Scene narration</p>
            {voicedScenes.length > 0 && (
              <Button variant="ghost" size="sm" onClick={togglePlayAll} disabled={generating}>
                {playAllIndex !== null ? <Square className="mr-2 h-3.5 w-3.5" /> : <Play className="mr-2 h-3.5 w-3.5" />}
                {playAllIndex !== null && voicedScenes[playAllIndex]
                  ? `Playing Scene ${voicedScenes[playAllIndex].scene_number}…`
                  : `Play all (${voicedScenes.length})`}
              </Button>
            )}
          </div>
          {playAllIndex !== null && voicedScenes[playAllIndex] && (
            // keyed by index so changing src remounts and autoplays the next scene
            <audio
              key={playAllIndex}
              src={voicedScenes[playAllIndex].narration_audio_url!}
              autoPlay
              controls
              onEnded={onPlayAllEnded}
              className="h-9 w-full"
            />
          )}
          <ul className="space-y-2">
            {withScript
              .slice()
              .sort((a, b) => a.scene_number - b.scene_number)
              .map(s => {
                const rewriting = rewritingId === s.id
                return (
                  <li key={s.id} className="rounded-md border border-border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-muted-foreground">Scene {s.scene_number}</span>
                      <div className="flex items-center gap-2">
                        {s.narration_status === 'ready' ? (
                          <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-500">voiced</span>
                        ) : s.narration_status === 'generating' ? (
                          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground"><Spinner className="h-3 w-3" /> voicing…</span>
                        ) : (
                          <span className="text-[10px] text-amber-700 dark:text-amber-500">not voiced</span>
                        )}
                        <Button
                          variant="ghost" size="sm" className="h-7"
                          disabled={generating || rewriting || !sceneIdsWithShots.has(s.id)}
                          onClick={() => generate([s.id])}
                          title={!sceneIdsWithShots.has(s.id)
                            ? 'Storyboard this scene first — narration is sized to its shot timing'
                            : s.narration_status === 'ready' ? 'Re-voice just this scene' : 'Voice just this scene'}
                        >
                          {voicingIds.has(s.id) ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <Mic className="mr-1.5 h-3.5 w-3.5" />}
                          {s.narration_status === 'ready' ? 'Re-voice' : 'Voice'}
                        </Button>
                        <Button
                          variant="ghost" size="sm" className="h-7"
                          disabled={rewriting || generating}
                          onClick={() => rewriteScript(s)}
                          title="Rewrite only the spoken script for this scene (sized to its shot timing). Visuals and shots are untouched; you'll need to re-voice."
                        >
                          {rewriting ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                          Rewrite script
                        </Button>
                      </div>
                    </div>
                    <ExpandableText text={s.script_text ?? ''} className="mt-1 text-[11px] text-muted-foreground" clampThreshold={120} />
                    {s.narration_status === 'ready' && s.narration_audio_url && (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <audio controls preload="metadata" src={s.narration_audio_url} className="mt-1.5 h-8 w-full" />
                    )}
                  </li>
                )
              })}
          </ul>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col">
          <DialogHeader>
            <DialogTitle>Assembly prompt</DialogTitle>
            <DialogDescription>
              Copy this and paste it into a coding agent (e.g. Claude Code) on your laptop. It checks for the right packages, then stitches your clips + voiceover into the final film locally.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span>Works with</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><ClaudeMark className="h-3.5 w-3.5" /> Claude Code</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><OpenAIMark className="h-3.5 w-3.5" /> Codex</span>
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
    </div>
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
