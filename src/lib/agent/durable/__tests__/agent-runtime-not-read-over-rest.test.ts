import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { OBSERVE_EFFECTS_RPC } from '../reconciler'

/**
 * ENG-851 — the private effect ledger is never read through the Supabase REST client.
 *
 * PostgREST exposes only `public` and `graphql_public`, and service_role has no USAGE on
 * `agent_runtime`. So `service.schema('agent_runtime').from(...)` does not "work in production and
 * fail in tests" — it fails everywhere, with `PGRST106 Invalid schema: agent_runtime`. It type-checks
 * (behind an `as any`) and a mocked client happily answers it, which is how the reconciler shipped
 * with a read that could never succeed, and how ENG-848's progress loader quietly returned null.
 *
 * The ledger is reached only through `public.*` SECURITY DEFINER functions that are executable by
 * service_role alone. This file pins both halves: no REST read of the schema anywhere in `src/`, and
 * the function the reconciler calls exists in a migration with the service-role-only grant footer.
 */

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
const SRC = path.join(REPO_ROOT, 'src')
const MIGRATIONS = path.join(REPO_ROOT, 'supabase/migrations')

const REST_SCHEMA_READ = /\.schema\(\s*['"`]agent_runtime['"`]\s*\)/

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...sourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

describe('agent_runtime is not read over REST (ENG-851)', () => {
  it('the pattern catches the spelling that shipped', () => {
    expect(`(service as any)\n        .schema('agent_runtime')\n        .from('effects')`).toMatch(REST_SCHEMA_READ)
    expect(`.schema( "agent_runtime" )`).toMatch(REST_SCHEMA_READ)
  })

  it('no source file under src/ calls .schema(\'agent_runtime\')', () => {
    const files = sourceFiles(SRC)
    expect(files.length).toBeGreaterThan(100)
    const offenders = files
      .filter((file) => REST_SCHEMA_READ.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(REPO_ROOT, file))
    expect(offenders).toEqual([])
  })

  it('the reconciler\'s effect read is a service-role-only SECURITY DEFINER function in a migration', () => {
    const sql = fs.readdirSync(MIGRATIONS)
      .filter((file) => file.endsWith('.sql'))
      .map((file) => fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
      .join('\n')
    const name = `public\\.${OBSERVE_EFFECTS_RPC}`

    const definition = sql.match(new RegExp(
      `CREATE OR REPLACE FUNCTION ${name}\\(p_task_id uuid\\)[\\s\\S]*?\\$function\\$;`,
    ))
    expect(definition, `${OBSERVE_EFFECTS_RPC} is not defined in supabase/migrations`).not.toBeNull()
    expect(definition![0]).toMatch(/\bSECURITY DEFINER\b/)
    expect(definition![0]).toMatch(/\bSET search_path = ''/)
    expect(definition![0]).toMatch(/\bFROM agent_runtime\.effects\b/)

    // Default privileges grant EXECUTE to anon and authenticated at CREATE time, so PUBLIC alone
    // is not enough: all three must be revoked by name.
    expect(sql).toMatch(new RegExp(
      `REVOKE ALL ON FUNCTION ${name}\\(uuid\\)\\s+FROM PUBLIC, anon, authenticated;`,
    ))
    expect(sql).toMatch(new RegExp(
      `GRANT EXECUTE ON FUNCTION ${name}\\(uuid\\)\\s+TO service_role;`,
    ))
  })
})
