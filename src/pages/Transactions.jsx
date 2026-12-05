import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Search, Trash2, Edit3, X, Check, Calendar, Clock, CalendarDays, CalendarRange, Settings2, ChevronDown, Repeat } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { parseLocalDate, formatLocalDate } from '../lib/dateUtils'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'

const FILTERS = ['All', 'Necessary', 'Unnecessary', 'Food', 'Transport', 'Shopping', 'Rent', 'Health', 'Entertainment', 'Subscriptions', 'Other']

const DATE_FILTERS = [
  { id: 'All Time', label: 'All Time', icon: Calendar },
  { id: 'Today', label: 'Today', icon: Clock },
  { id: 'Last 7 Days', label: 'Last 7 Days', icon: CalendarDays },
  { id: 'Last 30 Days', label: 'Last 30 Days', icon: CalendarRange },
  { id: 'Custom', label: 'Custom Days', icon: Settings2 },
]

function EditTransactionModal({ tx, categories, onClose, onSave }) {
  const [amount, setAmount] = useState(String(tx.amount))
  const [categoryId, setCategoryId] = useState(tx.category_id || '')
  const [type, setType] = useState(tx.type || 'necessary')
  const [paymentMethod, setPaymentMethod] = useState(tx.payment_method || 'upi')
  const [date, setDate] = useState(tx.date || '')
  const [note, setNote] = useState(tx.note || '')
  const [isRecurring, setIsRecurring] = useState(Boolean(tx.is_recurring))
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) return toast.error('Amount must be greater than zero')
    if (!categoryId) return toast.error('Please choose a category')
    if (!date) return toast.error('Please choose a date')

    setSaving(true)
    try {
      await onSave(tx.id, {
        amount: num,
        category_id: categoryId,
        type,
        payment_method: paymentMethod,
        date,
        note,
        is_recurring: isRecurring,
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
    <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={onClose}>
      <div
        className="w-full max-w-[430px] rounded-t-3xl slide-up p-5"
        style={{ background: 'var(--bg)', maxHeight: '90vh', overflowY: 'auto' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-center pb-2">
          <div className="w-10 h-1 rounded-full" style={{ background: 'var(--sub)', opacity: 0.35 }} />
        </div>
        <div className="flex items-center justify-between mb-4">
          <span className="text-base font-bold" style={{ color: 'var(--text)' }}>Edit Transaction</span>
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

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Type</label>
              <select className="neu-input text-sm font-semibold" value={type} onChange={e => setType(e.target.value)}>
                <option value="necessary">Necessary</option>
                <option value="unnecessary">Unnecessary</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Payment</label>
              <select className="neu-input text-sm font-semibold" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold mb-1 block" style={{ color: 'var(--sub)' }}>Date</label>
            <input type="date" className="neu-input text-sm" value={date} onChange={e => setDate(e.target.value)} />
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

          <button
            type="button"
            onClick={() => setIsRecurring(r => !r)}
            className="w-full px-4 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold"
            style={{
              background: isRecurring ? '#FFF0E6' : 'var(--card)',
              color: isRecurring ? '#F97316' : 'var(--sub)',
              boxShadow: 'inset 2px 2px 5px var(--shadow-dark), inset -2px -2px 5px var(--shadow-light)',
            }}
          >
            <span className="flex items-center gap-2"><Repeat size={14} /> Recurring expense</span>
            <span>{isRecurring ? 'ON ✓' : 'OFF'}</span>
          </button>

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
  const fetchAll = useFinanceStore(state => state.fetchAll)
  const transactions = useFinanceStore(state => state.transactions)
  const categories = useFinanceStore(state => state.categories)
  const deleteTransaction = useFinanceStore(state => state.deleteTransaction)
  const updateTransaction = useFinanceStore(state => state.updateTransaction)

  const [showAdd, setShowAdd] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [dateFilter, setDateFilter] = useState('All Time')
  const [showDateDropdown, setShowDateDropdown] = useState(false)
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [editingTx, setEditingTx] = useState(null)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [longPressed, setLongPressed] = useState(null)

  const pressTimerRef = useRef(null)

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
  }

  useEffect(() => {
    return () => clearPressTimer()
  }, [])

  useEffect(() => {
    if (user?.id) fetchAll(user.id)
  }, [user?.id, fetchAll])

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
        const matchSearch =
          !q ||
          (t.categories?.name || '').toLowerCase().includes(q) ||
          (t.note || '').toLowerCase().includes(q) ||
          (t.merchant_name || '').toLowerCase().includes(q) ||
          (t.payment_method || '').toLowerCase().includes(q)

        const matchFilter =
          filter === 'All'
            ? true
            : filter === 'Necessary'
              ? t.type === 'necessary'
              : filter === 'Unnecessary'
                ? t.type === 'unnecessary'
                : (t.categories?.name || 'Other') === filter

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
          if (startCustom && endCustom) {
            matchDate = txDate >= startCustom && txDate <= endCustom
          } else if (startCustom) {
            matchDate = txDate >= startCustom
          } else if (endCustom) {
            matchDate = txDate <= endCustom
          }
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
    pressTimerRef.current = setTimeout(() => {
      setLongPressed(prev => (prev === id ? null : id))
      pressTimerRef.current = null
    }, 400)
  }

  const handleDelete = async (id) => {
    if (deleting) return
    setDeleting(true)
    try {
      await deleteTransaction(id)
      toast.success('Transaction deleted')
      setLongPressed(null)
      setDeleteConfirm(null)
    } catch (err) {
      toast.error(err.message || 'Delete failed')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="page">
      <div className="page-content">
        <Header />
        <div className="section-title mb-4">Transactions</div>

        {/* Search */}
        <div className="relative mb-4">
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: 'var(--sub)' }} />
          <input
            className="neu-input pl-10"
            placeholder="Search category, note, or method..."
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
                <input
                  type="date"
                  className="neu-input w-full text-xs"
                  value={customStart}
                  onChange={e => setCustomStart(e.target.value)}
                />
              </div>
              <div className="flex-1">
                <label className="text-[10px] font-bold mb-1 block" style={{ color: 'var(--sub)' }}>End Date</label>
                <input
                  type="date"
                  className="neu-input w-full text-xs"
                  value={customEnd}
                  onChange={e => setCustomEnd(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        {/* Filter chips (uses complete FILTERS list including Other) */}
        <div className="flex gap-2 overflow-x-auto pb-2 mb-4 -mx-1 px-1" style={{ scrollbarWidth: 'none' }}>
          {FILTERS.map(f => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`chip flex-shrink-0 ${filter === f ? 'chip-active' : 'chip-inactive'}`}
            >
              {f}
            </button>
          ))}
        </div>

        {/* Count */}
        <div className="flex items-center justify-between text-xs mb-3" style={{ color: 'var(--sub)' }}>
          <span>
            {filtered.length} transaction{filtered.length !== 1 ? 's' : ''}
            {filter !== 'All' || search || dateFilter !== 'All Time' ? ' (filtered)' : ''}
          </span>
          <span className="opacity-70">Hold card to edit/delete</span>
        </div>

        {/* Transaction list */}
        {filtered.length === 0 ? (
          <div className="neu-card p-8 text-center">
            <div className="text-4xl mb-3">🔍</div>
            <div className="font-semibold" style={{ color: 'var(--text)' }}>No transactions found</div>
            <div className="text-sm mt-1" style={{ color: 'var(--sub)' }}>Try a different search or filter</div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 mb-4">
            {filtered.map(tx => (
              <div key={tx.id}>
                {/* Main card */}
                <div
                  className="neu-card-sm p-3 cursor-pointer select-none transition-all duration-200"
                  style={{ borderLeft: longPressed === tx.id ? '3px solid #F97316' : '3px solid transparent' }}
                  onClick={() => longPressed === tx.id ? setLongPressed(null) : setLongPressed(tx.id)}
                  onMouseDown={() => startLongPress(tx.id)}
                  onMouseUp={clearPressTimer}
                  onMouseLeave={clearPressTimer}
                  onTouchStart={() => startLongPress(tx.id)}
                  onTouchEnd={clearPressTimer}
                  onTouchMove={clearPressTimer}
                  onTouchCancel={clearPressTimer}
                >
                  <div className="flex items-center gap-3">
                    <div className="icon-box text-lg flex-shrink-0">{tx.categories?.icon || '📦'}</div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--text)' }}>
                        <span>{tx.categories?.name || 'Other'}</span>
                        {tx.is_recurring && <Repeat size={12} style={{ color: '#F97316' }} />}
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--sub)' }}>
                        {tx.payment_method?.toUpperCase()} •{' '}
                        {formatLocalDate(tx.date, { day: 'numeric', month: 'short', year: '2-digit' })}
                      </div>
                      {tx.note && (
                        <div className="text-xs mt-1 italic truncate" style={{ color: 'var(--sub)', opacity: 0.85 }}>
                          {tx.note}
                        </div>
                      )}
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="text-sm font-bold" style={{ color: tx.type === 'unnecessary' ? '#EF4444' : '#22C55E' }}>
                        -₹{Number(tx.amount).toLocaleString('en-IN')}
                      </div>
                      <span className={tx.type === 'unnecessary' ? 'badge-unnecessary' : 'badge-necessary'}>
                        {tx.type === 'unnecessary' ? 'Unnecessary' : 'Necessary'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action buttons */}
                {longPressed === tx.id && (
                  <div className="flex gap-2 mt-2 px-1 animate-slide-up">
                    <button
                      onClick={() => {
                        setLongPressed(null)
                        setEditingTx(tx)
                      }}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium"
                      style={{ background: '#DBEAFE', color: '#1D4ED8' }}
                    >
                      <Edit3 size={14} /> Edit
                    </button>
                    <button
                      onClick={() => setDeleteConfirm(tx.id)}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium"
                      style={{ background: '#FEE2E2', color: '#DC2626' }}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Delete confirmation */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-5" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="neu-card p-6 w-full max-w-sm animate-scale-in">
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">🗑️</div>
              <div className="font-bold" style={{ color: 'var(--text)' }}>Delete Transaction?</div>
              <div className="text-sm mt-1" style={{ color: 'var(--sub)' }}>This action cannot be undone.</div>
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
    </div>
  )
}
