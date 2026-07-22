import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'

/**
 * Shared Tiptap configuration for the text-article WYSIWYG editor (ENG-33).
 *
 * Markdown stays the stored source of truth: the editor loads the stored markdown body
 * (`contentType: 'markdown'`) and serializes back to markdown on save. StarterKit covers
 * headings/lists/emphasis/link (v3 bundles Link + lists), TableKit covers GFM tables, and the
 * official `@tiptap/markdown` extension provides marked-based parse/serialize with GFM on.
 *
 * Plan note (KTD1): the plan named the community `tiptap-markdown` package; its author now
 * defers to this official extension ("Tiptap released a markdown extension in 3.7.0, please
 * prefer using the official extension"), which is what we use — same intent, maintained path.
 */
export function createTextArticleExtensions() {
  return [
    StarterKit,
    TableKit,
    Markdown.configure({
      markedOptions: { gfm: true },
    }),
  ]
}

/** Serialize the editor's current document back to markdown (GFM). */
export function serializeTextArticleMarkdown(editor: Editor): string {
  // `editor.markdown` is the MarkdownManager registered by the Markdown extension.
  return editor.markdown.serialize(editor.getJSON())
}
