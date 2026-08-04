import { Editor, Extension } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import Image from '@tiptap/extension-image'
import { Markdown } from '@tiptap/markdown'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/** The class the live selection carries so it can be painted while the editor is blurred. */
export const PENDING_REWRITE_CLASS = 'rewrite-pending-selection'

const pendingRewriteKey = new PluginKey('pendingRewriteHighlight')

/**
 * Keep the selected passage paintable after the editor loses focus (ENG-33 follow-up).
 *
 * The rewrite popover moves focus into its instruction input so the operator can type immediately,
 * and Chrome paints NO selection at all in a blurred contenteditable — so the operator was being
 * asked to instruct a rewrite of a passage that had visually vanished, and to judge a refusal that
 * talks about "the passage". A decoration is ours to draw and outlives the focus change.
 *
 * IT READS THE SELECTION STRAIGHT OFF THE STATE, AND DISPATCHES NOTHING. Carrying the range in
 * plugin state and pushing it in with `setMeta` also works, and is what this did first — but a
 * transaction is never inert: Tiptap appends an empty trailing paragraph on the first one it sees,
 * which is enough to make the editor's dirty check fire. Deriving the decoration from state that
 * already exists cannot disturb the document, because there is nothing to dispatch.
 *
 * Deriving from the selection also removes the stale-range problem for free: there is no stored
 * range to remap when the rewrite swaps content at exactly that spot.
 *
 * The mark is applied whenever the selection is non-empty; the STYLESHEET decides it is only
 * visible while the editor is unfocused, so it never double-paints the browser's own highlight.
 */
const PendingRewriteHighlight = Extension.create({
  name: 'pendingRewriteHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pendingRewriteKey,
        props: {
          decorations(state) {
            const { from, to, empty } = state.selection
            if (empty) return null
            return DecorationSet.create(state.doc, [
              Decoration.inline(from, to, { class: PENDING_REWRITE_CLASS }),
            ])
          },
        },
      }),
    ]
  },
})

/**
 * Shared Tiptap configuration for the text-article WYSIWYG editor (ENG-33).
 *
 * Markdown stays the stored source of truth: the editor loads the stored markdown body
 * (`contentType: 'markdown'`) and serializes back to markdown on save. StarterKit covers
 * headings/lists/emphasis/link (v3 bundles Link + lists), TableKit covers GFM tables, and the
 * official `@tiptap/markdown` extension provides marked-based parse/serialize with GFM on.
 *
 * Image is registered so the in-body article images (`![](url)` — one per ~200 words, added by the
 * generation pipeline) survive an edit: StarterKit has no image node, so without this the markdown
 * round-trip would silently drop every body image on the first save.
 *
 * Plan note (KTD1): the plan named the community `tiptap-markdown` package; its author now
 * defers to this official extension ("Tiptap released a markdown extension in 3.7.0, please
 * prefer using the official extension"), which is what we use — same intent, maintained path.
 */
export function createTextArticleExtensions() {
  return [
    StarterKit,
    TableKit,
    Image,
    Markdown.configure({
      markedOptions: { gfm: true },
    }),
    PendingRewriteHighlight,
  ]
}

/** The MarkdownManager is present because every editor here is built with the Markdown extension. */
function markdownManager(editor: Editor) {
  const manager = editor.markdown
  if (!manager) {
    throw new Error('[text-article-editor] Markdown extension is not registered on this editor')
  }
  return manager
}

/** Serialize the editor's current document back to markdown (GFM). */
export function serializeTextArticleMarkdown(editor: Editor): string {
  return markdownManager(editor).serialize(editor.getJSON())
}

/** Serialize just the [from, to) range as markdown — the slice is closed at the boundaries. */
export function serializeSelectionMarkdown(editor: Editor, from: number, to: number): string {
  const sliceJson = editor.state.doc.slice(from, to).content.toJSON()
  return markdownManager(editor).serialize({ type: 'doc', content: sliceJson })
}

/** Parse a markdown string into top-level node JSON, ready for `insertContentAt`. */
export function parseMarkdownToNodes(editor: Editor, markdown: string): JSONContent[] {
  return markdownManager(editor).parse(markdown).content ?? []
}
