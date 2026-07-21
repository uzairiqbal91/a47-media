export type WorkflowApprovalErrorCode =
  | 'task_not_found'
  | 'workspace_mismatch'
  | 'workspace_access_denied'
  | 'self_approval'
  | 'not_approver'

export class WorkflowApprovalError extends Error {
  constructor(
    public readonly code: WorkflowApprovalErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'WorkflowApprovalError'
  }
}

interface ApprovalRequestIdentity {
  workspaceId: string
  taskId: string
  approverUserId: string
}

interface ApprovalTaskIdentity {
  workspaceId: string
  triggeredBy: string
}

interface ApprovalAuthorizationDeps {
  loadTask(taskId: string): Promise<ApprovalTaskIdentity | null>
  hasWorkspaceAccess(workspaceId: string, userId: string): Promise<boolean>
  isActiveApprover(workspaceId: string, userId: string): Promise<boolean>
}

/**
 * Server-side separation-of-duties check for a workflow hook resume.
 *
 * `approverUserId` must come from the authenticated session. The browser only chooses the decision;
 * it never gets to assert who made it.
 */
export async function authorizeWorkflowApproval(
  input: ApprovalRequestIdentity,
  deps: ApprovalAuthorizationDeps,
): Promise<{ approvedBy: string }> {
  const task = await deps.loadTask(input.taskId)
  if (!task) {
    throw new WorkflowApprovalError('task_not_found', 'Task not found')
  }
  if (task.workspaceId !== input.workspaceId) {
    throw new WorkflowApprovalError(
      'workspace_mismatch',
      'Task does not belong to this workspace',
    )
  }
  if (!(await deps.hasWorkspaceAccess(input.workspaceId, input.approverUserId))) {
    throw new WorkflowApprovalError('workspace_access_denied', 'Workspace access denied')
  }
  if (task.triggeredBy === input.approverUserId) {
    throw new WorkflowApprovalError(
      'self_approval',
      'The task author cannot approve their own action',
    )
  }
  if (!(await deps.isActiveApprover(input.workspaceId, input.approverUserId))) {
    throw new WorkflowApprovalError('not_approver', 'User is not an active approver')
  }

  return { approvedBy: input.approverUserId }
}
