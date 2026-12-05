import { create } from 'zustand'
import { supabase } from '../lib/supabase'
import { isInMonthYear, parseLocalDate } from '../lib/dateUtils'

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

const STALE_MS = 60 * 1000 // 1 minute cache window; mutations keep state live
let activeFetchPromise = null
let activeFetchUserId = null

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
  loading: false,
  error: null,
  loadedUserId: null,
  lastFetchedAt: 0,

  reset: () => {
    activeFetchPromise = null
    activeFetchUserId = null
    set({
      transactions: [],
      categories: [],
      budgets: [],
      savingsGoals: [],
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

  getStats: (month, year) => {
    const txs = get().getMonthTransactions(month, year)
    const totalSpent = txs.reduce((s, t) => s + Number(t.amount), 0)
    const necessary = txs.filter(t => t.type === 'necessary').reduce((s, t) => s + Number(t.amount), 0)
    const unnecessary = txs.filter(t => t.type === 'unnecessary').reduce((s, t) => s + Number(t.amount), 0)
    const score = totalSpent > 0 ? Math.round(100 - (unnecessary / totalSpent) * 100) : 100
    return { totalSpent, necessary, unnecessary, score }
  },

  getCategorySpend: (month, year) => {
    const txs = get().getMonthTransactions(month, year)
    const byCategory = {}
    txs.forEach(t => {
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
      const d = parseLocalDate(t.date)
      return d && d >= weekAgo
    })
    const merchantCount = {}
    recentTxs.forEach(t => {
      if (t.merchant_name) {
        merchantCount[t.merchant_name] = (merchantCount[t.merchant_name] || 0) + 1
      }
    })
    return Object.entries(merchantCount)
      .filter(([, count]) => count > 3)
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

    // Deduplicate concurrent calls for the same user
    if (activeFetchPromise && activeFetchUserId === userId && !force) {
      return activeFetchPromise
    }

    activeFetchUserId = userId
    set({ loading: state.loadedUserId !== userId || state.transactions.length === 0, error: null })

    activeFetchPromise = (async () => {
      try {
        const [txRes, catRes, budRes, goalsRes] = await Promise.all([
          supabase
            .from('transactions')
            .select('*, categories(*)')
            .eq('user_id', userId)
            .order('date', { ascending: false })
            .order('created_at', { ascending: false }),
          supabase.from('categories').select('*').order('sort_order'),
          supabase.from('budgets').select('*, categories(*)').eq('user_id', userId),
          supabase.from('savings_goals').select('*').eq('user_id', userId).order('created_at', { ascending: true }),
        ])

        const firstErr = txRes.error || catRes.error || budRes.error || goalsRes.error
        if (firstErr) throw firstErr

        const rawCats = catRes.data || []
        const uniqueCats = rawCats.length
          ? [...new Map(rawCats.map(c => [c.name, c])).values()]
          : CATEGORIES

        set({
          transactions: txRes.data || [],
          categories: uniqueCats,
          budgets: budRes.data || [],
          savingsGoals: goalsRes.data || [],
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

  // ── Mutations ────────────────────────────────────────────
  addTransaction: async (tx) => {
    const amount = Number(tx.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Transaction amount must be greater than zero')
    }
    if (!tx.category_id) {
      throw new Error('Category is required — please wait for categories to load')
    }
    if (!['necessary', 'unnecessary'].includes(tx.type)) {
      throw new Error('Invalid transaction type')
    }
    if (!['cash', 'upi', 'card'].includes(tx.payment_method || 'upi')) {
      throw new Error('Invalid payment method')
    }

    const payload = {
      user_id: tx.user_id,
      category_id: tx.category_id,
      amount: Math.round(amount * 100) / 100,
      type: tx.type,
      note: tx.note ? String(tx.note).trim().slice(0, 200) : null,
      payment_method: tx.payment_method || 'upi',
      merchant_name: tx.merchant_name ? String(tx.merchant_name).trim().slice(0, 120) : null,
      date: tx.date,
      is_recurring: Boolean(tx.is_recurring),
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert(payload)
      .select('*, categories(*)')
      .single()
    if (error) throw error

    set(state => ({ transactions: sortTransactionsDesc([data, ...state.transactions]) }))
    return data
  },

  updateTransaction: async (id, updates) => {
    const clean = {}
    if ('category_id' in updates) {
      if (!updates.category_id) throw new Error('Category is required')
      clean.category_id = updates.category_id
    }
    if ('amount' in updates) {
      const amt = Number(updates.amount)
      if (!Number.isFinite(amt) || amt <= 0) throw new Error('Amount must be greater than zero')
      clean.amount = Math.round(amt * 100) / 100
    }
    if ('type' in updates) {
      if (!['necessary', 'unnecessary'].includes(updates.type)) throw new Error('Invalid type')
      clean.type = updates.type
    }
    if ('payment_method' in updates) {
      if (!['cash', 'upi', 'card'].includes(updates.payment_method)) throw new Error('Invalid payment method')
      clean.payment_method = updates.payment_method
    }
    if ('note' in updates) {
      const trimmed = String(updates.note ?? '').trim()
      clean.note = trimmed ? trimmed.slice(0, 200) : null
    }
    if ('merchant_name' in updates) {
      const trimmed = String(updates.merchant_name ?? '').trim()
      clean.merchant_name = trimmed ? trimmed.slice(0, 120) : null
    }
    if ('date' in updates && updates.date) {
      clean.date = updates.date
    }
    if ('is_recurring' in updates) {
      clean.is_recurring = Boolean(updates.is_recurring)
    }

    const { data, error } = await supabase
      .from('transactions')
      .update(clean)
      .eq('id', id)
      .select('*, categories(*)')
      .single()
    if (error) throw error

    set(state => ({
      transactions: sortTransactionsDesc(state.transactions.map(t => (t.id === id ? data : t))),
    }))
    return data
  },

  deleteTransaction: async (id) => {
    const { error } = await supabase.from('transactions').delete().eq('id', id)
    if (error) throw error
    set(state => ({ transactions: state.transactions.filter(t => t.id !== id) }))
  },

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

  /**
   * Atomic server-side deposit/withdraw between wallet & savings goal.
   * Uses Postgres row locking (FOR UPDATE) via RPC to prevent race conditions.
   */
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

    if (data?.goal) {
      set(state => ({
        savingsGoals: state.savingsGoals.map(g => (g.id === data.goal.id ? data.goal : g)),
      }))
    }
    return data
  },
}))
