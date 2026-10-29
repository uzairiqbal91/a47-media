/**
 * ENG-1544 — which provider the screens talk to.
 *
 * `api` calls ENG-1543's routes (`/api/w/[id]/brand-kit/style-generations`, contract in
 * `style-generation-contract.ts`); `sample` plays a fixed round. The page decides from the env
 * (`styleSetProviderKind`) and passes the kind down, so no client code reads `process.env`.
 *
 * The routes answer start, approve and retry with a short receipt, not the round, so each of those
 * reads the round back: the wizard always holds a whole `StyleRound`. Dropped files go up through
 * the brand-kit assets route first, the way Sources & pictures uploads a reference, and the round
 * starts from their asset ids.
 */
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type { StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'
import type { ActiveRoundSummary, StartRoundInput, StyleRound, StyleSetProvider, StyleSetProviderKind, TrendLibrary } from '@/lib/brand/style-set-generator'
import { RoundAlreadyRunningError } from '@/lib/brand/style-set-generator'
import { createSampleProvider } from '@/lib/brand/style-set-generator-sample'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'

async function readJson<T>(res: Response, fallback: string): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; roundId?: string }
  if (res.status === 409 && json.roundId) throw new RoundAlreadyRunningError(json.error ?? fallback, json.roundId)
  if (!res.ok) throw new Error(json.error ?? fallback)
  return json
}

/** How long `approveReading` waits for the job to leave awaiting_approval: 15 reads, a second apart. */
const APPROVE_WAKE_TRIES = 15
const APPROVE_WAKE_MS = 1_000

const postJson = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Uploads the dropped images as loose references and returns their asset ids. PDFs are refused: the assets route takes images only. */
async function uploadExamples(workspaceId: string, files: File[]): Promise<string[]> {
  const images = files.filter((file) => file.type.startsWith('image/'))
  if (images.length < files.length) throw new Error('PDFs can\'t be read yet. Upload the slides as images.')
  const assetIds: string[] = []
  for (const file of images) {
    if (await isHeicFile(file)) throw new Error(`${file.name}: HEIC isn't supported. Export it as JPEG or PNG first.`)
    const form = new FormData()
    form.append('file', await compressToJpeg(file, { cropAspect: null, maxEdge: 1536 }), 'reference.jpg')
    const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, { method: 'POST', body: form })
    const { asset_id: assetId } = await readJson<{ asset_id?: string }>(res, `Could not upload ${file.name}.`)
    if (!assetId) throw new Error(`Could not upload ${file.name}.`)
    assetIds.push(assetId)
  }
  return assetIds
}

export function createApiProvider(workspaceId: string): StyleSetProvider {
  const base = `/api/w/${workspaceId}/brand-kit/style-generations`
  const readRound = async (roundId: string) =>
    readJson<StyleRound>(await fetch(`${base}/${roundId}`), 'The round could not be read.')
  return {
    async startRound(input) {
      if (input.mode === 'trends') {
        // ENG-1550 — no example: the formats picked (up to five); the engine fills the rest.
        const res = await postJson(base, { kind: input.kind, mode: 'trends', source: { trendFormatIds: input.source.trendFormatIds ?? [] } })
        const { id } = await readJson<{ id: string }>(res, 'The round could not be started.')
        return readRound(id)
      }
      const files = input.source.files ?? []
      const source = files.length > 0
        ? { assetIds: await uploadExamples(workspaceId, files) }
        : { referenceSetId: input.source.referenceSetId, instagramPostUrl: input.source.instagramPostUrl }
      const res = await postJson(base, { kind: input.kind, mode: input.mode, source, ...(input.paintAfterReading ? { paintAfterReading: true } : {}) })
      const { id } = await readJson<{ id: string }>(res, 'The round could not be started.')
      return readRound(id)
    },
    readRound,
    async approveReading(roundId, picks) {
      await readJson(await postJson(`${base}/${roundId}/approve`, picks), 'The reading could not be approved.')
      // The job takes a moment to wake, and the wizard stops polling while a round reads
      // awaiting_approval, so wait here (the Paint button keeps its spinner) until it moves on.
      let round = await readRound(roundId)
      for (let i = 0; i < APPROVE_WAKE_TRIES && round.stage === 'awaiting_approval'; i++) {
        await new Promise((resolve) => setTimeout(resolve, APPROVE_WAKE_MS))
        round = await readRound(roundId)
      }
      return round
    },
    async retryVariation(roundId, letter: StyleVariationLetter) {
      const res = await fetch(`${base}/${roundId}/variations/${letter}/retry`, { method: 'POST' })
      await readJson(res, 'That set could not be painted again.')
      return readRound(roundId)
    },
    async adoptVariation(roundId, letter: StyleVariationLetter, input) {
      const { tags, ...adopt } = input
      const res = await postJson(`${base}/${roundId}/variations/${letter}/adopt`, adopt)
      const { referenceSetId } = await readJson<{ referenceSetId: string }>(res, 'The set could not be saved.')
      if (!tags || tags.length === 0) return { referenceSetId }
      // ENG-1560 — the tags go on the saved set (ENG-1546's accept). The set is saved either way.
      const tagged = await fetch(`/api/w/${workspaceId}/brand-kit/style-sets/${referenceSetId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags }),
      }).catch(() => null)
      return { referenceSetId, tagsSaved: Boolean(tagged?.ok) }
    },
    async listTrends() {
      return readJson<TrendLibrary>(await fetch(`/api/w/${workspaceId}/brand-kit/style-trends`), 'The trend library could not be read.')
    },
    async refineVariation(roundId, letter, input) {
      const res = await postJson(`${base}/${roundId}/variations/${letter}/refine`, input)
      await readJson(res, 'The new version could not start.')
      // It has started (and holds its charge): one slow read must not leave the page thinking it hasn't.
      try {
        return await readRound(roundId)
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        return readRound(roundId).catch(() => {
          throw new Error('The new version started, but this page could not refresh. Reload to see it.')
        })
      }
    },
    async restoreVariation(roundId, letter, version) {
      const res = await postJson(`${base}/${roundId}/variations/${letter}/restore`, { version })
      await readJson(res, 'That version could not be restored.')
      return readRound(roundId)
    },
    async readVariationVersion(roundId, letter, version) {
      const params = new URLSearchParams({ letter, version: String(version) })
      const round = await readJson<StyleRound>(await fetch(`${base}/${roundId}?${params.toString()}`), 'That version could not be read.')
      const variation = round.variations.find((item) => item.letter === letter)
      if (!variation) throw new Error('That version could not be read.')
      return variation
    },
    async cancelRound(roundId) {
      await readJson(await fetch(`${base}/${roundId}/cancel`, { method: 'POST' }), 'The round could not be stopped.')
    },
    async activeRound() {
      const res = await fetch(base)
      if (res.status === 404) return null
      const json = await readJson<{ active: ActiveRoundSummary | null }>(res, 'The round could not be read.')
      return json.active
    },
    async startInfo() {
      return readJson<StyleRoundStartInfo>(await fetch(`${base}/start-info`), 'The price could not be read.')
    },
  }
}

export function createStyleSetProvider(kind: StyleSetProviderKind, workspaceId: string): StyleSetProvider {
  return kind === 'api' ? createApiProvider(workspaceId) : createSampleProvider()
}

export type { StartRoundInput }
