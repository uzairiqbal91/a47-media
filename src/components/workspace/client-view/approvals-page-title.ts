export type ApprovalsTab = 'waiting' | 'changes' | 'approved'

/** Visible page heading for each approvals tab. Unknown queries stay on Waiting. */
export const APPROVALS_PAGE_TITLE: Record<ApprovalsTab, string> = {
  waiting: 'Awaiting your approval',
  changes: 'Changes requested',
  approved: 'Approved',
}

const WORKBENCH_TITLE_SUFFIX = ' | A47 Media Workbench'

export function approvalsTabFromQuery(value: string | null | undefined): ApprovalsTab {
  if (value === 'changes' || value === 'approved') return value
  return 'waiting'
}

export function approvalsPageTitle(value: string | string[] | null | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value
  return APPROVALS_PAGE_TITLE[approvalsTabFromQuery(raw)]
}

/** Browser tab title. Same suffix as `workbenchTitle`, without pulling server auth into the client. */
export function approvalsDocumentTitle(value: string | string[] | null | undefined): string {
  return `${approvalsPageTitle(value)}${WORKBENCH_TITLE_SUFFIX}`
}
