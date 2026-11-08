/** Written on the job row only when the refund call itself fails. */
export const REFUND_ERROR_MARK = 'refund_error'

export function refundErrorMessage(reason: string): string {
  return `${REFUND_ERROR_MARK}: ${reason}`.slice(0, 240)
}

export function isRefundError(errorMessage: unknown): boolean {
  return typeof errorMessage === 'string'
    && (errorMessage === REFUND_ERROR_MARK || errorMessage.startsWith(`${REFUND_ERROR_MARK}:`))
}
