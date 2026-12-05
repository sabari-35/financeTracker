/**
 * Timezone-safe date, currency, and spending helpers shared across stores and pages.
 * Avoids `new Date('YYYY-MM-DD')` UTC midnight shifting bugs in local timezones.
 */

/**
 * Formats a Date object as local 'YYYY-MM-DD' (never UTC).
 */
export function toLocalDateString(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Parses a 'YYYY-MM-DD' (or ISO) string into a local Date at midnight without UTC shift.
 * Returns null if input is invalid.
 */
export function parseLocalDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null
  const datePart = dateStr.split('T')[0]
  const parts = datePart.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null
  const [y, m, d] = parts
  return new Date(y, m - 1, d)
}

/**
 * Formats a 'YYYY-MM-DD' string in local time using Intl.DateTimeFormat options.
 */
export function formatLocalDate(dateStr, options = { day: 'numeric', month: 'short' }, locale = 'en-IN') {
  const d = parseLocalDate(dateStr)
  if (!d) return ''
  return d.toLocaleDateString(locale, options)
}

/**
 * Checks whether a 'YYYY-MM-DD' string falls in the given 1-based month & full year.
 */
export function isInMonthYear(dateStr, month, year) {
  if (!dateStr || typeof dateStr !== 'string') return false
  const datePart = dateStr.split('T')[0]
  const [y, m] = datePart.split('-').map(Number)
  return m === month && y === year
}

/**
 * Aggregates spent amounts by payment method ('cash', 'upi', 'card') for a list of transactions.
 */
export function getSpentByMethod(transactions) {
  const spent = { cash: 0, upi: 0, card: 0 }
  for (const t of transactions) {
    const m = t.payment_method || 'upi'
    spent[m] = (spent[m] || 0) + Number(t.amount || 0)
  }
  return spent
}

/**
 * Formats an amount in INR (₹) cleanly.
 */
export function formatINR(amount, { signed = false } = {}) {
  const num = Number(amount) || 0
  const formatted = '₹' + Math.abs(num).toLocaleString('en-IN')
  if (signed && num < 0) return `-${formatted}`
  return formatted
}
