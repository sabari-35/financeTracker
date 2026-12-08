import { create } from 'zustand'
import toast from 'react-hot-toast'
import { supabase } from '../lib/supabase'
import { isInMonthYear, parseLocalDate, toLocalDateString, getWalletLedgerStats } from '../lib/dateUtils'
import {
  evaluateAndSendBudgetAlerts,
  sendDailySpendingReport,
  sendRecurringReceiptEmail,
} from '../lib/emailService'

const CATEGORIES = [
  { id: null, name: 'Food', icon: '🍕', default_type: 'necessary', color: '#F97316' },
  { id: null, name: 'Transport', icon: '🚗', default_type: 'necessary', color: '#3B82F6' },
  { id: null, name: 'Shopping', icon: '🛍️', default_type: 'unnecessary', color: '#A855F7' },
  { id: null, name: 'Rent', icon: '🏠', default_type: 'necessary', color: '#22C55E' },
  { id: null, name: 'Health', icon: '💊', default_type: 'necessary', color: '#EF4444' },
  { id: null, name: 'Entertainment', icon: '🎬', default_type: 'unnecessary', color: '#F59E0B' },
  { id: null, name: 'Subscriptions', icon: '📱', default_type: 'unnecessary', color: '#EC4899' },
  { id: null, name: 'Other', icon: '📦', default_type: 'necessary', color: '#6B7280' },
]

const STALE_MS = 60 * 1000
let activeFetchPromise = null
let activeFetchUserId = null
let recurringCheckedForUser = null
let digestCheckedForUser = null
let syncProfileCallback = null
let authGetters = { getUser: () => null, getProfile: () => null }

export function registerProfileSync(fn) {
  syncProfileCallback = fn
}

export function registerAuthGetters(getters) {
  authGetters = getters
}

function syncProfile(profile) {
  if (profile && syncProfileCallback) {
    syncProfileCallback(profile)
  }
}

function sortTransactionsDesc(list) {
  return [...list].sort((a, b) => {
    const da = parseLocalDate(a.date)?.getTime() || 0
    const db = parseLocalDate(b.date)?.getTime() || 0
    if (db !== da) return db - da
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  })
}

