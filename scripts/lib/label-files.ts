/**
 * ENG-171 — the filesystem edge of the corpus freeze guard.
 *
 * `scripts/lib/corpus.ts` decides WHETHER labelling has begun and stays pure so the decision has
 * tests. This module does the one thing that cannot be pure: reading the label directory. It is
 * shared by `remutate-corpus.ts` and the harness's `--build-corpus` guard so the two agree on what
 * counts as a label sheet — a second `readdirSync` filter somewhere else would eventually disagree
 * about the glob, and the guard that read the narrower one would silently pass.
 */

import { existsSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import type { LabelSheet } from './corpus'

/** Files in the label directory whose existence means the corpus has already been derived from. */
export const KEY_ARTIFACT_FILES = ['KEY.json', 'ground-truth.json'] as const

/** Every `labels-*.csv` in `dir`, read. Missing directory → no sheets, not a throw. */
export function readLabelSheets(dir: string): LabelSheet[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.startsWith('labels-') && f.endsWith('.csv'))
    .sort()
    .map((f) => ({ file: join(dir, f), csv: readFileSync(join(dir, f), 'utf8') }))
}

/** Which of {@link KEY_ARTIFACT_FILES} exist in `dir`, as display paths. */
export function readKeyArtifacts(dir: string): string[] {
  return KEY_ARTIFACT_FILES.map((f) => join(dir, f)).filter((p) => existsSync(p))
}
