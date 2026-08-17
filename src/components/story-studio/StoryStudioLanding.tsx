'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Clapperboard, MoreHorizontal, Pencil, PlayCircle, Trash2, Sparkles } from 'lucide-react'
import { StorySequencePlayer, type SequenceClip } from './StorySequencePlayer'
import {
  GENRE_LABELS, IDEA_MAX_CHARS, IDEA_MIN_CHARS, STORY_GENRES,
  DRAMA_SUBGENRES, DRAMA_SUBGENRE_LABELS, CUSTOM_SUBGENRE_LABEL_MAX, SUBGENRE_GUIDANCE_MAX,
  STORY_VISUAL_STYLES, VISUAL_STYLE_LABELS, DEFAULT_VISUAL_STYLE,
  STORY_LANGUAGES, LANGUAGE_LABELS, DEFAULT_LANGUAGE,
  STORY_ASPECT_RATIOS, ASPECT_RATIO_LABELS, DEFAULT_ASPECT_RATIO,
  type StoryGenre, type StoryLanguage, type VisualStyle, type StoryAspectRatio, type WizardStep,
} from '@/types/story-studio'

interface ProjectListItem {
  id: string
  name: string
  genre: StoryGenre
  /** Drives the sequence player's box so it matches the ratio the shots rendered in. */
  aspect_ratio?: string | null
  created_at: string
  updated_at: string
  story_episodes: Array<{ id: string; episode_number: number; current_step: WizardStep }>
}

// Sentinel for the "Custom…" drama-type option (vs a built-in enum key).
const CUSTOM_SUBGENRE = '__custom__'

const STEP_LABELS: Record<WizardStep, string> = {
  idea: 'Idea',
  brief: 'Brief',
  beats: 'Beat sheet',
  script: 'Script',
  references: 'Characters & world',
  storyboard: 'Storyboard',
  shots: 'Rendering shots',
  done: 'Complete',
}

