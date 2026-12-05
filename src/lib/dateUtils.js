/**
 * Timezone-safe date, currency, spending, and CSV export helpers.
 * Avoids `new Date('YYYY-MM-DD')` UTC midnight shifting bugs in local timezones.
 */

export function toLocalDateString(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseLocalDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null
  const datePart = dateStr.split('T')[0]
  const parts = datePart.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null
  const [y, m, d] = parts
  return new Date(y, m - 1, d)
}

export function formatLocalDate(dateStr, options = { day: 'numeric', month: 'short' }, locale = 'en-IN') {
  const d = parseLocalDate(dateStr)
  if (!d) return ''
  return d.toLocaleDateString(locale, options)
}

export function isInMonthYear(dateStr, month, year) {
  if (!dateStr || typeof dateStr !== 'string') return false
  const datePart = dateStr.split('T')[0]
  const [y, m] = datePart.split('-').map(Number)
  return m === month && y === year
}

/**
 * Aggregates expense spending by payment method ('cash', 'upi', 'card').
 * Only counts entry_kind === 'expense' (or legacy rows without entry_kind).
 */
export function getSpentByMethod(transactions) {
  const spent = { cash: 0, upi: 0, card: 0 }
  for (const t of transactions) {
    if (t.entry_kind && t.entry_kind !== 'expense') continue
    const m = t.payment_method || 'upi'
    spent[m] = (spent[m] || 0) + Number(t.amount || 0)
  }
  return spent
}

/**
 * Aggregates income credits by payment method ('cash', 'upi', 'card').
 */
export function getIncomeByMethod(transactions) {
  const inc = { cash: 0, upi: 0, card: 0 }
  for (const t of transactions) {
    if (t.entry_kind !== 'income') continue
    const m = t.payment_method || 'upi'
    inc[m] = (inc[m] || 0) + Number(t.amount || 0)
  }
  return inc
}

export function formatINR(amount, { signed = false } = {}) {
  const num = Number(amount) || 0
  const formatted = '₹' + Math.abs(num).toLocaleString('en-IN')
  if (signed && num < 0) return `-${formatted}`
  return formatted
}

/**
 * Escapes a single CSV cell and mitigates spreadsheet formula injection (=, +, -, @, \t, \r).
 */
export function sanitizeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value)
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

/**
 * Builds UTF-8 BOM CSV string for Excel/Google Sheets compatibility.
 */
export function buildTransactionsCsv(transactions) {
  const headers = [
    'Date',
    'Kind',
    'Category',
    'Classification',
    'Amount (INR)',
    'Payment Method',
    'To Wallet',
    'Income Source',
    'Merchant',
    'Note',
    'Recurring',
    'Shared With',
    'Reimbursable (INR)',
    'Reimbursed',
  ]

  const rows = transactions.map(t => [
    t.date || '',
    t.entry_kind || 'expense',
    t.entry_kind === 'transfer'
      ? 'Wallet Transfer'
      : t.entry_kind === 'income'
        ? (t.income_source || 'Income')
        : (t.categories?.name || 'Other'),
    t.entry_kind === 'expense' ? (t.type || 'necessary') : '-',
    Number(t.amount || 0).toFixed(2),
    (t.payment_method || 'upi').toUpperCase(),
    t.to_payment_method ? t.to_payment_method.toUpperCase() : '',
    t.income_source || '',
    t.merchant_name || '',
    t.note || '',
    t.is_recurring ? 'Yes' : 'No',
    t.is_shared ? (t.split_with || 'Shared') : '',
    t.is_shared ? Number(t.reimbursable_amount || 0).toFixed(2) : '',
    t.is_shared ? (t.reimbursed ? 'Settled' : 'Pending') : '',
  ])

  const csvLines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map(row => row.map(sanitizeCsvCell).join(',')),
  ]
  return '\uFEFF' + csvLines.join('\r\n')
}
