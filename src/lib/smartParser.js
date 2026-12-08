import { toLocalDateString } from './dateUtils.js'

const KEYWORD_CATEGORY_MAP = [
  { cat: 'Food', keywords: ['swiggy', 'zomato', 'food', 'dinner', 'lunch', 'breakfast', 'cafe', 'coffee', 'tea', 'chai', 'biryani', 'pizza', 'burger', 'restaurant', 'grocer', 'blinkit', 'zepto', 'instamart', 'bigbasket', 'milk', 'bakery'] },
  { cat: 'Transport', keywords: ['uber', 'ola', 'rapido', 'auto', 'cab', 'taxi', 'metro', 'bus', 'train', 'irctc', 'fuel', 'petrol', 'diesel', 'parking', 'toll', 'flight', 'redbus'] },
  { cat: 'Shopping', keywords: ['amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'nykaa', 'mall', 'clothes', 'shoes', 'shopping', 'electronics', 'watch'] },
  { cat: 'Rent', keywords: ['rent', 'landlord', 'maintenance', 'electricity', 'eb', 'water', 'wifi', 'broadband', 'jiofiber', 'airtel', 'gas', 'cylinder', 'bill'] },
  { cat: 'Health', keywords: ['pharmacy', 'apollo', 'medplus', 'pharmeasy', '1mg', 'doctor', 'hospital', 'clinic', 'medicine', 'dental', 'health', 'gym'] },
  { cat: 'Entertainment', keywords: ['movie', 'pvr', 'inox', 'bookmyshow', 'cinema', 'game', 'steam', 'playstation', 'concert', 'bowling', 'outing', 'party'] },
  { cat: 'Subscriptions', keywords: ['netflix', 'spotify', 'youtube', 'prime', 'hotstar', 'disney', 'icloud', 'chatgpt', 'claude', 'subscription', 'plan', 'recharge'] },
]

export function autoCategorizeDescription(text, availableCategories = []) {
  const lower = String(text || '').toLowerCase()
  for (const rule of KEYWORD_CATEGORY_MAP) {
    if (rule.keywords.some(kw => lower.includes(kw))) {
      const match = availableCategories.find(c => c.name.toLowerCase() === rule.cat.toLowerCase())
      if (match) return match
      return { name: rule.cat, default_type: ['Shopping', 'Entertainment', 'Subscriptions'].includes(rule.cat) ? 'unnecessary' : 'necessary' }
    }
  }
  const fallback = availableCategories.find(c => c.name === 'Other')
  return fallback || { name: 'Other', default_type: 'necessary' }
}

/**
 * Parses natural language quick-entry text into structured transaction fields.
 * Examples:
 *   "paid 280 for swiggy via upi"
 *   "got 50000 salary in upi"
 *   "transfer 2000 from upi to cash"
 *   "uber 145 cash"
 */
export function parseNaturalLanguageEntry(input, availableCategories = []) {
  const raw = String(input || '').trim()
  if (!raw) return null
  const lower = raw.toLowerCase()

  // Extract first positive numeric amount (handles ₹2,500 or 280.50)
  const amtMatch = raw.replace(/,/g, '').match(/(?:₹|rs\.?\s*)?(\d+(?:\.\d{1,2})?)/i)
  if (!amtMatch) return null
  const amount = Number(amtMatch[1])
  if (!Number.isFinite(amount) || amount <= 0) return null

  // Detect transfer ("transfer 2000 from upi to cash")
  const transferMatch = lower.match(/\b(?:transfer|move)\b.*\b(cash|upi|card)\b.*\bto\b.*\b(cash|upi|card)\b/)
  if (transferMatch && transferMatch[1] !== transferMatch[2]) {
    return {
      entry_kind: 'transfer',
      amount,
      payment_method: transferMatch[1],
      to_payment_method: transferMatch[2],
      note: raw.slice(0, 120),
      date: toLocalDateString(new Date()),
    }
  }

  // Detect income
  const isIncome = /\b(received|got|credited|salary|refund|cashback|bonus|freelance|income|earned)\b/.test(lower)
  const incomeSource = lower.includes('salary')
    ? 'Salary'
    : lower.includes('refund')
      ? 'Refund'
      : lower.includes('cashback')
        ? 'Cashback'
        : lower.includes('freelance')
          ? 'Freelance'
          : lower.includes('bonus')
            ? 'Bonus'
            : 'Other'

  // Detect payment method
  let payment_method = 'upi'
  if (/\bcash\b/.test(lower)) payment_method = 'cash'
  else if (/\bcard\b|\bcredit\b|\bdebit\b|\brupay\b|\bvisa\b/.test(lower)) payment_method = 'card'

  // Extract clean note/merchant by stripping numbers, filler words, and method tokens
  const cleanNote = raw
    .replace(/(?:₹|rs\.?)\s*\d[\d,]*(?:\.\d{1,2})?/gi, '')
    .replace(/\b\d[\d,]*(?:\.\d{1,2})?\b/g, '')
    .replace(/\b(paid|spent|for|on|via|by|in|at|from|to|got|received|credited|cash|upi|card)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

  const matchedCat = autoCategorizeDescription(raw, availableCategories)

  return {
    entry_kind: isIncome ? 'income' : 'expense',
    amount,
    income_source: isIncome ? incomeSource : null,
    category: matchedCat,
    type: matchedCat.default_type || 'necessary',
    payment_method,
    merchant_name: cleanNote && cleanNote.length <= 30 ? cleanNote : '',
    note: cleanNote || raw.slice(0, 120),
    date: toLocalDateString(new Date()),
  }
}

/**
 * Splits a single CSV line handling RFC-4180 quotes.
 */
function parseCsvLine(line) {
  const cells = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

function normalizeImportDate(raw) {
  const s = String(raw || '').trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (dmy) {
    const day = dmy[1].padStart(2, '0')
    const month = dmy[2].padStart(2, '0')
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]
    return `${year}-${month}-${day}`
  }
  return toLocalDateString(new Date())
}

/**
 * Parses a bank/UPI or FinanceTracker CSV file into normalized transaction objects ready for preview & bulk import.
 */
export function parseCsvStatement(csvText, availableCategories = []) {
  const cleanText = String(csvText || '').replace(/^\uFEFF/, '')
  const lines = cleanText.split(/\r?\n/).filter(l => l.trim().length > 0)
  if (lines.length < 2) throw new Error('CSV must contain a header row and at least one data row')

  const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase())
  const findCol = (patterns) => headers.findIndex(h => patterns.some(p => h.includes(p)))

  const dateIdx = findCol(['date', 'time', 'txn date'])
  const amtIdx = findCol(['amount', 'debit', 'inr', 'value', 'withdrawal'])
  const creditIdx = findCol(['credit', 'deposit'])
  const noteIdx = findCol(['note', 'description', 'narration', 'particulars', 'remark', 'details', 'merchant'])
  const catIdx = findCol(['category'])
  const kindIdx = findCol(['kind', 'entry_kind'])
  const typeIdx = findCol(['classification', 'type'])
  const methodIdx = findCol(['payment', 'method', 'mode', 'wallet'])
  const toMethodIdx = findCol(['to wallet', 'to_payment_method', 'destination'])

  if (amtIdx === -1 && creditIdx === -1) {
    throw new Error('Could not find an "Amount" column in CSV headers')
  }

  const rows = []
  for (let i = 1; i < lines.length && rows.length < 200; i++) {
    const cols = parseCsvLine(lines[i])
    let rawAmt = amtIdx !== -1 ? Number(String(cols[amtIdx] || '').replace(/[₹,\s]/g, '')) : 0
    let entryKind = 'expense'

    if (kindIdx !== -1) {
      const k = String(cols[kindIdx] || '').toLowerCase()
      if (k.includes('transfer')) entryKind = 'transfer'
      else if (k.includes('income') || k.includes('credit')) entryKind = 'income'
    } else if (creditIdx !== -1) {
      const credAmt = Number(String(cols[creditIdx] || '').replace(/[₹,\s]/g, ''))
      if (credAmt > 0 && (!rawAmt || rawAmt <= 0)) {
        rawAmt = credAmt
        entryKind = 'income'
      }
    }

    if (!Number.isFinite(rawAmt) || rawAmt <= 0) continue

    const note = noteIdx !== -1 ? cols[noteIdx] || '' : ''
    const catName = catIdx !== -1 ? cols[catIdx] || '' : ''
    const matchedCat =
      availableCategories.find(c => c.name.toLowerCase() === catName.toLowerCase()) ||
      autoCategorizeDescription(`${catName} ${note}`, availableCategories)

    let method = 'upi'
    const rawMethod = methodIdx !== -1 ? String(cols[methodIdx] || '').toLowerCase() : note.toLowerCase()
    if (rawMethod.includes('cash')) method = 'cash'
    else if (rawMethod.includes('card')) method = 'card'

    let toMethod = null
    if (entryKind === 'transfer') {
      const rawTo = toMethodIdx !== -1 ? String(cols[toMethodIdx] || '').toLowerCase() : ''
      if (rawTo.includes('cash')) toMethod = 'cash'
      else if (rawTo.includes('card')) toMethod = 'card'
      else if (rawTo.includes('upi')) toMethod = 'upi'
      if (!toMethod || toMethod === method) {
        toMethod = method === 'upi' ? 'cash' : 'upi'
      }
    }

    let txType = matchedCat.default_type || 'necessary'
    if (typeIdx !== -1) {
      const tVal = String(cols[typeIdx] || '').toLowerCase()
      if (tVal.includes('unnecessary')) txType = 'unnecessary'
      else if (tVal.includes('necessary')) txType = 'necessary'
    }

    rows.push({
      date: dateIdx !== -1 ? normalizeImportDate(cols[dateIdx]) : toLocalDateString(new Date()),
      amount: Math.round(rawAmt * 100) / 100,
      entry_kind: entryKind,
      category_id: matchedCat.id || null,
      category_name: matchedCat.name || 'Other',
      type: txType,
      payment_method: method,
      to_payment_method: toMethod,
      note: note.slice(0, 200),
      merchant_name: '',
      income_source: entryKind === 'income' ? 'CSV Import' : '',
    })
  }

  if (rows.length === 0) throw new Error('No valid positive transactions found in CSV')
  return rows
}
