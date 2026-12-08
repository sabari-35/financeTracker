import React, { useState } from 'react'
import { Lock } from 'lucide-react'
import toast from 'react-hot-toast'
import { verifyUserPin } from '../../lib/pinLock'

export default function PinLockScreen({ user, onUnlock, onSignOut }) {
  const [pin, setPin] = useState('')
  const [checking, setChecking] = useState(false)

  const handleDigit = async (d) => {
    if (checking) return
    if (d === 'back') {
      setPin(p => p.slice(0, -1))
      return
    }
    if (pin.length >= 4) return
    const next = pin + d
    setPin(next)

    if (next.length === 4) {
      setChecking(true)
      try {
        const res = await verifyUserPin(next)
        if (res?.unlocked) {
          onUnlock()
        } else if (res?.locked_seconds > 0) {
          const mins = Math.ceil(res.locked_seconds / 60)
          toast.error(`Too many attempts. Try again in ${mins} min`)
          setPin('')
        } else {
          const left = res?.attempts_left
          toast.error(typeof left === 'number' ? `Incorrect PIN (${left} left)` : 'Incorrect PIN')
          setPin('')
        }
      } catch (err) {
        toast.error(err.message || 'Verification failed')
        setPin('')
      } finally {
        setChecking(false)
      }
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6" style={{ background: 'var(--bg)' }}>
      <div className="w-full max-w-xs text-center animate-scale-in">
        <div className="w-16 h-16 rounded-2xl neu-card flex items-center justify-center mx-auto mb-4" style={{ color: '#F97316' }}>
          <Lock size={28} />
        </div>
        <h2 className="text-xl font-bold mb-1" style={{ color: 'var(--text)' }}>App Locked</h2>
        <p className="text-xs mb-6" style={{ color: 'var(--sub)' }}>Enter your 4-digit PIN to continue</p>

        {/* PIN dots */}
        <div className="flex justify-center gap-4 mb-8">
          {[0, 1, 2, 3].map(idx => (
            <div
              key={idx}
              className="w-4 h-4 rounded-full transition-all duration-150"
              style={{
                background: idx < pin.length ? '#F97316' : 'var(--shadow-dark)',
                transform: idx < pin.length ? 'scale(1.15)' : 'scale(1)',
              }}
            />
          ))}
        </div>

        {/* Keypad */}
        <div className="grid grid-cols-3 gap-3 mb-6">
          {['1','2','3','4','5','6','7','8','9','','0','back'].map((k, i) => (
            k === '' ? <div key={i} /> : (
              <button
                key={k}
                onClick={() => handleDigit(k)}
                className="neu-btn h-14 text-xl font-bold flex items-center justify-center rounded-2xl"
                style={{ color: k === 'back' ? '#F97316' : 'var(--text)' }}
              >
                {k === 'back' ? '⌫' : k}
              </button>
            )
          ))}
        </div>

        <button
          onClick={onSignOut}
          className="text-xs font-semibold underline"
          style={{ color: 'var(--sub)' }}
        >
          Forgot PIN? Sign out &amp; re-login
        </button>
      </div>
    </div>
  )
}
