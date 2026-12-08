/**
 * Shared pure validation helpers usable across UI, stores, and unit tests.
 */

export function validatePinFormat(pin) {
  return /^\d{4}$/.test(String(pin || ''))
}

export function validatePositiveAmount(amount) {
  const num = Number(amount)
  return Number.isFinite(num) && num > 0
}

export function validateSplitShare(totalAmount, reimbursableAmount) {
  const total = Number(totalAmount)
  const share = Number(reimbursableAmount)
  return Number.isFinite(total) && total > 0 && Number.isFinite(share) && share > 0 && share <= total
}
