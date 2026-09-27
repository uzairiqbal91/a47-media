import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { pathToFileURL } from 'node:url'
import { inspectMusicMp3 } from '../src/lib/ai/music-media'

type Resolution = 'completed-confirmed-delivery' | 'refund-confirmed-nondelivery'
type ProviderOutcome = 'unknown' | 'confirmed-nondelivery'
type Reconciliation = { generationId: string; resolution: Resolution;
  evidenceReference: string; providerOutcome: ProviderOutcome }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function validate(input: Reconciliation): Reconciliation {
  if (!UUID.test(input.generationId) || !input.evidenceReference?.trim()
    || !['completed-confirmed-delivery', 'refund-confirmed-nondelivery'].includes(input.resolution)) {
    throw new Error('Require a Music generation ID, evidence, and supported resolution')
  }
  if (input.resolution === 'refund-confirmed-nondelivery' && input.providerOutcome !== 'confirmed-nondelivery') {
    throw new Error('Refund requires confirmed non-delivery evidence; provider outcome is still unknown')
  }
  return { ...input, generationId: input.generationId.toLowerCase(), evidenceReference: input.evidenceReference.trim() }
}

export function parseMusicReconciliationArgs(args: string[]): Reconciliation {
  const flags = new Map<string, string>()
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]
    const value = args[index + 1]
    if (!['--generation', '--resolution', '--evidence', '--provider-outcome'].includes(name)
      || flags.has(name) || !value || value.startsWith('--')) {
      throw new Error('Invalid Music reconciliation arguments')
    }
    flags.set(name, value)
  }
  return validate({ generationId: flags.get('--generation') ?? '',
    resolution: flags.get('--resolution') as Resolution,
    evidenceReference: flags.get('--evidence') ?? '',
    providerOutcome: (flags.get('--provider-outcome') ?? 'unknown') as ProviderOutcome })
}

export async function reconcileMusic(client: SupabaseClient, request: Reconciliation, operatorToken: string) {
  const input = validate(request)
  if (!operatorToken?.trim()) throw new Error('Staff operator authorization required')
  const { data: identity, error: authError } = await client.auth.getUser(operatorToken)
  if (authError || !identity.user) throw new Error('Staff operator authorization required')
  const { data: staff, error: staffError } = await client.rpc('is_staff', { uid: identity.user.id })
  if (staffError || staff !== true) throw new Error('Staff operator authorization required')

  const { data: row, error: readError } = await client.from('music_generations')
    .select('id,publisher_id,status,interaction_id').eq('id', input.generationId).maybeSingle()
  if (readError || !row || row.status !== 'indeterminate' || !UUID.test(row.publisher_id)) {
    throw new Error('Music generation is not awaiting reconciliation')
  }
  const outputPath = `${row.publisher_id}/music/${row.id}/output.mp3`
  const { data: object, error: downloadError } = await client.storage.from('audio-scenes').download(outputPath)

  let outputByteSize: number | null = null
  let duration: number | null = null
  if (input.resolution === 'completed-confirmed-delivery') {
    if (downloadError || !object) throw new Error('Exact stored MP3 must exist before completion')
    const bytes = Buffer.from(await object.arrayBuffer())
    duration = await inspectMusicMp3(bytes)
    outputByteSize = bytes.length
  } else {
    if (object) throw new Error('Cannot refund Music when the stored output exists')
    if (!downloadError || Number('statusCode' in downloadError ? downloadError.statusCode : NaN) !== 404) {
      throw new Error('Stored output absence could not be confirmed')
    }
  }

  const { data: resolved, error } = await client.rpc('resolve_indeterminate_music', {
    p_generation_id: input.generationId,
    p_resolution: input.resolution,
    p_evidence_reference: input.evidenceReference,
    p_operator_id: identity.user.id,
    p_output_path: input.resolution === 'completed-confirmed-delivery' ? outputPath : null,
    p_output_byte_size: outputByteSize,
    p_output_duration_sec: duration,
    p_generated_lyrics: null,
  })
  if (error || resolved !== true) throw new Error('Music reconciliation was refused; check current state and evidence')
  return { generationId: input.generationId, resolution: input.resolution }
}

async function main() {
  const input = parseMusicReconciliationArgs(process.argv.slice(2))
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const token = process.env.MUSIC_OPERATOR_ACCESS_TOKEN
  if (!url || !key || !token) throw new Error('Database credentials and MUSIC_OPERATOR_ACCESS_TOKEN are required')
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  console.log(JSON.stringify(await reconcileMusic(client, input, token)))
}

// Run with: tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/reconcile-music.ts ...
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Music reconciliation did not complete. Check authorization, evidence, and storage.'); process.exitCode = 1 })
}
