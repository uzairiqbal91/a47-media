import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'

type Resolution = 'retry-confirmed-not-accepted' | 'refund-confirmed-nondelivery'
type Reconciliation = { generationId: string; providerRequestId: string; evidenceReference: string; resolution: Resolution }
type Dispatch = (client: SupabaseClient, generationId: string) => Promise<{ started: boolean }>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function audioSceneWorkflowMetadata(manifest: unknown): { workflowId: string } {
  const workflows = (manifest as { workflows?: Record<string, Record<string, { workflowId?: unknown }>> })?.workflows
  const entry = Object.entries(workflows ?? {}).find(([path]) => path.replace(/^\.\//, '') === 'src/workflows/audio-scene-generation.ts')
  const workflowId = entry?.[1]?.audioSceneGenerationWorkflow?.workflowId
  if (typeof workflowId !== 'string' || !workflowId.startsWith('workflow//') || !workflowId.endsWith('//audioSceneGenerationWorkflow')) throw new Error('Built Sound Scene workflow metadata is required')
  return { workflowId }
}
function validate(input: Reconciliation): Reconciliation {
  if (!UUID.test(input.generationId) || !UUID.test(input.providerRequestId)
    || input.generationId.toLowerCase() !== input.providerRequestId.toLowerCase()
    || !input.evidenceReference?.trim() || !['retry-confirmed-not-accepted', 'refund-confirmed-nondelivery'].includes(input.resolution)) {
    throw new Error('Require matching generation/provider UUIDs, nonempty evidence, and exactly one supported resolution')
  }
  return { ...input, generationId: input.generationId.toLowerCase(), providerRequestId: input.providerRequestId.toLowerCase(), evidenceReference: input.evidenceReference.trim() }
}
export function parseAudioSceneReconciliationArgs(args: string[]): Reconciliation {
  const flags = new Map<string, string>()
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]
    const value = args[index + 1]
    if (!['--generation', '--provider-request', '--evidence', '--resolution'].includes(name) || flags.has(name) || !value || value.startsWith('--')) throw new Error('Invalid reconciliation arguments')
    flags.set(name, value)
  }
  return validate({ generationId: flags.get('--generation') ?? '', providerRequestId: flags.get('--provider-request') ?? '',
    evidenceReference: flags.get('--evidence') ?? '', resolution: flags.get('--resolution') as Resolution })
}
export async function reconcileAudioScene(client: SupabaseClient, request: Reconciliation, operatorToken: string, dispatch: Dispatch) {
  const input = validate(request)
  if (!operatorToken?.trim()) throw new Error('Staff operator authorization required')
  const { data: identity, error: authError } = await client.auth.getUser(operatorToken)
  if (authError || !identity.user) throw new Error('Staff operator authorization required')
  const { data: staff, error: staffError } = await client.rpc('is_staff', { uid: identity.user.id })
  if (staffError || staff !== true) throw new Error('Staff operator authorization required')
  const { data: resolved, error } = await client.rpc('resolve_indeterminate_audio_scene', {
    p_generation_id: input.generationId, p_provider_request_id: input.providerRequestId,
    p_resolution: input.resolution, p_evidence_reference: input.evidenceReference, p_operator_id: identity.user.id,
  })
  if (error || resolved !== true) throw new Error('Sound Scene reconciliation was refused; check its current status and provider evidence')
  let dispatched = false
  if (input.resolution === 'retry-confirmed-not-accepted') {
    try { dispatched = (await dispatch(client, input.generationId)).started } catch { /* The queued row remains recoverable by the cron. */ }
  }
  return { generationId: input.generationId, resolution: input.resolution, dispatched }
}

async function main() {
  const input = parseAudioSceneReconciliationArgs(process.argv.slice(2))
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const token = process.env.AUDIO_SCENE_OPERATOR_ACCESS_TOKEN
  if (!url || !key || !token) throw new Error('Database credentials and AUDIO_SCENE_OPERATOR_ACCESS_TOKEN are required')
  if (input.resolution === 'retry-confirmed-not-accepted' && !process.env.WORKFLOW_TARGET_WORLD) {
    throw new Error('Explicit Workflow target configuration is required for retry dispatch')
  }
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { dispatchAudioSceneGeneration } = await import('../src/lib/ai/audio-scene-dispatch')
  // tsx does not run the Workflow compiler. Use the target build's emitted identity and the configured Workflow world.
  const manifestPath = process.env.AUDIO_SCENE_WORKFLOW_MANIFEST
  const metadata = input.resolution === 'retry-confirmed-not-accepted'
    ? audioSceneWorkflowMetadata(JSON.parse(await readFile(manifestPath ?? 'src/app/.well-known/workflow/v1/manifest.json', 'utf8')))
    : undefined
  const result = await reconcileAudioScene(client, input, token, (service, generationId) => dispatchAudioSceneGeneration(service, generationId, metadata))
  console.log(JSON.stringify(result))
}
// Run with: tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/reconcile-audio-scene.ts ...
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Sound Scene reconciliation did not complete. Check authorization, arguments, and current state.'); process.exitCode = 1 })
}
