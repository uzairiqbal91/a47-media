#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.cwd()

const forbiddenControlPlaneImports = [
  '/agent/effects/handlers/',
  '/agent/durable/postgres-effect-ledger',
]
const forbiddenPublicRouteImports = [
  '/agent/durable/wait-tokens',
  '/agent/durable/postgres-effect-ledger',
]
const prohibitedLoggedFields = [
  'authorization',
  'hookToken',
  'privateArgs',
  'providerRequestBody',
]
const embeddedExecutorGateway = 'src/lib/agent/effects/default-executor.ts'
const requiredEmbeddedGatewayImports = [
  './approval-actions',
  './executor',
  './handlers/default',
]

const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const ignoreDirs = new Set([
  '.git',
  '.next',
  'node_modules',
  'coverage',
  'design-ref',
])

function walk(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    if (ignoreDirs.has(entry)) continue
    const path = join(dir, entry)
    const stat = statSync(path)
    if (stat.isDirectory()) {
      files.push(...walk(path))
    } else {
      const ext = path.slice(path.lastIndexOf('.'))
      if (sourceExtensions.has(ext)) files.push(path)
    }
  }
  return files
}

function normalizeImport(specifier) {
  return specifier
    .replace(/^@\/lib/, '/lib')
    .replace(/^@\/workflows/, '/workflows')
    .replace(/^@\//, '/')
}

function importSpecifiers(source) {
  const specs = []
  const importRegex = /\bimport(?:\s+type)?[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/g
  const dynamicImportRegex = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const regex of [importRegex, dynamicImportRegex]) {
    let match
    while ((match = regex.exec(source))) {
      specs.push(normalizeImport(match[1]))
    }
  }
  return specs
}

function isWorkflowControlPlane(rel) {
  if (rel.includes('-spike')) return false
  return rel.startsWith('src/workflows/')
    || rel === 'src/lib/agent/effects/client.ts'
    || rel === 'src/lib/agent/effects/command-contracts.ts'
}

function isPublicAgentRoute(rel) {
  return rel.startsWith('src/app/api/agent/')
}

function loggedLines(source) {
  return source
    .split('\n')
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /\b(console\.(log|warn|error|info|debug)|errorResponse|Response\.json)\b/.test(line))
}

const violations = []

for (const file of walk(join(root, 'src'))) {
  const rel = relative(root, file)
  const source = readFileSync(file, 'utf8')
  const specs = importSpecifiers(source)

  if (isWorkflowControlPlane(rel)) {
    for (const spec of specs) {
      for (const forbidden of forbiddenControlPlaneImports) {
        if (spec.includes(forbidden)) {
          violations.push(`${rel}: control-plane import crosses executor boundary: ${spec}`)
        }
      }
    }
  }

  if (rel === embeddedExecutorGateway) {
    for (const required of requiredEmbeddedGatewayImports) {
      if (!specs.includes(required)) {
        violations.push(`${rel}: embedded executor gateway is missing: ${required}`)
      }
    }
  }

  if (isPublicAgentRoute(rel)) {
    for (const spec of specs) {
      for (const forbidden of forbiddenPublicRouteImports) {
        if (spec.includes(forbidden)) {
          violations.push(`${rel}: public route imports private runtime primitive: ${spec}`)
        }
      }
    }
  }

  for (const { line, number } of loggedLines(source)) {
    for (const field of prohibitedLoggedFields) {
      if (line.includes(field)) {
        violations.push(`${rel}:${number}: log/error path mentions prohibited raw field "${field}"`)
      }
    }
  }
}

if (violations.length > 0) {
  console.error('Agent runtime boundary violations:')
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log('Agent runtime boundaries verified.')
