import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('SmartAssembly CAS contract', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/components/video-assembly/SmartAssembly.tsx'),
    'utf8',
  )
  const pageSource = readFileSync(
    join(process.cwd(), 'src/app/w/[workspaceId]/video/[id]/page.tsx'),
    'utf8',
  )

  it('stores the server assembly version and sends stable scene IDs for both authoring writes', () => {
    expect(source).toContain('initialVersion')
    expect(source).toMatch(/expectedVersion:\s*assemblyVersion/)
    expect(source).toMatch(/orderedSceneIds/)
    expect(source).toMatch(/sceneId:\s*selectedScene\.sceneId/)
    expect(source).not.toMatch(/JSON\.stringify\(\{\s*order\s*\}\)/)
    expect(source).not.toMatch(/JSON\.stringify\(\{\s*index:\s*selectedIndex/)
  })

  it('refetches the authoritative assembly after a stale-version response', () => {
    expect(source).toContain('/assembly')
    expect(source).toMatch(/res\.status\s*===\s*409/)
    expect(source).toMatch(/setAssemblyVersion/)
  })

  it('reconciles all control-driving state and refetches after scene-save network failure', () => {
    expect(source).toMatch(/setReviewStatus\(data\.reviewStatus\)/)
    expect(source).toMatch(/setVideoStatus\(data\.videoStatus\)/)
    expect(source).toMatch(/setVideoStage\(data\.videoStage\s*\?\?\s*null\)/)
    expect(source).toMatch(/setPartialAccept\(data\.partialAccept\s*\?\?\s*null\)/)
    expect(source).toMatch(/catch\s*\{\s*await refreshAssembly\(\)/)
    expect(source).toContain('Unable to save scene. Refreshed the latest version.')
  })

  it('does not invent position-derived scene IDs in the server-rendered review surface', () => {
    expect(pageSource).not.toContain('`${id}:scene:${i}`')
    expect(pageSource).toMatch(/scene_id/)
    expect(pageSource).toMatch(/new Set/)
  })
})
