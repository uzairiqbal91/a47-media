#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const MEDIA_LIMIT = 5 * 1024 * 1024
const MEDIA = /\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|mov|m4v|mp3|wav|ogg|flac|ttf|otf|woff2?|pdf)$/i
const GENERATED = /(^|\/)(\.next|node_modules)\/|^(build|dist|dist-ssr|out|coverage)\//
const REQUIRED_ROUTES = ['api/internal/agent-effects', 'api/content-feed/[id]/render-carousel', '.well-known/workflow/v1/step']
/**
 * Files a route needs at load time that a Turbopack exclude once stripped (ENG-1520: `./src/**`
 * on the logo route also removed `node_modules/debug/src/**`, which `@volcengine/tos-sdk` requires).
 * Checked only when the route was built.
 */
export const ROUTE_LOAD_FILES = {
  'api/internal/showcase-logo': ['node_modules/debug/src/index.js', 'node_modules/debug/src/node.js', 'node_modules/ms/index.js'],
}

export function auditTrackedFiles(rootDir = process.cwd(), exceptions = {}) {
  const entries = execFileSync('git', ['ls-files', '--stage', '-z'], { cwd: rootDir, maxBuffer: 16 * 1024 * 1024 })
    .toString().split('\0').filter(Boolean).map(entry => {
      const tab = entry.indexOf('\t')
      const [mode, hash, stage] = entry.slice(0, tab).split(' ')
      return { mode, hash, stage, path: entry.slice(tab + 1) }
    }).filter(entry => entry.mode !== '160000')
  const hashes = [...new Set(entries.map(entry => entry.hash))]
  const sizes = new Map(hashes.length ? execFileSync('git', ['cat-file', '--batch-check=%(objectname) %(objectsize)'], {
    cwd: rootDir, input: hashes.join('\n') + '\n', maxBuffer: 16 * 1024 * 1024,
  }).toString().trim().split('\n').map(line => {
    const [hash, bytes] = line.split(' ')
    return [hash, Number(bytes)]
  }) : [])
  const errors = []
  for (const entry of entries) {
    const bytes = sizes.get(entry.hash)
    if (entry.stage !== '0') errors.push(`${entry.path}: resolve the index conflict before checking`)
    if (!Number.isFinite(bytes)) errors.push(`${entry.path}: unable to read Git blob size`)
    if (GENERATED.test(entry.path)) errors.push(`${entry.path}: generated output must not be tracked`)
    if (!MEDIA.test(entry.path) || bytes <= MEDIA_LIMIT) continue
    const exception = exceptions[entry.path]
    if (!exception) errors.push(`${entry.path}: ${bytes} bytes exceeds 5 MiB; compress it or record a bounded owner/reason exception`)
    else if (!exception.owner?.trim() || !exception.reason?.trim() || !Number.isSafeInteger(exception.maxBytes) || exception.maxBytes < MEDIA_LIMIT) {
      errors.push(`${entry.path}: exception requires owner, reason and a valid maxBytes`)
    } else if (bytes > exception.maxBytes) errors.push(`${entry.path}: ${bytes} bytes exceeds exception maximum ${exception.maxBytes}`)
  }
  return errors
}

function runtimeFiles(rootDir) {
  const files = [
    'tesseract.js/package.json', 'tesseract.js-core/package.json', 'tesseract.js-core/index.js',
    'tesseract.js-core/tesseract-core-simd.js', 'tesseract.js-core/tesseract-core-simd.wasm',
    'tesseract.js-core/tesseract-core-relaxedsimd.js', 'tesseract.js-core/tesseract-core-relaxedsimd.wasm',
    'ffmpeg-static/ffmpeg',
  ].map(path => `node_modules/${path}`)
  const walk = dir => {
    for (const entry of readdirSync(join(rootDir, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  for (const dir of ['tesseract.js/src', 'bmp-js', 'is-url', 'wasm-feature-detect', 'regenerator-runtime']) walk(`node_modules/${dir}`)
  for (const file of files) if (!existsSync(join(rootDir, file))) throw new Error(`Required installed runtime file is missing: ${file}`)
  return files
}

export function auditServerTraces(rootDir = process.cwd(), required = runtimeFiles(rootDir), loadFiles = ROUTE_LOAD_FILES) {
  const errors = []
  const server = join(rootDir, '.next/server/app')
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.nft.json')) {
        for (const file of JSON.parse(readFileSync(path, 'utf8')).files) {
          const local = relative(rootDir, resolve(dirname(path), file)).split('\\').join('/')
          if (/^(docs\/|dev_resources\/ui-redesign-mockups\/|\.git\/)/.test(local)) {
            errors.push(`${relative(rootDir, path)}: unrelated repository file: ${local}`)
          }
        }
      }
    }
  }
  if (existsSync(server)) walk(server)
  for (const route of REQUIRED_ROUTES) {
    const path = join(server, route, 'route.js.nft.json')
    if (!existsSync(path)) {
      errors.push(`${route}: production trace is missing; run npm run build`)
      continue
    }
    const files = new Set(JSON.parse(readFileSync(path, 'utf8')).files.map(file => resolve(dirname(path), file)))
    for (const file of required) if (!files.has(resolve(rootDir, file))) errors.push(`${route}: missing runtime file: ${file}`)
  }
  for (const [route, needed] of Object.entries(loadFiles)) {
    const path = join(server, route, 'route.js.nft.json')
    if (!existsSync(path)) continue
    const files = new Set(JSON.parse(readFileSync(path, 'utf8')).files.map(file => resolve(dirname(path), file)))
    for (const file of needed) if (!files.has(resolve(rootDir, file))) errors.push(`${route}: missing file it loads: ${file}`)
  }
  return errors
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const traces = process.argv.includes('--traces')
    const exceptions = traces ? {} : JSON.parse(readFileSync(new URL('./repo-bloat-exceptions.json', import.meta.url), 'utf8'))
    const errors = traces ? auditServerTraces() : auditTrackedFiles(process.cwd(), exceptions)
    for (const error of errors) console.error(error)
    if (errors.length) process.exitCode = 1
    else console.log(`✓ ${traces ? 'production traces: no repo docs/mockups; OCR + FFmpeg closure present' : 'tracked files: no generated output or oversized unreviewed media'}`)
  } catch (error) {
    console.error(`Repository bloat check failed: ${error.message}`)
    process.exitCode = 1
  }
}
