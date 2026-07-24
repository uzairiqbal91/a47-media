/**
 * U1 — content is bound to the client workspace that commissioned it.
 *
 * `content_outputs.client_workspace_id` had zero writers. `prepareRun` accepts and
 * writes `clientWorkspaceId` to `runs`; the automation call site passed six fields and
 * silently dropped it. Everything downstream — the workspace ContentFeed, the review
 * endpoint, the agent's `list_content_feed` / `publish_content`, the compliance
 * chokepoint — already filters on that column, and so returned zero rows by construction.
 *
 * Two of these tests are structural rather than behavioural, on purpose. The bug was
 * never "this insert is wrong"; it was "one of ten inserts was missed". A test that
 * drives one insert cannot catch the eleventh site someone adds next month — a test
 * that reads every insert in the tree can.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// ─── Structural: every content_outputs insert carries the FK ───

const SRC = join(process.cwd(), 'src')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

/** The text of the argument passed to `.insert(...)`, by matching the closing paren. */
function insertArgument(text: string, insertIdx: number): string {
  const open = text.indexOf('(', insertIdx)
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') {
      depth--
      if (depth === 0) return text.slice(open + 1, i)
    }
  }
  return ''
}

/**
 * Every `.from('content_outputs').insert(...)` in src/, with the payload it inserts.
 * Matches the two shapes in the tree: an inline object literal, and a payload object
 * built up in a variable (pipeline.ts, whose three format branches share one insert).
 */
function findContentOutputInserts(): Array<{ file: string; payload: string; fileText: string }> {
  const sites: Array<{ file: string; payload: string; fileText: string }> = []

  for (const file of walk(SRC)) {
    const text = readFileSync(file, 'utf8')
    const re = /\.from\(\s*['"]content_outputs['"]\s*\)\s*(?:\r?\n\s*)?\.insert/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      sites.push({
        file: file.replace(`${process.cwd()}/`, ''),
        payload: insertArgument(text, m.index + m[0].length - '.insert'.length),
        fileText: text,
      })
    }
  }
  return sites
}

describe('content_outputs inserts bind the client workspace (U1)', () => {
  const sites = findContentOutputInserts()

  it('finds every known insert site — the scanner itself is not silently matching nothing', () => {
    // The automation pipeline insert (`generateContentForRun`, now driven by the workspace agent's
    // generate_full_pipeline executor) + the agent media-bridge's two. Was ten before #370 retired the
    // create wizard (−6); plan 2026-07-20-003 removed the last legacy site. A higher count is fine
    // (new features insert content); a lower one means the scanner broke and the per-site assertion
    // below became vacuous.
    expect(sites.length).toBeGreaterThanOrEqual(3)
  })

  it.each(sites.map((s, i) => [`${s.file} #${i}`, s] as const))(
    '%s carries client_workspace_id',
    (_label, site) => {
      const payload = site.payload.trim()

      if (payload.startsWith('{')) {
        // Inline object literal — the FK must be one of its keys.
        expect(payload).toMatch(/client_workspace_id\s*:/)
      } else {
        // A variable (pipeline.ts's `insertPayload`, shared by three format branches).
        // The FK must be assigned onto it before the insert.
        const identifier = payload.replace(/[^\w$]/g, '')
        expect(site.fileText).toMatch(
          new RegExp(`${identifier}\\.client_workspace_id\\s*=`),
        )
      }
    },
  )
})
