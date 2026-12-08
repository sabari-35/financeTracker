import { supabase } from './supabase.js'
import { toLocalDateString, formatLocalDate } from './dateUtils.js'
import { computeMonthStats, computeMonthExpenses, computeSafeToSpendDaily, computeCleanSpendStreak } from './spendCalc.js'
import {
  buildBudgetWarningEmail,
  buildBudgetExceededEmail,
  buildCategoryLimitEmail,
  buildLowWalletEmail,
  buildDailyDigestEmail,
  buildRecurringLoggedEmail,
} from './emailTemplates.js'

const BREVO_API_BASE = 'https://api.brevo.com/v3'
const MONTHS_LONG = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
]

let cachedSender = null

function getApiKey() {
  const key = import.meta.env?.VITE_BREVO_API_KEY
  if (!key || key === 'your_brevo_api_key_here') return null
  return key.trim()
}

export function isBrevoConfigured() {
  return Boolean(getApiKey())
}

async function resolveSender(apiKey) {
  const envEmail = import.meta.env?.VITE_BREVO_SENDER_EMAIL
  if (envEmail && envEmail !== 'verified_sender@yourdomain.com') {
    return { name: 'Finance Tracker', email: envEmail.trim() }
  }
  if (cachedSender) return cachedSender

  const res = await fetch(`${BREVO_API_BASE}/senders`, {
    headers: {
      'api-key': apiKey,
      Accept: 'application/json',
    },
  })
  if (!res.ok) {
    throw new Error('Could not resolve verified Brevo sender. Set VITE_BREVO_SENDER_EMAIL in .env.')
  }
  const data = await res.json()
  const active = (data.senders || []).find(s => s.active) || (data.senders || [])[0]
  if (!active?.email) {
    throw new Error('No active verified sender found in your Brevo account.')
  }
  cachedSender = { name: active.name || 'Finance Tracker', email: active.email }
  return cachedSender
}

export async function sendBrevoEmail({ toEmail, toName, subject, htmlContent }) {
  const apiKey = getApiKey()
  if (!apiKey) throw new Error('VITE_BREVO_API_KEY is not configured in .env')
  if (!toEmail) throw new Error('Recipient email is missing')

  const sender = await resolveSender(apiKey)
  const response = await fetch(`${BREVO_API_BASE}/smtp/email`, {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender,
      to: [{ email: toEmail, name: toName || toEmail.split('@')[0] }],
      subject,
      htmlContent,
    }),
  })

  if (!response.ok) {
    let errText = `Brevo API error (${response.status})`
    try {
      const errJson = await response.json()
      if (errJson?.message) errText = errJson.message
    } catch {
      // ignore json parse failure
    }
    throw new Error(errText)
  }

  return response.json()
}

const sessionAlertCache = new Set()

function memKey(userId, alertKey) {
  return `${userId}:${alertKey}`
}

async function hasAlertBeenSent(userId, alertKey) {
  if (sessionAlertCache.has(memKey(userId, alertKey))) return true

  try {
    const { data, error } = await supabase
      .from('email_logs')
      .select('id')
      .eq('user_id', userId)
      .eq('alert_key', alertKey)
      .maybeSingle()
    if (!error && data) {
      sessionAlertCache.add(memKey(userId, alertKey))
      return true
    }
  } catch {
    // Ignore if email_logs table not yet migrated
  }
  return false
}

async function markAlertSent(userId, alertKey, emailType) {
  sessionAlertCache.add(memKey(userId, alertKey))
  try {
    await supabase
      .from('email_logs')
      .upsert(
        { user_id: userId, alert_key: alertKey, email_type: emailType },
        { onConflict: 'user_id,alert_key' }
      )
  } catch {
    // Graceful fallback if email_logs table not created yet
  }
}

function getAppUrl() {
  return typeof window !== 'undefined' ? window.location.origin : ''
}

function getWalletsSnapshot(profile) {
  return {
    cash: Number(profile?.cash_balance || 0),
    upi: Number(profile?.upi_balance || 0),
    card: Number(profile?.card_balance || 0),
  }
}

/**
 * Evaluates monthly budget, category budgets, and low wallet thresholds after an expense,
 * sending non-duplicate Brevo alerts automatically.
 */
