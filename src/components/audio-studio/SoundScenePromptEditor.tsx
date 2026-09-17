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
const SUGGESTION_MENU_WIDTH = 384
const SUGGESTION_VIEWPORT_MARGIN = 16
const SUGGESTION_MENU_GAP = 8

type SuggestionCursor = Pick<DOMRect, 'top' | 'bottom' | 'left'>

export function getSuggestionMenuPosition(cursor: SuggestionCursor, menuHeight = 0) {
  const viewportHeight = window.innerHeight
  const viewportWidth = window.innerWidth
  const spaceAbove = Math.max(0, cursor.top - SUGGESTION_MENU_GAP - SUGGESTION_VIEWPORT_MARGIN)
  const spaceBelow = Math.max(0, viewportHeight - cursor.bottom - SUGGESTION_MENU_GAP - SUGGESTION_VIEWPORT_MARGIN)
  const availableWidth = Math.max(0, viewportWidth - SUGGESTION_VIEWPORT_MARGIN * 2)
  const maximumLeft = Math.max(SUGGESTION_VIEWPORT_MARGIN, viewportWidth - Math.min(SUGGESTION_MENU_WIDTH, availableWidth) - SUGGESTION_VIEWPORT_MARGIN)
  const left = Math.min(Math.max(SUGGESTION_VIEWPORT_MARGIN, cursor.left), maximumLeft)
  const fitsBelow = menuHeight <= spaceBelow
  const fitsAbove = menuHeight <= spaceAbove
  if (!fitsBelow && (fitsAbove || spaceAbove > spaceBelow)) return { bottom: viewportHeight - cursor.top + SUGGESTION_MENU_GAP, left, maxHeight: spaceAbove }
  return { top: cursor.bottom + SUGGESTION_MENU_GAP, left, maxHeight: spaceBelow }
}

function getSuggestionCursor(props: Pick<SuggestionProps, 'clientRect' | 'editor' | 'range'>) {
  return props.clientRect?.() ?? props.editor.view.coordsAtPos(props.range.to)
}

export function getSuggestionPosition(props: Pick<SuggestionProps, 'clientRect' | 'editor' | 'range'>) {
  return getSuggestionMenuPosition(getSuggestionCursor(props))
}

export const AudioReferenceNode = Mention.extend({
  name: 'audioReference',
  addAttributes: () => ({ referenceKey: { default: null }, label: { default: 'Audio' } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ['span', { 'data-reference-key': node.attrs.referenceKey, contenteditable: 'false', class: 'rounded bg-primary/10 px-1 text-primary' }, `@${node.attrs.label}`],
  renderText: ({ node }) => `@${node.attrs.label}`,
})

function formatTimingSeconds(milliseconds: number) {
  return (milliseconds / 1000).toFixed(1).replace(/\.0$/, '')
}

function timingMilliseconds(value: unknown) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d)?$/.test(value)) return null
  const milliseconds = Number(value) * 1000
  return Number.isInteger(milliseconds) && milliseconds >= 0 && milliseconds <= 120_000 ? milliseconds : null
}

function timingValues(attrs: Record<string, unknown>) {
  const startMilliseconds = timingMilliseconds(attrs.startInput) ?? (Number.isInteger(attrs.startMilliseconds) ? attrs.startMilliseconds as number : null)
  const endMilliseconds = timingMilliseconds(attrs.endInput) ?? (Number.isInteger(attrs.endMilliseconds) ? attrs.endMilliseconds as number : null)
  return { startMilliseconds, endMilliseconds }
}

function isPartialTimingSeconds(value: string) {
  if (!/^\d*(?:\.\d?)?$/.test(value)) return false
  return value === '' || Number(value) <= 120
}

function timingInputValue(attrs: Record<string, unknown>, attribute: 'startInput' | 'endInput', milliseconds: number | null) {
  return typeof attrs[attribute] === 'string' ? attrs[attribute] : milliseconds === null ? '' : formatTimingSeconds(milliseconds)
}

