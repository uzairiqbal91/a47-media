import { describe, it, expect } from 'vitest'
import { canvasUploadPaths } from './canvas-upload-paths'

const HOST = 'https://proj.supabase.co/storage/v1/object'

describe('canvasUploadPaths', () => {
  it('finds public and signed upload URLs anywhere in the graph', () => {
    const graph = {
      version: 1,
      nodes: [
        { id: 'a', data: { previewUrl: `${HOST}/public/ai_videos/u1/uploads/clip.mp4` } },
        { id: 'b', data: { outputVersions: [{ url: `${HOST}/sign/ai_videos/u1/uploads/pic.png?token=abc` }] } },
        { id: 'c', data: { previewUrl: `${HOST}/public/ai_videos/u1/generated/out.mp4` } },
        { id: 'd', data: { previewUrl: `${HOST}/public/ai_images/u1/uploads/other.png` } },
      ],
      edges: [],
    }
    expect(canvasUploadPaths(graph, 'ai_videos')).toEqual(['u1/uploads/clip.mp4', 'u1/uploads/pic.png'])
  })

  it('decodes encoded file names so they match storage list names', () => {
    const graph = { nodes: [{ data: { previewUrl: `${HOST}/public/ai_videos/u1/uploads/my%20clip.mp4` } }] }
    expect(canvasUploadPaths(graph, 'ai_videos')).toEqual(['u1/uploads/my clip.mp4'])
  })

  it('returns nothing for an empty graph', () => {
    expect(canvasUploadPaths(null, 'ai_videos')).toEqual([])
    expect(canvasUploadPaths({ version: 1, nodes: [], edges: [] }, 'ai_videos')).toEqual([])
  })
})
