import React from 'react'
import { LogOut, Eye, EyeOff } from 'lucide-react'
import { useAuthStore } from '../../store/authStore'
import { useThemeStore } from '../../store/themeStore'
import ThemeToggle from '../ui/ThemeToggle'

if (!document.getElementById('ft-great-vibes-font')) {
  const link = document.createElement('link')
  link.id = 'ft-great-vibes-font'
  link.rel = 'stylesheet'
  link.href = "https://fonts.googleapis.com/css2?family=Great+Vibes&display=swap"
  document.head.appendChild(link)
}

export default function Header() {
  const { profile, signOut } = useAuthStore()
  const { privacyMode, togglePrivacy } = useThemeStore()
  const now = new Date()
  const monthYear = now.toLocaleString('default', { month: 'long', year: 'numeric' })
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const name = profile?.name?.split(' ')[0] || 'there'

  return (
    <div className="mb-2">
      <div className="flex items-center justify-between gap-2 pt-5 pb-2">
        <div className="min-w-0">
          <h1
            className="tracking-wide truncate text-[26px] sm:text-[32px]"
            style={{
              fontFamily: "'Great Vibes', cursive",
              lineHeight: '1.2',
              color: '#F97316',
              textShadow: '1px 1px 2px rgba(0,0,0,0.15)',
            }}
          >
            Finance Tracker
          </h1>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button
            onClick={togglePrivacy}
            aria-label={privacyMode ? 'Show balances' : 'Hide balances'}
            title={privacyMode ? 'Show balances' : 'Hide balances (Privacy mode)'}
            className="neu-btn w-9 h-9 flex items-center justify-center"
            style={{ color: privacyMode ? '#F97316' : 'var(--sub)' }}
          >
            {privacyMode ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
          <ThemeToggle />
          <button
            onClick={signOut}
            aria-label="Sign out"
            className="neu-btn w-9 h-9 flex items-center justify-center"
            style={{ color: 'var(--sub)' }}
          >
            <LogOut size={17} />
          </button>
        </div>
      </div>

      {/* Single line greeting below header */}
      <div className="flex items-center text-[13px] font-medium pb-2" style={{ color: 'var(--sub)' }}>
        <span>{greeting} 👋</span>
        <span className="mx-1.5 font-bold capitalize" style={{ color: 'var(--text)' }}>{name}</span>
        <span className="mx-1.5 opacity-50">•</span>
        <span>{monthYear}</span>
      </div>
    </div>
  )
}
