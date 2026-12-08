import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Search, Trash2, Edit3, X, Check, Calendar, Clock, CalendarDays, CalendarRange, Settings2, ChevronDown, Repeat, Download, Upload, Users, CheckCircle2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { useThemeStore } from '../store/themeStore'
import { parseLocalDate, formatLocalDate, buildTransactionsCsv, toLocalDateString } from '../lib/dateUtils'
import { parseCsvStatement } from '../lib/smartParser'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'

const BASE_FILTERS = ['All', 'Expense', 'Income', 'Transfer', 'Shared', 'Necessary', 'Unnecessary']

const DATE_FILTERS = [
  { id: 'All Time', label: 'All Time', icon: Calendar },
  { id: 'Today', label: 'Today', icon: Clock },
  { id: 'Last 7 Days', label: 'Last 7 Days', icon: CalendarDays },
  { id: 'Last 30 Days', label: 'Last 30 Days', icon: CalendarRange },
  { id: 'Custom', label: 'Custom Days', icon: Settings2 },
]

const INCOME_SOURCES = ['Salary', 'Refund', 'Cashback', 'Freelance', 'Bonus', 'Reimbursement', 'Other']

function EditTransactionModal({ tx, categories, onClose, onSave }) {
  const kind = tx.entry_kind || 'expense'
  const isExpense = kind === 'expense'
  const isIncome = kind === 'income'
  const isTransfer = kind === 'transfer'
  const [amount, setAmount] = useState(String(tx.amount))
  const [categoryId, setCategoryId] = useState(tx.category_id || '')
  const [incomeSource, setIncomeSource] = useState(tx.income_source || 'Salary')
  const [type, setType] = useState(tx.type || 'necessary')
  const [paymentMethod, setPaymentMethod] = useState(tx.payment_method || 'upi')
  const [toPaymentMethod, setToPaymentMethod] = useState(tx.to_payment_method || (tx.payment_method === 'cash' ? 'upi' : 'cash'))
  const [date, setDate] = useState(tx.date || '')
  const [merchantName, setMerchantName] = useState(tx.merchant_name || '')
  const [note, setNote] = useState(tx.note || '')
  const [isRecurring, setIsRecurring] = useState(Boolean(tx.is_recurring))
  const [isShared, setIsShared] = useState(Boolean(tx.is_shared))
  const [splitWith, setSplitWith] = useState(tx.split_with || '')
  const [reimbursableAmt, setReimbursableAmt] = useState(String(tx.reimbursable_amount || ''))
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) return toast.error('Amount must be greater than zero')
    if (isExpense && !categoryId) return toast.error('Please choose a category')
    if (isTransfer && paymentMethod === toPaymentMethod) return toast.error('Source and destination wallets must be different')
    if (!date) return toast.error('Please choose a date')
    if (isExpense && isShared) {
      const share = Number(reimbursableAmt)
      if (!Number.isFinite(share) || share <= 0 || share > num) {
        return toast.error('Reimbursable share must be between ₹1 and total amount')
      }
    }

    setSaving(true)
    try {
      await onSave(tx.id, {
        amount: num,
        category_id: categoryId || tx.category_id,
        income_source: isIncome ? incomeSource : tx.income_source,
        type,
        payment_method: paymentMethod,
        to_payment_method: isTransfer ? toPaymentMethod : null,
        date,
        merchant_name: merchantName,
        note,
        is_recurring: isExpense ? isRecurring : false,
        is_shared: isExpense ? isShared : false,
        split_with: isExpense && isShared ? splitWith : null,
        reimbursable_amount: isExpense && isShared ? Number(reimbursableAmt) : 0,
      })
      toast.success('Transaction updated ✓')
      onClose()
    } catch (err) {
      toast.error(err.message || 'Update failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel slide-up p-5"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-center pb-2 sm:hidden">
          <div className="w-10 h-1 rounded-full" style={{ background: 'var(--sub)', opacity: 0.35 }} />
        </div>
        <div className="flex items-center justify-between mb-4">
          <span className="text-base font-bold" style={{ color: 'var(--text)' }}>Edit Entry</span>
          <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl neu-btn" style={{ color: 'var(--sub)' }}>
            <X size={17} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div>
            <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Amount (₹)</label>
            <input
              type="number"
              min="0.01"
              step="any"
              className="neu-input font-bold"
              value={amount}
              onChange={e => setAmount(e.target.value)}
            />
          </div>

          {isExpense && (
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Category</label>
              <select
                className="neu-input text-sm font-semibold"
                value={categoryId}
                onChange={e => setCategoryId(e.target.value)}
              >
                {categories.filter(c => c.id).map(c => (
                  <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                ))}
              </select>
            </div>
          )}

          {isIncome && (
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Income Source</label>
              <select
                className="neu-input text-sm font-semibold"
                value={incomeSource}
                onChange={e => setIncomeSource(e.target.value)}
              >
                {INCOME_SOURCES.map(src => (
                  <option key={src} value={src}>{src}</option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            {isExpense && (
              <div>
                <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Type</label>
                <select className="neu-input text-sm font-semibold" value={type} onChange={e => setType(e.target.value)}>
                  <option value="necessary">Necessary</option>
                  <option value="unnecessary">Unnecessary</option>
                </select>
              </div>
            )}
            <div className={isExpense || isTransfer ? '' : 'col-span-2'}>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>
                {isTransfer ? 'From Wallet' : 'Wallet'}
              </label>
              <select className="neu-input text-sm font-semibold" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </div>
            {isTransfer && (
              <div>
                <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>To Wallet</label>
                <select className="neu-input text-sm font-semibold" value={toPaymentMethod} onChange={e => setToPaymentMethod(e.target.value)}>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Date</label>
              <input type="date" className="neu-input text-sm" value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Merchant</label>
              <input
                type="text"
                maxLength={120}
                className="neu-input text-sm"
                placeholder="Optional..."
                value={merchantName}
                onChange={e => setMerchantName(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Note</label>
            <input
              type="text"
              maxLength={200}
              className="neu-input text-sm"
              placeholder="Optional note..."
              value={note}
              onChange={e => setNote(e.target.value)}
            />
          </div>

          {isExpense && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsRecurring(r => !r)}
                  className="px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold"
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
                  onClick={() => setIsShared(s => !s)}
                  className="px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold"
                  style={{
                    background: isShared ? '#EFF6FF' : 'var(--card)',
                    color: isShared ? '#2563EB' : 'var(--sub)',
                    boxShadow: 'inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light)',
                  }}
                >
                  <span className="flex items-center gap-1.5"><Users size={13} /> Split</span>
                  <span>{isShared ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              {isShared && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="neu-input text-xs py-2"
                    placeholder="Split with..."
                    value={splitWith}
                    onChange={e => setSplitWith(e.target.value)}
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    className="neu-input text-xs py-2"
                    placeholder="Owed (₹)"
                    value={reimbursableAmt}
                    onChange={e => setReimbursableAmt(e.target.value)}
                  />
                </div>
              )}
            </>
          )}

          <div className="flex gap-3 mt-2 pb-2">
            <button type="button" onClick={onClose} className="flex-1 py-3.5 rounded-2xl font-semibold text-sm neu-btn" style={{ color: '#F97316' }}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className="flex-1 btn-primary py-3.5 rounded-2xl text-sm font-bold">
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function Transactions() {
  const user = useAuthStore(state => state.user)
  const privacyMode = useThemeStore(state => state.privacyMode)
  const fetchAll = useFinanceStore(state => state.fetchAll)
  const transactions = useFinanceStore(state => state.transactions)
  const categories = useFinanceStore(state => state.categories)
  const deleteTransaction = useFinanceStore(state => state.deleteTransaction)
  const updateTransaction = useFinanceStore(state => state.updateTransaction)
  const settleReimbursement = useFinanceStore(state => state.settleReimbursement)
  const bulkImportTransactions = useFinanceStore(state => state.bulkImportTransactions)

  const [showAdd, setShowAdd] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [dateFilter, setDateFilter] = useState('All Time')
  const [showDateDropdown, setShowDateDropdown] = useState(false)
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [editingTx, setEditingTx] = useState(null)
  const [settleTx, setSettleTx] = useState(null)
  const [settleWallet, setSettleWallet] = useState('upi')
  const [settling, setSettling] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [longPressed, setLongPressed] = useState(null)
  const [importRows, setImportRows] = useState(null)
  const [importApplyWallets, setImportApplyWallets] = useState(false)
  const [importing, setImporting] = useState(false)
  const [visibleCount, setVisibleCount] = useState(40)

  const csvInputRef = useRef(null)
  const pressTimerRef = useRef(null)
  const didLongPressRef = useRef(false)

  useEffect(() => {
    setVisibleCount(40)
  }, [search, filter, dateFilter, customStart, customEnd])

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
  }

  useEffect(() => () => clearPressTimer(), [])
  useEffect(() => { if (user?.id) fetchAll(user.id) }, [user?.id, fetchAll])

  const filterChips = useMemo(() => {
    const catNames = categories.length
      ? categories.map(c => c.name)
      : ['Food', 'Transport', 'Shopping', 'Rent', 'Health', 'Entertainment', 'Subscriptions', 'Other']
    return [...BASE_FILTERS, ...new Set(catNames)]
  }, [categories])

  const filtered = useMemo(() => {
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const sevenDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7)
    const thirtyDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)
    const startCustom = customStart ? parseLocalDate(customStart) : null
    const endCustom = customEnd ? parseLocalDate(customEnd) : null
    const q = search.trim().toLowerCase()

    return transactions
      .filter(t => {
        const kind = t.entry_kind || 'expense'
        const matchSearch =
          !q ||
          (t.categories?.name || '').toLowerCase().includes(q) ||
          (t.note || '').toLowerCase().includes(q) ||
          (t.merchant_name || '').toLowerCase().includes(q) ||
          (t.income_source || '').toLowerCase().includes(q) ||
          (t.split_with || '').toLowerCase().includes(q) ||
          (t.payment_method || '').toLowerCase().includes(q)

        const matchFilter =
          filter === 'All'
            ? true
            : filter === 'Expense'
              ? kind === 'expense'
              : filter === 'Income'
                ? kind === 'income'
                : filter === 'Transfer'
                  ? kind === 'transfer'
                  : filter === 'Shared'
                    ? Boolean(t.is_shared)
                    : filter === 'Necessary'
                      ? kind === 'expense' && t.type === 'necessary'
                      : filter === 'Unnecessary'
                        ? kind === 'expense' && t.type === 'unnecessary'
                        : kind === 'expense' && (t.categories?.name || 'Other') === filter

        let matchDate = true
        const txDate = parseLocalDate(t.date)
        if (!txDate) {
          matchDate = dateFilter === 'All Time'
        } else if (dateFilter === 'Today') {
          matchDate = txDate.getTime() === today.getTime()
        } else if (dateFilter === 'Last 7 Days') {
          matchDate = txDate >= sevenDaysAgo && txDate <= today
        } else if (dateFilter === 'Last 30 Days') {
          matchDate = txDate >= thirtyDaysAgo && txDate <= today
        } else if (dateFilter === 'Custom') {
          if (startCustom && endCustom) matchDate = txDate >= startCustom && txDate <= endCustom
          else if (startCustom) matchDate = txDate >= startCustom
          else if (endCustom) matchDate = txDate <= endCustom
        }

        return matchSearch && matchFilter && matchDate
      })
      .sort((a, b) => {
        const da = parseLocalDate(a.date)?.getTime() || 0
        const db = parseLocalDate(b.date)?.getTime() || 0
        if (db !== da) return db - da
        return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      })
  }, [transactions, search, filter, dateFilter, customStart, customEnd])

  const startLongPress = (id) => {
    clearPressTimer()
    didLongPressRef.current = false
    pressTimerRef.current = setTimeout(() => {
      didLongPressRef.current = true
      setLongPressed(prev => (prev === id ? null : id))
      pressTimerRef.current = null
    }, 400)
  }

  const handleDelete = async (id) => {
    if (deleting) return
    setDeleting(true)
    try {
      await deleteTransaction(id)
      toast.success('Entry deleted & wallet updated')
      setLongPressed(null)
      setDeleteConfirm(null)
    } catch (err) {
      toast.error(err.message || 'Delete failed')
    } finally {
      setDeleting(false)
    }
  }

  const handleExportCSV = () => {
    if (!filtered.length) {
      toast.error('No transactions to export')
      return
    }
    const csv = buildTransactionsCsv(filtered)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `FinanceTracker_${toLocalDateString(new Date())}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success(`Exported ${filtered.length} entries to CSV 📊`)
  }

  const handleCsvFileSelect = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseCsvStatement(text, categories)
      setImportRows(parsed)
    } catch (err) {
      toast.error(err.message || 'Could not parse CSV file')
    }
  }

  const handleConfirmCsvImport = async () => {
    if (!importRows?.length || importing) return
    setImporting(true)
    try {
      const inserted = await bulkImportTransactions(importRows, importApplyWallets)
      toast.success(`Imported ${inserted.length} transactions! 📥`)
      setImportRows(null)
    } catch (err) {
      toast.error(err.message || 'CSV import failed')
    } finally {
      setImporting(false)
    }
  }

  const handleSettleSplit = async () => {
    if (!settleTx || settling) return
    setSettling(true)
    try {
      await settleReimbursement(settleTx.id, settleWallet)
      toast.success(`Settled ₹${Number(settleTx.reimbursable_amount).toLocaleString('en-IN')} into ${settleWallet.toUpperCase()}! 💰`)
      setSettleTx(null)
    } catch (err) {
      toast.error(err.message || 'Could not settle split')
    } finally {
      setSettling(false)
    }
  }

  return (
    <div className="page">
      <div className="page-content">
        <Header />
        <div className="flex items-center justify-between mb-4">
          <div className="section-title mb-0">Transactions</div>
          <div className="flex items-center gap-2">
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={handleCsvFileSelect}
            />
            <button
              onClick={() => csvInputRef.current?.click()}
              className="neu-btn px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1"
              style={{ color: '#3B82F6' }}
            >
              <Upload size={13} /> Import
            </button>
            <button
              onClick={handleExportCSV}
              className="neu-btn px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1"
              style={{ color: '#F97316' }}
            >
              <Download size={13} /> CSV
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: 'var(--sub)' }} />
          <input
            className="neu-input pl-10"
            placeholder="Search category, merchant, split, note..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button className="absolute right-4 top-1/2 -translate-y-1/2" onClick={() => setSearch('')}>
              <X size={16} style={{ color: 'var(--sub)' }} />
            </button>
          )}
        </div>

        {/* Date Filter */}
        <div className="mb-4 relative z-20">
          <button
            onClick={() => setShowDateDropdown(!showDateDropdown)}
            className="neu-input w-full font-bold flex items-center justify-between"
            style={{ color: 'var(--text)' }}
          >
            <div className="flex items-center gap-2">
              {React.createElement(DATE_FILTERS.find(f => f.id === dateFilter)?.icon || Calendar, { size: 18, style: { color: '#F97316' } })}
              {DATE_FILTERS.find(f => f.id === dateFilter)?.label}
            </div>
            <ChevronDown size={18} style={{ color: 'var(--sub)', transform: showDateDropdown ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />
          </button>

          {showDateDropdown && (
            <div className="absolute top-full left-0 right-0 mt-2 neu-card p-2 flex flex-col gap-1 animate-slide-up shadow-xl">
              {DATE_FILTERS.map(f => (
                <button
                  key={f.id}
                  onClick={() => { setDateFilter(f.id); setShowDateDropdown(false) }}
                  className="flex items-center gap-3 p-3 rounded-lg text-sm font-semibold transition-colors text-left"
                  style={{
                    background: dateFilter === f.id ? '#FFF0E6' : 'transparent',
                    color: dateFilter === f.id ? '#F97316' : 'var(--text)'
                  }}
                >
                  <f.icon size={18} style={{ color: dateFilter === f.id ? '#F97316' : 'var(--sub)' }} />
                  {f.label}
                  {dateFilter === f.id && <Check size={16} className="ml-auto" />}
                </button>
              ))}
            </div>
          )}

          {dateFilter === 'Custom' && (
            <div className="flex gap-3 mt-3 animate-slide-up">
              <div className="flex-1">
                <label className="text-[10px] font-bold mb-1 block" style={{ color: 'var(--sub)' }}>Start Date</label>
                <input type="date" className="neu-input w-full text-xs" value={customStart} onChange={e => setCustomStart(e.target.value)} />
              </div>
              <div className="flex-1">
                <label className="text-[10px] font-bold mb-1 block" style={{ color: 'var(--sub)' }}>End Date</label>
                <input type="date" className="neu-input w-full text-xs" value={customEnd} onChange={e => setCustomEnd(e.target.value)} />
              </div>
            </div>
          )}
        </div>

        {/* Filter chips */}
        <div className="flex gap-2 overflow-x-auto pb-2 mb-4 -mx-1 px-1" style={{ scrollbarWidth: 'none' }}>
          {filterChips.map(f => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`chip flex-shrink-0 ${filter === f ? 'chip-active' : 'chip-inactive'}`}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between text-xs mb-3" style={{ color: 'var(--sub)' }}>
          <span>
            {filtered.length} entr{filtered.length !== 1 ? 'ies' : 'y'}
            {filter !== 'All' || search || dateFilter !== 'All Time' ? ' (filtered)' : ''}
          </span>
          {filter !== 'All' || search || dateFilter !== 'All Time' ? (
            <button
              onClick={() => { setFilter('All'); setSearch(''); setDateFilter('All Time'); setCustomStart(''); setCustomEnd('') }}
              className="font-bold underline"
              style={{ color: '#F97316' }}
            >
              Reset filters
            </button>
          ) : (
            <span className="opacity-70">Tap card for actions</span>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="neu-card p-8 text-center">
            <div className="text-4xl mb-3">🔍</div>
            <div className="font-semibold" style={{ color: 'var(--text)' }}>No transactions found</div>
            <div className="text-sm mt-1" style={{ color: 'var(--sub)' }}>Try a different search or filter</div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 mb-4">
            {filtered.slice(0, visibleCount).map(tx => {
              const kind = tx.entry_kind || 'expense'
              return (
                <div key={tx.id}>
                  <div
                    className="neu-card-sm p-3 cursor-pointer select-none transition-all duration-200"
                    style={{ borderLeft: longPressed === tx.id ? '3px solid #F97316' : '3px solid transparent' }}
                    onClick={() => {
                      if (didLongPressRef.current) {
                        didLongPressRef.current = false
                        return
                      }
                      setLongPressed(prev => (prev === tx.id ? null : tx.id))
                    }}
                    onMouseDown={() => startLongPress(tx.id)}
                    onMouseUp={clearPressTimer}
                    onMouseLeave={clearPressTimer}
                    onTouchStart={() => startLongPress(tx.id)}
                    onTouchEnd={clearPressTimer}
                    onTouchMove={clearPressTimer}
                    onTouchCancel={clearPressTimer}
                  >
                    <div className="flex items-center gap-3">
                      <div className="icon-box text-lg flex-shrink-0">
                        {kind === 'transfer' ? '🔁' : kind === 'income' ? '💰' : (tx.categories?.icon || '📦')}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--text)' }}>
                          <span>
                            {kind === 'transfer'
                              ? `${tx.payment_method?.toUpperCase()} → ${tx.to_payment_method?.toUpperCase()}`
                              : kind === 'income'
                                ? (tx.income_source || 'Income Credit')
                                : (tx.categories?.name || 'Other')}
                          </span>
                          {tx.is_recurring && <Repeat size={12} style={{ color: '#F97316' }} />}
                        </div>
                        <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--sub)' }}>
                          {tx.payment_method?.toUpperCase()}
                          {tx.merchant_name ? ` • ${tx.merchant_name}` : ''} •{' '}
                          {formatLocalDate(tx.date, { day: 'numeric', month: 'short', year: '2-digit' })}
                        </div>
                        {tx.note && (
                          <div className="text-xs mt-1 italic truncate" style={{ color: 'var(--sub)', opacity: 0.85 }}>
                            {tx.note}
                          </div>
                        )}
                        {tx.is_shared && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full"
                            style={{
                              background: tx.reimbursed ? '#DCFCE7' : '#DBEAFE',
                              color: tx.reimbursed ? '#16A34A' : '#1D4ED8',
                            }}
                          >
                            <Users size={10} />
                            {tx.reimbursed
                              ? `Settled${tx.split_with ? ` (${tx.split_with})` : ''}`
                              : `Owed ₹${Number(tx.reimbursable_amount).toLocaleString('en-IN')}${tx.split_with ? ` by ${tx.split_with}` : ''}`}
                          </div>
                        )}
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
                          {privacyMode ? '₹••••' : `${kind === 'income' ? '+' : kind === 'transfer' ? '' : '-'}₹${Number(tx.amount).toLocaleString('en-IN')}`}
                        </div>
                        {kind === 'expense' ? (
                          <span className={tx.type === 'unnecessary' ? 'badge-unnecessary' : 'badge-necessary'}>
                            {tx.type === 'unnecessary' ? 'Unnecessary' : 'Necessary'}
                          </span>
                        ) : (
                          <span
                            className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                            style={{
                              background: kind === 'income' ? '#DCFCE7' : '#DBEAFE',
                              color: kind === 'income' ? '#16A34A' : '#1D4ED8',
                            }}
                          >
                            {kind === 'income' ? 'Income' : 'Transfer'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Action buttons */}
                  {longPressed === tx.id && (
                    <div className="flex gap-2 mt-2 px-1 animate-slide-up">
                      {tx.is_shared && !tx.reimbursed && Number(tx.reimbursable_amount) > 0 && (
                        <button
                          onClick={() => {
                            setLongPressed(null)
                            setSettleWallet(tx.payment_method || 'upi')
                            setSettleTx(tx)
                          }}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold"
                          style={{ background: '#DCFCE7', color: '#15803D' }}
                        >
                          <CheckCircle2 size={14} /> Settle Split
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setLongPressed(null)
                          setEditingTx(tx)
                        }}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold"
                        style={{ background: '#DBEAFE', color: '#1D4ED8' }}
                      >
                        <Edit3 size={14} /> Edit
                      </button>
                      <button
                        onClick={() => setDeleteConfirm(tx.id)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold"
                        style={{ background: '#FEE2E2', color: '#DC2626' }}
                      >
                        <Trash2 size={14} /> Delete
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {filtered.length > visibleCount && (
              <button
                type="button"
                onClick={() => setVisibleCount(c => c + 40)}
                className="neu-btn w-full py-3 rounded-2xl text-xs font-bold"
                style={{ color: '#F97316' }}
              >
                Show {Math.min(40, filtered.length - visibleCount)} more ({filtered.length - visibleCount} remaining)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Settle Split Modal */}
      {settleTx && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-5" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="neu-card p-6 w-full max-w-sm animate-scale-in">
            <div className="font-bold text-base mb-1" style={{ color: 'var(--text)' }}>Settle Shared Expense</div>
            <div className="text-xs mb-4" style={{ color: 'var(--sub)' }}>
              Credit ₹{Number(settleTx.reimbursable_amount).toLocaleString('en-IN')} reimbursement into:
            </div>
            <div className="grid grid-cols-3 gap-2 mb-5">
              {['upi', 'cash', 'card'].map(w => (
                <button
                  key={w}
                  onClick={() => setSettleWallet(w)}
                  className="py-2.5 rounded-xl text-xs font-bold uppercase"
                  style={{
                    background: settleWallet === w ? '#22C55E' : 'var(--card)',
                    color: settleWallet === w ? '#fff' : 'var(--text)',
                    boxShadow: '3px 3px 6px var(--shadow-dark), -3px -3px 6px var(--shadow-light)',
                  }}
                >
                  {w}
                </button>
              ))}
            </div>
            <div className="flex gap-3">
              <button disabled={settling} className="neu-btn flex-1 py-3 text-sm font-medium" onClick={() => setSettleTx(null)}>
                Cancel
              </button>
              <button
                disabled={settling}
                className="flex-1 py-3 text-sm font-semibold rounded-xl text-white"
                style={{ background: '#22C55E', opacity: settling ? 0.6 : 1 }}
                onClick={handleSettleSplit}
              >
                {settling ? 'Settling...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-5" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="neu-card p-6 w-full max-w-sm animate-scale-in">
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">🗑️</div>
              <div className="font-bold" style={{ color: 'var(--text)' }}>Delete Entry?</div>
              <div className="text-sm mt-1" style={{ color: 'var(--sub)' }}>Wallet balance will be adjusted automatically.</div>
            </div>
            <div className="flex gap-3">
              <button disabled={deleting} className="neu-btn flex-1 py-3 text-sm font-medium" onClick={() => setDeleteConfirm(null)}>
                Cancel
              </button>
              <button
                disabled={deleting}
                className="flex-1 py-3 text-sm font-semibold rounded-xl text-white"
                style={{ background: '#EF4444', opacity: deleting ? 0.6 : 1 }}
                onClick={() => handleDelete(deleteConfirm)}
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <BottomNav onAddClick={() => setShowAdd(true)} />
      {showAdd && <QuickAddModal onClose={() => setShowAdd(false)} />}

      {editingTx && (
        <EditTransactionModal
          tx={editingTx}
          categories={categories}
          onClose={() => setEditingTx(null)}
          onSave={updateTransaction}
        />
      )}

      {/* CSV Bulk Import Preview Modal */}
      {importRows && (
        <div className="modal-backdrop" onClick={() => !importing && setImportRows(null)}>
          <div className="modal-panel slide-up p-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="text-base font-bold" style={{ color: 'var(--text)' }}>Import {importRows.length} CSV Entries</div>
                <div className="text-[11px]" style={{ color: 'var(--sub)' }}>Auto-categorized from statement description</div>
              </div>
              <button onClick={() => setImportRows(null)} className="neu-btn w-8 h-8 flex items-center justify-center"><X size={15} /></button>
            </div>

            <div className="max-h-56 overflow-y-auto mb-4 flex flex-col gap-2">
              {importRows.slice(0, 30).map((r, i) => (
                <div key={i} className="neu-card-sm p-2.5 flex items-center justify-between text-xs">
                  <div className="min-w-0 pr-2">
                    <div className="font-semibold truncate" style={{ color: 'var(--text)' }}>{r.note || r.category_name}</div>
                    <div className="text-[10px]" style={{ color: 'var(--sub)' }}>{r.date} • {r.category_name} • {r.payment_method.toUpperCase()}</div>
                  </div>
                  <div className="font-bold flex-shrink-0" style={{ color: r.entry_kind === 'income' ? '#22C55E' : '#F97316' }}>
                    {r.entry_kind === 'income' ? '+' : '-'}₹{r.amount.toLocaleString('en-IN')}
                  </div>
                </div>
              ))}
              {importRows.length > 30 && (
                <div className="text-center text-[11px]" style={{ color: 'var(--sub)' }}>+ {importRows.length - 30} more rows</div>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs mb-4 cursor-pointer" style={{ color: 'var(--sub)' }}>
              <input
                type="checkbox"
                checked={importApplyWallets}
                onChange={e => setImportApplyWallets(e.target.checked)}
              />
              Also adjust my live wallet balances for these historical entries
            </label>

            <div className="flex gap-3">
              <button disabled={importing} onClick={() => setImportRows(null)} className="neu-btn flex-1 py-3 text-sm">Cancel</button>
              <button disabled={importing} onClick={handleConfirmCsvImport} className="btn-primary flex-1 py-3 text-sm">
                {importing ? 'Importing...' : `Import ${importRows.length}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
