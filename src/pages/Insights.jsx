import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import { RefreshCw, AlertCircle, PauseCircle, PlayCircle, Trash2, Flame, Send, Sparkles, Award } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { useThemeStore } from '../store/themeStore'
import { getAISuggestions, askFinanceCopilot } from '../lib/geminiApi'
import { parseLocalDate } from '../lib/dateUtils'
import {
  computeMonthExpenses,
  computeMonthStats,
  compute503020Breakdown,
  computeAchievements,
} from '../lib/spendCalc'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function TipCard({ tip, index }) {
  return (
    <div
      className="neu-card p-4 border-l-4 animate-slide-up"
      style={{ borderLeftColor: '#F97316', animationDelay: `${index * 0.1}s` }}
    >
      <div className="flex items-start gap-3">
        <div className="icon-box text-xl flex-shrink-0">💡</div>
        <div className="flex-1">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={{ background: '#FEE2E2', color: '#DC2626' }}>
              {tip.category}
            </span>
            <span className="text-xs font-semibold" style={{ color: '#EF4444' }}>
              -₹{Number(tip.overspend_amount || 0).toLocaleString('en-IN')}
            </span>
          </div>
          <p className="text-sm mt-2 leading-relaxed" style={{ color: 'var(--text)' }}>{tip.suggestion}</p>
          {Number(tip.estimated_saving) > 0 && (
            <div className="mt-2 text-xs font-semibold px-2 py-1 rounded-full inline-block" style={{ background: '#DCFCE7', color: '#16A34A' }}>
              💰 Could save ₹{Number(tip.estimated_saving).toLocaleString('en-IN')}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Insights() {
  const user = useAuthStore(state => state.user)
  const profile = useAuthStore(state => state.profile)
  const privacyMode = useThemeStore(state => state.privacyMode)
  const fmt = (v) => (privacyMode ? '₹••••' : `₹${Number(v || 0).toLocaleString('en-IN')}`)
  const fetchAll = useFinanceStore(state => state.fetchAll)
  const transactions = useFinanceStore(state => state.transactions)
  const savingsGoals = useFinanceStore(state => state.savingsGoals)
  const recurringRules = useFinanceStore(state => state.recurringRules)
  const toggleRecurringRule = useFinanceStore(state => state.toggleRecurringRule)
  const deleteRecurringRule = useFinanceStore(state => state.deleteRecurringRule)

  const [showAdd, setShowAdd] = useState(false)
  const [aiTips, setAiTips] = useState([])
  const [aiLoading, setAiLoading] = useState(false)
  const [copilotQ, setCopilotQ] = useState('')
  const [copilotA, setCopilotA] = useState('')
  const [copilotLoading, setCopilotLoading] = useState(false)
  const hasAutoFetchedRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const now = new Date()
  const month = now.getMonth() + 1
  const year = now.getFullYear()
  const dayOfMonth = now.getDate()
  const daysInMonth = new Date(year, month, 0).getDate()

  useEffect(() => {
    if (user?.id) fetchAll(user.id)
  }, [user?.id, fetchAll])

  const fetchAITips = useCallback(async () => {
    setAiLoading(true)
    try {
      const today = new Date()
      const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)
      const last30 = transactions.filter(t => {
        if (t.entry_kind && t.entry_kind !== 'expense') return false
        const d = parseLocalDate(t.date)
        return d && d >= cutoff
      })

      const summary = {}
      last30.forEach(t => {
        const cat = t.categories?.name || 'Other'
        if (!summary[cat]) summary[cat] = { total: 0, necessary: 0, unnecessary: 0, count: 0 }
        summary[cat].total += Number(t.amount)
        summary[cat][t.type] += Number(t.amount)
        summary[cat].count++
      })

      const tips = await getAISuggestions(summary)
      if (mountedRef.current) {
        setAiTips(Array.isArray(tips) ? tips : [])
      }
    } catch (err) {
      if (mountedRef.current) {
        if (err.message === 'QUOTA_EXCEEDED') {
          toast.error('Gemini API Limit Exceeded. Please check your API key.')
        } else {
          toast.error('AI insights unavailable')
        }
      }
    } finally {
      if (mountedRef.current) setAiLoading(false)
    }
  }, [transactions])

  useEffect(() => {
    if (transactions.length > 0 && !hasAutoFetchedRef.current) {
      hasAutoFetchedRef.current = true
      fetchAITips()
    }
  }, [transactions.length, fetchAITips])

  const chartData = useMemo(() => {
    const data = []
    for (let i = 5; i >= 0; i--) {
      let m = month - i
      let y = year
      if (m <= 0) { m += 12; y -= 1 }
      const s = computeMonthStats(transactions, m, y)
      data.push({
        month: MONTHS[m - 1],
        necessary: Math.round(s.necessary),
        unnecessary: Math.round(s.unnecessary),
      })
    }
    return data
  }, [month, year, transactions])

  const monthExpenses = useMemo(() => computeMonthExpenses(transactions, month, year), [month, year, transactions])

  const top3Unnecessary = useMemo(() => {
    const unnecessaryByCategory = {}
    monthExpenses.filter(t => t.type === 'unnecessary').forEach(t => {
      const cat = t.categories?.name || 'Other'
      if (!unnecessaryByCategory[cat]) {
        unnecessaryByCategory[cat] = { total: 0, txs: [] }
      }
      unnecessaryByCategory[cat].total += Number(t.amount)
      unnecessaryByCategory[cat].txs.push(t)
    })
    return Object.entries(unnecessaryByCategory)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 3)
  }, [monthExpenses])

  const uniqueRecurringFallback = useMemo(() => {
    if (recurringRules.length > 0) return []
    const recurringTxs = transactions.filter(t => t.is_recurring)
    const byKey = new Map()
    for (const t of recurringTxs) {
      const key = (t.note || t.merchant_name || t.categories?.name || t.id).trim().toLowerCase()
      if (!byKey.has(key)) byKey.set(key, t)
    }
    return Array.from(byKey.values())
  }, [transactions, recurringRules])

  const stats = useMemo(() => computeMonthStats(transactions, month, year), [month, year, transactions])
  const rule503020 = useMemo(() => compute503020Breakdown(transactions, month, year), [month, year, transactions])
  const badges = useMemo(() => computeAchievements(transactions, savingsGoals, month, year, profile), [month, year, profile, transactions, savingsGoals])
  const dailyAvg = dayOfMonth > 0 ? Math.round(stats.totalSpent / dayOfMonth) : 0
  const projectedMonthEnd = Math.round(dailyAvg * daysInMonth)
  const budget = Number(profile?.monthly_budget || 0)

  const handleAskCopilot = async (e) => {
    e.preventDefault()
    if (!copilotQ.trim() || copilotLoading) return
    setCopilotLoading(true)
    try {
      const totalWalletBalance =
        Number(profile?.cash_balance || 0) +
        Number(profile?.upi_balance || 0) +
        Number(profile?.card_balance || 0)
      const reply = await askFinanceCopilot(copilotQ, {
        totalSpent: stats.totalSpent,
        necessary: stats.necessary,
        unnecessary: stats.unnecessary,
        totalIncome: stats.totalIncome,
        score: stats.score,
        monthlyBudget: budget,
        dailyAvg,
        projectedMonthEnd,
        totalWalletBalance,
        topUnnecessary: top3Unnecessary.map(([category, d]) => ({ category, amount: d.total })),
      })
      setCopilotA(reply)
    } catch (err) {
      toast.error(err.message || 'Copilot unavailable')
    } finally {
      setCopilotLoading(false)
    }
  }

  const CustomTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null
    return (
      <div className="neu-card-sm p-3 text-sm" style={{ color: 'var(--text)' }}>
        <div className="font-bold mb-1">{label}</div>
        {payload.map(p => (
          <div key={p.name} style={{ color: p.color }}>
            {p.name}: ₹{p.value.toLocaleString('en-IN')}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="page">
      <div className="page-content">
        <Header />
        <div className="section-title mb-4">AI Insights 🧠</div>

        {/* This Month Summary + Burn Rate */}
        <div className="neu-card p-4 mb-4">
          <div className="text-sm font-bold mb-3" style={{ color: 'var(--text)' }}>This Month</div>
          <div className="grid grid-cols-3 gap-3 mb-3">
            {[
              { label: 'Total Spent', value: stats.totalSpent, color: '#F97316' },
              { label: 'Necessary', value: stats.necessary, color: '#22C55E' },
              { label: 'Unnecessary', value: stats.unnecessary, color: '#EF4444' },
            ].map(s => (
              <div key={s.label} className="text-center">
                <div className="text-lg font-bold" style={{ color: s.color }}>
                  {fmt(s.value)}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--sub)' }}>{s.label}</div>
              </div>
            ))}
          </div>

          <div className="border-t pt-3 flex items-center justify-between text-xs" style={{ borderColor: 'var(--border)' }}>
            <span className="flex items-center gap-1.5" style={{ color: 'var(--sub)' }}>
              <Flame size={14} style={{ color: '#F97316' }} />
              Burn rate: <strong style={{ color: 'var(--text)' }}>{fmt(dailyAvg)}/day</strong>
            </span>
            <span style={{ color: budget > 0 && projectedMonthEnd > budget ? '#EF4444' : '#22C55E', fontWeight: 700 }}>
              Est. {fmt(projectedMonthEnd)}
            </span>
          </div>
        </div>

        {/* 50 / 30 / 20 Rule Analyzer */}
        {rule503020.base > 0 && (
          <div className="neu-card p-4 mb-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>50 / 30 / 20 Rule Health</div>
              <div className="text-[10px]" style={{ color: 'var(--sub)' }}>Ideal: 50% Needs · 30% Wants · 20% Save</div>
            </div>
            {[
              { label: 'Needs (Target ≤50%)', pct: rule503020.needsPct, target: 50, color: '#22C55E' },
              { label: 'Wants (Target ≤30%)', pct: rule503020.wantsPct, target: 30, color: '#EF4444' },
              { label: 'Savings (Target ≥20%)', pct: rule503020.savingsPct, target: 20, color: '#3B82F6' },
            ].map(bar => (
              <div key={bar.label} className="mb-2.5 last:mb-0">
                <div className="flex justify-between text-[11px] mb-1">
                  <span style={{ color: 'var(--sub)' }}>{bar.label}</span>
                  <span className="font-bold" style={{ color: bar.color }}>{bar.pct}%</span>
                </div>
                <div className="neu-inset p-0.5 rounded-full">
                  <div
                    className="h-1.5 rounded-full transition-all duration-700"
                    style={{ width: `${Math.min(100, bar.pct)}%`, background: bar.color, minWidth: bar.pct > 0 ? 6 : 0 }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Financial Discipline Badges */}
        <div className="neu-card p-4 mb-4">
          <div className="text-sm font-bold mb-3 flex items-center gap-2" style={{ color: 'var(--text)' }}>
            <Award size={16} style={{ color: '#F97316' }} /> Discipline Badges
          </div>
          <div className="grid grid-cols-3 gap-2">
            {badges.map(b => (
              <div
                key={b.id}
                className="neu-card-sm p-2.5 text-center flex flex-col items-center gap-1"
                style={{ opacity: b.unlocked ? 1 : 0.4 }}
              >
                <span className="text-xl">{b.icon}</span>
                <span className="text-[10px] font-semibold leading-tight" style={{ color: 'var(--text)' }}>{b.title}</span>
              </div>
            ))}
          </div>
        </div>

        {/* AI Finance Copilot Q&A */}
        <div className="neu-card p-4 mb-4">
          <div className="text-sm font-bold mb-1 flex items-center gap-2" style={{ color: 'var(--text)' }}>
            <Sparkles size={15} style={{ color: '#F97316' }} /> Ask AI Finance Copilot
          </div>
          <div className="text-[11px] mb-3" style={{ color: 'var(--sub)' }}>
            Ask about affordability, savings pace, or overspending.
          </div>
          <form onSubmit={handleAskCopilot} className="flex gap-2 mb-2">
            <input
              className="neu-input text-xs py-2.5 flex-1"
              placeholder='e.g. "Can I afford a ₹5000 purchase?"'
              value={copilotQ}
              onChange={e => setCopilotQ(e.target.value)}
            />
            <button
              type="submit"
              disabled={copilotLoading}
              className="btn-primary px-3 py-2 rounded-xl"
              style={{ minHeight: 'unset' }}
            >
              <Send size={14} />
            </button>
          </form>
          {copilotA && (
            <div className="p-3 rounded-xl text-xs leading-relaxed mt-2" style={{ background: 'var(--bg)', color: 'var(--text)' }}>
              {copilotA}
            </div>
          )}
        </div>

        {/* Top 3 Unnecessary */}
        {top3Unnecessary.length > 0 && (
          <div className="neu-card p-4 mb-4">
            <div className="text-sm font-bold mb-3 flex items-center gap-2" style={{ color: 'var(--text)' }}>
              <AlertCircle size={16} className="text-red-400" /> Top Unnecessary Spends
            </div>
            {top3Unnecessary.map(([cat, data], i) => (
              <div key={cat} className="mb-4 last:mb-0 border-b border-dashed pb-3 last:border-0 last:pb-0" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0"
                    style={{ background: ['#EF4444','#F97316','#F59E0B'][i] }}>
                    {i + 1}
                  </div>
                  <div className="flex-1 text-sm font-bold" style={{ color: 'var(--text)' }}>{cat}</div>
                  <div className="text-sm font-bold" style={{ color: '#EF4444' }}>{fmt(data.total)}</div>
                </div>
                <div className="pl-9 space-y-1.5">
                  {data.txs.map(tx => (
                    <div key={tx.id} className="flex justify-between items-center text-xs">
                      <div className="truncate pr-2" style={{ color: 'var(--sub)' }}>
                        • {tx.note || tx.merchant_name || 'Unnamed'} <span className="opacity-60 text-[10px]">({tx.payment_method?.toUpperCase()})</span>
                      </div>
                      <div className="font-semibold" style={{ color: '#EF4444', opacity: 0.85 }}>{fmt(tx.amount)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 6-Month Chart */}
        <div className="neu-card p-4 mb-4">
          <div className="text-sm font-bold mb-4" style={{ color: 'var(--text)' }}>6-Month Trend</div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={chartData} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--shadow-dark)" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--sub)' }} />
              <YAxis tick={{ fontSize: 10, fill: 'var(--sub)' }} />
              <Tooltip content={<CustomTooltip />} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="necessary" fill="#22C55E" radius={[4,4,0,0]} name="Necessary" />
              <Bar dataKey="unnecessary" fill="#EF4444" radius={[4,4,0,0]} name="Unnecessary" />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* AI Tips */}
        <div className="flex items-center justify-between mb-3">
          <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>AI Suggestions 🤖</div>
          <button
            onClick={fetchAITips}
            className="neu-btn w-9 h-9 flex items-center justify-center"
            disabled={aiLoading}
          >
            <RefreshCw size={16} className={aiLoading ? 'animate-spin text-primary' : ''} style={{ color: 'var(--sub)' }} />
          </button>
        </div>

        {aiLoading ? (
          <div className="flex flex-col gap-3 mb-4">
            {[1,2,3].map(i => <div key={i} className="neu-card h-24 animate-pulse" />)}
          </div>
        ) : aiTips.length === 0 ? (
          <div className="neu-card p-6 text-center mb-4">
            <div className="text-sm" style={{ color: 'var(--sub)' }}>
              Add some expenses to unlock personalized AI spending insights.
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 mb-4">
            {aiTips.map((tip, i) => <TipCard key={i} tip={tip} index={i} />)}
          </div>
        )}

        {/* Auto-Logging Recurring Subscriptions */}
        {(recurringRules.length > 0 || uniqueRecurringFallback.length > 0) && (
          <div className="neu-card p-4 mb-4">
            <div className="text-sm font-bold mb-3 flex items-center justify-between" style={{ color: 'var(--text)' }}>
              <span>📱 Auto-Log Subscriptions ({recurringRules.length || uniqueRecurringFallback.length})</span>
              <span className="text-[10px] font-medium" style={{ color: 'var(--sub)' }}>Auto-logged monthly</span>
            </div>

            {recurringRules.length > 0
              ? recurringRules.map(rule => (
                  <div key={rule.id} className="flex items-center gap-3 py-2.5 border-b last:border-b-0" style={{ borderColor: 'var(--border)', opacity: rule.is_active ? 1 : 0.55 }}>
                    <div className="icon-box text-lg">{rule.categories?.icon || '📱'}</div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate" style={{ color: 'var(--text)' }}>
                        {rule.note || rule.merchant_name || rule.categories?.name}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--sub)' }}>
                        Day {rule.billing_day} • {rule.payment_method?.toUpperCase()} • {rule.is_active ? 'Active' : 'Paused'}
                      </div>
                    </div>
                    <div className="text-sm font-bold mr-1" style={{ color: '#EF4444' }}>
                      {fmt(rule.amount)}
                    </div>
                    <button
                      onClick={async () => {
                        try {
                          await toggleRecurringRule(rule.id, !rule.is_active)
                          toast.success(rule.is_active ? 'Paused subscription' : 'Resumed subscription')
                        } catch (e) { toast.error(e.message) }
                      }}
                      className="neu-btn w-8 h-8 flex items-center justify-center"
                      style={{ color: rule.is_active ? '#F59E0B' : '#22C55E' }}
                      title={rule.is_active ? 'Pause' : 'Resume'}
                    >
                      {rule.is_active ? <PauseCircle size={15} /> : <PlayCircle size={15} />}
                    </button>
                    <button
                      onClick={async () => {
                        if (window.confirm('Stop auto-logging this subscription?')) {
                          try { await deleteRecurringRule(rule.id); toast.success('Rule removed') }
                          catch (e) { toast.error(e.message) }
                        }
                      }}
                      className="neu-btn w-8 h-8 flex items-center justify-center"
                      style={{ color: '#EF4444' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              : uniqueRecurringFallback.map(tx => (
                  <div key={tx.id} className="flex items-center gap-3 py-2 border-b last:border-b-0" style={{ borderColor: 'var(--border)' }}>
                    <div className="icon-box text-lg">{tx.categories?.icon || '📦'}</div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm truncate" style={{ color: 'var(--text)' }}>
                        {tx.note || tx.merchant_name || tx.categories?.name}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--sub)' }}>
                        {tx.categories?.name} • {tx.payment_method?.toUpperCase()}
                      </div>
                    </div>
                    <div className="text-sm font-bold" style={{ color: '#EF4444' }}>
                      {fmt(tx.amount)}
                    </div>
                  </div>
                ))}
          </div>
        )}
      </div>

      <BottomNav onAddClick={() => setShowAdd(true)} />
      {showAdd && <QuickAddModal onClose={() => setShowAdd(false)} />}
    </div>
  )
}