export const AudioTimingNode = Node.create({
  name: 'audioTiming', inline: true, group: 'inline', atom: true,
  addAttributes: () => ({ startMilliseconds: { default: null }, endMilliseconds: { default: null }, startInput: { default: null }, endInput: { default: null }, focusStart: { default: false } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ['span', { contenteditable: 'false', class: 'rounded bg-muted px-1 text-muted-foreground' }, `[${formatTimingSeconds(timingValues(node.attrs).startMilliseconds ?? 0)}s:${formatTimingSeconds(timingValues(node.attrs).endMilliseconds ?? 0)}s]`],
  renderText: ({ node }) => `[${formatTimingSeconds(timingValues(node.attrs).startMilliseconds ?? 0)}s:${formatTimingSeconds(timingValues(node.attrs).endMilliseconds ?? 0)}s]`,
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let currentNode = node
      const dom = document.createElement('span')
      dom.contentEditable = 'false'
      dom.className = 'inline-flex items-center rounded border border-primary/20 bg-primary/10 px-1 text-sm text-primary'
      const start = document.createElement('input')
      const end = document.createElement('input')
      for (const [input, label, placeholder] of [[start, 'Start time in seconds', 'start time'], [end, 'End time in seconds', 'End time']] as const) {
        input.setAttribute('aria-label', label)
        input.setAttribute('inputmode', 'decimal')
        input.placeholder = placeholder
        input.className = 'm-0 min-w-0 border-0 bg-transparent p-0 text-inherit outline-none placeholder:text-primary/55'
        input.style.setProperty('field-sizing', 'content')
      }
      const startUnit = document.createElement('span')
      const endUnit = document.createElement('span')
      dom.append('[', start, startUnit, ':', end, endUnit, ']')

      const updateAttributes = (attributes: Record<string, unknown>) => {
        const position = getPos()
        if (typeof position !== 'number') return
        editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...currentNode.attrs, ...attributes }))
      }
      const render = () => {
        const { startMilliseconds, endMilliseconds } = timingValues(currentNode.attrs)
        const startInput = timingInputValue(currentNode.attrs, 'startInput', startMilliseconds)
        const endInput = timingInputValue(currentNode.attrs, 'endInput', endMilliseconds)
        start.value = startInput
        end.value = endInput
        startUnit.textContent = startInput ? 's' : ''
        endUnit.textContent = endInput ? 's' : ''
        dom.setAttribute('aria-label', `Timing [${startInput || 'start time'}${startInput ? 's' : ''}:${endInput || 'End time'}${endInput ? 's' : ''}]`)
      }
      const updateInput = (attribute: 'startInput' | 'endInput', input: HTMLInputElement) => {
        if (!isPartialTimingSeconds(input.value)) { render(); return }
        updateAttributes({ [attribute]: input.value, focusStart: false })
      }
      start.addEventListener('input', () => updateInput('startInput', start))
      end.addEventListener('input', () => updateInput('endInput', end))
      start.addEventListener('keydown', event => {
        if (event.key !== ':' && event.key !== 'Tab') return
        event.preventDefault()
        end.focus()
      })
      render()
      if (currentNode.attrs.focusStart) window.setTimeout(() => {
        start.focus()
        updateAttributes({ focusStart: false })
      })
      return {
        dom,
        update: updatedNode => {
          if (updatedNode.type !== currentNode.type) return false
          currentNode = updatedNode
          render()
          return true
        },
        stopEvent: event => event.target === start || event.target === end,
      }
    }
  },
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
    else if (node.type === 'audioTiming') {
      const { startMilliseconds, endMilliseconds } = timingValues(node.attrs ?? {})
      if (startMilliseconds !== null && endMilliseconds !== null && startMilliseconds < endMilliseconds) {
        parts.push({ type: 'timing', startMilliseconds, endMilliseconds })
      }
    }
    else if (node.type === 'hardBreak') appendText('\n')
    else node.content?.forEach((child, index) => { if (node.type === 'doc' && index) appendText('\n'); visit(child) })
  }
  visit(document)
  return parts
}

