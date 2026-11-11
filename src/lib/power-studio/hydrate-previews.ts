import {
  prependOutputRun,
  type PowerOutputVersion,
  type PowerStudioNode,
} from '@/components/power-studio/power-studio-graph'
import { peekVideoGenerationIds } from '@/components/power-studio/power-studio-run-video'

type FetchImpl = typeof fetch

/** Matches the resign-previews route cap. */
const RESIGN_BATCH = 40

function storedPlaybackUrls(node: PowerStudioNode): string[] {
  const urls: string[] = []
  const push = (url: string | null | undefined) => {
    const trimmed = url?.trim()
    if (trimmed && !trimmed.startsWith('blob:')) urls.push(trimmed)
  }
  push(node.data.previewUrl)
  for (const version of node.data.outputVersions ?? []) push(version.url)
  for (const run of node.data.outputRuns ?? []) {
    for (const version of run.versions) push(version.url)
  }
  return urls
}

/**
 * Generation ids whose saved address was not refreshed by resign.
 * An id with no stored URL still needs a lookup (first open after a run that only saved the id).
 */
function idsNeedingPlayback(node: PowerStudioNode, signedByOriginal: Record<string, string>): string[] {
  const urlsById = new Map<string, string[]>()
  const add = (id: string | null | undefined, url: string | null | undefined) => {
    if (!id) return
    const urls = urlsById.get(id) ?? []
    const trimmed = url?.trim()
    if (trimmed && !trimmed.startsWith('blob:')) urls.push(trimmed)
    urlsById.set(id, urls)
  }
  add(node.data.generationId, node.data.previewUrl)
  for (const version of node.data.outputVersions ?? []) add(version.generationId, version.url)
  for (const run of node.data.outputRuns ?? []) {
    for (const version of run.versions) add(version.generationId, version.url)
  }
  const missing: string[] = []
  for (const [id, urls] of urlsById) {
    if (urls.length > 0 && urls.every(url => signedByOriginal[url])) continue
    missing.push(id)
  }
  return missing
}

function applyUrlMap(node: PowerStudioNode, map: Record<string, string>): PowerStudioNode {
  if (Object.keys(map).length === 0) return node
  const rewriteVersion = (version: PowerOutputVersion): PowerOutputVersion => {
    const next = map[version.url.trim()]
    return next ? { ...version, url: next } : version
  }
  const previewTrim = node.data.previewUrl?.trim() ?? ''
  const nextPreview = previewTrim && map[previewTrim] ? map[previewTrim] : node.data.previewUrl
  const outputVersions = (node.data.outputVersions ?? []).map(rewriteVersion)
  const outputRuns = (node.data.outputRuns ?? []).map(run => {
    const versions = run.versions.map(rewriteVersion)
    const unchanged = versions.every((version, index) => version === run.versions[index])
    return unchanged ? run : { ...run, versions }
  })
  if (
    nextPreview === node.data.previewUrl &&
    outputVersions.every((version, index) => version === node.data.outputVersions[index]) &&
    outputRuns.every((run, index) => run === node.data.outputRuns[index])
  ) {
    return node
  }
  return {
    ...node,
    data: {
      ...node.data,
      previewUrl: nextPreview,
      outputVersions,
      outputRuns,
      status:
        node.data.status === 'idle' && nextPreview !== node.data.previewUrl ? 'done' : node.data.status,
    },
  }
}

function applyGenerationPlayback(node: PowerStudioNode, byId: Map<string, string>): PowerStudioNode {
  if (byId.size === 0) return node
  const rewriteVersion = (version: PowerOutputVersion): PowerOutputVersion => {
    const next = byId.get(version.generationId)
    return next ? { ...version, url: next } : version
  }
  const outputVersions = (node.data.outputVersions ?? []).map(rewriteVersion)
  const outputRuns = (node.data.outputRuns ?? []).map(run => ({
    ...run,
    versions: run.versions.map(rewriteVersion),
  }))
  const activeUrl = node.data.generationId ? byId.get(node.data.generationId) : undefined
  const previewUrl = activeUrl ?? node.data.previewUrl
  if (previewUrl === node.data.previewUrl && outputVersions.every((version, index) => version.url === node.data.outputVersions[index]?.url)) {
    const runsUnchanged = outputRuns.every((run, runIndex) =>
      run.versions.every((version, versionIndex) => version.url === node.data.outputRuns[runIndex]?.versions[versionIndex]?.url),
    )
    if (runsUnchanged) return node
  }
  return {
    ...node,
    data: {
      ...node.data,
      previewUrl,
      outputVersions,
      outputRuns,
      status: node.data.status === 'running' || !activeUrl ? node.data.status : 'done',
    },
  }
}

