import React from 'react'
import { useThemeStore } from '../../store/themeStore'

export default function BudgetHealthBar({ spent, budget, threshold = 80 }) {
  const privacyMode = useThemeStore(state => state.privacyMode)
  const fmt = (v) => (privacyMode ? '₹••••' : `₹${Number(v || 0).toLocaleString('en-IN')}`)
  const safeThreshold = Math.min(95, Math.max(50, Number(threshold) || 80))
  const warnStart = Math.max(40, safeThreshold - 20)
  const pct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0
  const color = pct < warnStart ? '#22C55E' : pct < safeThreshold ? '#F59E0B' : '#EF4444'
  const label =
    budget <= 0
      ? 'Set a monthly budget in Budget tab'
      : pct < warnStart
        ? 'On track 🟢'
        : pct < safeThreshold
          ? 'Watch out ⚠️'
          : pct >= 100
            ? 'Over budget 🔴'
            : `Near limit (${safeThreshold}% alert) 🔔`

  return (
    <div className="neu-card p-4 mb-4">
      <div className="flex justify-between items-center mb-3">
        <div>
          <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>Budget Health</div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--sub)' }}>{label}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold" style={{ color }}>{pct}%</div>
          <div className="text-[11px]" style={{ color: 'var(--sub)' }}>used</div>
        </div>
      </div>
      <div className="neu-inset p-1.5 rounded-full">
        <div
          className="h-3 rounded-full transition-all duration-700"
          style={{
            width: `${pct}%`,
            background: `linear-gradient(90deg, ${color}, ${color}cc)`,
            boxShadow: `0 0 10px ${color}66`,
            minWidth: pct > 0 ? 12 : 0,
          }}
        />
      </div>
      <div className="flex justify-between mt-2 text-[11px]" style={{ color: 'var(--sub)' }}>
        <span>{fmt(spent)} spent</span>
        <span>{fmt(budget)} limit</span>
      </div>
    </div>
  )
}