function hasInvalidTiming(document: JSONContent) {
  const visit = (node: JSONContent): boolean => {
    if (node.type === 'audioTiming') {
      const { startMilliseconds, endMilliseconds } = timingValues(node.attrs ?? {})
      return startMilliseconds === null || endMilliseconds === null || startMilliseconds >= endMilliseconds
    }
    return node.content?.some(visit) ?? false
  }
  return visit(document)
}

export function canInsertReference(parts: AudioScenePromptPart[], referenceKey: string): boolean {
  const keys = new Set(parts.flatMap(part => part.type === 'reference' ? [part.referenceKey] : []))
  return keys.has(referenceKey) || keys.size < AUDIO_SCENE_MAX_REFERENCES
}

export interface SoundScenePromptDraft {
  parts: AudioScenePromptPart[]
  references: AudioSceneReferenceSelection[]
  text: string
  hasInvalidTiming?: boolean
}

export interface SoundScenePromptInitialDraft extends SoundScenePromptDraft {
  referenceLabels: Record<string, string>
}

function promptPartsToDocument(parts: AudioScenePromptPart[], referenceLabels: Record<string, string>): JSONContent {
  const content: JSONContent[] = []
  for (const part of parts) {
    if (part.type === 'reference') {
      content.push({ type: 'audioReference', attrs: { referenceKey: part.referenceKey, label: referenceLabels[part.referenceKey] ?? 'Audio' } })
    } else if (part.type === 'timing') {
      content.push({ type: 'audioTiming', attrs: { startMilliseconds: part.startMilliseconds, endMilliseconds: part.endMilliseconds } })
    } else {
      part.text.split('\n').forEach((text, index) => {
        if (index) content.push({ type: 'hardBreak' })
        if (text) content.push({ type: 'text', text })
      })
    }
  }
  return { type: 'doc', content: [{ type: 'paragraph', content }] }
}

interface Props {
  initialText?: string
  initialDraft?: SoundScenePromptInitialDraft
  active?: boolean
  timingEnabled?: boolean
  onChange(draft: SoundScenePromptDraft): void
}

