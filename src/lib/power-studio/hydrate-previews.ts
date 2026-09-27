import type { PowerStudioNode } from '@/components/power-studio/power-studio-graph'

type FetchImpl = typeof fetch

async function hydrateVideoPreview(
  node: PowerStudioNode,
  generationId: string,
  fetchImpl: FetchImpl,
): Promise<PowerStudioNode> {
  const res = await fetchImpl(`/api/ai-videos/${generationId}`)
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
  const res = await fetchImpl('/api/ai-images')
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

async function resignStoredPreviewUrls(
  nodes: PowerStudioNode[],
  fetchImpl: FetchImpl,
): Promise<PowerStudioNode[]> {
  const candidates = nodes
    .map(node => node.data.previewUrl?.trim())
    .filter((url): url is string => typeof url === 'string' && url !== '' && !url.startsWith('blob:'))
  if (candidates.length === 0) return nodes

  try {
    const res = await fetchImpl('/api/power-studio/resign-previews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [...new Set(candidates)] }),
    })
    if (!res.ok) return nodes
    const body = (await res.json().catch(() => null)) as { urls?: Record<string, string> } | null
    const map = body?.urls
    if (!map || typeof map !== 'object') return nodes
    return nodes.map(node => {
      const current = node.data.previewUrl?.trim()
      if (!current || !map[current]) return node
      return {
        ...node,
        data: { ...node.data, previewUrl: map[current], status: node.data.status === 'idle' ? 'done' : node.data.status },
      }
    })
  } catch {
    return nodes
  }
}

/**
 * Refresh signed preview URLs after reopen:
 * 1) generationId → AI Images / AI Videos APIs (gen cubes)
 * 2) durable Studio upload URLs → resign-previews (upload cubes + cached signed pointers)
 */
export async function hydrateNodePreviews(
  nodes: PowerStudioNode[],
  fetchImpl: FetchImpl = fetch,
): Promise<PowerStudioNode[]> {
  const needsImageList = nodes.some(
    node => node.data.kind === 'imageGen' && Boolean(node.data.generationId),
  )
  let imageList: Array<{ id?: string; status?: string; image_url?: string | null }> | null = null
  if (needsImageList) {
    try {
      const res = await fetchImpl('/api/ai-images')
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
    nodes.map(async node => {
      const generationId = node.data.generationId
      if (!generationId) return node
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
