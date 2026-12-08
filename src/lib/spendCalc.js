import { isInMonthYear, parseLocalDate, toLocalDateString } from './dateUtils.js'

export function computeMonthExpenses(transactions, month, year) {
  return transactions.filter(
    t => isInMonthYear(t.date, month, year) && (!t.entry_kind || t.entry_kind === 'expense')
  )
}

export function computeMonthIncome(transactions, month, year) {
  return transactions
    .filter(t => isInMonthYear(t.date, month, year) && t.entry_kind === 'income')
    .reduce((s, t) => s + Number(t.amount || 0), 0)
}

export function computeMonthStats(transactions, month, year) {
  const expenses = computeMonthExpenses(transactions, month, year)
  const totalSpent = expenses.reduce((s, t) => s + Number(t.amount || 0), 0)
  const necessary = expenses.filter(t => t.type === 'necessary').reduce((s, t) => s + Number(t.amount || 0), 0)
  const unnecessary = expenses.filter(t => t.type === 'unnecessary').reduce((s, t) => s + Number(t.amount || 0), 0)
  const score = totalSpent > 0 ? Math.round(100 - (unnecessary / totalSpent) * 100) : 100
  const totalIncome = computeMonthIncome(transactions, month, year)
  return { totalSpent, necessary, unnecessary, score, totalIncome }
}

export function computeDailySpendMap(transactions, month, year) {
  const expenses = computeMonthExpenses(transactions, month, year)
  const map = {}
  for (const t of expenses) {
    const key = String(t.date || '').split('T')[0]
    map[key] = (map[key] || 0) + Number(t.amount || 0)
  }
  return map
}

export function computeWeekdayVsWeekend(transactions, month, year) {
  const expenses = computeMonthExpenses(transactions, month, year)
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

  return {
    weekdayTotal,
    weekendTotal,
    weekdayAvg: weekdayDays.size ? Math.round(weekdayTotal / weekdayDays.size) : 0,
    weekendAvg: weekendDays.size ? Math.round(weekendTotal / weekendDays.size) : 0,
  }
}

export function computeSafeToSpendDaily(transactions, month, year, monthlyBudget) {
  const budget = Number(monthlyBudget || 0)
  if (budget <= 0) return null
  const { totalSpent } = computeMonthStats(transactions, month, year)
  const now = new Date()
  const daysInMonth = new Date(year, month, 0).getDate()
  const remainingDays = Math.max(1, daysInMonth - now.getDate() + 1)
  const remainingBudget = budget - totalSpent
  return {
    dailyLimit: Math.max(0, Math.round(remainingBudget / remainingDays)),
    remainingDays,
    remainingBudget,
  }
}

export function computeCleanSpendStreak(transactions) {
  const txs = transactions.filter(t => !t.entry_kind || t.entry_kind === 'expense')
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
}

export function compute503020Breakdown(transactions, month, year) {
  const { necessary, unnecessary, totalSpent, totalIncome } = computeMonthStats(transactions, month, year)
  const saved = Math.max(0, totalIncome - totalSpent)
  const base = totalIncome > 0 ? Math.max(totalIncome, totalSpent) : totalSpent
  if (base <= 0) {
    return { needsPct: 0, wantsPct: 0, savingsPct: 0, base: 0, saved: 0 }
  }
  return {
    needsPct: Math.round((necessary / base) * 100),
    wantsPct: Math.round((unnecessary / base) * 100),
    savingsPct: totalIncome > 0 ? Math.round((saved / base) * 100) : 0,
    base,
    saved,
  }
}

export function computeAchievements(transactions, savingsGoals, month, year, profile) {
  const stats = computeMonthStats(transactions, month, year)
  const streak = computeCleanSpendStreak(transactions)
  const budget = Number(profile?.monthly_budget || 0)

  return [
    { id: 'budget', icon: '🎯', title: 'Budget Planner', unlocked: budget > 0 },
    { id: 'under', icon: '🛡️', title: 'Under Budget', unlocked: budget > 0 && stats.totalSpent > 0 && stats.totalSpent <= budget },
    { id: 'streak', icon: '🔥', title: '3-Day Clean Streak', unlocked: streak >= 3 },
    { id: 'score', icon: '💎', title: '80+ Spend Score', unlocked: stats.totalSpent > 0 && stats.score >= 80 },
    { id: 'saver', icon: '🏆', title: 'Goal Builder', unlocked: (savingsGoals || []).some(g => Number(g.current_amount) > 0) },
    { id: 'tracker', icon: '📊', title: '10+ Entries Logged', unlocked: transactions.length >= 10 },
  ]
}