export async function evaluateAndSendBudgetAlerts({
  user,
  profile,
  transactions = [],
  budgets = [],
  categories = [],
  latestTx = null,
}) {
  if (!isBrevoConfigured()) return { sentTypes: [] }
  const toEmail = profile?.email || user?.email
  if (!user?.id || !toEmail) return { sentTypes: [] }
  if (profile?.email_alerts_enabled === false) return { sentTypes: [] }

  const userName = profile?.name || user?.user_metadata?.full_name || toEmail.split('@')[0]
  const now = new Date()
  const month = now.getMonth() + 1
  const year = now.getFullYear()
  const monthKey = `${year}-${String(month).padStart(2, '0')}`
  const todayKey = toLocalDateString(now)
  const monthLabel = `${MONTHS_LONG[month - 1]} ${year}`
  const appUrl = getAppUrl()
  const wallets = getWalletsSnapshot(profile)
  const threshold = Number(profile?.alert_threshold || 80)

  const stats = computeMonthStats(transactions, month, year)
  const monthExpenses = computeMonthExpenses(transactions, month, year)
  const monthlyBudget = Number(profile?.monthly_budget || 0)

  const sentTypes = []

  // Top 3 categories for monthly budget emails
  const catTotals = {}
  for (const t of monthExpenses) {
    const cid = t.category_id || 'other'
    if (!catTotals[cid]) {
      catTotals[cid] = {
        id: cid,
        name: t.categories?.name || 'Other',
        icon: t.categories?.icon || '📦',
        amount: 0,
      }
    }
    catTotals[cid].amount += Number(t.amount || 0)
  }
  const topCategories = Object.values(catTotals).sort((a, b) => b.amount - a.amount).slice(0, 3)

  // 1. Overall Monthly Budget Check (Exceeded vs Approaching)
  if (monthlyBudget > 0 && stats.totalSpent > 0) {
    const pct = Math.round((stats.totalSpent / monthlyBudget) * 100)
    if (pct >= 100) {
      const alertKey = `budget_exceeded:${monthKey}`
      if (!(await hasAlertBeenSent(user.id, alertKey))) {
        const mail = buildBudgetExceededEmail({
          userName,
          monthLabel,
          spent: stats.totalSpent,
          budget: monthlyBudget,
          pct,
          score: stats.score,
          necessary: stats.necessary,
          unnecessary: stats.unnecessary,
          wallets,
          appUrl,
        })
        await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
        await markAlertSent(user.id, alertKey, 'budget_exceeded')
        sentTypes.push('budget_exceeded')
      }
    } else if (pct >= threshold) {
      const alertKey = `budget_warning:${monthKey}:${threshold}`
      if (!(await hasAlertBeenSent(user.id, alertKey))) {
        const safeInfo = computeSafeToSpendDaily(transactions, month, year, monthlyBudget)
        const mail = buildBudgetWarningEmail({
          userName,
          monthLabel,
          spent: stats.totalSpent,
          budget: monthlyBudget,
          threshold,
          pct,
          safeDaily: safeInfo?.dailyLimit || 0,
          remainingDays: safeInfo?.remainingDays || 1,
          topCategories,
          wallets,
          appUrl,
        })
        await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
        await markAlertSent(user.id, alertKey, 'budget_warning')
        sentTypes.push('budget_warning')
      }
    }
  }

  // 2. Category Limit Checks (check the affected category if latestTx provided, else all)
  const relevantBudgets = budgets.filter(
    b =>
      b.month === month &&
      b.year === year &&
      Number(b.limit_amount) > 0 &&
      (!latestTx?.category_id || b.category_id === latestTx.category_id)
  )

  for (const bud of relevantBudgets) {
    const cat = categories.find(c => c.id === bud.category_id) || bud.categories
    const catName = cat?.name || 'Category'
    const catIcon = cat?.icon || '📦'
    const limit = Number(bud.limit_amount)
    const spent = catTotals[bud.category_id]?.amount || 0
    if (spent <= 0) continue

    const pct = Math.round((spent / limit) * 100)
    if (pct >= 100) {
      const alertKey = `cat_exceeded:${bud.category_id}:${monthKey}`
      if (!(await hasAlertBeenSent(user.id, alertKey))) {
        const mail = buildCategoryLimitEmail({
          userName,
          monthLabel,
          categoryName: catName,
          categoryIcon: catIcon,
          spent,
          limit,
          pct,
          exceeded: true,
          recentNote: latestTx?.note || latestTx?.merchant_name || '',
          appUrl,
        })
        await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
        await markAlertSent(user.id, alertKey, 'cat_exceeded')
        sentTypes.push(`cat_exceeded:${catName}`)
      }
    } else if (pct >= threshold) {
      const alertKey = `cat_warning:${bud.category_id}:${monthKey}:${threshold}`
      if (!(await hasAlertBeenSent(user.id, alertKey))) {
        const mail = buildCategoryLimitEmail({
          userName,
          monthLabel,
          categoryName: catName,
          categoryIcon: catIcon,
          spent,
          limit,
          pct,
          exceeded: false,
          recentNote: latestTx?.note || latestTx?.merchant_name || '',
          appUrl,
        })
        await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
        await markAlertSent(user.id, alertKey, 'cat_warning')
        sentTypes.push(`cat_warning:${catName}`)
      }
    }
  }

  // 3. Low Wallet Check (if user uses wallets and latest method drops low)
  const anyWalletConfigured = wallets.cash > 0 || wallets.upi > 0 || wallets.card > 0
  if (anyWalletConfigured && latestTx?.payment_method) {
    const method = latestTx.payment_method
    const bal = wallets[method] ?? 0
    const lowFloor = monthlyBudget > 0 ? Math.min(1000, Math.max(200, Math.round(monthlyBudget * 0.1))) : 500
    if (bal <= lowFloor) {
      const alertKey = `wallet_low:${method}:${todayKey}`
      if (!(await hasAlertBeenSent(user.id, alertKey))) {
        const walletLabel = method === 'cash' ? 'Cash' : method === 'upi' ? 'UPI' : 'Card'
        const mail = buildLowWalletEmail({
          userName,
          walletLabel,
          balance: bal,
          wallets,
          appUrl,
        })
        await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
        await markAlertSent(user.id, alertKey, 'wallet_low')
        sentTypes.push(`wallet_low:${method}`)
      }
    }
  }

  return { sentTypes }
}

