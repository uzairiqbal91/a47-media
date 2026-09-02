import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  findBrokenLocalLinks,
  runCli,
  validateCatalog,
} from './check-docs-hygiene.mjs'

const roots: string[] = []

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'a47-docs-hygiene-'))
  roots.push(root)
  mkdirSync(join(root, 'docs', 'engineering'), { recursive: true })
  writeFileSync(join(root, 'AGENTS.md'), '# Instructions\n\n[Critical invariants](docs/engineering/critical-invariants.md)\n')
  writeFileSync(join(root, 'docs', 'engineering', 'critical-invariants.md'), '# Critical invariants\n')
  writeFileSync(join(root, 'docs', 'runbook.md'), '# Runbook\n')
  return root
}

function entry(overrides: Record<string, unknown> = {}) {
  return {
    path: 'AGENTS.md',
    lifecycle: 'canonical',
    owner: 'engineering',
    reviewBy: '2026-11-24',
    purpose: 'Repository instructions',
    ...overrides,
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('validateCatalog', () => {
  it('returns only canonical and runbook documents as blocking scan paths', () => {
    const root = makeRoot()
    const catalog = {
      schemaVersion: 1,
      documents: [
        entry(),
        entry({
          path: 'docs/runbook.md',
          lifecycle: 'runbook',
          reviewBy: '2026-09-24',
        }),
        entry({ path: 'docs/decision.md', lifecycle: 'decision' }),
      ],
    }
    writeFileSync(join(root, 'docs', 'decision.md'), '# Decision\n')

    expect(validateCatalog(catalog, root, { today: '2026-08-24' })).toEqual({
      errors: [],
      warnings: [],
      scanPaths: ['AGENTS.md', 'docs/runbook.md'],
    })
  })

  it('rejects malformed catalogs and entries instead of silently skipping them', () => {
    const root = makeRoot()

    expect(validateCatalog({ schemaVersion: 2, documents: {} }, root).errors).toEqual([
      'docs/catalog.json: schemaVersion must be 1',
      'docs/catalog.json: documents must be an array',
    ])

    const result = validateCatalog({
      schemaVersion: 1,
      documents: [
        entry({ owner: '', lifecycle: 'temporary', reviewBy: '2026-02-30' }),
        entry({ path: 'docs/../AGENTS.md' }),
        entry({ path: 'docs/missing.md' }),
        entry({ path: '../outside.md' }),
        entry({ path: '/tmp/absolute.md' }),
      ],
    }, root, { today: '2026-08-24' })

    expect(result.errors).toEqual(expect.arrayContaining([
      'AGENTS.md: owner is required',
      'AGENTS.md: unknown lifecycle temporary',
      'AGENTS.md: reviewBy must be a real YYYY-MM-DD date',
      'docs/catalog.json: duplicate path AGENTS.md',
      'docs/missing.md: file does not exist',
      '../outside.md: path must stay inside the repository',
      '/tmp/absolute.md: absolute paths are not allowed',
    ]))
  })

  it('requires every entry field', () => {
    const root = makeRoot()

    const result = validateCatalog({ schemaVersion: 1, documents: [{}] }, root)

    expect(result.errors).toEqual([
      'catalog entry 1: path is required',
      'catalog entry 1: lifecycle is required',
      'catalog entry 1: owner is required',
      'catalog entry 1: reviewBy is required',
      'catalog entry 1: purpose is required',
    ])
  })

  it('rejects undeclared entry fields so the catalog schema stays reviewable', () => {
    const root = makeRoot()
    const result = validateCatalog({
      schemaVersion: 1,
      documents: [entry({ notes: 'not part of schema version 1' })],
    }, root)

    expect(result.errors).toEqual([
      'AGENTS.md: unknown field notes',
    ])
  })

  it('warns on an expired review date without producing an error', () => {
    const root = makeRoot()
    const result = validateCatalog({
      schemaVersion: 1,
      documents: [entry({ reviewBy: '2026-08-01' })],
    }, root, { today: '2026-08-24' })

    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([
      'AGENTS.md: reviewBy 2026-08-01 has expired',
    ])
  })
})

describe('findBrokenLocalLinks', () => {
  it('resolves local links relative to the document containing them', () => {
    const root = makeRoot()
    const source = join(root, 'docs', 'runbook.md')
    writeFileSync(join(root, 'docs', 'child.md'), '# Child\n')

    expect(findBrokenLocalLinks('[child](child.md)', source, root)).toEqual([])
    expect(findBrokenLocalLinks('[wrong root](docs/child.md)', source, root)).toEqual([
      { line: 1, target: 'docs/child.md' },
    ])
  })

  it('reports each missing local destination with its source line', () => {
    const root = makeRoot()
    const source = join(root, 'docs', 'runbook.md')
    const markdown = '# Links\n[missing](missing.md)\n\n[also missing](nested/nope.md)\n'

    expect(findBrokenLocalLinks(markdown, source, root)).toEqual([
      { line: 2, target: 'missing.md' },
      { line: 4, target: 'nested/nope.md' },
    ])
  })

  it('handles supported Markdown destinations and ignores non-file links', () => {
    const root = makeRoot()
    const source = join(root, 'docs', 'runbook.md')
    writeFileSync(join(root, 'docs', 'child file.md'), '# Child\n')
    const markdown = [
      '[anchor](#section)',
      '[web](https://example.com/page)',
      '[email](mailto:team@example.com)',
      '[encoded](child%20file.md?raw=1#section)',
      '[angle](<child file.md>)',
      '[title](runbook.md "Child title")',
      '![historical screenshot](missing.png)',
      '`[inline example](missing-inline.md)`',
      '```md',
      '[fenced example](missing-fenced.md)',
      '```',
    ].join('\n')

    expect(findBrokenLocalLinks(markdown, source, root)).toEqual([])
  })
})

describe('runCli', () => {
  it('allows CLAUDE.md to import AGENTS.md before Claude Code-specific instructions', () => {
    const root = makeRoot()
    writeFileSync(join(root, 'CLAUDE.md'), [
      '@AGENTS.md',
      '',
      '## Claude Code',
      '',
      '- Load relevant repository skills from `.claude/skills/` before non-trivial work.',
      '- Keep only Claude Code-specific instructions here. Shared rules belong in `AGENTS.md`.',
      '',
    ].join('\n'))
    writeFileSync(join(root, 'docs', 'catalog.json'), JSON.stringify({
      schemaVersion: 1,
      documents: [
        entry(),
        entry({ path: 'docs/engineering/critical-invariants.md' }),
      ],
    }))

    expect(runCli(root)).toBe(0)
  })

  it('rejects an AGENTS.md that exceeds the always-loaded context budget', () => {
    const root = makeRoot()
    const lines = [
      '[Critical invariants](docs/engineering/critical-invariants.md)',
      ...Array.from({ length: 75 }, (_, index) => `Instruction ${index + 1}`),
    ]
    writeFileSync(join(root, 'AGENTS.md'), `${lines.join('\n')}\n`)
    writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n')
    writeFileSync(join(root, 'docs', 'catalog.json'), JSON.stringify({
      schemaVersion: 1,
      documents: [
        entry(),
        entry({ path: 'docs/engineering/critical-invariants.md' }),
      ],
    }))

    expect(runCli(root)).toBe(1)
  })

  it('requires AGENTS.md to route agents to the detailed critical invariants', () => {
    const root = makeRoot()
    writeFileSync(join(root, 'AGENTS.md'), '# Instructions without the safety reference\n')
    writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n')
    writeFileSync(join(root, 'docs', 'catalog.json'), JSON.stringify({
      schemaVersion: 1,
      documents: [
        entry(),
        entry({ path: 'docs/engineering/critical-invariants.md' }),
      ],
    }))

    expect(runCli(root)).toBe(1)
  })

  it('requires the critical-invariants document to remain canonical', () => {
    const root = makeRoot()
    writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n')
    writeFileSync(join(root, 'docs', 'catalog.json'), JSON.stringify({
      schemaVersion: 1,
      documents: [entry()],
    }))

    expect(runCli(root)).toBe(1)
  })

  it('rejects a CLAUDE.md that duplicates or diverges from the canonical AGENTS.md', () => {
    const root = makeRoot()
    writeFileSync(join(root, 'CLAUDE.md'), '# Separate Claude instructions\n')
    writeFileSync(join(root, 'docs', 'catalog.json'), JSON.stringify({
      schemaVersion: 1,
      documents: [entry()],
    }))

    expect(runCli(root)).toBe(1)
  })

  it('rejects cataloging the CLAUDE.md compatibility shim as a canonical document', () => {
    const root = makeRoot()
    writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n')
    writeFileSync(join(root, 'docs', 'catalog.json'), JSON.stringify({
      schemaVersion: 1,
      documents: [
        entry(),
        entry({ path: 'CLAUDE.md' }),
      ],
    }))

    expect(runCli(root)).toBe(1)
  })
})
