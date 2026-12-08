import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Pencil, Trash2, PlusCircle, Banknote, Smartphone, CreditCard, ArrowRightLeft, TrendingUp, Lock, HandCoins, Mail, Send, RefreshCw, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { useThemeStore } from '../store/themeStore'
import { isInMonthYear, getSpentByMethod, getWalletLedgerStats, formatLocalDate } from '../lib/dateUtils'
import { hasPinEnabled, setUserPin, clearUserPin } from '../lib/pinLock'
import { sendDailySpendingReport, evaluateAndSendBudgetAlerts, isBrevoConfigured } from '../lib/emailService'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'
import EditBottomSheet from '../components/ui/EditBottomSheet'

const CATEGORIES = [
  { name: 'Food',          icon: '🍕', color: '#F97316' },
  { name: 'Transport',     icon: '🚗', color: '#3B82F6' },
  { name: 'Shopping',      icon: '🛍️', color: '#A855F7' },
  { name: 'Rent',          icon: '🏠', color: '#22C55E' },
  { name: 'Health',        icon: '💊', color: '#EF4444' },
  { name: 'Entertainment', icon: '🎬', color: '#F59E0B' },
  { name: 'Subscriptions', icon: '📱', color: '#EC4899' },
  { name: 'Other',         icon: '📦', color: '#6B7280' },
]

const CUSTOM_EMOJIS = ['🏷️', '☕', '🎮', '📚', '✈️', '🐾', '💈', '🎁', '🏋️', '🎵']
const CUSTOM_COLORS = ['#F97316', '#3B82F6', '#22C55E', '#A855F7', '#EC4899', '#14B8A6']

const WALLETS = [
  { key: 'cash_balance', label: 'Cash', icon: <Banknote size={24} strokeWidth={1.5} color="#15803d" fill="#86efac" style={{ filter: 'drop-shadow(0px 3px 5px rgba(34,197,94,0.4))' }} />, color: '#22C55E', payKey: 'cash' },
  { key: 'upi_balance',  label: 'UPI',  icon: <Smartphone size={24} strokeWidth={1.5} color="#1d4ed8" fill="#93c5fd" style={{ filter: 'drop-shadow(0px 3px 5px rgba(59,130,246,0.4))' }} />, color: '#3B82F6', payKey: 'upi'  },
  { key: 'card_balance', label: 'Card', icon: <CreditCard size={24} strokeWidth={1.5} color="#7e22ce" fill="#d8b4fe" style={{ filter: 'drop-shadow(0px 3px 5px rgba(168,85,247,0.4))' }} />, color: '#A855F7', payKey: 'card' },
]

function EditBtn({ onClick }) {
  return (
    <button
      onClick={onClick}
      className="absolute top-3 right-3 w-8 h-8 rounded-xl flex items-center justify-center neu-btn"
      style={{ color: '#F97316' }}
    >
      <Pencil size={13} />
    </button>
  )
}

function StatCard({ icon, iconBg, label, value, sub, color, privacyMode, onEdit }) {
  return (
    <div className="neu-card p-4 relative">
      <EditBtn onClick={onEdit} />
      <div className="icon-box mb-3" style={{ fontSize: '1.3rem', background: iconBg || 'var(--card)' }}>
        {icon}
      </div>
      <div className="text-xs font-medium mb-1" style={{ color: 'var(--sub)' }}>{label}</div>
      <div className="text-2xl font-bold" style={{ color: color || 'var(--text)' }}>
        {privacyMode ? '₹••••' : `₹${Number(value).toLocaleString('en-IN')}`}
      </div>
      {sub && <div className="text-[11px] mt-1" style={{ color: 'var(--sub)' }}>{sub}</div>}
    </div>
  )
}

function WalletCard({ wallet, balance, spent, income, privacyMode, onEdit }) {
  const totalVolume = balance + spent
  const pct      = totalVolume > 0 ? Math.min(100, (spent / totalVolume) * 100) : 0
  const barColor = pct < 60 ? wallet.color : pct < 85 ? '#F59E0B' : '#EF4444'

  return (
    <div className="neu-card p-3 relative overflow-hidden">
      <EditBtn onClick={onEdit} />

      <div className="icon-box mb-2" style={{ fontSize: '1.1rem', background: `${wallet.color}20`, width: 36, height: 36 }}>
        {wallet.icon}
      </div>
      <div className="text-[11px] font-medium mb-1" style={{ color: 'var(--sub)' }}>{wallet.label}</div>

      <div className="text-lg font-bold leading-tight" style={{ color: wallet.color }}>
        {privacyMode ? '₹••••' : `₹${Number(balance).toLocaleString('en-IN')}`}
      </div>

      <div className="mt-1.5 flex flex-col gap-0.5">
        {income > 0 && (
          <div className="text-[9px] font-medium whitespace-nowrap" style={{ color: '#22C55E' }}>
            {privacyMode ? '+₹•••• in' : `+₹${income.toLocaleString('en-IN')} in`}
          </div>
        )}
        <div className="text-[9px] font-medium whitespace-nowrap" style={{ color: '#EF4444' }}>
          {privacyMode ? '−₹•••• spent' : `−₹${spent.toLocaleString('en-IN')} spent`}
        </div>
      </div>

      {totalVolume > 0 && (
        <div className="neu-inset p-0.5 rounded-full mt-2">
          <div className="h-1 rounded-full transition-all duration-700"
            style={{ width: `${pct}%`, background: barColor, minWidth: pct > 0 ? 4 : 0 }} />
        </div>
      )}
    </div>
  )
}

