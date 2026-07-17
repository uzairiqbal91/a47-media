/**
 * Shared helper for the structural source-text tests over
 * src/lib/automation/pipeline.ts (the pipeline-client-workspace.test.ts
 * convention): slice one top-level exported async function's body out of the
 * source so assertions can't accidentally match a sibling function.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const PIPELINE_SOURCE_PATH = join(process.cwd(), 'src/lib/automation/pipeline.ts')

export function readPipelineSource(): string {
  return readFileSync(PIPELINE_SOURCE_PATH, 'utf8')
}

/** Body of a top-level `export async function <name>`, up to the next top-level export. */
export function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`)
  if (start === -1) throw new Error(`function ${name} not found in pipeline.ts`)
  const nextExport = source.indexOf('\nexport ', start + 1)
  return source.slice(start, nextExport === -1 ? source.length : nextExport)
}
