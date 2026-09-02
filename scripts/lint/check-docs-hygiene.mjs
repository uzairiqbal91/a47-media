#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const LIFECYCLES = new Set(['canonical', 'runbook', 'decision', 'record', 'archived'])
const REQUIRED_FIELDS = ['path', 'lifecycle', 'owner', 'reviewBy', 'purpose']
const ENTRY_FIELDS = new Set(REQUIRED_FIELDS)

function portablePath(value) {
  return normalize(value).split(sep).join('/')
}

function isInside(rootDir, candidate) {
  const rel = relative(resolve(rootDir), candidate)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function isRealIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
}

export function validateCatalog(catalog, rootDir, options = {}) {
  const errors = []
  const warnings = []
  const scanPaths = []
  const today = options.today ?? new Date().toISOString().slice(0, 10)

  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    return {
      errors: ['docs/catalog.json: catalog must be an object'],
      warnings,
      scanPaths,
    }
  }

  if (catalog.schemaVersion !== 1) {
    errors.push('docs/catalog.json: schemaVersion must be 1')
  }
  if (!Array.isArray(catalog.documents)) {
    errors.push('docs/catalog.json: documents must be an array')
    return { errors, warnings, scanPaths }
  }

  const seen = new Set()

  catalog.documents.forEach((rawEntry, index) => {
    const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry)
      ? rawEntry
      : {}
    const rawPath = typeof entry.path === 'string' ? entry.path.trim() : ''
    const label = rawPath ? portablePath(rawPath) : `catalog entry ${index + 1}`
    const startErrorCount = errors.length

    for (const field of REQUIRED_FIELDS) {
      if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
        errors.push(`${label}: ${field} is required`)
      }
    }
    for (const field of Object.keys(entry)) {
      if (!ENTRY_FIELDS.has(field)) errors.push(`${label}: unknown field ${field}`)
    }

    if (!rawPath) return

    if (isAbsolute(rawPath)) {
      errors.push(`${label}: absolute paths are not allowed`)
      return
    }

    const absolutePath = resolve(rootDir, rawPath)
    if (!isInside(rootDir, absolutePath)) {
      errors.push(`${label}: path must stay inside the repository`)
      return
    }

    const normalizedPath = portablePath(relative(resolve(rootDir), absolutePath))
    if (seen.has(normalizedPath)) {
      errors.push(`docs/catalog.json: duplicate path ${normalizedPath}`)
    } else {
      seen.add(normalizedPath)
    }

    if (!existsSync(absolutePath)) {
      errors.push(`${normalizedPath}: file does not exist`)
    }

    if (typeof entry.lifecycle === 'string'
      && entry.lifecycle.trim() !== ''
      && !LIFECYCLES.has(entry.lifecycle)) {
      errors.push(`${normalizedPath}: unknown lifecycle ${entry.lifecycle}`)
    }

    if (typeof entry.reviewBy === 'string' && entry.reviewBy.trim() !== '') {
      if (!isRealIsoDate(entry.reviewBy)) {
        errors.push(`${normalizedPath}: reviewBy must be a real YYYY-MM-DD date`)
      } else if (isRealIsoDate(today) && entry.reviewBy < today) {
        warnings.push(`${normalizedPath}: reviewBy ${entry.reviewBy} has expired`)
      }
    }

    if (errors.length === startErrorCount
      && (entry.lifecycle === 'canonical' || entry.lifecycle === 'runbook')) {
      scanPaths.push(normalizedPath)
    }
  })

  return { errors, warnings, scanPaths }
}

