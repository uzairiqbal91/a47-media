import { disconnectAccount } from '@/lib/social/postforme-client'
import { deleteIntegration, findIntegration } from '@/lib/social/postiz-client'
import { isPostformeConfigured, isPostizConfigured } from '@/lib/social/social-vendor'

/**
 * Revoke the vendor connection. Failures are logged by the caller.
 *
 * While both vendors are configured, a stored id is revoked on the vendor that
 * actually owns it. A Post for Me id must not be sent to Postiz delete.
 */
export async function disconnectProviderAccount(accountId: string): Promise<void> {
  if (isPostizConfigured()) {
    const integration = await findIntegration(accountId)
    if (integration) {
      await deleteIntegration(accountId)
      return
    }
  }
  if (isPostformeConfigured()) {
    await disconnectAccount(accountId)
  }
}
