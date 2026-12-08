import React, { useState, useEffect, useRef, useMemo } from 'react'
import { PieChart, Pie, Cell, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import { Download, ChevronLeft, ChevronRight, IndianRupee, Landmark, ShieldCheck, Flame, Banknote, Smartphone, CreditCard, Mail } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useFinanceStore } from '../store/financeStore'
import { useThemeStore } from '../store/themeStore'
import { toLocalDateString } from '../lib/dateUtils'
import { sendDailySpendingReport } from '../lib/emailService'
import {
  computeMonthStats,
  computeMonthExpenses,
  computeDailySpendMap,
  computeWeekdayVsWeekend,
} from '../lib/spendCalc'
import Header from '../components/layout/Header'
import BottomNav from '../components/layout/BottomNav'
import CircularProgress from '../components/ui/CircularProgress'
import QuickAddModal from '../components/QuickAdd/QuickAddModal'

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const COLORS = ['#F97316','#22C55E','#3B82F6','#A855F7','#EF4444','#F59E0B','#EC4899','#6B7280']

export default function Reports() {
  const user = useAuthStore(state => state.user)
  const profile = useAuthStore(state => state.profile)
  const dark = useThemeStore(state => state.dark)
  const privacyMode = useThemeStore(state => state.privacyMode)
  const fetchAll = useFinanceStore(state => state.fetchAll)
  const transactions = useFinanceStore(state => state.transactions)

  const now = new Date()
  const currentMonthIdx = now.getMonth()
  const currentYear = now.getFullYear()

  const [showAdd, setShowAdd] = useState(false)
  const [viewMonth, setViewMonth] = useState(currentMonthIdx)
  const [viewYear, setViewYear] = useState(currentYear)
  const [selectedDay, setSelectedDay] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [emailing, setEmailing] = useState(false)
  const reportRef = useRef(null)

  const isCurrentMonth = viewYear === currentYear && viewMonth === currentMonthIdx

  useEffect(() => {
    if (user?.id) fetchAll(user.id)
  }, [user?.id, fetchAll])

  const stats = useMemo(() => computeMonthStats(transactions, viewMonth + 1, viewYear), [viewMonth, viewYear, transactions])
  const monthExpenses = useMemo(() => computeMonthExpenses(transactions, viewMonth + 1, viewYear), [viewMonth, viewYear, transactions])
  const dailySpendMap = useMemo(() => computeDailySpendMap(transactions, viewMonth + 1, viewYear), [viewMonth, viewYear, transactions])
  const weekSplit = useMemo(() => computeWeekdayVsWeekend(transactions, viewMonth + 1, viewYear), [viewMonth, viewYear, transactions])

  const calendarCells = useMemo(() => {
    const firstDayDow = new Date(viewYear, viewMonth, 1).getDay()
    const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate()
    const maxSpend = Math.max(1, ...Object.values(dailySpendMap))
    const cells = []
    for (let i = 0; i < firstDayDow; i++) cells.push(null)
    for (let d = 1; d <= totalDays; d++) {
      const dateStr = toLocalDateString(new Date(viewYear, viewMonth, d))
      const amt = dailySpendMap[dateStr] || 0
      cells.push({ day: d, dateStr, amt, intensity: amt > 0 ? amt / maxSpend : 0 })
    }
    return cells
  }, [viewMonth, viewYear, dailySpendMap])

  const pieData = useMemo(() => {
    const catSpend = {}
    monthExpenses.forEach(t => {
      const cat = t.categories?.name || 'Other'
      catSpend[cat] = (catSpend[cat] || 0) + Number(t.amount)
    })
    return Object.entries(catSpend).map(([name, value]) => ({ name, value }))
  }, [monthExpenses])

  const lineData = useMemo(() => {
    const data = []
    for (let i = 5; i >= 0; i--) {
      let m = viewMonth + 1 - i
      let y = viewYear
      if (m <= 0) { m += 12; y -= 1 }
      const s = computeMonthStats(transactions, m, y)
      data.push({
        month: MONTHS_SHORT[m - 1],
        necessary: Math.round(s.necessary),
        unnecessary: Math.round(s.unnecessary),
        total: Math.round(s.totalSpent),
      })
    }
    return data
  }, [viewMonth, viewYear, transactions])

  const prevMonth = () => {
    setSelectedDay(null)
    if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1) }
    else setViewMonth(m => m - 1)
  }
  const nextMonth = () => {
    if (isCurrentMonth) return
    setSelectedDay(null)
    if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1) }
    else setViewMonth(m => m + 1)
  }

  const exportPDF = async () => {
    if (!reportRef.current || exporting) return
    setExporting(true)
    try {
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ])

      const bgColor = dark ? '#1A1A1A' : '#F0F0F0'
      const canvas = await html2canvas(reportRef.current, { scale: 2, backgroundColor: bgColor })
      const imgData = canvas.toDataURL('image/png')
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const pdfWidth = pdf.internal.pageSize.getWidth()
      const pageHeight = pdf.internal.pageSize.getHeight()
      const imgHeight = (canvas.height * pdfWidth) / canvas.width

      let heightLeft = imgHeight
      let position = 0

      pdf.addImage(imgData, 'PNG', 0, position, pdfWidth, imgHeight)
      heightLeft -= pageHeight

      while (heightLeft > 0) {
        position = heightLeft - imgHeight
        pdf.addPage()
        pdf.addImage(imgData, 'PNG', 0, position, pdfWidth, imgHeight)
        heightLeft -= pageHeight
      }

      pdf.save(`FinanceReport_${MONTHS[viewMonth]}_${viewYear}.pdf`)
      toast.success('PDF exported! 📄')
    } catch (err) {
      toast.error('Export failed: ' + err.message)
    } finally {
      setExporting(false)
    }
  }

  const CustomTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null
    return (
      <div className="neu-card-sm p-3 text-xs" style={{ color: 'var(--text)' }}>
        <div className="font-bold mb-1">{label}</div>
        {payload.map(p => <div key={p.name} style={{ color: p.color }}>{p.name}: ₹{p.value.toLocaleString('en-IN')}</div>)}
      </div>
    )
  }

  const budget = Number(profile?.monthly_budget || 0)
  // Live wallet balances already reflect historical income, expenses, and transfers
  const netWorth =
    Number(profile?.cash_balance || 0) +
    Number(profile?.upi_balance || 0) +
    Number(profile?.card_balance || 0)
  const budgetLeft = budget - stats.totalSpent

  const txCountByMethod = useMemo(() => {
    const c = { cash: 0, upi: 0, card: 0 }
    monthExpenses.forEach(t => {
      const m = t.payment_method || 'upi'
      c[m] = (c[m] || 0) + 1
    })
    return c
  }, [monthExpenses])

  return (
    <div className="page">
      <div className="page-content">
        <Header />

        {/* Month selector */}
        <div className="flex items-center justify-between mb-4">
          <div className="section-title mb-0">Monthly Report</div>
          <div className="flex items-center gap-2 neu-card-sm px-3 py-1.5">
            <button onClick={prevMonth} className="p-1" aria-label="Previous month">
              <ChevronLeft size={16} style={{ color: 'var(--sub)' }} />
            </button>
            <span className="text-xs font-bold" style={{ color: 'var(--text)' }}>
              {MONTHS[viewMonth].slice(0,3)} {viewYear}
            </span>
            <button
              onClick={nextMonth}
              disabled={isCurrentMonth}
              className="p-1"
              aria-label="Next month"
              style={{ opacity: isCurrentMonth ? 0.3 : 1, cursor: isCurrentMonth ? 'not-allowed' : 'pointer' }}
            >
              <ChevronRight size={16} style={{ color: 'var(--sub)' }} />
            </button>
          </div>
        </div>

        <div ref={reportRef}>
          {/* Summary cards */}
          <div className="grid grid-cols-2 gap-3 mb-3">
            {[
              { label: 'Total Spent', val: stats.totalSpent, color: '#F97316', icon: <IndianRupee size={26} strokeWidth={2.5} color="#F97316" />, sub: stats.totalIncome > 0 ? (privacyMode ? '+₹•••• income' : `+₹${stats.totalIncome.toLocaleString('en-IN')} income`) : undefined },
              { label: 'Necessary', val: stats.necessary, color: '#22C55E', icon: <ShieldCheck size={26} strokeWidth={2.5} color="#22C55E" /> },
              { label: 'Unnecessary', val: stats.unnecessary, color: '#EF4444', icon: <Flame size={26} strokeWidth={2.5} color="#EF4444" /> },
              {
                label: 'Budget Left',
                val: budget > 0 ? budgetLeft : 0,
                signed: budget > 0 && budgetLeft < 0,
                color: budget <= 0 ? 'var(--sub)' : budgetLeft >= 0 ? '#3B82F6' : '#EF4444',
                icon: <Landmark size={26} strokeWidth={2} color={budget <= 0 ? '#6B7280' : budgetLeft >= 0 ? '#3B82F6' : '#EF4444'} />,
                sub: budget > 0 ? (budgetLeft >= 0 ? 'Remaining limit' : 'Over limit') : 'No budget set'
              },
            ].map(s => (
              <div key={s.label} className="neu-card p-4">
                <div className="icon-box mb-3" style={{ background: 'var(--card)' }}>{s.icon}</div>
                <div className="text-xs font-medium mb-1" style={{ color: 'var(--sub)' }}>{s.label}</div>
                <div className="text-2xl font-bold" style={{ color: s.color }}>
                  {privacyMode ? '₹••••' : `${s.signed ? '-' : ''}₹${Math.abs(s.val).toLocaleString('en-IN')}`}
                </div>
                {s.sub && <div className="text-[10px] mt-1" style={{ color: 'var(--sub)' }}>{s.sub}</div>}
              </div>
            ))}
          </div>

          {/* Total Savings (Net Worth) — full width banner */}
          <div className="neu-card p-4 mb-3 flex items-center justify-between" style={{ borderLeft: '4px solid #A855F7' }}>
            <div>
              <div className="text-xs font-bold mb-1" style={{ color: 'var(--sub)' }}>CURRENT WALLET NET WORTH</div>
              <div className="text-2xl font-bold" style={{ color: '#A855F7' }}>
                {privacyMode ? '₹••••' : `₹${netWorth.toLocaleString('en-IN')}`}
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--sub)' }}>Live historical balance across Cash, UPI &amp; Card</div>
            </div>
            <div className="icon-box" style={{ background: 'var(--card)' }}>
              <Landmark size={28} strokeWidth={2} color="#A855F7" />
            </div>
          </div>

          {/* Spend Score */}
          <div className="neu-card p-4 mb-4 flex items-center justify-between">
            <div>
              <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>Spend Score</div>
              <div className="text-xs" style={{ color: 'var(--sub)' }}>{MONTHS[viewMonth]} {viewYear}</div>
            </div>
            <CircularProgress score={stats.score} />
          </div>

          {/* Pie chart */}
          {pieData.length > 0 && (
            <div className="neu-card p-4 mb-4">
              <div className="text-sm font-bold mb-3" style={{ color: 'var(--text)' }}>Spend by Category</div>
              <ResponsiveContainer width="100%" height={220}>
                <PieChart margin={{ top: 0, right: 25, bottom: 0, left: 25 }} style={{ fontSize: '11px' }}>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    outerRadius={55}
                    innerRadius={25}
                    dataKey="value"
                    label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                    labelLine={false}
                  >
                    {pieData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v) => `₹${v.toLocaleString('en-IN')}`} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Line chart */}
          <div className="neu-card p-4 mb-4">
            <div className="text-sm font-bold mb-3" style={{ color: 'var(--text)' }}>Necessary vs Unnecessary (6M)</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={lineData} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--shadow-dark)" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--sub)' }} />
                <YAxis tick={{ fontSize: 10, fill: 'var(--sub)' }} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="necessary" stroke="#22C55E" strokeWidth={2.5} dot={{ r: 4 }} name="Necessary" />
                <Line type="monotone" dataKey="unnecessary" stroke="#EF4444" strokeWidth={2.5} dot={{ r: 4 }} name="Unnecessary" />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Daily Spending Calendar Heatmap */}
          <div className="neu-card p-4 mb-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>Daily Spend Heatmap</div>
              {selectedDay && (
                <div className="text-xs font-bold" style={{ color: '#F97316' }}>
                  {selectedDay.dateStr}: {privacyMode ? '₹••••' : `₹${selectedDay.amt.toLocaleString('en-IN')}`}
                </div>
              )}
            </div>
            <div className="grid grid-cols-7 gap-1.5 text-center text-[9px] mb-1.5" style={{ color: 'var(--sub)' }}>
              {['S','M','T','W','T','F','S'].map((d, idx) => <div key={idx}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell) return <div key={`empty-${idx}`} />
                const bg =
                  cell.amt <= 0
                    ? 'var(--bg)'
                    : cell.intensity < 0.35
                      ? '#BBF7D0'
                      : cell.intensity < 0.7
                        ? '#FDE68A'
                        : '#FCA5A5'
                const fg = cell.amt <= 0 ? 'var(--sub)' : '#1F2937'
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setSelectedDay(cell)}
                    className="h-8 rounded-lg text-[10px] font-bold flex items-center justify-center transition-transform active:scale-95"
                    style={{
                      background: bg,
                      color: fg,
                      border: selectedDay?.dateStr === cell.dateStr ? '2px solid #F97316' : '1px solid transparent',
                    }}
                  >
                    {cell.day}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Weekday vs Weekend Comparison */}
          {(weekSplit.weekdayTotal > 0 || weekSplit.weekendTotal > 0) && (
            <div className="neu-card p-4 mb-4">
              <div className="text-sm font-bold mb-3" style={{ color: 'var(--text)' }}>Weekday vs Weekend Avg</div>
              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="neu-card-sm p-3">
                  <div className="text-[10px] font-semibold" style={{ color: 'var(--sub)' }}>WEEKDAY / DAY</div>
                  <div className="text-lg font-bold mt-1" style={{ color: '#3B82F6' }}>
                    {privacyMode ? '₹••••' : `₹${weekSplit.weekdayAvg.toLocaleString('en-IN')}`}
                  </div>
                </div>
                <div className="neu-card-sm p-3">
                  <div className="text-[10px] font-semibold" style={{ color: 'var(--sub)' }}>WEEKEND / DAY</div>
                  <div className="text-lg font-bold mt-1" style={{ color: '#F97316' }}>
                    {privacyMode ? '₹••••' : `₹${weekSplit.weekendAvg.toLocaleString('en-IN')}`}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Expense count */}
          <div className="neu-card p-4 mb-4">
            <div className="flex justify-between items-center mb-3">
              <div>
                <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>Expense Transactions</div>
                <div className="text-xs" style={{ color: 'var(--sub)' }}>{MONTHS[viewMonth]} {viewYear}</div>
              </div>
              <div className="text-2xl font-bold" style={{ color: '#F97316' }}>{monthExpenses.length}</div>
            </div>

            {monthExpenses.length > 0 && (
              <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--shadow-dark)' }}>
                <div className="flex-1 text-center flex flex-col items-center">
                  <div className="mb-1.5"><Banknote size={32} strokeWidth={1.5} color="#15803d" fill="#86efac" style={{ filter: 'drop-shadow(0px 4px 8px rgba(34,197,94,0.4))' }} /></div>
                  <div className="text-[10px] font-medium mb-0.5" style={{ color: 'var(--sub)' }}>Cash</div>
                  <div className="text-sm font-bold" style={{ color: '#22C55E' }}>{txCountByMethod.cash}</div>
                </div>
                <div className="w-px h-10 bg-[var(--shadow-dark)] opacity-50" />
                <div className="flex-1 text-center flex flex-col items-center">
                  <div className="mb-1.5"><Smartphone size={32} strokeWidth={1.5} color="#1d4ed8" fill="#93c5fd" style={{ filter: 'drop-shadow(0px 4px 8px rgba(59,130,246,0.4))' }} /></div>
                  <div className="text-[10px] font-medium mb-0.5" style={{ color: 'var(--sub)' }}>UPI</div>
                  <div className="text-sm font-bold" style={{ color: '#3B82F6' }}>{txCountByMethod.upi}</div>
                </div>
                <div className="w-px h-10 bg-[var(--shadow-dark)] opacity-50" />
                <div className="flex-1 text-center flex flex-col items-center">
                  <div className="mb-1.5"><CreditCard size={32} strokeWidth={1.5} color="#7e22ce" fill="#d8b4fe" style={{ filter: 'drop-shadow(0px 4px 8px rgba(168,85,247,0.4))' }} /></div>
                  <div className="text-[10px] font-medium mb-0.5" style={{ color: 'var(--sub)' }}>Card</div>
                  <div className="text-sm font-bold" style={{ color: '#A855F7' }}>{txCountByMethod.card}</div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Export PDF & Email Report */}
        <div className="grid grid-cols-2 gap-3 mb-6">
          <button className="btn-primary py-4 flex items-center justify-center gap-2 text-sm" onClick={exportPDF} disabled={exporting}>
            <Download size={17} />
            {exporting ? 'Generating...' : 'Export PDF'}
          </button>
          <button
            className="neu-btn py-4 flex items-center justify-center gap-2 text-sm font-bold rounded-2xl"
            style={{ color: '#F97316', opacity: emailing ? 0.6 : 1 }}
            disabled={emailing}
            onClick={async () => {
              setEmailing(true)
              try {
                await sendDailySpendingReport({ user, profile, transactions, manual: true })
                toast.success('Report emailed via Brevo! 📬')
              } catch (err) {
                toast.error(err.message || 'Email failed')
              } finally {
                setEmailing(false)
              }
            }}
          >
            <Mail size={17} />
            {emailing ? 'Sending...' : 'Email Report'}
          </button>
        </div>
      </div>

      <BottomNav onAddClick={() => setShowAdd(true)} />
      {showAdd && <QuickAddModal onClose={() => setShowAdd(false)} />}
    </div>
  )
}