function CategoryCard({ cat, spent, limit, isCustom, privacyMode, onEdit, onDelete }) {
  const pct   = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0
  const color = pct < 60 ? '#22C55E' : pct < 85 ? '#F59E0B' : '#EF4444'

  return (
    <div className="neu-card p-4 relative">
      <div className="absolute top-3 right-3 flex gap-1.5">
        {isCustom && (
          <button
            onClick={onDelete}
            className="w-8 h-8 rounded-xl flex items-center justify-center neu-btn"
            style={{ color: '#EF4444' }}
          >
            <Trash2 size={13} />
          </button>
        )}
        <button
          onClick={onEdit}
          className="w-8 h-8 rounded-xl flex items-center justify-center neu-btn"
          style={{ color: '#F97316' }}
        >
          <Pencil size={13} />
        </button>
      </div>

      <div className="icon-box mb-3" style={{ fontSize: '1.2rem', background: `${cat.color}18` }}>
        {cat.icon}
      </div>
      <div className={`text-xs font-medium mb-1 truncate ${isCustom ? 'pr-16' : 'pr-10'}`} style={{ color: 'var(--sub)' }}>
        {cat.name}
      </div>
      <div className="text-xl font-bold" style={{ color: limit > 0 ? 'var(--text)' : 'var(--sub)' }}>
        {limit > 0 ? (privacyMode ? '₹••••' : `₹${Number(limit).toLocaleString('en-IN')}`) : 'No limit'}
      </div>

      <div className="flex items-center gap-1.5 mt-1">
        <span className="text-[11px]" style={{ color: 'var(--sub)' }}>
          {privacyMode ? 'Spent ₹••••' : `Spent ₹${spent.toLocaleString('en-IN')}`}
        </span>
        {pct > 0 && (
          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full"
            style={{ background: `${color}22`, color }}>
            {pct}%
          </span>
        )}
      </div>

      {limit > 0 && (
        <div className="neu-inset p-0.5 rounded-full mt-3">
          <div className="h-1.5 rounded-full transition-all duration-700"
            style={{ width: `${pct}%`, background: color, minWidth: pct > 0 ? 6 : 0 }} />
        </div>
      )}
    </div>
  )
}

