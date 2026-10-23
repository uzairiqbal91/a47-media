/**
 * ENG-1544 — which provider the screens talk to.
 *
 * `api` calls the routes proposed on ENG-1543 (`/api/w/[id]/brand-kit/style-generations`), which
 * do not exist on staging yet; `sample` plays a fixed round. The page decides from the env
 * (`styleSetProviderKind`) and passes the kind down, so no client code reads `process.env`.
 */
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type { ActiveRoundSummary, StartRoundInput, StyleRound, StyleSetProvider, StyleSetProviderKind } from '@/lib/brand/style-set-generator'
import { createSampleProvider } from '@/lib/brand/style-set-generator-sample'

async function readJson<T>(res: Response, fallback: string): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(json.error ?? fallback)
  return json
}

export function createApiProvider(workspaceId: string): StyleSetProvider {
  const base = `/api/w/${workspaceId}/brand-kit/style-generations`
  return {
    async startRound(input) {
      const files = input.source.files ?? []
      let res: Response
      if (files.length > 0) {
        const form = new FormData()
        form.set('kind', input.kind)
        form.set('mode', input.mode)
        files.forEach((file) => form.append('files', file))
        res = await fetch(base, { method: 'POST', body: form })
      } else {
        res = await fetch(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: input.kind, mode: input.mode, source: { referenceSetId: input.source.referenceSetId, instagramPostUrl: input.source.instagramPostUrl } }),
        })
      }
      return readJson<StyleRound>(res, 'The round could not be started.')
    },
    async readRound(roundId) {
      return readJson<StyleRound>(await fetch(`${base}/${roundId}`), 'The round could not be read.')
    },
    async approveReading(roundId, picks) {
      const res = await fetch(`${base}/${roundId}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(picks) })
      return readJson<StyleRound>(res, 'The reading could not be approved.')
    },
    async retryVariation(roundId, letter: StyleVariationLetter) {
      const res = await fetch(`${base}/${roundId}/variations/${letter}/retry`, { method: 'POST' })
      return readJson<StyleRound>(res, 'That set could not be painted again.')
    },
    async adoptVariation(roundId, letter: StyleVariationLetter, input) {
      const res = await fetch(`${base}/${roundId}/variations/${letter}/adopt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
      return readJson<{ referenceSetId: string }>(res, 'The set could not be saved.')
    },
    async activeRound() {
      const res = await fetch(`${base}?active=1`)
      if (res.status === 404) return null
      const json = await readJson<{ round: ActiveRoundSummary | null }>(res, 'The round could not be read.')
      return json.round
    },
  }
}

export function createStyleSetProvider(kind: StyleSetProviderKind, workspaceId: string): StyleSetProvider {
  return kind === 'api' ? createApiProvider(workspaceId) : createSampleProvider()
}

export type { StartRoundInput }
