import {
  prependOutputRun,
  type PowerStudioNode,
} from '@/components/power-studio/power-studio-graph'
import { peekVideoGenerationIds } from '@/components/power-studio/power-studio-run-video'

type FetchImpl = typeof fetch

async function hydrateVideoPreview(
  node: PowerStudioNode,
  generationId: string,
  fetchImpl: FetchImpl,
): Promise<PowerStudioNode> {
  const res = await fetchImpl(`/api/v1/ai-videos/${generationId}`)
  if (!res.ok) return node
  const body = (await res.json().catch(() => null)) as {
    status?: string
    video_url?: string | null
  } | null
  if (!body || body.status !== 'completed' || typeof body.video_url !== 'string' || !body.video_url) {
    return node
  }
  return {
    ...node,
    data: { ...node.data, previewUrl: body.video_url, status: 'done' },
  }
}

async function hydrateImagePreview(
  node: PowerStudioNode,
  generationId: string,
  fetchImpl: FetchImpl,
): Promise<PowerStudioNode> {
  // ai-images/[id] is DELETE-only today — use the signed list and match by id.
  const res = await fetchImpl('/api/v1/ai-images')
  if (!res.ok) return node
  const body = (await res.json().catch(() => null)) as {
    images?: Array<{ id?: string; status?: string; image_url?: string | null }>
  } | null
  const match = body?.images?.find(image => image.id === generationId)
  if (!match || match.status !== 'completed' || typeof match.image_url !== 'string' || !match.image_url) {
    return node
  }
  return {
    ...node,
    data: { ...node.data, previewUrl: match.image_url, status: 'done' },
  }
}

/** Ask for fresh signed playback links. Keys are the durable pointers that were sent. */
export async function requestSignedPreviewUrls(
  urls: string[],
  fetchImpl: FetchImpl = fetch,
): Promise<Record<string, string>> {
  const unique = [...new Set(urls.map(url => url.trim()).filter(url => url !== '' && !url.startsWith('blob:')))]
  if (unique.length === 0) return {}
  try {
    const res = await fetchImpl('/api/power-studio/resign-previews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: unique }),
    })
    if (!res.ok) return {}
    const body = (await res.json().catch(() => null)) as { urls?: Record<string, string> } | null
    const map = body?.urls
    if (!map || typeof map !== 'object') return {}
    return map
  } catch {
    return {}
  }
}

async function resignStoredPreviewUrls(
  nodes: PowerStudioNode[],
  fetchImpl: FetchImpl,
): Promise<PowerStudioNode[]> {
  const map = await requestSignedPreviewUrls(
    nodes.map(node => node.data.previewUrl ?? ''),
    fetchImpl,
  )
  if (Object.keys(map).length === 0) return nodes
  return nodes.map(node => {
    const current = node.data.previewUrl?.trim()
    if (!current || !map[current]) return node
    return {
      ...node,
      data: { ...node.data, previewUrl: map[current], status: node.data.status === 'idle' ? 'done' : node.data.status },
    }
  })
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
 * Refresh signed preview URLs after reopen:
 * 1) pendingGenerationIds → resume / attach finished video jobs
 * 2) generationId → AI Images / AI Videos APIs (gen cubes)
 * 3) durable Studio upload URLs → resign-previews (upload cubes + cached signed pointers)
 */
export async function hydrateNodePreviews(
  nodes: PowerStudioNode[],
  fetchImpl: FetchImpl = fetch,
): Promise<PowerStudioNode[]> {
  const withPending = await Promise.all(
    nodes.map(node => resolvePendingVideoNode(node, fetchImpl).catch(() => node)),
  )

  const needsImageList = withPending.some(
    node => node.data.kind === 'imageGen' && Boolean(node.data.generationId),
  )
  let imageList: Array<{ id?: string; status?: string; image_url?: string | null }> | null = null
  if (needsImageList) {
    try {
      const res = await fetchImpl('/api/v1/ai-images')
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          images?: Array<{ id?: string; status?: string; image_url?: string | null }>
        } | null
        imageList = body?.images ?? []
      }
    } catch {
      imageList = null
    }
  }

  const fromGenerations = await Promise.all(
    withPending.map(async node => {
      const generationId = node.data.generationId
      if (!generationId || node.data.runProblem === 'lost') return node
      // Pending video resume owns status for in-flight Runs.
      if (node.data.kind === 'videoGen' && (node.data.pendingGenerationIds?.length ?? 0) > 0) {
        return node
      }
      try {
        if (node.data.kind === 'videoGen') {
          return await hydrateVideoPreview(node, generationId, fetchImpl)
        }
        if (node.data.kind === 'imageGen') {
          if (imageList) {
            const match = imageList.find(image => image.id === generationId)
            if (
              match &&
              match.status === 'completed' &&
              typeof match.image_url === 'string' &&
              match.image_url
            ) {
              return {
                ...node,
                data: { ...node.data, previewUrl: match.image_url, status: 'done' as const },
              }
            }
            return node
          }
          return await hydrateImagePreview(node, generationId, fetchImpl)
        }
        return node
      } catch {
        return node
      }
    }),
  )

  return resignStoredPreviewUrls(fromGenerations, fetchImpl)
}