function maskCode(markdown) {
  let inFence = false
  let fenceMarker = null

  return markdown.split('\n').map((line) => {
    const fence = line.match(/^\s*(```|~~~)/)
    if (fence) {
      if (!inFence) {
        inFence = true
        fenceMarker = fence[1]
      } else if (fence[1] === fenceMarker) {
        inFence = false
        fenceMarker = null
      }
      return ' '.repeat(line.length)
    }
    if (inFence) return ' '.repeat(line.length)
    return line.replace(/`[^`]*`/g, (match) => ' '.repeat(match.length))
  }).join('\n')
}

function destinationFrom(rawDestination) {
  const value = rawDestination.trim()
  if (value.startsWith('<')) {
    const close = value.indexOf('>')
    return close === -1 ? value : value.slice(1, close)
  }
  return value.split(/\s+/)[0]
}

export function findBrokenLocalLinks(markdown, sourcePath, rootDir) {
  const masked = maskCode(markdown)
  const broken = []
  const linkPattern = /(?<!!)\[[^\]]*\]\(([^)]+)\)/g
  let match

  while ((match = linkPattern.exec(masked)) !== null) {
    const target = destinationFrom(match[1])
    if (!target
      || target.startsWith('#')
      || target.startsWith('//')
      || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue
    }

    const pathOnly = target.split('#')[0].split('?')[0]
    if (!pathOnly) continue

    let decoded
    try {
      decoded = decodeURIComponent(pathOnly)
    } catch {
      decoded = pathOnly
    }

    const candidate = resolve(dirname(sourcePath), decoded)
    if (!isInside(rootDir, candidate) || !existsSync(candidate)) {
      broken.push({
        line: masked.slice(0, match.index).split('\n').length,
        target,
      })
    }
  }

  return broken
}

export function runCli(rootDir = process.cwd()) {
  const catalogPath = resolve(rootDir, 'docs/catalog.json')
  const claudePath = resolve(rootDir, 'CLAUDE.md')
  const agentsPath = resolve(rootDir, 'AGENTS.md')
  const criticalInvariantsPath = 'docs/engineering/critical-invariants.md'
  const agentsMarkdown = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : ''
  const agentsLineCount = agentsMarkdown === ''
    ? 0
    : agentsMarkdown.replace(/\n$/, '').split('\n').length
  let catalog

  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
  } catch (error) {
    console.error(`✗ docs/catalog.json: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }

  const result = validateCatalog(catalog, rootDir)
  const errors = [...result.errors]
  const claudeMarkdown = existsSync(claudePath) ? readFileSync(claudePath, 'utf8') : ''
  const hasValidClaudeStructure = claudeMarkdown === '@AGENTS.md\n'
    || claudeMarkdown.startsWith('@AGENTS.md\n\n## Claude Code\n')

  if (!hasValidClaudeStructure) {
    errors.push('CLAUDE.md: must import @AGENTS.md first; any following instructions must be under ## Claude Code')
  }
  if (Array.isArray(catalog.documents)
    && catalog.documents.some((entry) => typeof entry?.path === 'string'
      && portablePath(entry.path) === 'CLAUDE.md')) {
    errors.push('docs/catalog.json: CLAUDE.md is a compatibility shim and must not be cataloged as canonical documentation')
  }
  if (agentsLineCount > 75) {
    errors.push(`AGENTS.md: exceeds the 75-line always-loaded context budget (${agentsLineCount} lines)`)
  }
  if (!agentsMarkdown.includes(criticalInvariantsPath)) {
    errors.push(`AGENTS.md: must route agents to ${criticalInvariantsPath}`)
  }
  if (!Array.isArray(catalog.documents)
    || !catalog.documents.some((entry) => typeof entry?.path === 'string'
      && portablePath(entry.path) === criticalInvariantsPath
      && entry.lifecycle === 'canonical')) {
    errors.push(`docs/catalog.json: ${criticalInvariantsPath} must remain canonical`)
  }

  for (const scanPath of result.scanPaths) {
    const absolutePath = resolve(rootDir, scanPath)
    const markdown = readFileSync(absolutePath, 'utf8')
    for (const broken of findBrokenLocalLinks(markdown, absolutePath, rootDir)) {
      errors.push(`${scanPath}:${broken.line}: broken local link ${broken.target}`)
    }
  }

  for (const warning of result.warnings) {
    if (process.env.GITHUB_ACTIONS) console.log(`::warning::${warning}`)
    console.warn(`! ${warning}`)
  }

  if (errors.length > 0) {
    for (const error of errors) {
      const location = error.match(/^([^:]+):(\d+): (.+)$/)
      if (process.env.GITHUB_ACTIONS && location) {
        console.log(`::error file=${location[1]},line=${location[2]}::${location[3]}`)
      }
      console.error(`✗ ${error}`)
    }
    console.error(`\nDocumentation hygiene check failed with ${errors.length} error(s).`)
    return 1
  }

  console.log(`✓ docs hygiene: ${result.scanPaths.length} current document(s), no broken local links`)
  return 0
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = runCli()
}
