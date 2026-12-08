import React, { useState, useEffect, useRef } from 'react'
import { X, ChevronLeft, AlertTriangle, Lock, Repeat, Camera, Users, ArrowRightLeft, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../../store/authStore'
import { useFinanceStore } from '../../store/financeStore'
import { toLocalDateString } from '../../lib/dateUtils'
import { scanReceiptWithGemini } from '../../lib/geminiApi'
import { parseNaturalLanguageEntry } from '../../lib/smartParser'
import { evaluateAndSendBudgetAlerts } from '../../lib/emailService'

const CATEGORIES = [
  { name: 'Food',          icon: '🍕', default_type: 'necessary' },
  { name: 'Transport',     icon: '🚗', default_type: 'necessary' },
  { name: 'Shopping',      icon: '🛍️', default_type: 'unnecessary' },
  { name: 'Rent',          icon: '🏠', default_type: 'necessary' },
  { name: 'Health',        icon: '💊', default_type: 'necessary' },
  { name: 'Entertainment', icon: '🎬', default_type: 'unnecessary' },
  { name: 'Subscriptions', icon: '📱', default_type: 'unnecessary' },
  { name: 'Other',         icon: '📦', default_type: 'necessary' },
]

const INCOME_SOURCES = [
  { name: 'Salary',    icon: '💼' },
  { name: 'Refund',    icon: '↩️' },
  { name: 'Cashback',  icon: '🎁' },
  { name: 'Freelance', icon: '💻' },
  { name: 'Bonus',     icon: '🏆' },
  { name: 'Other',     icon: '💰' },
]

const PAYMENT_METHODS = ['cash', 'upi', 'card']
const PAYMENT_LABELS  = { cash: '💵 Cash', upi: '📲 UPI', card: '💳 Card' }
const WALLET_KEY      = { cash: 'cash_balance', upi: 'upi_balance', card: 'card_balance' }

function BlockedOverlay({ error, onClose }) {
  return (
    <div className="fixed inset-0 flex items-center justify-center p-5 z-[70]"
      style={{ background: 'rgba(0,0,0,0.6)' }}>
      <div className="neu-card p-6 w-full max-w-sm animate-scale-in text-center">
        <div className="text-5xl mb-3">🚫</div>
        <div className="font-bold text-base mb-2" style={{ color: 'var(--text)' }}>
          Transaction Blocked
        </div>
        <p className="text-sm mb-5 leading-relaxed" style={{ color: 'var(--sub)' }}>
          {error}
        </p>
        <div className="p-3 rounded-xl mb-5 text-xs font-medium"
          style={{ background: '#EF444422', color: '#EF4444' }}>
          <Lock size={12} className="inline mr-1" />
          Add income or funds in Budget → My Wallets to continue
        </div>
        <button className="btn-primary w-full py-3" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  )
}

export default function QuickAddModal({ onClose, initialKind = 'expense' }) {
  const user = useAuthStore(s => s.user)
  const profile = useAuthStore(s => s.profile)
  const addTransaction = useFinanceStore(s => s.addTransaction)
  const fetchAll = useFinanceStore(s => s.fetchAll)
  const categories = useFinanceStore(s => s.categories)
  const budgets = useFinanceStore(s => s.budgets)
  const transactions = useFinanceStore(s => s.transactions)
  const getStats = useFinanceStore(s => s.getStats)
  const getCategorySpend = useFinanceStore(s => s.getCategorySpend)

  const [quickText,        setQuickText]        = useState('')

  const [entryKind,        setEntryKind]        = useState(initialKind) // 'expense' | 'income' | 'transfer'
  const [step,             setStep]             = useState(initialKind === 'transfer' ? 2 : 1)
  const [selectedCategory, setSelectedCategory] = useState(null)
  const [incomeSource,     setIncomeSource]     = useState('Salary')
  const [amount,           setAmount]           = useState('')
  const [type,             setType]             = useState('necessary')
  const [note,             setNote]             = useState('')
  const [merchantName,     setMerchantName]     = useState('')
  const [txDate,           setTxDate]           = useState(() => toLocalDateString(new Date()))
  const [payment,          setPayment]          = useState('upi')
  const [toPayment,        setToPayment]        = useState('cash')
  const [isRecurring,      setIsRecurring]      = useState(false)
  const [isShared,         setIsShared]         = useState(false)
  const [splitWith,        setSplitWith]        = useState('')
  const [reimbursableAmt,  setReimbursableAmt]  = useState('')
  const [loading,          setLoading]          = useState(false)
  const [scanning,         setScanning]         = useState(false)
  const [blockError,       setBlockError]       = useState(null)

  const fileInputRef = useRef(null)

  const now   = new Date()
  const month = now.getMonth() + 1
  const year  = now.getFullYear()

  useEffect(() => {
    if (user?.id && (!categories.length || !categories[0]?.id)) {
      fetchAll(user.id, { force: true })
    }
  }, [user?.id, categories, fetchAll])

  const dbCategories = categories.length ? categories : CATEGORIES

  const anyWalletConfigured =
    Number(profile?.cash_balance || 0) > 0 ||
    Number(profile?.upi_balance  || 0) > 0 ||
    Number(profile?.card_balance || 0) > 0

  const switchMode = (kind) => {
    setEntryKind(kind)
    setBlockError(null)
    if (kind === 'transfer') {
      setStep(2)
      setPayment('upi')
      setToPayment('cash')
    } else {
      setStep(1)
    }
  }

  /* ── Receipt / UPI Screenshot OCR ───────────────────────────── */
  const handleReceiptFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setScanning(true)
    try {
      const parsed = await scanReceiptWithGemini(
        file,
        dbCategories.map(c => c.name)
      )

      if (parsed.entry_kind === 'income') {
        setEntryKind('income')
        setIncomeSource('Refund')
      } else {
        setEntryKind('expense')
      }

      const matchedCat =
        dbCategories.find(c => c.name.toLowerCase() === parsed.category.toLowerCase()) ||
        dbCategories.find(c => c.name === 'Other') ||
        dbCategories[0]

      setSelectedCategory(matchedCat)
      if (parsed.amount > 0) setAmount(String(parsed.amount))
      setType(parsed.type || matchedCat?.default_type || 'necessary')
      setPayment(parsed.payment_method || 'upi')
      if (parsed.merchant_name) setMerchantName(parsed.merchant_name)
      if (parsed.note) setNote(parsed.note)
      if (parsed.date) setTxDate(parsed.date)

      setStep(parsed.amount > 0 ? 4 : 2)
      toast.success('Receipt scanned! Review & save ✨')
    } catch (err) {
      toast.error(err.message || 'Could not scan receipt')
    } finally {
      setScanning(false)
    }
  }

  /* ── Hard limit checks (for Expense & Transfer) ─────────────── */
  const getBlockReason = (amt, paymentMethod) => {
    const num = Number(amt)
    if (!Number.isFinite(num) || num <= 0) return null

    if (entryKind === 'income') return null

    if (entryKind === 'transfer') {
      if (paymentMethod === toPayment) {
        return 'Source and destination wallets must be different.'
      }
      const walletBal = Number(profile?.[WALLET_KEY[paymentMethod]] || 0)
      if (num > walletBal) {
        return `Insufficient ${PAYMENT_LABELS[paymentMethod]} balance. Available: ₹${walletBal.toLocaleString('en-IN')}.`
      }
      return null
    }

    // Expense checks:
    const [txYear, txMonth] = (txDate || '').split('-').map(Number)
    const checkMonth = txMonth || month
    const checkYear = txYear || year

    // 1. Monthly budget check (only for current/selected month)
    const monthlyBudget = Number(profile?.monthly_budget || 0)
    if (monthlyBudget > 0) {
      const stats    = getStats(checkMonth, checkYear)
      const newTotal = stats.totalSpent + num
      if (newTotal > monthlyBudget) {
        const remaining = monthlyBudget - stats.totalSpent
        return remaining <= 0
          ? `Your monthly budget of ₹${monthlyBudget.toLocaleString('en-IN')} is already exhausted. Increase your budget to continue.`
          : `This ₹${num.toLocaleString('en-IN')} expense exceeds your monthly budget. You only have ₹${remaining.toLocaleString('en-IN')} left.`
      }
    }

    // 2. Live historical wallet balance check
    const walletBalance = Number(profile?.[WALLET_KEY[paymentMethod]] || 0)
    if (anyWalletConfigured && num > walletBalance) {
      const label = PAYMENT_LABELS[paymentMethod]
      return walletBalance <= 0
        ? `Your ${label} wallet is empty (₹0). Add income or transfer funds from another wallet.`
        : `Insufficient ${label} balance. Available: ₹${walletBalance.toLocaleString('en-IN')}, trying to spend: ₹${num.toLocaleString('en-IN')}.`
    }

    // 3. Category budget check
    if (selectedCategory) {
      const catInDb   =
        (selectedCategory?.id && dbCategories.find(c => c.id === selectedCategory.id)) ||
        dbCategories.find(c => c.name === selectedCategory.name)
      const catBudget = budgets.find(
        b =>
          ((catInDb?.id && b.category_id === catInDb.id) || b.categories?.name === selectedCategory.name) &&
          b.month === checkMonth &&
          b.year === checkYear
      )
      if (catBudget && Number(catBudget.limit_amount) > 0) {
        const catSpend    = getCategorySpend(checkMonth, checkYear)
        const catSpent    = catInDb?.id ? (catSpend[catInDb.id] || 0) : 0
        const limitAmt    = Number(catBudget.limit_amount)
        const newCatTotal = catSpent + num
        if (newCatTotal > limitAmt) {
          const remaining = limitAmt - catSpent
          return remaining <= 0
            ? `Your ${selectedCategory.name} budget of ₹${limitAmt.toLocaleString('en-IN')} is exhausted.`
            : `Exceeds ${selectedCategory.name} limit by ₹${(newCatTotal - limitAmt).toLocaleString('en-IN')}. Only ₹${remaining.toLocaleString('en-IN')} left.`
        }
      }
    }

    return null
  }

  const handleCategorySelect = (cat) => {
    setSelectedCategory(cat)
    setType(cat.default_type || 'necessary')
    setIsRecurring(cat.name === 'Subscriptions')
    setStep(2)
  }

  const handleIncomeSelect = (src) => {
    setIncomeSource(src.name)
    setStep(2)
  }

  const handleNumpad = (val) => {
    if (val === 'back') {
      setAmount(prev => prev.slice(0, -1))
      return
    }
    if (val === '.') {
      if (amount.includes('.')) return
      setAmount(prev => (prev === '' ? '0.' : prev + '.'))
      return
    }
    setAmount(prev => {
      if (prev === '0' && val === '0') return prev
      const next = prev === '0' ? val : prev + val
      if (next.length > 9) return prev
      if (!/^\d+(\.\d{0,2})?$/.test(next)) return prev
      return next
    })
  }

  const handleNextFromAmount = () => {
    const num = Number(amount)
    if (!amount || !Number.isFinite(num) || num <= 0) {
      toast.error('Enter a valid amount')
      return
    }
    if (entryKind === 'expense') {
      setStep(3)
    } else {
      // Income and Transfer go directly to Details/Confirm step
      setStep(4)
    }
  }

  const handleConfirm = async () => {
    const block = getBlockReason(amount, payment)
    if (block) { setBlockError(block); return }

    const num = Number(amount)
    let catInDb = null
    if (entryKind === 'expense') {
      catInDb =
        (selectedCategory?.id && dbCategories.find(c => c.id === selectedCategory.id)) ||
        dbCategories.find(c => c.name === selectedCategory?.name)
      if (!catInDb?.id) {
        toast.error('Categories are still loading — please try again in a second')
        if (user?.id) fetchAll(user.id, { force: true })
        return
      }
    } else {
      catInDb = dbCategories.find(c => c.name === 'Other') || dbCategories[0]
    }

    if (entryKind === 'expense' && isShared) {
      const share = Number(reimbursableAmt)
      if (!Number.isFinite(share) || share <= 0 || share > num) {
        toast.error('Enter a valid reimbursable share (between ₹1 and total amount)')
        return
      }
    }

    // Duplicate guard: warn if identical entry was added in last 2 minutes
    const twoMinAgo = Date.now() - 2 * 60 * 1000
    const recentDup = transactions.find(t =>
      (t.entry_kind || 'expense') === entryKind &&
      Number(t.amount) === num &&
      (t.payment_method || 'upi') === payment &&
      (t.note || '') === (note.trim() || '') &&
      new Date(t.created_at || 0).getTime() >= twoMinAgo
    )
    if (recentDup && !window.confirm('You just logged an identical entry within 2 minutes. Save again anyway?')) {
      return
    }

    setLoading(true)
    try {
      const savedTx = await addTransaction({
        user_id:             user.id,
        category_id:         catInDb?.id || null,
        amount:              num,
        entry_kind:          entryKind,
        income_source:       entryKind === 'income' ? incomeSource : null,
        type:                entryKind === 'expense' ? type : 'necessary',
        note:                note || null,
        merchant_name:       merchantName || null,
        payment_method:      payment,
        to_payment_method:   entryKind === 'transfer' ? toPayment : null,
        date:                txDate || toLocalDateString(new Date()),
        is_recurring:        entryKind === 'expense' ? isRecurring : false,
        is_shared:           entryKind === 'expense' ? isShared : false,
        split_with:          entryKind === 'expense' && isShared ? splitWith : null,
        reimbursable_amount: entryKind === 'expense' && isShared ? Number(reimbursableAmt) : 0,
      })

      // Fire limit/low-wallet Brevo email alerts in background if thresholds crossed
      if (entryKind === 'expense' || entryKind === 'transfer') {
        const finState = useFinanceStore.getState()
        const authState = useAuthStore.getState()
        evaluateAndSendBudgetAlerts({
          user: authState.user,
          profile: authState.profile,
          transactions: finState.transactions,
          budgets: finState.budgets,
          categories: finState.categories,
          latestTx: savedTx,
        })
          .then(res => {
            if (res?.sentTypes?.length) {
              toast('Limit alert email sent 📬', { duration: 3000 })
            }
          })
          .catch(err => console.warn('Brevo alert skipped:', err.message))
      }

      toast.success(
        entryKind === 'income'
          ? 'Income credited to wallet! 💰'
          : entryKind === 'transfer'
            ? 'Wallet transfer complete! 🔁'
            : 'Expense saved! ✅'
      )
      onClose()
    } catch (err) {
      toast.error('Failed to save: ' + err.message)
    } finally {
      setLoading(false)
    }
  }

  const currentBlockReason = step === 4 ? getBlockReason(amount, payment) : null

  const WalletChip = ({ method, selected, onSelect, showInsufficient }) => {
    const balance      = Number(profile?.[WALLET_KEY[method]] || 0)
    const insufficient = showInsufficient && anyWalletConfigured && Number(amount) > balance

    return (
      <button
        type="button"
        onClick={() => onSelect(method)}
        className="flex-1 rounded-2xl py-2.5 px-2 flex flex-col items-center gap-0.5 transition-all duration-200"
        style={{
          background:  selected ? '#F97316' : 'var(--card)',
          boxShadow:   selected
            ? '0 4px 12px #F9731640'
            : '4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light)',
          color:       selected ? '#fff' : 'var(--text)',
          border:      insufficient ? '2px solid #EF4444' : '2px solid transparent',
          opacity:     showInsufficient && anyWalletConfigured && balance <= 0 ? 0.55 : 1,
        }}
      >
        <span className="text-base">{PAYMENT_LABELS[method].split(' ')[0]}</span>
        <span className="text-[10px] font-semibold">{PAYMENT_LABELS[method].split(' ')[1]}</span>
        <span
          className="text-[9px] mt-0.5"
          style={{ color: selected ? '#ffefde' : (balance > 0 ? '#22C55E' : 'var(--sub)') }}
        >
          ₹{balance.toLocaleString('en-IN')}
        </span>
      </button>
    )
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel fade-in slide-up relative"
        onClick={e => e.stopPropagation()}
      >
        {/* Handle bar (mobile bottom sheet cue) */}
        <div className="flex justify-center pt-3 pb-1 sm:hidden">
          <div className="w-10 h-1 rounded-full" style={{ background: 'var(--sub)', opacity: 0.4 }} />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3">
          {(entryKind !== 'transfer' && step > 1) || (entryKind === 'transfer' && step > 2) ? (
            <button
              className="neu-btn w-10 h-10 flex items-center justify-center"
              onClick={() => {
                if (step === 4 && entryKind !== 'expense') setStep(2)
                else setStep(s => s - 1)
              }}
            >
              <ChevronLeft size={20} />
            </button>
          ) : <div className="w-10" />}
          <div className="text-base font-bold" style={{ color: 'var(--text)' }}>
            {entryKind === 'income'
              ? (step === 1 ? 'Income Source' : step === 2 ? 'Enter Credit' : 'Select Wallet')
              : entryKind === 'transfer'
                ? (step === 2 ? 'Transfer Amount' : 'Select Wallets')
                : (step === 1 ? 'Pick Category' : step === 2 ? 'Enter Amount' : step === 3 ? 'Classify Spend' : 'Add Details')}
          </div>
          <button className="neu-btn w-10 h-10 flex items-center justify-center" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Mode Switcher: Expense | Income | Transfer */}
        <div className="px-5 mb-4">
          <div className="flex p-1 rounded-2xl neu-inset gap-1">
            {[
              { id: 'expense', label: 'Expense', color: '#EF4444' },
              { id: 'income', label: 'Income +', color: '#22C55E' },
              { id: 'transfer', label: 'Transfer', color: '#3B82F6' },
            ].map(m => (
              <button
                key={m.id}
                type="button"
                onClick={() => switchMode(m.id)}
                className="flex-1 py-2 rounded-xl text-xs font-bold transition-all"
                style={{
                  background: entryKind === m.id ? m.color : 'transparent',
                  color: entryKind === m.id ? '#fff' : 'var(--sub)',
                  boxShadow: entryKind === m.id ? `0 3px 10px ${m.color}40` : 'none',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 pb-8">
          {/* STEP 1 (Expense): Smart Quick-Type + Receipt OCR + Category Grid */}
          {step === 1 && entryKind === 'expense' && (
            <div className="animate-fade-in">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const parsed = parseNaturalLanguageEntry(quickText, dbCategories)
                  if (!parsed) {
                    toast.error('Try e.g. "280 swiggy upi" or "got 50000 salary upi"')
                    return
                  }
                  if (parsed.entry_kind === 'transfer') {
                    setEntryKind('transfer')
                    setAmount(String(parsed.amount))
                    setPayment(parsed.payment_method)
                    setToPayment(parsed.to_payment_method)
                    setNote(parsed.note || '')
                    setTxDate(parsed.date)
                    setStep(4)
                  } else if (parsed.entry_kind === 'income') {
                    setEntryKind('income')
                    setIncomeSource(parsed.income_source || 'Other')
                    setAmount(String(parsed.amount))
                    setPayment(parsed.payment_method)
                    setNote(parsed.note || '')
                    setTxDate(parsed.date)
                    setStep(4)
                  } else {
                    setSelectedCategory(parsed.category)
                    setAmount(String(parsed.amount))
                    setType(parsed.type)
                    setPayment(parsed.payment_method)
                    setMerchantName(parsed.merchant_name || '')
                    setNote(parsed.note || '')
                    setTxDate(parsed.date)
                    setStep(4)
                  }
                  toast.success('Parsed! Review & confirm ⚡')
                }}
                className="flex gap-2 mb-3"
              >
                <div className="relative flex-1">
                  <Sparkles size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: '#F97316' }} />
                  <input
                    className="neu-input pl-8 py-2.5 text-xs"
                    placeholder='Quick-type: "280 swiggy upi" or "got 5000 bonus"'
                    value={quickText}
                    onChange={e => setQuickText(e.target.value)}
                  />
                </div>
                <button
                  type="submit"
                  className="neu-btn px-3 py-2 text-xs font-bold"
                  style={{ color: '#F97316' }}
                >
                  Parse
                </button>
              </form>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleReceiptFile}
              />
              <button
                type="button"
                disabled={scanning}
                onClick={() => fileInputRef.current?.click()}
                className="w-full mb-4 py-2.5 px-4 rounded-2xl neu-btn flex items-center justify-center gap-2 text-xs font-bold"
                style={{ color: '#F97316' }}
              >
                <Camera size={15} />
                {scanning ? 'Scanning receipt with Gemini AI...' : 'Scan Receipt / UPI Screenshot (AI OCR)'}
              </button>

              <div className="grid grid-cols-4 gap-3">
                {dbCategories.map(cat => (
                  <button
                    key={cat.id || cat.name}
                    onClick={() => handleCategorySelect(cat)}
                    className="flex flex-col items-center gap-2 p-3 rounded-2xl neu-btn min-h-[80px] justify-center"
                  >
                    <span className="text-2xl">{cat.icon}</span>
                    <span className="text-[10px] font-semibold text-center leading-tight truncate w-full" style={{ color: 'var(--text)' }}>
                      {cat.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* STEP 1 (Income): Income Source Grid */}
          {step === 1 && entryKind === 'income' && (
            <div className="grid grid-cols-3 gap-3 animate-fade-in">
              {INCOME_SOURCES.map(src => (
                <button
                  key={src.name}
                  onClick={() => handleIncomeSelect(src)}
                  className="flex flex-col items-center gap-2 p-4 rounded-2xl neu-btn min-h-[90px] justify-center"
                >
                  <span className="text-3xl">{src.icon}</span>
                  <span className="text-xs font-semibold" style={{ color: 'var(--text)' }}>
                    {src.name}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* STEP 2: Amount Numpad */}
          {step === 2 && (
            <div className="animate-fade-in">
              <div className="text-center mb-2">
                <span className="text-4xl font-bold" style={{ color: 'var(--sub)' }}>₹</span>
                <span className="text-5xl font-bold ml-2" style={{ color: 'var(--text)' }}>
                  {amount || '0'}
                </span>
              </div>
              <div className="text-center text-sm mb-6" style={{ color: 'var(--sub)' }}>
                {entryKind === 'income'
                  ? `💰 ${incomeSource} Credit`
                  : entryKind === 'transfer'
                    ? '🔁 Wallet-to-Wallet Transfer'
                    : `${selectedCategory?.icon} ${selectedCategory?.name}`}
              </div>

              <div className="grid grid-cols-3 gap-3 mb-5">
                {['1','2','3','4','5','6','7','8','9','.','0','back'].map(k => (
                  <button
                    key={k}
                    onClick={() => handleNumpad(k)}
                    className="neu-btn h-14 text-xl font-semibold flex items-center justify-center rounded-2xl"
                    style={{ color: k === 'back' ? '#F97316' : 'var(--text)' }}
                  >
                    {k === 'back' ? '⌫' : k}
                  </button>
                ))}
              </div>
              <button className="btn-primary w-full py-4 text-base" onClick={handleNextFromAmount}>
                Continue →
              </button>
            </div>
          )}

          {/* STEP 3 (Expense only): Necessary / Unnecessary */}
          {step === 3 && entryKind === 'expense' && (
            <div className="animate-fade-in">
              <div className="text-center mb-2 text-sm" style={{ color: 'var(--sub)' }}>
                ₹{Number(amount).toLocaleString('en-IN')} • {selectedCategory?.icon} {selectedCategory?.name}
              </div>

              <div className="grid grid-cols-2 gap-4 mb-6">
                <button
                  onClick={() => setType('necessary')}
                  className="p-5 rounded-2xl flex flex-col items-center gap-2 transition-all duration-200"
                  style={{
                    background: type === 'necessary' ? '#DCFCE7' : 'var(--card)',
                    boxShadow:  type === 'necessary' ? '0 0 0 2px #22C55E' : '4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light)',
                    color: '#22C55E',
                  }}
                >
                  <span className="text-3xl">✅</span>
                  <span className="font-bold text-sm">Necessary</span>
                  <span className="text-[10px] text-center opacity-70">Rent, health, transport</span>
                </button>
                <button
                  onClick={() => setType('unnecessary')}
                  className="p-5 rounded-2xl flex flex-col items-center gap-2 transition-all duration-200"
                  style={{
                    background: type === 'unnecessary' ? '#FEE2E2' : 'var(--card)',
                    boxShadow:  type === 'unnecessary' ? '0 0 0 2px #EF4444' : '4px 4px 8px var(--shadow-dark), -4px -4px 8px var(--shadow-light)',
                    color: '#EF4444',
                  }}
                >
                  <span className="text-3xl">⚠️</span>
                  <span className="font-bold text-sm">Unnecessary</span>
                  <span className="text-[10px] text-center opacity-70">Entertainment, splurge</span>
                </button>
              </div>
              <button className="btn-primary w-full py-4" onClick={() => setStep(4)}>
                Continue →
              </button>
            </div>
          )}

          {/* STEP 4: Details + Wallets + Save */}
          {step === 4 && (
            <div className="animate-fade-in">
              <div className="text-center mb-4 text-sm" style={{ color: 'var(--sub)' }}>
                ₹{Number(amount).toLocaleString('en-IN')} •{' '}
                {entryKind === 'income'
                  ? `💰 ${incomeSource} Credit`
                  : entryKind === 'transfer'
                    ? '🔁 Wallet Transfer'
                    : (
                      <>
                        {selectedCategory?.icon} {selectedCategory?.name} •{' '}
                        <span style={{ color: type === 'unnecessary' ? '#EF4444' : '#22C55E', fontWeight: 600 }}>
                          {type === 'unnecessary' ? 'Unnecessary' : 'Necessary'}
                        </span>
                      </>
                    )}
              </div>

              <div className="grid grid-cols-2 gap-3 mb-3">
                <div>
                  <label className="text-[10px] font-bold mb-1 block" style={{ color: 'var(--sub)' }}>Date</label>
                  <input
                    type="date"
                    className="neu-input text-xs py-2.5"
                    value={txDate}
                    onChange={e => setTxDate(e.target.value)}
                  />
                </div>
                {entryKind === 'expense' ? (
                  <div>
                    <label className="text-[10px] font-bold mb-1 block" style={{ color: 'var(--sub)' }}>Merchant</label>
                    <input
                      className="neu-input text-xs py-2.5"
                      placeholder="Swiggy, Amazon..."
                      value={merchantName}
                      onChange={e => setMerchantName(e.target.value)}
                      maxLength={80}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="text-[10px] font-bold mb-1 block" style={{ color: 'var(--sub)' }}>Note</label>
                    <input
                      className="neu-input text-xs py-2.5"
                      placeholder="Optional note..."
                      value={note}
                      onChange={e => setNote(e.target.value)}
                      maxLength={120}
                    />
                  </div>
                )}
              </div>

              {entryKind === 'expense' && (
                <>
                  <input
                    className="neu-input mb-3 text-sm"
                    placeholder="Add a note (optional)..."
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    maxLength={150}
                  />

                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <button
                      type="button"
                      onClick={() => setIsRecurring(r => !r)}
                      className="px-3 py-2.5 rounded-xl flex items-center justify-between text-[11px] font-semibold"
                      style={{
                        background: isRecurring ? '#FFF0E6' : 'var(--card)',
                        color: isRecurring ? '#F97316' : 'var(--sub)',
                        boxShadow: 'inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light)',
                      }}
                    >
                      <span className="flex items-center gap-1.5"><Repeat size={13} /> Recurring</span>
                      <span>{isRecurring ? 'ON' : 'OFF'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !isShared
                        setIsShared(next)
                        if (next && !reimbursableAmt && Number(amount) > 0) {
                          setReimbursableAmt(String(Math.round((Number(amount) / 2) * 100) / 100))
                        }
                      }}
                      className="px-3 py-2.5 rounded-xl flex items-center justify-between text-[11px] font-semibold"
                      style={{
                        background: isShared ? '#EFF6FF' : 'var(--card)',
                        color: isShared ? '#2563EB' : 'var(--sub)',
                        boxShadow: 'inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light)',
                      }}
                    >
                      <span className="flex items-center gap-1.5"><Users size={13} /> Split Bill</span>
                      <span>{isShared ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>

                  {isShared && (
                    <div className="neu-card-sm p-3 mb-4 flex flex-col gap-2">
                      <input
                        className="neu-input text-xs py-2"
                        placeholder="Split with (e.g. Rahul, Priya)..."
                        value={splitWith}
                        onChange={e => setSplitWith(e.target.value)}
                        maxLength={80}
                      />
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          className="neu-input text-xs py-2 flex-1"
                          placeholder="Owed to you (₹)"
                          value={reimbursableAmt}
                          onChange={e => setReimbursableAmt(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => setReimbursableAmt(String(Math.round((Number(amount) / 2) * 100) / 100))}
                          className="neu-btn px-3 py-2 text-[11px] font-bold"
                          style={{ color: '#2563EB' }}
                        >
                          50/50
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="section-title text-sm mb-2">
                {entryKind === 'income'
                  ? 'Credit To Wallet'
                  : entryKind === 'transfer'
                    ? 'From Wallet'
                    : 'Payment Method'}
              </div>
              <div className="flex gap-3 mb-4">
                {PAYMENT_METHODS.map(m => (
                  <WalletChip
                    key={m}
                    method={m}
                    selected={payment === m}
                    onSelect={setPayment}
                    showInsufficient={entryKind !== 'income'}
                  />
                ))}
              </div>

              {entryKind === 'transfer' && (
                <>
                  <div className="section-title text-sm mb-2 flex items-center gap-1.5">
                    <ArrowRightLeft size={14} style={{ color: '#3B82F6' }} /> To Wallet
                  </div>
                  <div className="flex gap-3 mb-5">
                    {PAYMENT_METHODS.map(m => (
                      <WalletChip
                        key={m}
                        method={m}
                        selected={toPayment === m}
                        onSelect={setToPayment}
                        showInsufficient={false}
                      />
                    ))}
                  </div>
                </>
              )}

              {currentBlockReason && (
                <div className="flex items-start gap-2 p-3 rounded-xl mb-4"
                  style={{ background: '#EF444415', border: '1px solid #EF444440' }}>
                  <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" style={{ color: '#EF4444' }} />
                  <span className="text-xs leading-relaxed" style={{ color: '#EF4444' }}>{currentBlockReason}</span>
                </div>
              )}

              <button
                className="btn-primary w-full py-4 text-base"
                onClick={handleConfirm}
                disabled={loading || !!currentBlockReason}
                style={{
                  background: entryKind === 'income' ? '#22C55E' : entryKind === 'transfer' ? '#3B82F6' : undefined,
                  opacity: currentBlockReason ? 0.5 : 1,
                  cursor:  currentBlockReason ? 'not-allowed' : 'pointer',
                }}
              >
                {loading
                  ? '⏳ Saving...'
                  : currentBlockReason
                    ? '🔒 Blocked — Check Balance'
                    : entryKind === 'income'
                      ? '💰 Credit Income'
                      : entryKind === 'transfer'
                        ? '🔁 Confirm Transfer'
                        : '✅ Confirm & Save'}
              </button>
            </div>
          )}
        </div>

        {blockError && (
          <BlockedOverlay error={blockError} onClose={() => setBlockError(null)} />
        )}
      </div>
    </div>
  )
}