export function SoundScenePromptEditor({ active = true, timingEnabled = false, initialText = '', initialDraft, onChange }: Props) {
  const [suggestion, setSuggestion] = useState<{ type: 'reference' | 'timing'; query: string; range: Range; cursor: SuggestionCursor } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [error, setError] = useState('')
  const [, refreshSuggestionPosition] = useState(0)
  const [referenceMenuHeight, setReferenceMenuHeight] = useState(0)
  const referenceMenuRef = useRef<HTMLDivElement>(null)
  const selections = useRef(new Map<string, AudioSceneReferenceSelection>(initialDraft?.references.map((reference) => [reference.referenceKey, reference]) ?? []))
  const latestChange = useRef(onChange)
  latestChange.current = onChange
  const suggestionRenderer = (type: 'reference' | 'timing') => () => ({
    onStart: (props: SuggestionProps) => setSuggestion({ type, query: props.query, range: props.range, cursor: getSuggestionCursor(props) }),
    onUpdate: (props: SuggestionProps) => setSuggestion({ type, query: props.query, range: props.range, cursor: getSuggestionCursor(props) }),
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
    content: initialDraft ? promptPartsToDocument(initialDraft.parts, initialDraft.referenceLabels) : { type: 'doc', content: [{ type: 'paragraph', content: initialText ? [{ type: 'text', text: initialText }] : [] }] },
    editorProps: { attributes: { role: 'textbox', 'aria-label': 'Describe your sound scene', 'aria-multiline': 'true', class: 'min-h-44 p-4 text-sm outline-none' } },
    onUpdate: ({ editor: current }) => {
      const parts = editorToPromptParts(current.getJSON())
      const keys = [...new Set(parts.flatMap(part => part.type === 'reference' ? [part.referenceKey] : []))]
      // Keep clip metadata for undo; only keys still in the document are submitted.
      latestChange.current({ parts, references: keys.flatMap(key => selections.current.get(key) ? [selections.current.get(key)!] : []), text: current.getText(), hasInvalidTiming: hasInvalidTiming(current.getJSON()) })
      setError('')
    },
  })
  useEffect(() => { if (!active) { setSuggestion(null); setPickerOpen(false) } }, [active])
  useEffect(() => {
    if (!suggestion) return
    const reposition = () => refreshSuggestionPosition(value => value + 1)
    const visualViewport = window.visualViewport
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    visualViewport?.addEventListener('resize', reposition)
    visualViewport?.addEventListener('scroll', reposition)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
      visualViewport?.removeEventListener('resize', reposition)
      visualViewport?.removeEventListener('scroll', reposition)
    }
  }, [suggestion])
  useEffect(() => {
    if (suggestion?.type !== 'reference') {
      setReferenceMenuHeight(0)
      return
    }
    const menu = referenceMenuRef.current
    if (!menu) return
    const updateHeight = () => setReferenceMenuHeight(menu.scrollHeight)
    updateHeight()
    const observer = new MutationObserver(updateHeight)
    observer.observe(menu, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [suggestion])
  const closeSuggestions = () => {
    if (editor) { exitSuggestion(editor.view, referencePluginKey); exitSuggestion(editor.view, timingPluginKey) }
    setSuggestion(null); setPickerOpen(false)
  }

  const menuPosition = suggestion && getSuggestionMenuPosition(
    editor?.view.coordsAtPos(suggestion.range.to) ?? suggestion.cursor,
    suggestion.type === 'reference' ? referenceMenuHeight : 0,
  )

  return <div className="space-y-3">
    <div className="rounded-xl border border-border bg-background"><EditorContent editor={editor} /></div>
    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      <button type="button" onClick={() => { setSuggestion(null); setPickerOpen(true) }} className="rounded-lg border border-border px-3 py-2">@ Add reference</button>
      <span>Describe the voices, ambience, music, and sound effects. Use @ for up to three audio references.</span>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {active && (pickerOpen || suggestion?.type === 'reference') && <div ref={suggestion?.type === 'reference' ? referenceMenuRef : undefined} data-suggestion-menu={suggestion?.type === 'reference' ? 'reference' : undefined} className={suggestion?.type === 'reference' ? 'fixed z-50 w-[min(24rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain' : undefined} style={suggestion?.type === 'reference' ? menuPosition ?? undefined : undefined}><AudioReferencePicker query={suggestion?.type === 'reference' ? suggestion.query : ''} onClose={closeSuggestions} onSelect={(option, selection) => {
      if (!editor) return
      if (!canInsertReference(editorToPromptParts(editor.getJSON()), option.referenceKey)) { setError('Use up to three unique audio references.'); return }
      selections.current.set(option.referenceKey, selection)
      const range = suggestion?.type === 'reference' ? suggestion.range : editor.state.selection
      editor.chain().focus().insertContentAt(range, [{ type: 'audioReference', attrs: { referenceKey: option.referenceKey, label: option.label } }, { type: 'text', text: ' ' }]).run()
      closeSuggestions()
    }} /></div>}
    {active && suggestion?.type === 'timing' && <div role="menu" aria-label="Prompt commands" data-suggestion-menu="timing" className="fixed z-50 rounded-xl border border-border bg-card p-3" style={menuPosition ?? undefined}>
      <button autoFocus type="button" role="menuitem" disabled={!timingEnabled} className="rounded-md px-2 py-1 text-left text-sm hover:bg-muted focus:bg-muted focus:outline-none disabled:cursor-not-allowed disabled:opacity-50" onClick={() => {
        if (!editor) return
        editor.chain().focus().insertContentAt(suggestion.range, { type: 'audioTiming', attrs: { startInput: '', endInput: '', focusStart: true } }).run()
        closeSuggestions()
      }}>Insert timing</button>
      {!timingEnabled && <p className="mt-1 text-xs text-muted-foreground">Timing is not available yet.</p>}
    </div>}
  </div>
}
