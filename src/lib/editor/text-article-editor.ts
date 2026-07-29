import { Editor } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import Image from '@tiptap/extension-image'
import { Markdown } from '@tiptap/markdown'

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
