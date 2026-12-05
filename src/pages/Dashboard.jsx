import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, ArrowDownRight, ChevronRight, Wallet, IndianRupee, ShieldCheck, Flame, Banknote, Smartphone, CreditCard, Landmark, RefreshCw, Users, AlertTriangle } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { getSpentByMethod, getIncomeByMethod, formatLocalDate } from '../lib/dateUtils'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import StatCard from '../components/ui/StatCard'
import BudgetHealthBar from '../components/ui/BudgetHealthBar'
import CircularProgress from '../components/ui/CircularProgress'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'

export default function Dashboard() {
  const user = useAuthStore(state => state.user)
  const profile = useAuthStore(state => state.profile)
  const fetchAll = useFinanceStore(state => state.fetchAll)
  const getStats = useFinanceStore(state => state.getStats)
  const getMonthTransactions = useFinanceStore(state => state.getMonthTransactions)
  const getPendingReimbursements = useFinanceStore(state => state.getPendingReimbursements)
  const getImpulsePatterns = useFinanceStore(state => state.getImpulsePatterns)
  const transactions = useFinanceStore(state => state.transactions)
  const loading = useFinanceStore(state => state.loading)
  const error = useFinanceStore(state => state.error)
  const [showAdd, setShowAdd] = useState(false)
  const navigate = useNavigate()

  const now = new Date()
  const month = now.getMonth() + 1
  const year = now.getFullYear()

  const lastMonth = month === 1 ? 12 : month - 1
  const lastYear = month === 1 ? year - 1 : year

  useEffect(() => {
    if (user?.id) fetchAll(user.id)
  }, [user?.id, fetchAll])

  const stats = useMemo(() => getStats(month, year), [month, year, transactions, getStats])
  const lastStats = useMemo(() => getStats(lastMonth, lastYear), [lastMonth, lastYear, transactions, getStats])
  const scoreTrend = stats.score - lastStats.score
  const monthTxs = useMemo(() => getMonthTransactions(month, year), [month, year, transactions, getMonthTransactions])
  const recentTxs = useMemo(() => monthTxs.slice(0, 5), [monthTxs])

  const pendingReimbursements = useMemo(() => getPendingReimbursements(), [transactions, getPendingReimbursements])
  const impulsePatterns = useMemo(() => getImpulsePatterns(), [transactions, getImpulsePatterns])

  const budget = Number(profile?.monthly_budget || 0)
  const alertThreshold = Number(profile?.alert_threshold || 80)
  const balance = budget > 0 ? budget - stats.totalSpent : 0

  const spentByMethod  = useMemo(() => getSpentByMethod(monthTxs), [monthTxs])
  const incomeByMethod = useMemo(() => getIncomeByMethod(monthTxs), [monthTxs])

  // Live historical wallet balances (expenses, income, transfers already update profile atomically)
  const cashBal = Number(profile?.cash_balance || 0)
  const upiBal  = Number(profile?.upi_balance  || 0)
  const cardBal = Number(profile?.card_balance || 0)
  const netWorth = cashBal + upiBal + cardBal

  const fmt = (n) => '₹' + Math.abs(n).toLocaleString('en-IN')

  return (
    <div className="page">
      <div className="page-content">
        <Header />

        {error && (
          <div className="neu-card p-3 mb-4 flex items-center justify-between" style={{ borderLeft: '4px solid #EF4444' }}>
            <span className="text-xs font-medium" style={{ color: '#EF4444' }}>{error}</span>
            <button
              onClick={() => user?.id && fetchAll(user.id, { force: true })}
              className="neu-btn px-2.5 py-1 text-xs font-semibold flex items-center gap-1"
            >
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )}

        {/* Stat Cards 2x2 */}
        {loading ? (
          <div className="grid grid-cols-2 gap-4 mb-4">
            {[1,2,3,4].map(i => (
              <div key={i} className="neu-card p-4 h-28 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 mb-4">
            <StatCard
              icon={<Wallet size={26} strokeWidth={2} color={budget <= 0 ? '#6B7280' : balance >= 0 ? '#3B82F6' : '#EF4444'} />}
              label="Budget Left"
              value={budget > 0 ? `${balance >= 0 ? '' : '-'}${fmt(balance)}` : 'Not set'}
              sub={budget > 0 ? 'This month' : 'Tap to set cap'}
              color={budget <= 0 ? 'var(--sub)' : balance >= 0 ? '#3B82F6' : '#EF4444'}
              onClick={() => navigate('/budget')}
            />
            <StatCard
              icon={<IndianRupee size={26} strokeWidth={2.5} color="#F97316" />}
              label="Total Spent"
              value={fmt(stats.totalSpent)}
              sub={stats.totalIncome > 0 ? `+${fmt(stats.totalIncome)} income` : `${monthTxs.length} entries`}
              color="#F97316"
              onClick={() => navigate('/transactions')}
            />
            <StatCard
              icon={<ShieldCheck size={26} strokeWidth={2.5} color="#22C55E" />}
              label="Necessary"
              value={fmt(stats.necessary)}
              sub="Essential spend"
              color="#22C55E"
              onClick={() => navigate('/transactions')}
            />
            <StatCard
              icon={<Flame size={26} strokeWidth={2.5} color="#EF4444" />}
              label="Unnecessary"
              value={fmt(stats.unnecessary)}
              sub="Could be reduced"
              color="#EF4444"
              alert={budget > 0 && stats.unnecessary > (budget * 0.3) ? '⚠️ High' : null}
              onClick={() => navigate('/transactions')}
            />
          </div>
        )}

        {/* Total Savings (Net Worth) banner */}
        <div className="neu-card p-4 mb-4 flex items-center justify-between" style={{ borderLeft: '4px solid #A855F7' }}>
          <div>
            <div className="text-xs font-bold mb-1" style={{ color: 'var(--sub)' }}>TOTAL WALLET BALANCE</div>
            <div className="text-2xl font-bold" style={{ color: '#A855F7' }}>
              ₹{netWorth.toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] mt-1" style={{ color: 'var(--sub)' }}>Historical balance across Cash, UPI &amp; Card</div>
          </div>
          <div className="icon-box" style={{ background: 'var(--card)' }}>
            <Landmark size={28} strokeWidth={2} color="#A855F7" />
          </div>
        </div>

        {/* Pending Reimbursements & Impulse Alerts */}
        {pendingReimbursements > 0 && (
          <div
            onClick={() => navigate('/transactions')}
            className="neu-card-sm p-3 mb-4 flex items-center justify-between cursor-pointer"
            style={{ borderLeft: '4px solid #3B82F6' }}
          >
            <div className="flex items-center gap-2.5">
              <Users size={18} style={{ color: '#3B82F6' }} />
              <div>
                <div className="text-xs font-bold" style={{ color: 'var(--text)' }}>Pending Reimbursements</div>
                <div className="text-[10px]" style={{ color: 'var(--sub)' }}>Tap to settle split bills</div>
              </div>
            </div>
            <div className="text-sm font-bold" style={{ color: '#3B82F6' }}>
              +{fmt(pendingReimbursements)}
            </div>
          </div>
        )}

        {impulsePatterns.length > 0 && (
          <div
            onClick={() => navigate('/insights')}
            className="neu-card-sm p-3 mb-4 flex items-center gap-2.5 cursor-pointer"
            style={{ borderLeft: '4px solid #F59E0B' }}
          >
            <AlertTriangle size={18} style={{ color: '#F59E0B' }} className="flex-shrink-0" />
            <div className="text-xs" style={{ color: 'var(--text)' }}>
              <span className="font-bold">Impulse pattern:</span>{' '}
              {impulsePatterns.map(p => `${p.name} (${p.count}×)`).join(', ')} in last 7 days
            </div>
          </div>
        )}

        {/* Wallet Strip */}
        {(cashBal > 0 || upiBal > 0 || cardBal > 0) && (
          <div className="neu-card p-3 mb-4">
            <div className="text-xs font-bold mb-3" style={{ color: 'var(--sub)' }}>WALLET BALANCES</div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Cash', icon: <Banknote size={32} strokeWidth={1.5} color="#15803d" fill="#86efac" style={{ filter: 'drop-shadow(0px 4px 8px rgba(34,197,94,0.4))' }} />, bal: cashBal, spent: spentByMethod.cash, inc: incomeByMethod.cash, color: '#22C55E' },
                { label: 'UPI',  icon: <Smartphone size={32} strokeWidth={1.5} color="#1d4ed8" fill="#93c5fd" style={{ filter: 'drop-shadow(0px 4px 8px rgba(59,130,246,0.4))' }} />, bal: upiBal,  spent: spentByMethod.upi,  inc: incomeByMethod.upi,  color: '#3B82F6' },
                { label: 'Card', icon: <CreditCard size={32} strokeWidth={1.5} color="#7e22ce" fill="#d8b4fe" style={{ filter: 'drop-shadow(0px 4px 8px rgba(168,85,247,0.4))' }} />, bal: cardBal, spent: spentByMethod.card, inc: incomeByMethod.card, color: '#A855F7' },
              ].map(w => (
                <div key={w.label} className="neu-card-sm p-2 text-center flex flex-col items-center">
                  <div className="mb-1.5">{w.icon}</div>
                  <div className="text-[10px] font-medium mb-0.5" style={{ color: 'var(--sub)' }}>{w.label}</div>
                  <div className="text-sm font-bold" style={{ color: w.color }}>
                    {fmt(w.bal)}
                  </div>
                  <div className="text-[10px] mt-0.5" style={{ color: 'var(--sub)' }}>
                    {w.inc > 0 ? `+${fmt(w.inc)} · ` : ''}-{fmt(w.spent)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Budget Health */}
        <BudgetHealthBar spent={stats.totalSpent} budget={budget} threshold={alertThreshold} />

        {/* Spend Score */}
        <div className="neu-card p-4 mb-4 flex items-center justify-between">
          <div>
            <div className="text-sm font-bold mb-1" style={{ color: 'var(--text)' }}>Spend Score</div>
            <div className="text-xs mb-2" style={{ color: 'var(--sub)' }}>Unnecessary spend ratio</div>
            <div className="flex items-center gap-1">
              {scoreTrend >= 0
                ? <ArrowUpRight size={16} className="text-green-500" />
                : <ArrowDownRight size={16} className="text-red-400" />
              }
              <span className="text-xs font-semibold" style={{ color: scoreTrend >= 0 ? '#22C55E' : '#EF4444' }}>
                {scoreTrend >= 0 ? '+' : ''}{scoreTrend} vs last month
              </span>
            </div>
          </div>
          <CircularProgress score={stats.score} />
        </div>

        {/* Recent Transactions */}
        <div className="flex items-center justify-between mb-3">
          <div className="section-title mb-0">Recent</div>
          <button
            onClick={() => navigate('/transactions')}
            className="text-xs font-semibold flex items-center gap-1"
            style={{ color: '#F97316' }}
          >
            See all <ChevronRight size={14} />
          </button>
        </div>

        {recentTxs.length === 0 ? (
          <div className="neu-card p-8 text-center">
            <div className="text-4xl mb-3">📊</div>
            <div className="font-semibold mb-1" style={{ color: 'var(--text)' }}>No entries yet</div>
            <div className="text-sm" style={{ color: 'var(--sub)' }}>Tap + to log an expense, income, or transfer</div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 mb-4">
            {recentTxs.map(tx => {
              const kind = tx.entry_kind || 'expense'
              return (
                <div key={tx.id} className="neu-card-sm p-3 flex items-center gap-3">
                  <div className="icon-box text-lg flex-shrink-0">
                    {kind === 'transfer' ? '🔁' : kind === 'income' ? '💰' : (tx.categories?.icon || '📦')}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate" style={{ color: 'var(--text)' }}>
                      {kind === 'transfer'
                        ? `${tx.payment_method?.toUpperCase()} → ${tx.to_payment_method?.toUpperCase()}`
                        : kind === 'income'
                          ? (tx.income_source || 'Income Credit')
                          : (tx.categories?.name || 'Other')}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--sub)' }}>
                      {tx.note || tx.merchant_name || tx.payment_method?.toUpperCase()} • {formatLocalDate(tx.date, { day: 'numeric', month: 'short' })}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div
                      className="text-sm font-bold"
                      style={{
                        color: kind === 'income'
                          ? '#22C55E'
                          : kind === 'transfer'
                            ? '#3B82F6'
                            : (tx.type === 'unnecessary' ? '#EF4444' : '#22C55E'),
                      }}
                    >
                      {kind === 'income' ? '+' : kind === 'transfer' ? '' : '-'}₹{Number(tx.amount).toLocaleString('en-IN')}
                    </div>
                    {kind === 'expense' ? (
                      <span className={tx.type === 'unnecessary' ? 'badge-unnecessary' : 'badge-necessary'}>
                        {tx.type === 'unnecessary' ? 'UN' : 'NE'}
                      </span>
                    ) : (
                      <span
                        className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                        style={{
                          background: kind === 'income' ? '#DCFCE7' : '#DBEAFE',
                          color: kind === 'income' ? '#16A34A' : '#1D4ED8',
                        }}
                      >
                        {kind === 'income' ? 'IN' : 'XFER'}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <BottomNav onAddClick={() => setShowAdd(true)} />
      {showAdd && <QuickAddModal onClose={() => setShowAdd(false)} />}
    </div>
  )
}