/**
 * Sends the Daily Spending Report email.
 * When manual=false (auto on daily app open), summarizes yesterday (or today if today has activity)
 * at most once per day. When manual=true, sends today's full digest immediately.
 */
export async function sendDailySpendingReport({ user, profile, transactions = [], manual = false }) {
  if (!isBrevoConfigured()) {
    if (manual) throw new Error('VITE_BREVO_API_KEY is not configured in .env')
    return { sent: false }
  }
  const toEmail = profile?.email || user?.email
  if (!user?.id || !toEmail) {
    if (manual) throw new Error('User email not found')
    return { sent: false }
  }
  if (!manual && profile?.daily_digest_enabled === false) {
    return { sent: false }
  }

  const now = new Date()
  const todayStr = toLocalDateString(now)
  const alertKey = `daily_digest:${todayStr}`

  if (!manual && (await hasAlertBeenSent(user.id, alertKey))) {
    return { sent: false }
  }

  // If auto-running and today has 0 entries yet, summarize yesterday's spending instead
  const todayTxs = transactions.filter(t => String(t.date || '').split('T')[0] === todayStr)
  let targetDate = now
  let targetStr = todayStr
  let targetTxs = todayTxs

  if (!manual && todayTxs.length === 0) {
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    const yStr = toLocalDateString(yesterday)
    const yTxs = transactions.filter(t => String(t.date || '').split('T')[0] === yStr)
    if (yTxs.length === 0) {
      // Avoid sending empty auto-digests on inactive days
      return { sent: false }
    }
    targetDate = yesterday
    targetStr = yStr
    targetTxs = yTxs
  }

  const reportMonth = targetDate.getMonth() + 1
  const reportYear = targetDate.getFullYear()
  const monthLabel = `${MONTHS_LONG[reportMonth - 1]} ${reportYear}`
  const reportDateLabel = formatLocalDate(targetStr, { day: 'numeric', month: 'short', year: 'numeric' })

  const todaySpent = targetTxs
    .filter(t => !t.entry_kind || t.entry_kind === 'expense')
    .reduce((s, t) => s + Number(t.amount || 0), 0)

  const monthStats = computeMonthStats(transactions, reportMonth, reportYear)
  const cleanStreak = computeCleanSpendStreak(transactions)
  const userName = profile?.name || user?.user_metadata?.full_name || toEmail.split('@')[0]

  const mail = buildDailyDigestEmail({
    userName,
    reportDateLabel,
    todaySpent,
    todayIncome: monthStats.totalIncome,
    todayTransactions: targetTxs,
    monthLabel,
    monthSpent: monthStats.totalSpent,
    monthlyBudget: Number(profile?.monthly_budget || 0),
    score: monthStats.score,
    cleanStreak,
    wallets: getWalletsSnapshot(profile),
    appUrl: getAppUrl(),
  })

  await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
  if (!manual) {
    await markAlertSent(user.id, alertKey, 'daily_digest')
  }
  return { sent: true, subject: mail.subject }
}

/**
 * Sends a confirmation email when recurring subscriptions are auto-logged.
 */
export async function sendRecurringReceiptEmail({ user, profile, loggedTransactions = [] }) {
  if (!isBrevoConfigured() || !loggedTransactions.length) return { sent: false }
  const toEmail = profile?.email || user?.email
  if (!user?.id || !toEmail) return { sent: false }
  if (profile?.email_alerts_enabled === false) return { sent: false }

  const todayStr = toLocalDateString(new Date())
  const alertKey = `recurring_logged:${todayStr}:${loggedTransactions.length}`
  if (await hasAlertBeenSent(user.id, alertKey)) return { sent: false }

  const userName = profile?.name || user?.user_metadata?.full_name || toEmail.split('@')[0]
  const mail = buildRecurringLoggedEmail({
    userName,
    loggedTransactions,
    wallets: getWalletsSnapshot(profile),
    appUrl: getAppUrl(),
  })

  await sendBrevoEmail({ toEmail, toName: userName, subject: mail.subject, htmlContent: mail.html })
  await markAlertSent(user.id, alertKey, 'recurring_logged')
  return { sent: true }
}
