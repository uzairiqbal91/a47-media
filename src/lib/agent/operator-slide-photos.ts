import { readOperatorPhotoRefs } from '@/lib/content/format-intent'
import { resolveWorkspaceReferences } from '@/lib/workspace/workspace-references'

/**
 * ENG-757 B — the operator's `slide_photos`, guard-checked. Throws with the remedy in the message
 * (the same lesson as `reference_images`: a bare refusal made the model retry without the field
 * and call the result what the operator asked for).
 */
export function resolveOperatorSlidePhotos(raw: unknown, workspaceId: string): string[] | undefined {
  const refs = readOperatorPhotoRefs(raw)
  if (!refs) return undefined
  const checked = resolveWorkspaceReferences(refs, workspaceId)
  if (!checked.ok) {
    throw new Error(
      `Slide photo "${checked.bad}" is not one of this workspace's own uploads, so the piece was NOT generated. `
      + 'Do NOT retry this generation without slide_photos, and do NOT tell the operator their photo is on '
      + 'the slides. Use only a path from the attachment list in their message; if none is listed, ask '
      + 'them to attach the photo again — chat uploads are kept about 24 hours.',
    )
  }
  return checked.refs.map((reference) => `${reference.bucket}/${reference.path}`)
}