/** Ask for fresh signed playback links. Keys are the durable pointers that were sent. */
export async function requestSignedPreviewUrls(
  urls: string[],
  fetchImpl: FetchImpl = fetch,
): Promise<Record<string, string>> {
  const unique = [...new Set(urls.map(url => url.trim()).filter(url => url !== '' && !url.startsWith('blob:')))]
  const map: Record<string, string> = {}
  for (let index = 0; index < unique.length; index += RESIGN_BATCH) {
    const batch = unique.slice(index, index + RESIGN_BATCH)
    try {
      const res = await fetchImpl('/api/power-studio/resign-previews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: batch }),
      })
      if (!res.ok) continue
      const body = (await res.json().catch(() => null)) as { urls?: Record<string, string> } | null
      if (body?.urls && typeof body.urls === 'object') Object.assign(map, body.urls)
    } catch {
      // This batch keeps its durable pointers. A later generation lookup can still refresh them.
    }
  }
  return map
}

async function fetchVideoPlaybackUrls(ids: string[], fetchImpl: FetchImpl): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const queue = [...ids]
  const workers = Math.min(6, queue.length)
  if (workers === 0) return map

  async function worker() {
    for (;;) {
      const id = queue.shift()
      if (!id) return
      try {
        const res = await fetchImpl(`/api/v1/ai-videos/${id}`)
        if (!res.ok) continue
        const body = (await res.json().catch(() => null)) as {
          status?: string
          video_url?: string | null
        } | null
        if (body?.status === 'completed' && typeof body.video_url === 'string' && body.video_url) {
          map.set(id, body.video_url)
        }
      } catch {
        // Leave the stored address for this take.
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()))
  return map
}

/**
 * If the cube was mid-poll when the tab closed, pendingGenerationIds were saved.
 * On load: attach completed jobs immediately, or leave status=running for canvas resume.
 * Stuck "running" with no pending ids falls back to the last completed versions.
 */
async function resolvePendingVideoNode(
  node: PowerStudioNode,
  fetchImpl: FetchImpl,
): Promise<PowerStudioNode> {
  if (node.data.kind !== 'videoGen') return node

  const pending = (node.data.pendingGenerationIds ?? []).filter(Boolean)
  if (pending.length === 0) {
    if (node.data.status === 'running' && (node.data.outputVersions?.length ?? 0) > 0) {
      return {
        ...node,
        data: { ...node.data, status: 'done', pendingGenerationIds: [], runStartedAt: null },
      }
    }
    if (node.data.status === 'running') {
      return {
        ...node,
        data: { ...node.data, status: 'error', runProblem: 'lost', pendingGenerationIds: [], runStartedAt: null },
      }
    }
    return node
  }

  const peeked = await peekVideoGenerationIds(pending, fetchImpl)
  if (peeked.state === 'completed') {
    const { runs, activeRunId } = prependOutputRun(node.data.outputRuns ?? [], peeked.versions)
    return {
      ...node,
      data: {
        ...node.data,
        status: 'done',
        pendingGenerationIds: [],
        runProblem: null,
        runStartedAt: null,
        outputVersions: peeked.versions,
        outputRuns: runs,
        activeOutputRunId: activeRunId,
        previewUrl: peeked.versions[0]?.url ?? node.data.previewUrl,
        generationId: peeked.versions[0]?.generationId ?? node.data.generationId,
      },
    }
  }
  if (peeked.state === 'failed' || peeked.state === 'lost') {
    const keepDone = peeked.state === 'failed' && (node.data.outputVersions?.length ?? 0) > 0
    return {
      ...node,
      data: {
        ...node.data,
        status: keepDone ? 'done' : 'error',
        runProblem: keepDone ? null : peeked.state,
        pendingGenerationIds: [],
        runStartedAt: null,
      },
    }
  }
  // Still processing — keep running so the canvas can resume the poll loop.
  return {
    ...node,
    data: { ...node.data, status: 'running', pendingGenerationIds: pending },
  }
}