export function StoryStudioLanding({ initialProjects }: { initialProjects: ProjectListItem[] }) {
  const router = useRouter()
  const [projects, setProjects] = useState(initialProjects)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [genre, setGenre] = useState<StoryGenre | ''>('')
  // built-in enum key, the '__custom__' sentinel, or '' (generic drama)
  const [subGenre, setSubGenre] = useState<string>('')
  const [customLabel, setCustomLabel] = useState('')
  const [customRecipe, setCustomRecipe] = useState('')
  const [draftingRecipe, setDraftingRecipe] = useState(false)
  const customMode = subGenre === CUSTOM_SUBGENRE
  const [visualStyle, setVisualStyle] = useState<VisualStyle>(DEFAULT_VISUAL_STYLE)
  const [language, setLanguage] = useState<StoryLanguage>(DEFAULT_LANGUAGE)
  const [aspectRatio, setAspectRatio] = useState<StoryAspectRatio>(DEFAULT_ASPECT_RATIO)
  const [generateAudio, setGenerateAudio] = useState(true)
  const [ideaText, setIdeaText] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  // R13 — watching the rendered shots, reachable from the list itself.
  const [loadingClipsFor, setLoadingClipsFor] = useState<string | null>(null)
  const [sequence, setSequence] = useState<{ clips: SequenceClip[]; aspectRatio: string | null } | null>(null)

  // a custom drama type needs a name before we can create (the recipe is optional —
  // a bare label still works, the model infers the conventions).
  const customNeedsLabel = genre === 'fictional_drama' && customMode && !customLabel.trim()
  const canCreate = name.trim().length > 0 && genre !== '' && ideaText.trim().length >= IDEA_MIN_CHARS && !customNeedsLabel

  // Draft the storytelling recipe for the custom type (AI, editable). Optional.
  async function draftRecipe() {
    if (!customLabel.trim() || draftingRecipe) return
    setDraftingRecipe(true)
    setCreateError(null)
    try {
      const res = await fetch('/api/story-studio/subgenre-recipe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: customLabel.trim(), ideaText: ideaText.trim() || undefined }),
      })
      const json = await res.json()
      if (!res.ok || !json.recipe) { setCreateError(json.error ?? 'Could not draft a recipe — please retry'); return }
      setCustomRecipe(json.recipe)
    } catch {
      setCreateError('Network error — please retry')
    } finally {
      setDraftingRecipe(false)
    }
  }

  async function handleCreate() {
    if (!canCreate || creating) return
    setCreating(true)
    setCreateError(null)
    try {
      const res = await fetch('/api/story-studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(), genre, ideaText: ideaText.trim(), visualStyle, language, generateAudio, aspectRatio,
          ...(genre === 'fictional_drama'
            ? customMode
              ? (customLabel.trim() ? { subGenre: customLabel.trim(), subGenreGuidance: customRecipe.trim() || undefined } : {})
              : (subGenre ? { subGenre } : {})
            : {}),
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setCreateError(json.error ?? 'Failed to create project')
        return
      }
      router.push(`/dashboard/story-studio/${json.project.id}`)
    } catch {
      setCreateError('Network error — please try again')
    } finally {
      setCreating(false)
    }
  }

  async function handleRename(id: string) {
    const newName = renameValue.trim()
    setRenamingId(null)
    if (!newName) return
    const prev = projects
    setProjects(p => p.map(x => (x.id === id ? { ...x, name: newName } : x)))
    const res = await fetch(`/api/story-studio/projects/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    })
    if (!res.ok) {
      setProjects(prev)
      toast.error('Could not rename the project — reverted.')
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this project? The project, script, storyboard, and shots are removed and the media is moved to an archive folder. This cannot be undone from the app.')) return
    const prev = projects
    setProjects(p => p.filter(x => x.id !== id))
    const res = await fetch(`/api/story-studio/projects/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      // The optimistic removal is reverted; tell the user it did NOT delete
      // (otherwise it silently reappears and looks like a glitch).
      setProjects(prev)
      const msg = await res.json().then(j => j.error).catch(() => null)
      toast.error(msg ?? 'Could not delete the project — it’s still here.')
    }
  }

  /**
   * Open the sequence player for a project's finished shots.
   *
   * The list's server query carries no shots, so this reads the episode's live state —
   * the same endpoint the wizard and the canvas re-hydrate from — and keeps only the
   * completed ones, in narrative order (scene → shot).
   */
  async function handleWatch(project: ProjectListItem) {
    const episodeId = project.story_episodes[0]?.id
    if (!episodeId) {
      toast.error('This story has no episode yet.')
      return
    }

    setLoadingClipsFor(project.id)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episodeId}/state`)
      if (!res.ok) throw new Error('state fetch failed')
      const data = await res.json() as {
        scenes: Array<{ id: string; scene_number: number }>
        shots: Array<{ id: string; scene_id: string; shot_number: number; video_status: string | null; video_url: string | null }>
      }

      const sceneOrder = new Map((data.scenes ?? []).map(s => [s.id, s.scene_number]))
      const clips: SequenceClip[] = (data.shots ?? [])
        .filter(s => s.video_status === 'completed' && s.video_url)
        .map(s => ({
          id: s.id,
          url: s.video_url!,
          sceneNumber: sceneOrder.get(s.scene_id) ?? 0,
          shotNumber: s.shot_number,
        }))
        .sort((a, b) => a.sceneNumber - b.sceneNumber || a.shotNumber - b.shotNumber)

      if (clips.length === 0) {
        toast.error('Nothing has rendered yet for this story.')
        return
      }
      setSequence({ clips, aspectRatio: project.aspect_ratio ?? null })
    } catch {
      toast.error('Could not load this story’s shots.')
    } finally {
      setLoadingClipsFor(null)
    }
  }

  return (
    // No inner gutter below `sm` — `<main>`'s own `px-4` is the phone gutter, and a
    // second one leaves 240px of content on a 320px screen. Desktop is unchanged.
    <div className="mx-auto w-full max-w-5xl px-0 py-4 sm:px-6 lg:py-8">
      <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-serif text-3xl text-foreground">Story Studio</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Turn an idea, brief, or chapter into a multi-shot vertical video — script, characters, storyboard, and clips.
          </p>
        </div>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button>
              <Clapperboard className="mr-2 h-4 w-4" />
              New story
            </Button>
          </DialogTrigger>
          <DialogContent className="grid-rows-[auto_1fr_auto] max-h-[90vh] sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>New story project</DialogTitle>
            </DialogHeader>
            <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
              <div className="space-y-1.5">
                <Label htmlFor="story-name">Project name</Label>
                <Input
                  id="story-name"
                  value={name}
                  maxLength={100}
                  placeholder="e.g. Latte Fortunes — Ep. 1"
                  onChange={e => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Genre</Label>
                <Select
                  value={genre}
                  onValueChange={v => { setGenre(v as StoryGenre); if (v !== 'fictional_drama') setSubGenre('') }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose how the story should be written" />
                  </SelectTrigger>
                  <SelectContent>
                    {STORY_GENRES.map(g => (
                      <SelectItem key={g} value={g}>{GENRE_LABELS[g]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {genre === 'fictional_drama' && (
                <div className="space-y-1.5">
                  <Label>Drama type <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Select value={subGenre} onValueChange={setSubGenre}>
                    <SelectTrigger>
                      <SelectValue placeholder="Generic drama — or pick a vertical-drama style" />
                    </SelectTrigger>
                    <SelectContent>
                      {DRAMA_SUBGENRES.map(s => (
                        <SelectItem key={s} value={s}>{DRAMA_SUBGENRE_LABELS[s]}</SelectItem>
                      ))}
                      <SelectItem value={CUSTOM_SUBGENRE}>✨ Custom drama type…</SelectItem>
                    </SelectContent>
                  </Select>
                  {!customMode && (
                    <p className="text-xs text-muted-foreground">Tunes the beat structure to that style&apos;s conventions (e.g. revenge reveals, regression dramatic irony). Leave blank for generic drama.</p>
                  )}
                  {customMode && (
                    <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="custom-drama-label">Name your drama type</Label>
                        <Input
                          id="custom-drama-label"
                          value={customLabel}
                          maxLength={CUSTOM_SUBGENRE_LABEL_MAX}
                          placeholder="e.g. Sports underdog, Courtroom redemption, Heist betrayal"
                          onChange={e => setCustomLabel(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="custom-drama-recipe">Storytelling recipe <span className="font-normal text-muted-foreground">(optional)</span></Label>
                          <Button type="button" variant="outline" size="sm" onClick={draftRecipe} disabled={!customLabel.trim() || draftingRecipe}>
                            {draftingRecipe ? <Spinner className="mr-1.5 h-3.5 w-3.5" /> : <Sparkles className="mr-1.5 h-3.5 w-3.5" />}
                            {customRecipe ? 'Re-draft' : 'Draft for me'}
                          </Button>
                        </div>
                        <Textarea
                          id="custom-drama-recipe"
                          value={customRecipe}
                          minRows={4}
                          maxRows={14}
                          expandLabel="Edit story-type recipe"
                          maxLength={SUBGENRE_GUIDANCE_MAX}
                          placeholder="The setup → the charged/escalating beats → the payoff that defines this type. Click ‘Draft for me’ to generate it from the name, then edit."
                          onChange={e => setCustomRecipe(e.target.value)}
                        />
                        <p className="text-xs text-muted-foreground">This recipe drives the beats, casting and payoff — just like the built-in types. A name alone works too; the recipe makes it sharper.</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="space-y-1.5">
                <Label>Visual style</Label>
                <Select value={visualStyle} onValueChange={v => setVisualStyle(v as VisualStyle)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STORY_VISUAL_STYLES.map(s => (
                      <SelectItem key={s} value={s}>{VISUAL_STYLE_LABELS[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Locks the art direction across every character, location, and shot. You can change it at the Characters &amp; world step.</p>
              </div>
              <div className="space-y-1.5">
                <Label>Orientation</Label>
                <Select value={aspectRatio} onValueChange={v => setAspectRatio(v as StoryAspectRatio)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STORY_ASPECT_RATIOS.map(r => (
                      <SelectItem key={r} value={r}>{ASPECT_RATIO_LABELS[r]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Applies to every render — references, keyframes, and video. Set it now; it can&apos;t be changed later without regenerating.</p>
              </div>
              <div className="space-y-1.5">
                <Label>Spoken language</Label>
                <Select value={language} onValueChange={v => setLanguage(v as StoryLanguage)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STORY_LANGUAGES.map(l => (
                      <SelectItem key={l} value={l}>{LANGUAGE_LABELS[l]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">The dialogue/narration script is written in this language (the voiceover). Visuals stay unaffected.</p>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                <div className="space-y-0.5">
                  <Label htmlFor="story-audio">Generate audio</Label>
                  <p className="text-xs text-muted-foreground">Render clips with native sound (ambience, effects, and any spoken audio the model produces). Turn off for silent clips.</p>
                </div>
                <Switch id="story-audio" checked={generateAudio} onCheckedChange={setGenerateAudio} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="story-idea">Story idea, script, or chapter</Label>
                <Textarea
                  id="story-idea"
                  value={ideaText}
                  minRows={6}
                  maxRows={20}
                  expandLabel="Edit story idea"
                  maxLength={IDEA_MAX_CHARS}
                  placeholder="One line is enough — or paste a full script or novel chapter (up to 50,000 characters)."
                  onChange={e => setIdeaText(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {ideaText.trim().length < IDEA_MIN_CHARS
                    ? `At least ${IDEA_MIN_CHARS} characters`
                    : `${ideaText.length.toLocaleString()} / ${IDEA_MAX_CHARS.toLocaleString()}`}
                </p>
              </div>
              {createError && <p className="text-sm text-destructive">{createError}</p>}
            </div>
            <DialogFooter>
              <Button onClick={handleCreate} disabled={!canCreate || creating}>
                {creating ? <Spinner className="mr-2 h-4 w-4" /> : null}
                Create & start
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {projects.length === 0 ? (
        <div className="mt-16 flex flex-col items-center text-center">
          <Clapperboard className="h-10 w-10 text-muted-foreground" />
          <p className="mt-4 font-serif text-xl text-foreground">No stories yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Start with a one-line idea or paste a full chapter — the studio walks you from beats to rendered clips.
          </p>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-border">
          {projects.map(project => {
            const episode = project.story_episodes[0]
            const step = episode?.current_step ?? 'idea'
            return (
              // Wraps below `lg`: the title, two badges, a watch control and the actions
              // menu do not fit one 320px row. Desktop keeps its single line.
              <li key={project.id} className="group flex flex-wrap items-center gap-x-4 gap-y-2 py-4 lg:flex-nowrap">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 basis-full flex-col items-start py-1 text-left lg:basis-auto"
                  onClick={() => router.push(`/dashboard/story-studio/${project.id}`)}
                >
                  {renamingId === project.id ? (
                    <Input
                      autoFocus
                      value={renameValue}
                      maxLength={100}
                      className="h-8 max-w-xs"
                      onChange={e => setRenameValue(e.target.value)}
                      onBlur={() => handleRename(project.id)}
                      onKeyDown={e => { if (e.key === 'Enter') handleRename(project.id) }}
                      onClick={e => e.stopPropagation()}
                    />
                  ) : (
                    <span className="truncate text-base font-medium text-foreground group-hover:underline">
                      {project.name}
                    </span>
                  )}
                  <span className="mt-0.5 text-xs text-muted-foreground">
                    Updated {new Date(project.updated_at).toLocaleDateString()}
                  </span>
                </button>
                <Badge variant="secondary">{GENRE_LABELS[project.genre]}</Badge>
                <Badge variant={step === 'done' ? 'default' : 'outline'}>{STEP_LABELS[step]}</Badge>
                {/* R13 — playing the shots that have rendered is the only "watch" this
                    product offers for a story, and on a phone the editing surfaces that
                    normally host the player are handed off. So it lives on the list. */}
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-[44px] lg:min-h-0"
                  onClick={() => handleWatch(project)}
                  disabled={loadingClipsFor === project.id}
                >
                  {loadingClipsFor === project.id
                    ? <Spinner className="mr-1.5 h-3.5 w-3.5" />
                    : <PlayCircle className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                  Watch
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Project actions"
                      className="h-11 w-11 lg:h-9 lg:w-9"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => { setRenamingId(project.id); setRenameValue(project.name) }}>
                      <Pencil className="mr-2 h-4 w-4" /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem className="text-destructive" onClick={() => handleDelete(project.id)}>
                      <Trash2 className="mr-2 h-4 w-4" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )
          })}
        </ul>
      )}

      {sequence && (
        <StorySequencePlayer
          clips={sequence.clips}
          aspectRatio={sequence.aspectRatio}
          onClose={() => setSequence(null)}
        />
      )}
    </div>
  )
}
