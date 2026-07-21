import { WorkflowAgentSpike } from '@/components/workspace/WorkflowAgentSpike'

export default async function WorkflowAgentSpikePage({
  params,
}: {
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params

  return (
    <WorkflowAgentSpike
      workspaceId={workspaceId}
      enabled={process.env.ENABLE_AGENT_WORKFLOW_SPIKE === 'true'}
    />
  )
}
