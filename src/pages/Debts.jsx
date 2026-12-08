import React, { useState, useEffect, useMemo } from 'react'
import { ArrowLeft, PlusCircle, Trash2, CheckCircle2, HandCoins, ArrowDownLeft, ArrowUpRight, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { useThemeStore } from '../store/themeStore'
import { formatLocalDate } from '../lib/dateUtils'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'

export default function Debts() {
  const navigate = useNavigate()
  const user = useAuthStore(state => state.user)
  const privacyMode = useThemeStore(state => state.privacyMode)
  const fetchAll = useFinanceStore(state => state.fetchAll)
  const debts = useFinanceStore(state => state.debts)
  const recordDebt = useFinanceStore(state => state.recordDebt)
  const repayDebt = useFinanceStore(state => state.repayDebt)
  const deleteDebt = useFinanceStore(state => state.deleteDebt)

  const [showAddTx, setShowAddTx] = useState(false)
  const [tab, setTab] = useState('active') // 'active' | 'settled' | 'all'
  const [showNewDebt, setShowNewDebt] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    person_name: '',
    direction: 'lent',
    amount: '',
    payment_method: 'upi',
    due_date: '',
    note: '',
    adjust_wallet: false,
  })

  const [repayModal, setRepayModal] = useState(null)
  const [repayAmt, setRepayAmt] = useState('')
  const [repayWallet, setRepayWallet] = useState('upi')
  const [repayAdjust, setRepayAdjust] = useState(true)
  const [repaying, setRepaying] = useState(false)

  useEffect(() => {
    if (user?.id) fetchAll(user.id)
  }, [user?.id, fetchAll])

  const mask = (n) => (privacyMode ? '₹••••' : `₹${Math.abs(Number(n) || 0).toLocaleString('en-IN')}`)

  const summary = useMemo(() => {
    let lentPending = 0
    let borrowedPending = 0
    for (const d of debts) {
      if (d.settled) continue
      const rem = Math.max(0, Number(d.total_amount) - Number(d.paid_amount))
      if (d.direction === 'lent') lentPending += rem
      else borrowedPending += rem
    }
    return { lentPending, borrowedPending, net: lentPending - borrowedPending }
  }, [debts])

  const filtered = useMemo(() => {
    if (tab === 'active') return debts.filter(d => !d.settled)
    if (tab === 'settled') return debts.filter(d => d.settled)
    return debts
  }, [debts, tab])

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!form.person_name.trim()) return toast.error('Person name is required')
    const amt = Number(form.amount)
    if (!Number.isFinite(amt) || amt <= 0) return toast.error('Enter a valid amount')
    setSaving(true)
    try {
      await recordDebt({ ...form, amount: amt })
      toast.success(form.direction === 'lent' ? 'Recorded money lent 🤝' : 'Recorded money borrowed 📝')
      setForm({ person_name: '', direction: 'lent', amount: '', payment_method: 'upi', due_date: '', note: '', adjust_wallet: false })
      setShowNewDebt(false)
    } catch (err) {
      toast.error(err.message || 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  const handleRepay = async (e) => {
    e.preventDefault()
    if (!repayModal || repaying) return
    const amt = Number(repayAmt)
    if (!Number.isFinite(amt) || amt <= 0) return toast.error('Enter a valid repayment amount')
    setRepaying(true)
    try {
      await repayDebt({
        debt_id: repayModal.id,
        amount: amt,
        payment_method: repayWallet,
        adjust_wallet: repayAdjust,
      })
      toast.success('Repayment recorded ✓')
      setRepayModal(null)
    } catch (err) {
      toast.error(err.message || 'Repayment failed')
    } finally {
      setRepaying(false)
    }
  }

  return (
    <div className="page">
      <div className="page-content">
        <Header />

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <button onClick={() => navigate(-1)} className="neu-btn w-9 h-9 flex items-center justify-center">
              <ArrowLeft size={16} />
            </button>
            <div className="section-title mb-0">Lend &amp; Borrow</div>
          </div>
          <button
            onClick={() => setShowNewDebt(true)}
            className="neu-btn px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5"
            style={{ color: '#F97316' }}
          >
            <PlusCircle size={14} /> Add IOU
          </button>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div className="neu-card p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold mb-1" style={{ color: '#22C55E' }}>
              <ArrowUpRight size={15} /> Owed to You
            </div>
            <div className="text-xl font-bold" style={{ color: '#22C55E' }}>{mask(summary.lentPending)}</div>
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--sub)' }}>Money you lent</div>
          </div>
          <div className="neu-card p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold mb-1" style={{ color: '#EF4444' }}>
              <ArrowDownLeft size={15} /> You Owe
            </div>
            <div className="text-xl font-bold" style={{ color: '#EF4444' }}>{mask(summary.borrowedPending)}</div>
            <div className="text-[10px] mt-0.5" style={{ color: 'var(--sub)' }}>Money you borrowed</div>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex gap-2 mb-4">
          {[
            { id: 'active', label: 'Active' },
            { id: 'settled', label: 'Settled' },
            { id: 'all', label: 'All' },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`chip ${tab === t.id ? 'chip-active' : 'chip-inactive'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* List */}
        {filtered.length === 0 ? (
          <div className="neu-card p-8 text-center mb-6">
            <HandCoins size={36} className="mx-auto mb-3 opacity-60" style={{ color: '#F97316' }} />
            <div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>No {tab} IOUs</div>
            <div className="text-xs mt-1" style={{ color: 'var(--sub)' }}>
              Track money lent to friends or borrowed with partial repayments.
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 mb-6">
            {filtered.map(d => {
              const total = Number(d.total_amount)
              const paid = Number(d.paid_amount)
              const rem = Math.max(0, total - paid)
              const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0
              const isLent = d.direction === 'lent'

              return (
                <div key={d.id} className="neu-card p-4">
                  <div className="flex items-start justify-between mb-2">
                    <div>
                      <div className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text)' }}>
                        <span>{d.person_name}</span>
                        <span
                          className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                          style={{
                            background: isLent ? '#DCFCE7' : '#FEE2E2',
                            color: isLent ? '#16A34A' : '#DC2626',
                          }}
                        >
                          {isLent ? 'Lent' : 'Borrowed'}
                        </span>
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--sub)' }}>
                        {d.payment_method?.toUpperCase()}
                        {d.due_date ? ` • Due ${formatLocalDate(d.due_date)}` : ''}
                        {d.note ? ` • ${d.note}` : ''}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        if (window.confirm(`Delete record for ${d.person_name}?`)) {
                          try { await deleteDebt(d.id); toast.success('Deleted') }
                          catch (e) { toast.error(e.message) }
                        }
                      }}
                      className="neu-btn w-7 h-7 flex items-center justify-center"
                      style={{ color: '#EF4444' }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  <div className="flex justify-between items-end text-xs mb-1.5">
                    <span style={{ color: 'var(--sub)' }}>
                      {d.settled ? 'Fully Settled ✅' : `Remaining: `}
                      {!d.settled && <strong style={{ color: isLent ? '#22C55E' : '#EF4444' }}>{mask(rem)}</strong>}
                    </span>
                    <span style={{ color: 'var(--sub)' }}>
                      {mask(paid)} / {mask(total)}
                    </span>
                  </div>

                  <div className="neu-inset p-0.5 rounded-full mb-3">
                    <div
                      className="h-1.5 rounded-full transition-all duration-500"
                      style={{ width: `${pct}%`, background: isLent ? '#22C55E' : '#F97316', minWidth: pct > 0 ? 6 : 0 }}
                    />
                  </div>

                  {!d.settled && (
                    <button
                      onClick={() => {
                        setRepayModal(d)
                        setRepayAmt(String(rem))
                        setRepayWallet(d.payment_method || 'upi')
                      }}
                      className="w-full py-2 rounded-xl neu-btn text-xs font-bold flex items-center justify-center gap-1.5"
                      style={{ color: '#F97316' }}
                    >
                      <CheckCircle2 size={14} /> Record Repayment / Settle
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Add Debt Modal */}
      {showNewDebt && (
        <div className="modal-backdrop" onClick={() => setShowNewDebt(false)}>
          <div className="modal-panel slide-up p-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <span className="text-base font-bold" style={{ color: 'var(--text)' }}>New Lend / Borrow</span>
              <button onClick={() => setShowNewDebt(false)} className="neu-btn w-9 h-9 flex items-center justify-center"><X size={16} /></button>
            </div>
            <form onSubmit={handleCreate} className="flex flex-col gap-3">
              <div className="flex p-1 rounded-xl neu-inset gap-1">
                {[
                  { id: 'lent', label: 'I Lent Money', color: '#22C55E' },
                  { id: 'borrowed', label: 'I Borrowed', color: '#EF4444' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, direction: opt.id }))}
                    className="flex-1 py-2 rounded-lg text-xs font-bold"
                    style={{
                      background: form.direction === opt.id ? opt.color : 'transparent',
                      color: form.direction === opt.id ? '#fff' : 'var(--sub)',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                className="neu-input text-sm"
                placeholder="Person name (e.g. Karthik)"
                maxLength={80}
                value={form.person_name}
                onChange={e => setForm(f => ({ ...f, person_name: e.target.value }))}
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  min="1"
                  step="any"
                  className="neu-input text-sm font-bold"
                  placeholder="Amount (₹)"
                  value={form.amount}
                  onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                />
                <select
                  className="neu-input text-sm font-semibold"
                  value={form.payment_method}
                  onChange={e => setForm(f => ({ ...f, payment_method: e.target.value }))}
                >
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="date"
                  className="neu-input text-xs"
                  value={form.due_date}
                  onChange={e => setForm(f => ({ ...f, due_date: e.target.value }))}
                />
                <input
                  className="neu-input text-xs"
                  placeholder="Note (optional)"
                  maxLength={120}
                  value={form.note}
                  onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
                />
              </div>
              <label className="flex items-center gap-2 text-xs px-1 cursor-pointer" style={{ color: 'var(--sub)' }}>
                <input
                  type="checkbox"
                  checked={form.adjust_wallet}
                  onChange={e => setForm(f => ({ ...f, adjust_wallet: e.target.checked }))}
                />
                {form.direction === 'lent' ? 'Deduct from wallet balance now' : 'Credit to wallet balance now'}
              </label>
              <button type="submit" disabled={saving} className="btn-primary w-full py-3.5 text-sm">
                {saving ? 'Saving...' : 'Save Record'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Repayment Modal */}
      {repayModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-5" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={() => setRepayModal(null)}>
          <div className="neu-card p-6 w-full max-w-sm animate-scale-in" onClick={e => e.stopPropagation()}>
            <div className="font-bold text-base mb-1" style={{ color: 'var(--text)' }}>Record Repayment</div>
            <div className="text-xs mb-4" style={{ color: 'var(--sub)' }}>
              {repayModal.direction === 'lent' ? `${repayModal.person_name} paid you back` : `You paid back ${repayModal.person_name}`}
            </div>
            <form onSubmit={handleRepay} className="flex flex-col gap-3">
              <input
                type="number"
                min="0.01"
                step="any"
                className="neu-input font-bold"
                value={repayAmt}
                onChange={e => setRepayAmt(e.target.value)}
              />
              <select
                className="neu-input text-sm font-semibold"
                value={repayWallet}
                onChange={e => setRepayWallet(e.target.value)}
              >
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
              <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--sub)' }}>
                <input
                  type="checkbox"
                  checked={repayAdjust}
                  onChange={e => setRepayAdjust(e.target.checked)}
                />
                {repayModal.direction === 'lent' ? 'Credit to wallet balance' : 'Deduct from wallet balance'}
              </label>
              <div className="flex gap-3 mt-1">
                <button type="button" onClick={() => setRepayModal(null)} className="neu-btn flex-1 py-3 text-sm">Cancel</button>
                <button type="submit" disabled={repaying} className="btn-primary flex-1 py-3 text-sm">
                  {repaying ? 'Saving...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BottomNav onAddClick={() => setShowAddTx(true)} />
      {showAddTx && <QuickAddModal onClose={() => setShowAddTx(false)} />}
    </div>
  )
}