/**
 * ENG-1984 — an image or upload block saved mid-run has no job to resume on load: an image run is
 * one request the closed tab was waiting on, and an upload's file was in that tab. Left `running`,
 * the block spins forever and Run stays blocked. Put it back to its last result, or to idle. An
 * image block keeps its saved submit key, so Run sends the same key and the server answers with the
 * first run's picture instead of charging again.
 */
export function resetStrandedRun(node: PowerStudioNode): PowerStudioNode {
  if (node.data.status !== 'running') return node
  const kind = node.data.kind
  if (kind === 'imageGen') {
    const hasResult = (node.data.outputVersions?.length ?? 0) > 0 || Boolean(node.data.previewUrl)
    return { ...node, data: { ...node.data, status: hasResult ? 'done' : 'idle', runStartedAt: null } }
  }
  if (kind === 'uploadImage' || kind === 'uploadVideo') {
    const local = node.data.previewUrl?.startsWith('blob:') ?? false
    const previewUrl = local ? null : node.data.previewUrl
    return { ...node, data: { ...node.data, previewUrl, status: previewUrl ? 'done' : 'idle', runStartedAt: null } }
  }
  return node
}

/**
 * Refresh play links after reopen. Saved takes keep a lasting address, and the
 * player reads those takes, so every take has to be refreshed — not only previewUrl.
 * 1) pendingGenerationIds → resume / attach finished video jobs
 * 2) durable Studio URLs on the current take, older takes, and uploads → resign-previews
 * 3) any take resign could not refresh → AI Images / AI Videos by generation id
 */
export async function hydrateNodePreviews(
  nodes: PowerStudioNode[],
  fetchImpl: FetchImpl = fetch,
): Promise<PowerStudioNode[]> {
  const withPending = await Promise.all(
    nodes.map(node => resolvePendingVideoNode(resetStrandedRun(node), fetchImpl).catch(() => resetStrandedRun(node))),
  )

  const signedByOriginal = await requestSignedPreviewUrls(
    withPending.flatMap(storedPlaybackUrls),
    fetchImpl,
  )
  const resigned = withPending.map(node => applyUrlMap(node, signedByOriginal))

  const imageIds = new Set<string>()
  const videoIds = new Set<string>()
  for (const node of withPending) {
    if (node.data.runProblem === 'lost') continue
    const pending = new Set(node.data.pendingGenerationIds ?? [])
    const missing = idsNeedingPlayback(node, signedByOriginal).filter(id => !pending.has(id))
    if (node.data.kind === 'imageGen' || node.data.kind === 'removeBgImage') {
      for (const id of missing) imageIds.add(id)
    } else if (node.data.kind === 'videoGen' || node.data.kind === 'upscale' || node.data.kind === 'reframe' || node.data.kind === 'removeBgVideo') {
      for (const id of missing) videoIds.add(id)
    }
  }

  const imageById = new Map<string, string>()
  if (imageIds.size > 0) {
    try {
      const res = await fetchImpl('/api/v1/ai-images')
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          images?: Array<{ id?: string; status?: string; image_url?: string | null }>
        } | null
        for (const image of body?.images ?? []) {
          if (!image.id || !imageIds.has(image.id)) continue
          if (image.status !== 'completed' || typeof image.image_url !== 'string' || !image.image_url) continue
          imageById.set(image.id, image.image_url)
        }
      }
    } catch {
      // Resign already ran. Takes it could not sign stay on their stored address.
    }
  }

  const videoById = await fetchVideoPlaybackUrls([...videoIds], fetchImpl)

  return resigned.map(node => {
    if (node.data.kind === 'imageGen' || node.data.kind === 'removeBgImage') return applyGenerationPlayback(node, imageById)
    if (node.data.kind === 'videoGen' || node.data.kind === 'upscale' || node.data.kind === 'reframe' || node.data.kind === 'removeBgVideo') return applyGenerationPlayback(node, videoById)
    return node
  })
}
