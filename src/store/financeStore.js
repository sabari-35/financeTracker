import { create } from 'zustand'
import toast from 'react-hot-toast'
import { supabase } from '../lib/supabase'
import { isInMonthYear, parseLocalDate, toLocalDateString } from '../lib/dateUtils'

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
let syncProfileCallback = null

export function registerProfileSync(fn) {
  syncProfileCallback = fn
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
  loading: false,
  error: null,
  loadedUserId: null,
  lastFetchedAt: 0,

  reset: () => {
    activeFetchPromise = null
    activeFetchUserId = null
    recurringCheckedForUser = null
    set({
      transactions: [],
      categories: [],
      budgets: [],
      savingsGoals: [],
      recurringRules: [],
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
        // Process due recurring subscriptions once per login session
        if (recurringCheckedForUser !== userId) {
          recurringCheckedForUser = userId
          const { data: recRes, error: recErr } = await supabase.rpc('process_due_subscriptions', {
            p_today: toLocalDateString(new Date()),
          })
          if (!recErr && recRes?.logged?.length > 0) {
            if (recRes.profile) syncProfile(recRes.profile)
            toast.success(
              `Auto-logged ${recRes.logged.length} due subscription${recRes.logged.length > 1 ? 's' : ''} 🔄`
            )
          }
        }

        const [txRes, catRes, budRes, goalsRes, rulesRes] = await Promise.all([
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
        ])

        const firstErr = txRes.error || catRes.error || budRes.error || goalsRes.error
        if (firstErr) throw firstErr

        const rawCats = catRes.data || []
        const uniqueCats = rawCats.length
          ? [...new Map(rawCats.map(c => [`${c.user_id || 'global'}:${c.name.toLowerCase()}`, c])).values()]
          : CATEGORIES

        set({
          transactions: txRes.data || [],
          categories: uniqueCats,
          budgets: budRes.data || [],
          savingsGoals: goalsRes.data || [],
          recurringRules: rulesRes.data || [],
          loadedUserId: userId,
          lastFetchedAt: Date.now(),
          error: null,
        })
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

  // ── Ledger Mutations (Atomic DB RPCs keeping wallets in sync) ──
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

    const { data, error } = await supabase.rpc('update_ledger_entry', {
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
    })

    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    if (data?.transaction) {
      set(state => ({
        transactions: sortTransactionsDesc(state.transactions.map(t => (t.id === id ? data.transaction : t))),
      }))
    }
    return data?.transaction
  },

  deleteTransaction: async (id) => {
    const { data, error } = await supabase.rpc('delete_ledger_entry', { p_tx_id: id })
    if (error) throw error

    if (data?.profile) syncProfile(data.profile)
    set(state => ({ transactions: state.transactions.filter(t => t.id !== id) }))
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
}))