export const useFinanceStore = create((set, get) => ({
  transactions: [],
  categories: [],
  budgets: [],
  savingsGoals: [],
  recurringRules: [],
  debts: [],
  loading: false,
  error: null,
  loadedUserId: null,
  lastFetchedAt: 0,

  reset: () => {
    activeFetchPromise = null
    activeFetchUserId = null
    recurringCheckedForUser = null
    digestCheckedForUser = null
    set({
      transactions: [],
      categories: [],
      budgets: [],
      savingsGoals: [],
      recurringRules: [],
      debts: [],
      loading: false,
      error: null,
      loadedUserId: null,
      lastFetchedAt: 0,
    })
  },

  // ── Selectors ──────────────────────────────────────────────
  getMonthTransactions: (month, year) => {
    return get().transactions.filter(t => isInMonthYear(t.date, month, year))
  },

  getMonthExpenses: (month, year) => {
    return get().transactions.filter(
      t => isInMonthYear(t.date, month, year) && (!t.entry_kind || t.entry_kind === 'expense')
    )
  },

  getMonthIncome: (month, year) => {
    return get()
      .transactions.filter(t => isInMonthYear(t.date, month, year) && t.entry_kind === 'income')
      .reduce((s, t) => s + Number(t.amount || 0), 0)
  },

  getPendingReimbursements: () => {
    return get()
      .transactions.filter(t => t.is_shared && !t.reimbursed && Number(t.reimbursable_amount) > 0)
      .reduce((s, t) => s + Number(t.reimbursable_amount || 0), 0)
  },

  getStats: (month, year) => {
    const expenses = get().getMonthExpenses(month, year)
    const totalSpent = expenses.reduce((s, t) => s + Number(t.amount), 0)
    const necessary = expenses.filter(t => t.type === 'necessary').reduce((s, t) => s + Number(t.amount), 0)
    const unnecessary = expenses.filter(t => t.type === 'unnecessary').reduce((s, t) => s + Number(t.amount), 0)
    const score = totalSpent > 0 ? Math.round(100 - (unnecessary / totalSpent) * 100) : 100
    const totalIncome = get().getMonthIncome(month, year)
    return { totalSpent, necessary, unnecessary, score, totalIncome }
  },

  getCategorySpend: (month, year) => {
    const expenses = get().getMonthExpenses(month, year)
    const byCategory = {}
    expenses.forEach(t => {
      const key = t.category_id
      if (key) {
        byCategory[key] = (byCategory[key] || 0) + Number(t.amount)
      }
    })
    return byCategory
  },

  getImpulsePatterns: () => {
    const now = new Date()
    const weekAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7)
    const recentTxs = get().transactions.filter(t => {
      if (t.entry_kind && t.entry_kind !== 'expense') return false
      const d = parseLocalDate(t.date)
      return d && d >= weekAgo
    })
    const merchantCount = {}
    recentTxs.forEach(t => {
      if (t.merchant_name) {
        const key = t.merchant_name.trim()
        merchantCount[key] = (merchantCount[key] || 0) + 1
      }
    })
    return Object.entries(merchantCount)
      .filter(([, count]) => count >= 3)
      .map(([name, count]) => ({ name, count }))
  },

  /**
   * Safe-to-Spend Daily Allowance for remaining days of current month.
   */
  getSafeToSpendDaily: (month, year, monthlyBudget) => {
    const budget = Number(monthlyBudget || 0)
    if (budget <= 0) return null
    const { totalSpent } = get().getStats(month, year)
    const now = new Date()
    const daysInMonth = new Date(year, month, 0).getDate()
    const remainingDays = Math.max(1, daysInMonth - now.getDate() + 1)
    const remainingBudget = budget - totalSpent
    return {
      dailyLimit: Math.max(0, Math.round(remainingBudget / remainingDays)),
      remainingDays,
      remainingBudget,
    }
  },

  /**
   * Consecutive days (ending today/yesterday) with zero unnecessary expenses.
   */
  getCleanSpendStreak: () => {
    const txs = get().transactions.filter(t => !t.entry_kind || t.entry_kind === 'expense')
    if (txs.length === 0) return 0

    const unnecessaryDays = new Set(
      txs.filter(t => t.type === 'unnecessary').map(t => String(t.date || '').split('T')[0])
    )
    const earliest = txs.reduce((min, t) => {
      const d = parseLocalDate(t.date)?.getTime()
      return d && d < min ? d : min
    }, Date.now())

    const now = new Date()
    let streak = 0
    for (let i = 0; i < 60; i++) {
      const check = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
      if (check.getTime() < earliest) break
      const key = toLocalDateString(check)
      if (unnecessaryDays.has(key)) break
      streak++
    }
    return streak
  },

  /**
   * 50/30/20 breakdown (Needs vs Wants vs Savings) against total inflow or total spend+savings.
   */
  get503020Breakdown: (month, year) => {
    const { necessary, unnecessary, totalSpent, totalIncome } = get().getStats(month, year)
    const saved = Math.max(0, totalIncome - totalSpent)
    const base = totalIncome > 0 ? Math.max(totalIncome, totalSpent) : totalSpent
    if (base <= 0) {
      return { needsPct: 0, wantsPct: 0, savingsPct: 0, base: 0 }
    }
    return {
      needsPct: Math.round((necessary / base) * 100),
      wantsPct: Math.round((unnecessary / base) * 100),
      savingsPct: totalIncome > 0 ? Math.round((saved / base) * 100) : 0,
      base,
      saved,
    }
  },

  /**
   * Map of 'YYYY-MM-DD' -> total spent for Calendar Heatmap.
   */
  getDailySpendMap: (month, year) => {
    const expenses = get().getMonthExpenses(month, year)
    const map = {}
    for (const t of expenses) {
      const key = String(t.date || '').split('T')[0]
      map[key] = (map[key] || 0) + Number(t.amount || 0)
    }
    return map
  },

  /**
   * Weekday vs Weekend average spend comparison.
   */
  getWeekdayVsWeekend: (month, year) => {
    const expenses = get().getMonthExpenses(month, year)
    let weekdayTotal = 0
    let weekendTotal = 0
    const weekdayDays = new Set()
    const weekendDays = new Set()

    for (const t of expenses) {
      const d = parseLocalDate(t.date)
      if (!d) continue
      const dow = d.getDay()
      const key = String(t.date).split('T')[0]
      if (dow === 0 || dow === 6) {
        weekendTotal += Number(t.amount || 0)
        weekendDays.add(key)
      } else {
        weekdayTotal += Number(t.amount || 0)
        weekdayDays.add(key)
      }
    }

    const weekdayAvg = weekdayDays.size ? Math.round(weekdayTotal / weekdayDays.size) : 0
    const weekendAvg = weekendDays.size ? Math.round(weekendTotal / weekendDays.size) : 0
    return { weekdayTotal, weekendTotal, weekdayAvg, weekendAvg }
  },

  /**
   * Financial Discipline Badges computed live from user data.
   */
  getAchievements: (month, year, profile) => {
    const stats = get().getStats(month, year)
    const streak = get().getCleanSpendStreak()
    const budget = Number(profile?.monthly_budget || 0)
    const goals = get().savingsGoals || []
    const txs = get().transactions || []

    return [
      { id: 'budget', icon: '🎯', title: 'Budget Planner', unlocked: budget > 0 },
      { id: 'under', icon: '🛡️', title: 'Under Budget', unlocked: budget > 0 && stats.totalSpent > 0 && stats.totalSpent <= budget },
      { id: 'streak', icon: '🔥', title: '3-Day Clean Streak', unlocked: streak >= 3 },
      { id: 'score', icon: '💎', title: '80+ Spend Score', unlocked: stats.totalSpent > 0 && stats.score >= 80 },
      { id: 'saver', icon: '🏆', title: 'Goal Builder', unlocked: goals.some(g => Number(g.current_amount) > 0) },
      { id: 'tracker', icon: '📊', title: '10+ Entries Logged', unlocked: txs.length >= 10 },
    ]
  },

  // ── Loaders ──────────────────────────────────────────────
  fetchAll: async (userId, { force = false } = {}) => {
    if (!userId) return

    const state = get()
    const isFresh =
      !force &&
      state.loadedUserId === userId &&
      state.categories.length > 0 &&
      Date.now() - state.lastFetchedAt < STALE_MS

    if (isFresh) return

    if (activeFetchPromise && activeFetchUserId === userId && !force) {
      return activeFetchPromise
    }

    activeFetchUserId = userId
    set({ loading: state.loadedUserId !== userId || state.transactions.length === 0, error: null })

    activeFetchPromise = (async () => {
      try {
        const todayStr = toLocalDateString(new Date())
        let newlyLoggedRecurring = []
        let rawCats = []
        let loadedTxs = []
        let loadedBudgets = []
        let loadedGoals = []
        let loadedRules = []
        let loadedDebts = []

        // Fast-path: single PostgreSQL roundtrip via get_workspace_snapshot RPC
        const { data: snap, error: snapErr } = await supabase.rpc('get_workspace_snapshot', {
          p_today: todayStr,
        })

        if (!snapErr && snap) {
          if (snap.profile) syncProfile(snap.profile)
          rawCats = snap.categories || []
          loadedTxs = snap.transactions || []
          loadedBudgets = snap.budgets || []
          loadedGoals = snap.savings_goals || []
          loadedRules = snap.recurring_rules || []
          loadedDebts = snap.debts || []
          newlyLoggedRecurring = snap.due_logged || []
          if (recurringCheckedForUser !== userId && newlyLoggedRecurring.length > 0) {
            recurringCheckedForUser = userId
            toast.success(
              `Auto-logged ${newlyLoggedRecurring.length} due subscription${newlyLoggedRecurring.length > 1 ? 's' : ''} 🔄`
            )
          } else {
            recurringCheckedForUser = userId
          }
        } else {
          // Backward-compatible fallback if updated schema.sql RPC not yet deployed
          if (snapErr && !(snapErr.code === 'PGRST202' || /could not find the function/i.test(snapErr.message || ''))) {
            throw snapErr
          }

          if (recurringCheckedForUser !== userId) {
            recurringCheckedForUser = userId
            const { data: recRes, error: recErr } = await supabase.rpc('process_due_subscriptions', {
              p_today: todayStr,
            })
            if (!recErr && recRes?.logged?.length > 0) {
              newlyLoggedRecurring = recRes.logged
              if (recRes.profile) syncProfile(recRes.profile)
              toast.success(
                `Auto-logged ${recRes.logged.length} due subscription${recRes.logged.length > 1 ? 's' : ''} 🔄`
              )
            }
          }

          const [txRes, catRes, budRes, goalsRes, rulesRes, debtsRes, profRes] = await Promise.all([
            supabase
              .from('transactions')
              .select('*, categories(*)')
              .eq('user_id', userId)
              .order('date', { ascending: false })
              .order('created_at', { ascending: false }),
            supabase.from('categories').select('*').order('sort_order'),
            supabase.from('budgets').select('*, categories(*)').eq('user_id', userId),
            supabase.from('savings_goals').select('*').eq('user_id', userId).order('created_at', { ascending: true }),
            supabase.from('recurring_rules').select('*, categories(*)').eq('user_id', userId).order('billing_day', { ascending: true }),
            supabase.from('debts').select('*').eq('user_id', userId).order('settled', { ascending: true }).order('created_at', { ascending: false }),
            supabase.from('user_profiles').select('*').eq('id', userId).maybeSingle(),
          ])

          const firstErr = txRes.error || catRes.error || budRes.error || goalsRes.error
          if (firstErr) throw firstErr
          if (!profRes.error && profRes.data) {
            syncProfile(profRes.data)
          }

          rawCats = catRes.data || []
          loadedTxs = txRes.data || []
          loadedBudgets = budRes.data || []
          loadedGoals = goalsRes.data || []
          loadedRules = rulesRes.data || []
          loadedDebts = debtsRes.data || []
        }

        const uniqueCats = rawCats.length
          ? [...new Map(rawCats.map(c => [`${c.user_id || 'global'}:${c.name.toLowerCase()}`, c])).values()]
          : CATEGORIES

        set({
          transactions: loadedTxs,
          categories: uniqueCats,
          budgets: loadedBudgets,
          savingsGoals: loadedGoals,
          recurringRules: loadedRules,
          debts: loadedDebts,
          loadedUserId: userId,
          lastFetchedAt: Date.now(),
          error: null,
        })

        // Background email notifications (non-blocking, deduplicated in DB email_logs table)
        const currentUser = authGetters.getUser()
        const currentProfile = authGetters.getProfile()
        if (currentUser) {
          if (newlyLoggedRecurring.length > 0) {
            sendRecurringReceiptEmail({
              user: currentUser,
              profile: currentProfile,
              loggedTransactions: newlyLoggedRecurring,
            }).catch(e => console.warn('Recurring email skipped:', e.message))

            evaluateAndSendBudgetAlerts({
              user: currentUser,
              profile: currentProfile,
              transactions: loadedTxs,
              budgets: loadedBudgets,
              categories: uniqueCats,
              latestTx: newlyLoggedRecurring[0],
            }).catch(e => console.warn('Budget alert skipped:', e.message))
          }

          if (digestCheckedForUser !== userId) {
            digestCheckedForUser = userId
            sendDailySpendingReport({
              user: currentUser,
              profile: currentProfile,
              transactions: loadedTxs,
              manual: false,
            }).catch(e => console.warn('Daily digest skipped:', e.message))
          }
        }
      } catch (err) {
        console.error('fetchAll failed:', err)
        set({ error: err.message || 'Failed to load financial data' })
      } finally {
        set({ loading: false })
        activeFetchPromise = null
        activeFetchUserId = null
      }
    })()

    return activeFetchPromise
  },

  // ── Ledger Mutations ───────────────────────────────────────
  addTransaction: async (tx) => {
    const amount = Number(tx.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Amount must be greater than zero')
    }
    const entryKind = tx.entry_kind || 'expense'
    if (!['expense', 'income', 'transfer'].includes(entryKind)) {
      throw new Error('Invalid entry kind')
    }
    if (entryKind === 'expense' && !tx.category_id) {
      throw new Error('Category is required — please wait for categories to load')
    }

    const { data, error } = await supabase.rpc('record_ledger_entry', {
      p_entry_kind: entryKind,
      p_amount: Math.round(amount * 100) / 100,
      p_payment_method: tx.payment_method || 'upi',
      p_date: tx.date || toLocalDateString(new Date()),
      p_category_id: tx.category_id || null,
      p_type: tx.type || 'necessary',
      p_note: tx.note ? String(tx.note).trim().slice(0, 200) : null,
      p_merchant_name: tx.merchant_name ? String(tx.merchant_name).trim().slice(0, 120) : null,
      p_income_source: tx.income_source ? String(tx.income_source).trim().slice(0, 60) : null,
      p_to_payment_method: tx.to_payment_method || null,
      p_is_recurring: Boolean(tx.is_recurring),
      p_is_shared: Boolean(tx.is_shared),
      p_split_with: tx.split_with ? String(tx.split_with).trim().slice(0, 120) : null,
      p_reimbursable_amount: tx.is_shared ? Math.max(0, Number(tx.reimbursable_amount) || 0) : 0,
    })

    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    if (data?.transaction) {
      set(state => ({
        transactions: sortTransactionsDesc([data.transaction, ...state.transactions]),
        recurringRules: data.recurring_rule
          ? [...state.recurringRules, data.recurring_rule]
          : state.recurringRules,
      }))
    }
    return data?.transaction
  },

  updateTransaction: async (id, updates) => {
    const existing = get().transactions.find(t => t.id === id)
    if (!existing) throw new Error('Transaction not found')

    const amt = Number(updates.amount ?? existing.amount)
    if (!Number.isFinite(amt) || amt <= 0) throw new Error('Amount must be greater than zero')

    const baseParams = {
      p_tx_id: id,
      p_amount: Math.round(amt * 100) / 100,
      p_payment_method: updates.payment_method ?? existing.payment_method ?? 'upi',
      p_date: updates.date ?? existing.date,
      p_category_id: updates.category_id ?? existing.category_id,
      p_type: updates.type ?? existing.type ?? 'necessary',
      p_note: 'note' in updates ? (updates.note ? String(updates.note).trim().slice(0, 200) : null) : existing.note,
      p_merchant_name: 'merchant_name' in updates ? (updates.merchant_name ? String(updates.merchant_name).trim().slice(0, 120) : null) : existing.merchant_name,
      p_is_recurring: 'is_recurring' in updates ? Boolean(updates.is_recurring) : Boolean(existing.is_recurring),
      p_is_shared: 'is_shared' in updates ? Boolean(updates.is_shared) : Boolean(existing.is_shared),
      p_split_with: 'split_with' in updates ? (updates.split_with || null) : existing.split_with,
      p_reimbursable_amount: 'reimbursable_amount' in updates ? Math.max(0, Number(updates.reimbursable_amount) || 0) : Number(existing.reimbursable_amount || 0),
    }

    let { data, error } = await supabase.rpc('update_ledger_entry', {
      ...baseParams,
      p_income_source: 'income_source' in updates ? (updates.income_source ? String(updates.income_source).trim().slice(0, 60) : null) : existing.income_source,
      p_to_payment_method: 'to_payment_method' in updates ? (updates.to_payment_method || null) : existing.to_payment_method,
    })

    // Backward-compatible fallback if database still has the 12-arg signature
    if (error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
      const retry = await supabase.rpc('update_ledger_entry', baseParams)
      data = retry.data
      error = retry.error
    }

    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    if (data?.transaction) {
      set(state => ({
        transactions: sortTransactionsDesc(state.transactions.map(t => (t.id === id ? data.transaction : t))),
      }))
    }
    return data?.transaction
  },

  reconcileWalletsFromLedger: async () => {
    const currentUser = authGetters.getUser()
    if (!currentUser?.id) throw new Error('Not authenticated')

    const { data, error } = await supabase.rpc('reconcile_wallets_from_ledger')
    if (!error && data?.profile) {
      syncProfile(data.profile)
      set(state => ({
        transactions: state.transactions.map(t => ({ ...t, wallet_applied: true })),
      }))
      return data
    }

    // Fallback if schema.sql RPC not yet deployed on Supabase: compute exact ledger nets and sync profile + rows
    if (error && !(error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
      throw error
    }

    const ledger = getWalletLedgerStats(get().transactions, authGetters.getProfile())
    const nextWallets = {
      cash_balance: Math.max(0, ledger.cash.ledgerNet),
      upi_balance: Math.max(0, ledger.upi.ledgerNet),
      card_balance: Math.max(0, ledger.card.ledgerNet),
    }

    const { data: updatedProf, error: profErr } = await supabase
      .from('user_profiles')
      .update(nextWallets)
      .eq('id', currentUser.id)
      .select()
      .single()
    if (profErr) throw profErr

    await supabase
      .from('transactions')
      .update({ wallet_applied: true })
      .eq('user_id', currentUser.id)
      .eq('wallet_applied', false)

    syncProfile(updatedProf)
    set(state => ({
      transactions: state.transactions.map(t => ({ ...t, wallet_applied: true })),
    }))
    return { profile: updatedProf, ledger }
  },

  deleteTransaction: async (id) => {
    const { data, error } = await supabase.rpc('delete_ledger_entry', { p_tx_id: id })
    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    set(state => ({ transactions: state.transactions.filter(t => t.id !== id) }))
  },

  bulkImportTransactions: async (rows, applyWallets = false) => {
    const { data, error } = await supabase.rpc('bulk_import_transactions', {
      p_rows: rows,
      p_apply_wallets: Boolean(applyWallets),
    })
    if (error) throw error
    if (data?.profile) syncProfile(data.profile)
    if (Array.isArray(data?.inserted) && data.inserted.length > 0) {
      set(state => ({
        transactions: sortTransactionsDesc([...data.inserted, ...state.transactions]),
      }))
    }
    return data?.inserted || []
  },

  settleReimbursement: async (txId, wallet = 'upi') => {
    const { data, error } = await supabase.rpc('settle_reimbursement', {
      p_tx_id: txId,
      p_credit_wallet: wallet,
    })
    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    set(state => {
      let nextTxs = state.transactions.map(t => (t.id === txId ? data.transaction : t))
      if (data?.income_transaction) {
        nextTxs = [data.income_transaction, ...nextTxs]
      }
      return { transactions: sortTransactionsDesc(nextTxs) }
    })
    return data
  },

  // ── Debts / IOU Tracker ────────────────────────────────────
  recordDebt: async ({ person_name, direction, amount, payment_method, due_date, note, adjust_wallet }) => {
    const { data, error } = await supabase.rpc('record_debt', {
      p_person_name: String(person_name || '').trim(),
      p_direction: direction,
      p_amount: Math.round(Number(amount) * 100) / 100,
      p_wallet: payment_method || 'upi',
      p_due_date: due_date || null,
      p_note: note ? String(note).trim().slice(0, 200) : null,
      p_adjust_wallet: Boolean(adjust_wallet),
    })
    if (error) throw error
    if (data?.profile) syncProfile(data.profile)
    if (data?.debt) {
      set(state => ({ debts: [data.debt, ...state.debts] }))
    }
    return data?.debt
  },

  repayDebt: async ({ debt_id, amount, payment_method, adjust_wallet }) => {
    const { data, error } = await supabase.rpc('repay_debt', {
      p_debt_id: debt_id,
      p_amount: Math.round(Number(amount) * 100) / 100,
      p_wallet: payment_method || 'upi',
      p_adjust_wallet: Boolean(adjust_wallet),
    })
    if (error) throw error
    if (data?.profile) syncProfile(data.profile)
    if (data?.debt) {
      set(state => ({
        debts: state.debts.map(d => (d.id === data.debt.id ? data.debt : d)),
      }))
    }
    return data?.debt
  },

  deleteDebt: async (id) => {
    const { error } = await supabase.rpc('delete_debt', { p_debt_id: id })
    if (error) {
      if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) {
        const legacy = await supabase.from('debts').delete().eq('id', id)
        if (legacy.error) throw legacy.error
      } else {
        throw error
      }
    }
    set(state => ({ debts: state.debts.filter(d => d.id !== id) }))
  },

  // ── Custom Categories ──────────────────────────────────────
  createCustomCategory: async ({ user_id, name, icon, default_type, color }) => {
    const cleanName = String(name || '').trim()
    if (!cleanName) throw new Error('Category name is required')
    const { data, error } = await supabase
      .from('categories')
      .insert({
        user_id,
        name: cleanName.slice(0, 30),
        icon: icon || '🏷️',
        default_type: default_type === 'unnecessary' ? 'unnecessary' : 'necessary',
        color: color || '#F97316',
        sort_order: 50,
      })
      .select()
      .single()
    if (error) throw error
    set(state => ({ categories: [...state.categories, data] }))
    return data
  },

  deleteCustomCategory: async (id) => {
    const { error } = await supabase.from('categories').delete().eq('id', id)
    if (error) throw error
    set(state => ({ categories: state.categories.filter(c => c.id !== id) }))
  },

  // ── Recurring Rules ────────────────────────────────────────
  toggleRecurringRule: async (id, isActive) => {
    const { data, error } = await supabase
      .from('recurring_rules')
      .update({ is_active: Boolean(isActive) })
      .eq('id', id)
      .select('*, categories(*)')
      .single()
    if (error) throw error
    set(state => ({
      recurringRules: state.recurringRules.map(r => (r.id === id ? data : r)),
    }))
    return data
  },

  deleteRecurringRule: async (id) => {
    const { error } = await supabase.from('recurring_rules').delete().eq('id', id)
    if (error) throw error
    set(state => ({
      recurringRules: state.recurringRules.filter(r => r.id !== id),
    }))
  },

  // ── Budgets & Savings Goals ────────────────────────────────
  upsertBudget: async (budget) => {
    const limitAmount = Number(budget.limit_amount)
    if (!Number.isFinite(limitAmount) || limitAmount < 0) {
      throw new Error('Budget limit cannot be negative')
    }
    if (!budget.category_id) {
      throw new Error('Valid category ID is required')
    }

    const payload = {
      user_id: budget.user_id,
      category_id: budget.category_id,
      limit_amount: Math.round(limitAmount * 100) / 100,
      month: budget.month,
      year: budget.year,
    }

    const { data, error } = await supabase
      .from('budgets')
      .upsert(payload, { onConflict: 'user_id,category_id,month,year' })
      .select('*, categories(*)')
      .single()
    if (error) throw error

    set(state => {
      const exists = state.budgets.find(
        b =>
          b.user_id === data.user_id &&
          b.category_id === data.category_id &&
          b.month === data.month &&
          b.year === data.year
      )
      return {
        budgets: exists
          ? state.budgets.map(b =>
              b.user_id === data.user_id &&
              b.category_id === data.category_id &&
              b.month === data.month &&
              b.year === data.year
                ? data
                : b
            )
          : [...state.budgets, data],
      }
    })
    return data
  },

  addSavingsGoal: async (goal) => {
    const name = String(goal.name ?? '').trim()
    const targetAmount = Number(goal.target_amount)
    if (!name) throw new Error('Goal name is required')
    if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
      throw new Error('Target amount must be greater than zero')
    }

    const payload = {
      user_id: goal.user_id,
      name: name.slice(0, 100),
      target_amount: Math.round(targetAmount * 100) / 100,
      current_amount: 0,
      target_date: goal.target_date || null,
    }

    const { data, error } = await supabase.from('savings_goals').insert(payload).select().single()
    if (error) throw error
    set(state => ({ savingsGoals: [...state.savingsGoals, data] }))
    return data
  },

  updateSavingsGoal: async (id, updates) => {
    const clean = {}
    if ('name' in updates) {
      const name = String(updates.name ?? '').trim()
      if (!name) throw new Error('Goal name cannot be empty')
      clean.name = name.slice(0, 100)
    }
    if ('target_amount' in updates) {
      const amt = Number(updates.target_amount)
      if (!Number.isFinite(amt) || amt <= 0) throw new Error('Target amount must be greater than zero')
      clean.target_amount = Math.round(amt * 100) / 100
    }
    if ('current_amount' in updates) {
      const amt = Number(updates.current_amount)
      if (!Number.isFinite(amt) || amt < 0) throw new Error('Goal balance cannot be negative')
      clean.current_amount = Math.round(amt * 100) / 100
    }
    if ('target_date' in updates) {
      clean.target_date = updates.target_date || null
    }

    const { data, error } = await supabase
      .from('savings_goals')
      .update(clean)
      .eq('id', id)
      .select()
      .single()
    if (error) throw error
    set(state => ({ savingsGoals: state.savingsGoals.map(g => (g.id === id ? data : g)) }))
    return data
  },

  deleteSavingsGoal: async (id) => {
    const { error } = await supabase.from('savings_goals').delete().eq('id', id)
    if (error) throw error
    set(state => ({ savingsGoals: state.savingsGoals.filter(g => g.id !== id) }))
  },

  transferSavingsGoal: async ({ goalId, amount, direction, wallet, month, year }) => {
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error('Transfer amount must be greater than zero')
    }

    const { data, error } = await supabase.rpc('transfer_savings_goal', {
      p_goal_id: goalId,
      p_amount: Math.round(num * 100) / 100,
      p_direction: direction,
      p_wallet: wallet,
      p_month: month,
      p_year: year,
    })

    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    if (data?.goal) {
      set(state => ({
        savingsGoals: state.savingsGoals.map(g => (g.id === data.goal.id ? data.goal : g)),
      }))
    }
    return data
  },

  deleteEntireAccountData: async ({ deleteAuthUser = false } = {}) => {
    const currentUser = authGetters.getUser()
    if (!currentUser?.id) throw new Error('Not authenticated')

    const { data, error } = await supabase.rpc('delete_entire_account_data', {
      p_delete_auth_user: Boolean(deleteAuthUser),
    })
    if (error) throw error

    recurringCheckedForUser = null
    digestCheckedForUser = null

    if (data?.account_deleted) {
      get().reset()
      return { accountDeleted: true }
    }

    if (data?.profile) syncProfile(data.profile)
    const defaultCats = Array.isArray(data?.categories) && data.categories.length > 0
      ? data.categories
      : CATEGORIES

    set({
      transactions: [],
      categories: defaultCats,
      budgets: [],
      savingsGoals: [],
      recurringRules: [],
      debts: [],
      loadedUserId: currentUser.id,
      lastFetchedAt: Date.now(),
      error: null,
    })
    return { accountDeleted: false }
  },
}))