export default function Budget() {
  const navigate = useNavigate()
  const user = useAuthStore(state => state.user)
  const profile = useAuthStore(state => state.profile)
  const updateProfile = useAuthStore(state => state.updateProfile)
  const setProfile = useAuthStore(state => state.setProfile)
  const privacyMode = useThemeStore(state => state.privacyMode)

  const fetchAll = useFinanceStore(state => state.fetchAll)
  const categories = useFinanceStore(state => state.categories)
  const budgets = useFinanceStore(state => state.budgets)
  const upsertBudget = useFinanceStore(state => state.upsertBudget)
  const transactions = useFinanceStore(state => state.transactions)
  const savingsGoals = useFinanceStore(state => state.savingsGoals)
  const addSavingsGoal = useFinanceStore(state => state.addSavingsGoal)
  const updateSavingsGoal = useFinanceStore(state => state.updateSavingsGoal)
  const deleteSavingsGoal = useFinanceStore(state => state.deleteSavingsGoal)
  const transferSavingsGoal = useFinanceStore(state => state.transferSavingsGoal)
  const createCustomCategory = useFinanceStore(state => state.createCustomCategory)
  const deleteCustomCategory = useFinanceStore(state => state.deleteCustomCategory)
  const reconcileWalletsFromLedger = useFinanceStore(state => state.reconcileWalletsFromLedger)
  const deleteEntireAccountData = useFinanceStore(state => state.deleteEntireAccountData)
  const signOut = useAuthStore(state => state.signOut)

  const [quickAddKind, setQuickAddKind] = useState(null) // null | 'expense' | 'income' | 'transfer'

  /* Budget state */
  const [monthlyBudget,  setMonthlyBudget]  = useState(0)
  const [alertThreshold, setAlertThreshold] = useState(80)
  const [cashBalance,    setCashBalance]    = useState(0)
  const [upiBalance,     setUpiBalance]     = useState(0)
  const [cardBalance,    setCardBalance]    = useState(0)
  const [showAddGoal,    setShowAddGoal]    = useState(false)
  const [newGoal,        setNewGoal]        = useState({ name: '', target_amount: '', target_date: '' })
  const [goalCreating,   setGoalCreating]   = useState(false)
  const [categoryLimits, setCategoryLimits] = useState({})

  /* Custom category creator */
  const [showAddCat, setShowAddCat] = useState(false)
  const [newCat, setNewCat] = useState({ name: '', icon: '🏷️', default_type: 'necessary', color: '#F97316' })
  const [catSaving, setCatSaving] = useState(false)

  /* 4-digit App PIN Lock (stored & verified on server DB) */
  const [pinEnabled, setPinEnabled] = useState(() => hasPinEnabled(profile))
  const [pinDraft, setPinDraft] = useState('')
  const [showPinSetup, setShowPinSetup] = useState(false)

  /* Email Alerts & Daily Digest */
  const [emailAlertsOn, setEmailAlertsOn] = useState(true)
  const [dailyDigestOn, setDailyDigestOn] = useState(true)
  const [sendingEmail, setSendingEmail] = useState(false)

  const [sheet, setSheet] = useState(null)
  const openSheet = (config) => setSheet(config)
  const closeSheet = () => setSheet(null)

  const [actionSheet, setActionSheet] = useState(null)
  const [transferring, setTransferring] = useState(false)
  const [reconciling, setReconciling] = useState(false)
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false)
  const [deleteAuthToo, setDeleteAuthToo] = useState(false)
  const [wipingAccount, setWipingAccount] = useState(false)

  const now   = new Date()
  const month = now.getMonth() + 1
  const year  = now.getFullYear()

  const monthTxs = useMemo(
    () => transactions.filter(t => isInMonthYear(t.date, month, year)),
    [transactions, month, year]
  )

  const spentByMethod  = useMemo(() => getSpentByMethod(monthTxs), [monthTxs])
  const walletStats    = useMemo(() => getWalletLedgerStats(transactions, profile), [transactions, profile])

  const spentByCat = useMemo(() => {
    const spent = {}
    monthTxs.forEach(t => {
      if (t.entry_kind && t.entry_kind !== 'expense') return
      const name = t.categories?.name || 'Other'
      spent[name] = (spent[name] || 0) + Number(t.amount)
    })
    return spent
  }, [monthTxs])

  const dbCats = categories.length ? categories : CATEGORIES

  useEffect(() => { if (user?.id) fetchAll(user.id) }, [user?.id, fetchAll])
  useEffect(() => { setPinEnabled(hasPinEnabled(profile)) }, [profile?.pin_enabled])
  useEffect(() => {
    if (!profile) return
    setMonthlyBudget(Number(profile.monthly_budget  || 0))
    setAlertThreshold(Number(profile.alert_threshold || 80))
    setCashBalance(Number(profile.cash_balance      || 0))
    setUpiBalance(Number(profile.upi_balance        || 0))
    setCardBalance(Number(profile.card_balance      || 0))
    setEmailAlertsOn(profile.email_alerts_enabled !== false)
    setDailyDigestOn(profile.daily_digest_enabled !== false)
  }, [profile])
  useEffect(() => {
    const limits = {}
    budgets.forEach(b => {
      if (b.categories?.name && b.month === month && b.year === year)
        limits[b.categories.name] = Number(b.limit_amount)
    })
    setCategoryLimits(limits)
  }, [budgets, month, year])

  const saveProfile = async (patch) => {
    try {
      const updated = await updateProfile(patch)
      if (updated) {
        setMonthlyBudget(Number(updated.monthly_budget || 0))
        setAlertThreshold(Number(updated.alert_threshold || 80))
        setCashBalance(Number(updated.cash_balance || 0))
        setUpiBalance(Number(updated.upi_balance || 0))
        setCardBalance(Number(updated.card_balance || 0))
      }
      toast.success('Saved ✓')
    } catch (e) {
      toast.error(e.message || 'Failed to save')
      setMonthlyBudget(Number(profile?.monthly_budget || 0))
      setAlertThreshold(Number(profile?.alert_threshold || 80))
      setCashBalance(Number(profile?.cash_balance || 0))
      setUpiBalance(Number(profile?.upi_balance || 0))
      setCardBalance(Number(profile?.card_balance || 0))
      setEmailAlertsOn(profile?.email_alerts_enabled !== false)
      setDailyDigestOn(profile?.daily_digest_enabled !== false)
    }
  }

  const saveCatLimit = async (catName, val) => {
    const cat = categories.find(c => c.name === catName)
    if (!cat?.id) {
      toast.error('Categories not loaded yet — please wait a moment')
      return
    }
    try {
      await upsertBudget({ user_id: user.id, category_id: cat.id, limit_amount: val, month, year })
      setCategoryLimits(prev => ({ ...prev, [catName]: val }))
      toast.success(`${catName} limit saved ✓`)
    } catch (e) {
      toast.error(e.message)
    }
  }

  // Live historical balance total across all 3 wallets
  const totalAvailable = cashBalance + upiBalance + cardBalance
  const totalSpentMonth = spentByMethod.cash + spentByMethod.upi + spentByMethod.card
  const totalUnapplied = walletStats.cash.unappliedCount + walletStats.upi.unappliedCount + walletStats.card.unappliedCount
  const hasWalletDrift =
    Math.abs(walletStats.cash.diff) >= 1 ||
    Math.abs(walletStats.upi.diff) >= 1 ||
    Math.abs(walletStats.card.diff) >= 1 ||
    totalUnapplied > 0

  const handleReconcile = async () => {
    if (reconciling) return
    setReconciling(true)
    try {
      await reconcileWalletsFromLedger()
      toast.success('Wallets synced with all transactions ✓')
    } catch (e) {
      toast.error(e.message || 'Could not sync wallets')
    } finally {
      setReconciling(false)
    }
  }

  /* Atomic Server-Validated Savings Action Handler */
  const handleSavingsAction = async (goalId, amount, type, walletKey) => {
    const goal = savingsGoals.find(g => g.id === goalId)
    if (!goal || transferring) return

    const currentGoalAmount = Number(goal.current_amount || 0)
    const walletBalance     = Number(profile?.[walletKey] || 0)
    const wKey              = walletKey.split('_')[0]

    setTransferring(true)
    try {
      if (type === 'deposit') {
        if (amount > walletBalance) {
          throw new Error(`Insufficient funds in ${wKey.toUpperCase()}. Available: ₹${walletBalance.toLocaleString('en-IN')}`)
        }
      } else {
        if (amount > currentGoalAmount) {
          throw new Error(`Cannot withdraw more than goal balance (₹${currentGoalAmount.toLocaleString('en-IN')})`)
        }
      }

      const res = await transferSavingsGoal({
        goalId,
        amount,
        direction: type,
        wallet: walletKey,
        month,
        year,
      })

      if (res?.profile) {
        setProfile(res.profile)
      }

      toast.success(
        type === 'deposit'
          ? `₹${amount.toLocaleString('en-IN')} deposited to ${goal.name}! 🎯`
          : `₹${amount.toLocaleString('en-IN')} withdrawn to ${wKey.toUpperCase()}! 💰`
      )
      setActionSheet(null)
    } catch (e) {
      toast.error(e.message || 'Transfer failed')
    } finally {
      setTransferring(false)
    }
  }

  return (
    <div className="page">
      <div className="page-content">
        <Header />
        <div className="section-title mb-4">Budget &amp; Limits</div>

        {/* ── Wallets 3-col ─────────────────────────────── */}
        <div className="text-xs font-bold mb-2 px-1" style={{ color: 'var(--sub)' }}>MY WALLETS (LIVE HISTORICAL)</div>
        <div className="grid grid-cols-3 gap-3 mb-3">
          {WALLETS.map(w => {
            const bal = w.key === 'cash_balance' ? cashBalance : w.key === 'upi_balance' ? upiBalance : cardBalance
            const ws = walletStats[w.payKey]
            return (
              <WalletCard
                key={w.key}
                wallet={w}
                balance={bal}
                spent={ws?.totalOut || 0}
                income={ws?.totalIn || 0}
                privacyMode={privacyMode}
                onEdit={() => openSheet({
                  title:   `Adjust ${w.label} Balance`,
                  label:   `${w.label} Current Balance (₹)`,
                  current: bal,
                  hint:    `Ledger net: ₹${(ws?.ledgerNet ?? 0).toLocaleString('en-IN')}. Edit manually only to reconcile.`,
                  onConfirm: v => saveProfile({ [w.key]: v }),
                })}
              />
            )
          })}
        </div>

        {/* Total available + Quick Income/Transfer buttons */}
        <div className="neu-card p-3 mb-3 flex justify-between items-center">
          <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>Total Wallet Balance</span>
          <span className="text-lg font-bold" style={{ color: '#F97316' }}>
            {privacyMode ? '₹••••' : `₹${totalAvailable.toLocaleString('en-IN')}`}
          </span>
        </div>

        {hasWalletDrift && (
          <div className="neu-card p-3.5 mb-3" style={{ borderLeft: '4px solid #F59E0B' }}>
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} style={{ color: '#F59E0B' }} className="flex-shrink-0" />
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--text)' }}>
                    Wallet vs. Ledger Difference Detected
                  </div>
                  <div className="text-[10px]" style={{ color: 'var(--sub)' }}>
                    {totalUnapplied > 0
                      ? `${totalUnapplied} historical entry reference(s) weren't applied to wallets.`
                      : 'Stored balance differs from total Income + Transfers − Expenses.'}
                  </div>
                </div>
              </div>
            </div>
            {!privacyMode && (
              <div className="grid grid-cols-3 gap-2 mb-3 text-center">
                {WALLETS.map(w => {
                  const ws = walletStats[w.payKey]
                  return (
                    <div key={w.key} className="neu-card-sm p-2">
                      <div className="text-[10px] font-bold" style={{ color: 'var(--sub)' }}>{w.label} Ledger</div>
                      <div className="text-xs font-bold mt-0.5" style={{ color: ws.ledgerNet >= 0 ? w.color : '#EF4444' }}>
                        {ws.ledgerNet < 0 ? '-' : ''}₹{Math.abs(ws.ledgerNet).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[9px]" style={{ color: Math.abs(ws.diff) >= 1 ? '#D97706' : '#22C55E' }}>
                        {Math.abs(ws.diff) < 1 ? 'Matched ✓' : `${ws.diff > 0 ? '+' : ''}₹${ws.diff.toLocaleString('en-IN')} diff`}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            <button
              type="button"
              disabled={reconciling}
              onClick={handleReconcile}
              className="neu-btn w-full py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
              style={{ color: '#F97316', opacity: reconciling ? 0.6 : 1 }}
            >
              <RefreshCw size={13} className={reconciling ? 'animate-spin' : ''} />
              {reconciling ? 'Syncing Wallets...' : 'Sync Wallets to All Transactions'}
            </button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 mb-5">
          <button
            onClick={() => setQuickAddKind('income')}
            className="neu-btn py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
            style={{ color: '#22C55E' }}
          >
            <TrendingUp size={14} /> Income +
          </button>
          <button
            onClick={() => setQuickAddKind('transfer')}
            className="neu-btn py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
            style={{ color: '#3B82F6' }}
          >
            <ArrowRightLeft size={14} /> Transfer
          </button>
          <button
            onClick={() => navigate('/debts')}
            className="neu-btn py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
            style={{ color: '#A855F7' }}
          >
            <HandCoins size={14} /> IOUs
          </button>
        </div>

        {/* ── Security: 4-Digit App PIN Lock ────────────── */}
        <div className="neu-card p-4 mb-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="icon-box" style={{ background: '#FFF0E6', color: '#F97316' }}>
                <Lock size={18} />
              </div>
              <div>
                <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>App PIN Lock</div>
                <div className="text-[11px]" style={{ color: 'var(--sub)' }}>
                  {pinEnabled ? '4-digit SHA-256 PIN active' : 'Protect app on launch'}
                </div>
              </div>
            </div>
            {pinEnabled ? (
              <button
                onClick={async () => {
                  try {
                    const updatedProf = await clearUserPin()
                    if (updatedProf) setProfile(updatedProf)
                    setPinEnabled(false)
                    toast.success('PIN lock removed')
                  } catch (err) {
                    toast.error(err.message || 'Could not disable PIN')
                  }
                }}
                className="neu-btn px-3 py-1.5 text-xs font-bold"
                style={{ color: '#EF4444' }}
              >
                Disable
              </button>
            ) : (
              <button
                onClick={() => setShowPinSetup(s => !s)}
                className="neu-btn px-3 py-1.5 text-xs font-bold"
                style={{ color: '#F97316' }}
              >
                {showPinSetup ? 'Cancel' : 'Set PIN'}
              </button>
            )}
          </div>
          {showPinSetup && !pinEnabled && (
            <div className="flex gap-2 mt-3">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                className="neu-input text-sm font-bold tracking-widest py-2 flex-1"
                placeholder="4 digits"
                value={pinDraft}
                onChange={e => setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
              />
              <button
                className="btn-primary px-4 py-2 text-xs"
                style={{ minHeight: 'unset' }}
                onClick={async () => {
                  try {
                    const updatedProf = await setUserPin(pinDraft)
                    if (updatedProf) setProfile(updatedProf)
                    setPinEnabled(true)
                    setShowPinSetup(false)
                    setPinDraft('')
                    toast.success('4-digit PIN enabled 🔒')
                  } catch (err) {
                    toast.error(err.message)
                  }
                }}
              >
                Save PIN
              </button>
            </div>
          )}
        </div>

        {/* ── Email Alerts & Daily Digest (Brevo) ───────── */}
        <div className="neu-card p-4 mb-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <div className="icon-box" style={{ background: '#EFF6FF', color: '#3B82F6' }}>
                <Mail size={18} />
              </div>
              <div>
                <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>Email Alerts &amp; Digest</div>
                <div className="text-[11px]" style={{ color: 'var(--sub)' }}>
                  {isBrevoConfigured()
                    ? `Sending to ${profile?.email || user?.email}`
                    : 'Add VITE_BREVO_API_KEY in .env'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 mb-3">
            <button
              type="button"
              onClick={() => {
                const next = !emailAlertsOn
                setEmailAlertsOn(next)
                saveProfile({ email_alerts_enabled: next })
              }}
              className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold"
              style={{
                background: emailAlertsOn ? '#FFF0E6' : 'var(--card)',
                color: emailAlertsOn ? '#F97316' : 'var(--sub)',
                boxShadow: 'inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light)',
              }}
            >
              <span>Budget &amp; Category Limit Alerts ({alertThreshold}% / 100%)</span>
              <span>{emailAlertsOn ? 'ON ✓' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !dailyDigestOn
                setDailyDigestOn(next)
                saveProfile({ daily_digest_enabled: next })
              }}
              className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold"
              style={{
                background: dailyDigestOn ? '#DCFCE7' : 'var(--card)',
                color: dailyDigestOn ? '#16A34A' : 'var(--sub)',
                boxShadow: 'inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light)',
              }}
            >
              <span>Daily Spending Report Digest</span>
              <span>{dailyDigestOn ? 'ON ✓' : 'OFF'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={sendingEmail}
              onClick={async () => {
                setSendingEmail(true)
                try {
                  await sendDailySpendingReport({ user, profile, transactions, manual: true })
                  toast.success('Daily spending report sent to your inbox! 📬')
                } catch (err) {
                  toast.error(err.message || 'Could not send email')
                } finally {
                  setSendingEmail(false)
                }
              }}
              className="neu-btn py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5"
              style={{ color: '#F97316', opacity: sendingEmail ? 0.6 : 1 }}
            >
              <Send size={13} /> {sendingEmail ? 'Sending...' : 'Send Daily Report'}
            </button>

            <button
              type="button"
              disabled={sendingEmail}
              onClick={async () => {
                setSendingEmail(true)
                try {
                  const res = await evaluateAndSendBudgetAlerts({
                    user,
                    profile: { ...profile, email_alerts_enabled: true },
                    transactions,
                    budgets,
                    categories,
                  })
                  if (res?.sentTypes?.length) {
                    toast.success(`Sent ${res.sentTypes.length} limit alert(s) 📬`)
                  } else {
                    toast.success('All budgets under limit (or already alerted) ✅')
                  }
                } catch (err) {
                  toast.error(err.message || 'Check failed')
                } finally {
                  setSendingEmail(false)
                }
              }}
              className="neu-btn py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5"
              style={{ color: '#3B82F6', opacity: sendingEmail ? 0.6 : 1 }}
            >
              <Mail size={13} /> Check Limits Now
            </button>
          </div>
        </div>

        {/* ── Spending Controls 2-col ───────────────────── */}
        <div className="text-xs font-bold mb-2 px-1" style={{ color: 'var(--sub)' }}>SPENDING CONTROLS</div>
        <div className="grid grid-cols-2 gap-3 mb-5">
          <StatCard
            icon="🎯" iconBg="#FFF0E6"
            label="Monthly Budget"
            value={monthlyBudget}
            sub="Overall cap"
            color="#F97316"
            privacyMode={privacyMode}
            onEdit={() => openSheet({
              title:   'Edit Monthly Budget',
              label:   'Monthly Budget (₹)',
              current: monthlyBudget,
              hint:    'This is your overall spending cap for the month.',
              onConfirm: v => saveProfile({ monthly_budget: v }),
            })}
          />
          <div className="neu-card p-4">
            <div className="icon-box mb-3" style={{ fontSize: '1.3rem', background: '#FFF0E6' }}>🔔</div>
            <div className="text-xs font-medium mb-1" style={{ color: 'var(--sub)' }}>Alert At</div>
            <div className="text-2xl font-bold" style={{ color: '#F97316' }}>{alertThreshold}%</div>
            <div className="text-[11px] mt-1 mb-3" style={{ color: 'var(--sub)' }}>of budget used</div>
            <input
              type="range" min={50} max={95} step={5}
              value={alertThreshold}
              onChange={e => setAlertThreshold(Number(e.target.value))}
              onMouseUp={e => saveProfile({ alert_threshold: Number(e.target.value) })}
              onTouchEnd={e => saveProfile({ alert_threshold: Number(e.target.value) })}
              onKeyUp={e => saveProfile({ alert_threshold: Number(e.target.value) })}
              className="w-full h-1.5 rounded-full appearance-none cursor-pointer"
              style={{ accentColor: '#F97316' }}
            />
          </div>
        </div>

        {/* ── Savings Goals ─────────────────────────────── */}
        <div className="text-xs font-bold mb-2 px-1" style={{ color: 'var(--sub)' }}>SAVINGS GOALS</div>

        {savingsGoals?.map(goal => {
          const pct = Number(goal.target_amount) > 0
            ? Math.min(100, (Number(goal.current_amount) / Number(goal.target_amount)) * 100)
            : 0
          return (
            <div key={goal.id} className="neu-card p-4 mb-4 relative">
              <div className="absolute top-3 right-3 flex gap-2">
                <button
                  onClick={() => openSheet({
                    title: 'Edit Target Amount',
                    label: 'Target Amount (₹)',
                    current: Number(goal.target_amount),
                    min: 1,
                    hint: `Goal: ${goal.name}`,
                    onConfirm: async (v) => {
                      if (!v || v <= 0) return toast.error('Target must be greater than zero')
                      try { await updateSavingsGoal(goal.id, { target_amount: v }); toast.success('Updated') }
                      catch (e) { toast.error(e.message) }
                    }
                  })}
                  className="w-7 h-7 rounded-lg flex items-center justify-center neu-btn" style={{ color: '#3B82F6' }}
                >
                  <Pencil size={12} />
                </button>
                <button
                  onClick={async () => {
                    if (window.confirm(`Delete goal "${goal.name}"?`)) {
                      try { await deleteSavingsGoal(goal.id); toast.success('Deleted') }
                      catch (e) { toast.error(e.message) }
                    }
                  }}
                  className="w-7 h-7 rounded-lg flex items-center justify-center neu-btn" style={{ color: '#EF4444' }}
                >
                  <Trash2 size={12} />
                </button>
              </div>

              <div className="flex items-center gap-3 mb-3 pr-16">
                <div className="icon-box flex-shrink-0" style={{ fontSize: '1.2rem', background: '#FFF8DC' }}>🏆</div>
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate" style={{ color: 'var(--text)' }}>{goal.name}</div>
                  {goal.target_date && (
                    <div className="text-[10px]" style={{ color: 'var(--sub)' }}>
                      By {formatLocalDate(goal.target_date, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-between items-end mb-2">
                <div className="text-sm font-bold" style={{ color: '#F97316' }}>
                  {privacyMode ? '₹••••' : `₹${Number(goal.current_amount).toLocaleString('en-IN')}`}{' '}
                  <span className="text-xs" style={{ color: 'var(--sub)' }}>
                    / {privacyMode ? '₹••••' : `₹${Number(goal.target_amount).toLocaleString('en-IN')}`}
                  </span>
                </div>
                <div className="text-xs font-bold" style={{ color: '#22C55E' }}>{pct.toFixed(0)}%</div>
              </div>

              <div className="neu-inset p-0.5 rounded-full mb-4">
                <div className="h-2 rounded-full transition-all duration-700"
                  style={{ width: `${pct}%`, background: '#F59E0B', minWidth: pct > 0 ? 8 : 0 }} />
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => setActionSheet({ goal, type: 'deposit' })}
                  className="flex-[2] btn-primary py-2.5 flex items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-lg"
                >
                  Deposit
                </button>
                <button
                  onClick={() => setActionSheet({ goal, type: 'withdraw' })}
                  className="flex-1 py-2.5 flex items-center justify-center gap-2 rounded-xl text-sm font-bold neu-btn"
                  style={{ color: '#3B82F6' }}
                >
                  Withdraw
                </button>
              </div>
            </div>
          )
        })}

        {showAddGoal ? (
          <div className="neu-card p-4 mb-5">
            <div className="text-sm font-bold mb-3" style={{ color: 'var(--text)' }}>Create New Goal</div>
            <input
              className="w-full text-sm outline-none rounded-lg px-3 py-2 mb-3"
              style={{ background: 'var(--card)', color: 'var(--text)', border: '1.5px solid var(--shadow-dark)' }}
              placeholder="Goal Name (e.g. Car)"
              maxLength={80}
              value={newGoal.name}
              onChange={e => setNewGoal({ ...newGoal, name: e.target.value })}
            />
            <input
              type="number"
              min={1}
              className="w-full text-sm outline-none rounded-lg px-3 py-2 mb-3"
              style={{ background: 'var(--card)', color: 'var(--text)', border: '1.5px solid var(--shadow-dark)' }}
              placeholder="Target Amount (₹)"
              value={newGoal.target_amount}
              onChange={e => setNewGoal({ ...newGoal, target_amount: e.target.value })}
            />
            <input
              type="date"
              className="w-full text-sm outline-none rounded-lg px-3 py-2 mb-4"
              style={{ background: 'var(--card)', color: 'var(--sub)', border: '1.5px solid var(--shadow-dark)' }}
              value={newGoal.target_date}
              onChange={e => setNewGoal({ ...newGoal, target_date: e.target.value })}
            />
            <div className="flex gap-3">
              <button
                className="flex-1 py-2.5 text-sm font-bold text-gray-500 bg-gray-100 rounded-xl"
                onClick={() => {
                  setShowAddGoal(false)
                  setNewGoal({ name: '', target_amount: '', target_date: '' })
                }}
              >
                Cancel
              </button>
              <button
                disabled={goalCreating}
                className="flex-1 py-2.5 text-sm font-bold btn-primary rounded-xl"
                onClick={async () => {
                  const trimmedName = newGoal.name.trim()
                  const targetAmt = Number(newGoal.target_amount)
                  if (!trimmedName) return toast.error('Goal name is required')
                  if (!Number.isFinite(targetAmt) || targetAmt <= 0) return toast.error('Target amount must be greater than zero')
                  setGoalCreating(true)
                  try {
                    await addSavingsGoal({
                      user_id: user.id,
                      name: trimmedName,
                      target_amount: targetAmt,
                      target_date: newGoal.target_date || null,
                    })
                    setNewGoal({ name: '', target_amount: '', target_date: '' })
                    setShowAddGoal(false)
                    toast.success('Goal created ✓')
                  } catch (e) {
                    toast.error(e.message)
                  } finally {
                    setGoalCreating(false)
                  }
                }}
              >
                {goalCreating ? 'Saving...' : 'Save Goal'}
              </button>
            </div>
          </div>
        ) : (
          <button onClick={() => setShowAddGoal(true)} className="w-full py-3 mb-5 neu-btn rounded-xl text-sm font-bold flex items-center justify-center gap-2" style={{ color: '#F97316' }}>
            <PlusCircle size={16} /> Add New Savings Goal
          </button>
        )}

        {/* ── Category Limits + Custom Categories ───────── */}
        <div className="flex items-center justify-between mb-2 px-1">
          <div className="text-xs font-bold" style={{ color: 'var(--sub)' }}>CATEGORY LIMITS</div>
          <button
            onClick={() => setShowAddCat(s => !s)}
            className="text-xs font-bold flex items-center gap-1"
            style={{ color: '#F97316' }}
          >
            <PlusCircle size={13} /> {showAddCat ? 'Close' : 'Custom Category'}
          </button>
        </div>

        {showAddCat && (
          <div className="neu-card p-4 mb-4 animate-slide-up">
            <div className="text-sm font-bold mb-3" style={{ color: 'var(--text)' }}>New Custom Category</div>
            <input
              className="neu-input text-sm mb-3"
              placeholder="Category name (e.g. Pets, Gym, Travel)"
              maxLength={30}
              value={newCat.name}
              onChange={e => setNewCat(prev => ({ ...prev, name: e.target.value }))}
            />
            <div className="flex flex-wrap gap-2 mb-3">
              {CUSTOM_EMOJIS.map(em => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setNewCat(prev => ({ ...prev, icon: em }))}
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-lg neu-btn"
                  style={{ border: newCat.icon === em ? '2px solid #F97316' : '2px solid transparent' }}
                >
                  {em}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex gap-1.5">
                {CUSTOM_COLORS.map(col => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setNewCat(prev => ({ ...prev, color: col }))}
                    className="w-6 h-6 rounded-full"
                    style={{
                      background: col,
                      outline: newCat.color === col ? '2px solid var(--text)' : 'none',
                      outlineOffset: 2,
                    }}
                  />
                ))}
              </div>
              <select
                className="neu-input text-xs py-2 w-auto"
                value={newCat.default_type}
                onChange={e => setNewCat(prev => ({ ...prev, default_type: e.target.value }))}
              >
                <option value="necessary">Necessary</option>
                <option value="unnecessary">Unnecessary</option>
              </select>
            </div>
            <button
              disabled={catSaving}
              className="btn-primary w-full py-2.5 text-sm"
              onClick={async () => {
                if (!newCat.name.trim()) return toast.error('Enter a category name')
                setCatSaving(true)
                try {
                  await createCustomCategory({ user_id: user.id, ...newCat })
                  setNewCat({ name: '', icon: '🏷️', default_type: 'necessary', color: '#F97316' })
                  setShowAddCat(false)
                  toast.success('Custom category added ✓')
                } catch (e) {
                  toast.error(e.message)
                } finally {
                  setCatSaving(false)
                }
              }}
            >
              {catSaving ? 'Creating...' : 'Create Category'}
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 mb-8">
          {dbCats.map(cat => (
            <CategoryCard
              key={cat.id || cat.name}
              cat={cat}
              spent={spentByCat[cat.name] || 0}
              limit={categoryLimits[cat.name] || 0}
              isCustom={Boolean(cat.user_id && cat.user_id === user?.id)}
              privacyMode={privacyMode}
              onEdit={() => openSheet({
                title:   `Edit ${cat.name} Limit`,
                label:   `${cat.name} Monthly Limit (₹)`,
                current: categoryLimits[cat.name] || 0,
                min: 0,
                hint:    `Spent so far: ₹${(spentByCat[cat.name] || 0).toLocaleString('en-IN')}`,
                onConfirm: v => saveCatLimit(cat.name, v),
              })}
              onDelete={async () => {
                if (window.confirm(`Delete custom category "${cat.name}"?`)) {
                  try {
                    await deleteCustomCategory(cat.id)
                    toast.success('Category deleted')
                  } catch (e) {
                    toast.error(e.message)
                  }
                }
              }}
            />
          ))}
        </div>

        {/* ── Danger Zone: Delete Entire Account Data ───── */}
        <div className="neu-card p-4 mb-8" style={{ borderLeft: '4px solid #EF4444' }}>
          <div className="flex items-start gap-3 mb-3">
            <div className="icon-box flex-shrink-0" style={{ background: '#FEE2E2', color: '#DC2626' }}>
              <Trash2 size={18} />
            </div>
            <div>
              <div className="text-sm font-bold" style={{ color: '#EF4444' }}>Danger Zone</div>
              <div className="text-[11px] leading-relaxed" style={{ color: 'var(--sub)' }}>
                Erase all transactions, wallets, budgets, savings goals, recurring rules, IOUs, custom categories, and email logs in one click.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setDeleteAuthToo(false)
              setShowDeleteAccountModal(true)
            }}
            className="w-full py-3 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-2 transition-transform active:scale-95"
            style={{ background: '#EF4444' }}
          >
            <Trash2 size={14} /> Delete Entire Account Data
          </button>
        </div>
      </div>

      <BottomNav onAddClick={() => setQuickAddKind('expense')} />
      {quickAddKind && (
        <QuickAddModal initialKind={quickAddKind} onClose={() => setQuickAddKind(null)} />
      )}

      <EditBottomSheet
        open={!!sheet}
        onClose={closeSheet}
        onConfirm={v => sheet?.onConfirm(v)}
        title={sheet?.title   || ''}
        label={sheet?.label   || ''}
        current={sheet?.current ?? 0}
        hint={sheet?.hint}
        min={sheet?.min ?? 0}
      />

      <SavingsGoalSheet
        action={actionSheet}
        loading={transferring}
        onClose={() => !transferring && setActionSheet(null)}
        onAction={handleSavingsAction}
        profile={profile}
        totalAvailable={totalAvailable}
        monthlyBudget={monthlyBudget}
        totalSpent={totalSpentMonth}
      />

      {showDeleteAccountModal && (
        <div
          className="modal-backdrop"
          onClick={() => !wipingAccount && setShowDeleteAccountModal(false)}
        >
          <div className="modal-panel slide-up p-6" onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-5 opacity-30 sm:hidden" />
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">⚠️</div>
              <div className="text-base font-bold" style={{ color: '#EF4444' }}>
                Delete Entire Account Data?
              </div>
              <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--sub)' }}>
                This permanently deletes all transactions, wallet balances, budgets, savings goals, subscriptions, IOUs, custom categories, PIN lock, and alert logs. This action cannot be undone.
              </p>
            </div>

            <label
              className="flex items-center gap-2.5 p-3 rounded-xl mb-5 text-xs font-medium cursor-pointer"
              style={{ background: 'var(--bg)', color: 'var(--text)' }}
            >
              <input
                type="checkbox"
                checked={deleteAuthToo}
                onChange={e => setDeleteAuthToo(e.target.checked)}
              />
              Also permanently delete my login account &amp; sign me out
            </label>

            <div className="flex gap-3">
              <button
                type="button"
                disabled={wipingAccount}
                onClick={() => setShowDeleteAccountModal(false)}
                className="neu-btn flex-1 py-3 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={wipingAccount}
                onClick={async () => {
                  setWipingAccount(true)
                  try {
                    const res = await deleteEntireAccountData({ deleteAuthUser: deleteAuthToo })
                    setShowDeleteAccountModal(false)
                    if (res?.accountDeleted) {
                      toast.success('Account & all data permanently deleted')
                      await signOut()
                      navigate('/login', { replace: true })
                    } else {
                      setCategoryLimits({})
                      setPinEnabled(false)
                      toast.success('All account data erased ✓')
                    }
                  } catch (e) {
                    toast.error(e.message || 'Could not delete account data')
                  } finally {
                    setWipingAccount(false)
                  }
                }}
                className="flex-1 py-3 rounded-xl text-sm font-bold text-white"
                style={{ background: '#EF4444', opacity: wipingAccount ? 0.6 : 1 }}
              >
                {wipingAccount ? 'Deleting...' : 'Delete Everything'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SavingsGoalSheet({
  action,
  loading,
  onClose,
  onAction,
  profile,
  totalAvailable,
  monthlyBudget,
  totalSpent,
}) {
  const [amount, setAmount] = useState('')
  const [wallet, setWallet] = useState('upi_balance')

  useEffect(() => {
    if (action) {
      setAmount('')
      setWallet('upi_balance')
    }
  }, [action])

  if (!action) return null
  const { goal, type } = action

  const budgetLeft = Math.max(0, monthlyBudget - totalSpent)
  const actualSavings = Math.max(0, totalAvailable - budgetLeft)

  const handleSubmit = () => {
    if (loading) return
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) return toast.error('Enter a valid amount')

    if (type === 'deposit' && num > actualSavings) {
      return toast.error(
        `You can only deposit from your Actual Savings (₹${actualSavings.toLocaleString('en-IN')}). The rest is reserved for this month's budget!`
      )
    }

    onAction(goal.id, Math.round(num * 100) / 100, type, wallet)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel slide-up p-6" onClick={e => e.stopPropagation()}>
        <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-6 opacity-30 sm:hidden" />

        <div className="text-lg font-bold mb-1" style={{ color: 'var(--text)' }}>
          {type === 'deposit' ? 'Deposit Savings' : 'Withdraw from Goal'}
        </div>
        <div className="text-sm mb-6" style={{ color: 'var(--sub)' }}>
          {type === 'deposit'
            ? `Move "Carry-over" money into "${goal.name}"`
            : `Move money from "${goal.name}" to wallet`}
        </div>

        {type === 'deposit' && (
          <div className="p-3 rounded-2xl mb-6 flex justify-between items-center" style={{ background: '#F0F9FF', border: '1px solid #BAE6FD' }}>
            <div className="flex flex-col">
              <span className="text-[10px] font-bold text-blue-600 uppercase">Available to Save</span>
              <span className="text-sm font-bold text-blue-800">₹{actualSavings.toLocaleString('en-IN')}</span>
            </div>
            <div className="text-[9px] text-blue-500 max-w-[140px] text-right italic">
              Money left after reserving remaining monthly budget
            </div>
          </div>
        )}

        <div className="text-xs font-bold mb-2 uppercase tracking-wider" style={{ color: 'var(--sub)' }}>Amount (₹)</div>
        <input
          type="number"
          min={1}
          step="any"
          autoFocus
          className="neu-input text-2xl font-bold mb-6"
          placeholder="0"
          value={amount}
          onChange={e => setAmount(e.target.value)}
        />

        <div className="text-xs font-bold mb-3 uppercase tracking-wider" style={{ color: 'var(--sub)' }}>
          {type === 'deposit' ? 'Select Source Wallet' : 'Withdraw To'}
        </div>
        <div className="grid grid-cols-3 gap-3 mb-8">
          {WALLETS.map(w => {
            const balance = Number(profile?.[w.key] || 0)
            const active  = wallet === w.key

            return (
              <button
                key={w.key}
                type="button"
                onClick={() => setWallet(w.key)}
                className="flex flex-col items-center p-3 rounded-2xl transition-all duration-200"
                style={{
                  background: active ? w.color : 'var(--card)',
                  boxShadow: active ? `0 8px 16px ${w.color}33` : '4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light)',
                  color: active ? '#fff' : 'var(--text)'
                }}
              >
                <div style={{ opacity: active ? 1 : 0.7 }}>{w.icon}</div>
                <div className="text-[10px] font-bold mt-1 uppercase">{w.label}</div>
                <div className="text-[9px] mt-0.5 opacity-80">₹{Math.max(0, balance).toLocaleString('en-IN')}</div>
              </button>
            )
          })}
        </div>

        <button
          disabled={loading}
          onClick={handleSubmit}
          className="btn-primary w-full py-4 rounded-2xl text-base font-bold shadow-lg"
          style={{
            background: type === 'deposit' ? '#F97316' : '#3B82F6',
            opacity: loading ? 0.6 : 1,
          }}
        >
          {loading
            ? '⏳ Processing...'
            : type === 'deposit'
              ? '🎯 Confirm Deposit'
              : '💰 Confirm Withdrawal'}
        </button>
      </div>
    </div>
  )
}
