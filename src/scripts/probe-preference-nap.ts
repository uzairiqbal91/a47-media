import { writeFileSync } from 'node:fs'

import { runPreferenceNap, scanWorkspacePassiveNap } from '@/lib/chat-preferences/run-nap'
import { listChatPreferences } from '@/lib/chat-preferences/store'
import { createServiceClient } from '@/lib/supabase/service'

const XYZ2 = '2526fc16-6d08-487a-80ec-805b88d9845f'
const LINKEDIN_CHAT = 'cd604d02-51ad-4bdc-afe7-7d739646dd31'
const ICE_CREAM_CHAT = '63bb6a2b-c8a3-4125-81b3-542045d63996'
const ACTOR = '3b31b312-ced2-4bd5-8be4-8c396d6a46b9'

async function main() {
  const before = await listChatPreferences(await createServiceClient(), XYZ2)
  const explicitKeep = await runPreferenceNap({
    workspaceId: XYZ2,
    actorUserId: ACTOR,
    conversationId: LINKEDIN_CHAT,
    userMessage: 'From now on, always default to LinkedIn carousel.',
    kind: 'explicit',
    dryRun: true,
  })
  const explicitDrop = await runPreferenceNap({
    workspaceId: XYZ2,
    actorUserId: ACTOR,
    conversationId: ICE_CREAM_CHAT,
    userMessage: 'can you remember that I like ice cream?',
    kind: 'explicit',
    dryRun: true,
  })
  const passive = await runPreferenceNap({
    workspaceId: XYZ2,
    actorUserId: ACTOR,
    conversationId: LINKEDIN_CHAT,
    userMessage: 'What format will you use for the next post?',
    kind: 'passive',
    dryRun: true,
  })
  const scanAll = await scanWorkspacePassiveNap({
    workspaceId: XYZ2,
    actorUserId: ACTOR,
    dryRun: true,
  })
  const after = await listChatPreferences(await createServiceClient(), XYZ2)
  const report = { before, explicitKeep, explicitDrop, passive, scanAll, after }
  writeFileSync('/opt/cursor/artifacts/xyz2_nap_probe.json', JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}

void main().catch((err) => {
  console.error(err)
  process.exit(1)
})
