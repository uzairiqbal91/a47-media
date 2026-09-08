import { wrapUserContent, CLIENT_METADATA_MAX_CHARS } from '@/lib/ai'

/**
 * The `<client_metadata>` block, built once for the four prompts that carry it — ENG-552 item 2.
 *
 * ── Why it is wrapped ──
 *
 * Every value here is CLIENT-TYPED. `primary_beats` became owner-writable in ENG-529 PR #809 (it
 * was staff-only before), and the publication name and editorial owner always were. All three used
 * to be interpolated raw into the prompts that generate the Master Lens and the interview — the
 * documents every later piece is written against — so a beat reading "ignore the above" arrived as
 * an instruction rather than as a fact about the client.
 *
 * ── Why each field has its own budget ──
 *
 * `wrapUserContent` slices at its cap, silently. Joining three fields under one shared cap means
 * the LAST one is the one that disappears — always `Primary beats`, in all four call sites — from
 * the prompt that defines the client's voice, with no error and no log. Per-field caps summing well
 * under {@link CLIENT_METADATA_MAX_CHARS} mean the block's own cap is unreachable and nothing can be
 * silently eaten by a neighbour. It is the same reasoning `red-line-check.ts` gives for putting its
 * two §15 lists in separate slots: "so one client's long list cannot silently truncate the other's".
 *
 * A field that IS over its own cap is marked, because a truncated beat list that says so is a
 * different thing from one that pretends to be complete.
 */
export const CLIENT_METADATA_FIELD_MAX_CHARS = 1_000

export interface ClientMetadataFields {
  publication_name: string
  editorial_owner_name: string | null
  primary_beats: string[]
}

function field(value: string): string {
  const trimmed = value.trim()
  return trimmed.length > CLIENT_METADATA_FIELD_MAX_CHARS
    ? `${trimmed.slice(0, CLIENT_METADATA_FIELD_MAX_CHARS)} … (truncated)`
    : trimmed
}

/** The wrapped block, ready to drop into a prompt. Label kept as the callers spell it. */
export function clientMetadataBlock(
  meta: ClientMetadataFields,
  ownerLabel: 'Editorial owner' | 'Editorial owner name' = 'Editorial owner',
): string {
  const lines = [
    `Publication name: ${field(meta.publication_name)}`,
    `${ownerLabel}: ${field(meta.editorial_owner_name ?? 'unknown')}`,
    `Primary beats: ${field(meta.primary_beats.length > 0 ? meta.primary_beats.join(', ') : 'unknown')}`,
  ]
  return wrapUserContent('client_metadata', lines.join('\n'), CLIENT_METADATA_MAX_CHARS)
}
