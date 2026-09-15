'use client'

import { useEffect, useRef, useState } from 'react'
import { Extension, Node, type JSONContent, type Range } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import Mention from '@tiptap/extension-mention'
import Suggestion, { exitSuggestion, type SuggestionProps } from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { AUDIO_SCENE_MAX_REFERENCES, type AudioScenePromptPart, type AudioSceneReferenceSelection } from '@/lib/ai/audio-scene-model'
import { AudioReferencePicker } from './AudioReferencePicker'

const referencePluginKey = new PluginKey('audio-reference')
const timingPluginKey = new PluginKey('audio-timing')

export const AudioReferenceNode = Mention.extend({
  name: 'audioReference',
  addAttributes: () => ({ referenceKey: { default: null }, label: { default: 'Audio' } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ['span', { 'data-reference-key': node.attrs.referenceKey, contenteditable: 'false', class: 'rounded bg-primary/10 px-1 text-primary' }, `@${node.attrs.label}`],
  renderText: ({ node }) => `@${node.attrs.label}`,
})

export const AudioTimingNode = Node.create({
  name: 'audioTiming', inline: true, group: 'inline', atom: true,
  addAttributes: () => ({ milliseconds: { default: 0 } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ['span', { contenteditable: 'false', class: 'rounded bg-muted px-1 text-muted-foreground' }, `${(node.attrs.milliseconds / 1000).toFixed(3)}s`],
  renderText: ({ node }) => `${(node.attrs.milliseconds / 1000).toFixed(3)}s`,
})

export function editorToPromptParts(document: JSONContent): AudioScenePromptPart[] {
  const parts: AudioScenePromptPart[] = []
  const appendText = (text: string) => {
    const previous = parts.at(-1)
    if (previous?.type === 'text') previous.text += text
    else if (text) parts.push({ type: 'text', text })
  }
  const visit = (node: JSONContent) => {
    if (node.type === 'text') appendText(node.text ?? '')
    else if (node.type === 'audioReference' && typeof node.attrs?.referenceKey === 'string') parts.push({ type: 'reference', referenceKey: node.attrs.referenceKey })
    else if (node.type === 'audioTiming' && Number.isInteger(node.attrs?.milliseconds)) parts.push({ type: 'timing', milliseconds: node.attrs!.milliseconds })
    else if (node.type === 'hardBreak') appendText('\n')
    else node.content?.forEach((child, index) => { if (node.type === 'doc' && index) appendText('\n'); visit(child) })
  }
  visit(document)
  return parts
}

export function canInsertReference(parts: AudioScenePromptPart[], referenceKey: string): boolean {
  const keys = new Set(parts.flatMap(part => part.type === 'reference' ? [part.referenceKey] : []))
  return keys.has(referenceKey) || keys.size < AUDIO_SCENE_MAX_REFERENCES
}

export interface SoundScenePromptDraft {
  parts: AudioScenePromptPart[]
  references: AudioSceneReferenceSelection[]
  text: string
}

interface Props {
  initialText?: string
  active?: boolean
  timingEnabled?: boolean
  onChange(draft: SoundScenePromptDraft): void
}

export function SoundScenePromptEditor({ active = true, timingEnabled = false, initialText = '', onChange }: Props) {
  const [suggestion, setSuggestion] = useState<{ type: 'reference' | 'timing'; query: string; range: Range } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [timingOpen, setTimingOpen] = useState(false)
  const [milliseconds, setMilliseconds] = useState(0)
  const [error, setError] = useState('')
  const selections = useRef(new Map<string, AudioSceneReferenceSelection>())
  const latestChange = useRef(onChange)
  latestChange.current = onChange
  const suggestionRenderer = (type: 'reference' | 'timing') => () => ({
    onStart: (props: SuggestionProps) => setSuggestion({ type, query: props.query, range: props.range }),
    onUpdate: (props: SuggestionProps) => setSuggestion({ type, query: props.query, range: props.range }),
    onExit: () => setSuggestion(current => current?.type === type ? null : current),
    onKeyDown: ({ event }: { event: KeyboardEvent }) => { if (event.key !== 'Escape') return false; setSuggestion(null); return true },
  })
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: false, blockquote: false, codeBlock: false, bulletList: false, orderedList: false, horizontalRule: false, bold: false, italic: false, strike: false, code: false, link: false, underline: false }),
      AudioReferenceNode.configure({ suggestion: { char: '@', pluginKey: referencePluginKey, render: suggestionRenderer('reference') } }),
      AudioTimingNode,
      Extension.create({ name: 'audioTimingSuggestion', addProseMirrorPlugins() {
        return [Suggestion({ editor: this.editor, pluginKey: timingPluginKey, char: '/', render: suggestionRenderer('timing') })]
      } }),
    ],
    content: { type: 'doc', content: [{ type: 'paragraph', content: initialText ? [{ type: 'text', text: initialText }] : [] }] },
    editorProps: { attributes: { role: 'textbox', 'aria-label': 'Describe your sound scene', 'aria-multiline': 'true', class: 'min-h-44 p-4 text-sm outline-none' } },
    onUpdate: ({ editor: current }) => {
      const parts = editorToPromptParts(current.getJSON())
      const keys = [...new Set(parts.flatMap(part => part.type === 'reference' ? [part.referenceKey] : []))]
      // Keep clip metadata for undo; only keys still in the document are submitted.
      latestChange.current({ parts, references: keys.flatMap(key => selections.current.get(key) ? [selections.current.get(key)!] : []), text: current.getText() })
      setError('')
    },
  })
  useEffect(() => { if (!active) { setSuggestion(null); setPickerOpen(false); setTimingOpen(false) } }, [active])
  const closeSuggestions = () => {
    if (editor) { exitSuggestion(editor.view, referencePluginKey); exitSuggestion(editor.view, timingPluginKey) }
    setSuggestion(null); setPickerOpen(false); setTimingOpen(false)
  }

  return <div className="space-y-3">
    <div className="rounded-xl border border-border bg-background"><EditorContent editor={editor} /></div>
    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      <button type="button" onClick={() => { setSuggestion(null); setPickerOpen(true) }} className="rounded-lg border border-border px-3 py-2">@ Add reference</button>
      <span>Describe the voices, ambience, music, and sound effects. Use @ for up to three audio references.</span>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {active && (pickerOpen || suggestion?.type === 'reference') && <AudioReferencePicker query={suggestion?.type === 'reference' ? suggestion.query : ''} onClose={closeSuggestions} onSelect={(option, selection) => {
      if (!editor) return
      if (!canInsertReference(editorToPromptParts(editor.getJSON()), option.referenceKey)) { setError('Use up to three unique audio references.'); return }
      selections.current.set(option.referenceKey, selection)
      const range = suggestion?.type === 'reference' ? suggestion.range : editor.state.selection
      editor.chain().focus().insertContentAt(range, [{ type: 'audioReference', attrs: { referenceKey: option.referenceKey, label: option.label } }, { type: 'text', text: ' ' }]).run()
      closeSuggestions()
    }} />}
    {active && suggestion?.type === 'timing' && !timingOpen && <div role="menu" aria-label="Prompt commands" className="rounded-xl border border-border bg-card p-3">
      <button type="button" role="menuitem" disabled={!timingEnabled} onClick={() => setTimingOpen(true)}>Insert timing</button>
      {!timingEnabled && <p className="mt-1 text-xs text-muted-foreground">Timing is not available yet.</p>}
    </div>}
    {active && timingOpen && timingEnabled && <div className="flex items-center gap-3 rounded-xl border border-border p-3">
      <label className="text-sm">Timing (milliseconds)<input type="number" min={0} max={120000} step={1} value={milliseconds} onChange={event => setMilliseconds(Number(event.target.value))} className="ml-2 w-28 rounded border border-border bg-background p-2" /></label>
      <button type="button" disabled={!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 120000} onClick={() => {
        if (!editor || suggestion?.type !== 'timing') return
        editor.chain().focus().insertContentAt(suggestion.range, { type: 'audioTiming', attrs: { milliseconds } }).run()
        closeSuggestions()
      }}>Add timing</button>
      <button type="button" onClick={closeSuggestions}>Cancel timing</button>
    </div>}
  </div>
}
