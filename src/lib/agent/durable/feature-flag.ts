export function isAgentWorkflowSpikeEnabled(): boolean {
  return process.env.ENABLE_AGENT_WORKFLOW_SPIKE === 'true'
}

export function workflowSpikeDisabledResponse(): Response {
  return Response.json({ error: 'Not found' }, { status: 404 })
}
