import { create } from 'zustand'

let persistProfilePrefs = null

export function registerThemePersistence(fn) {
  persistProfilePrefs = fn
}

function applyDarkClass(dark) {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', Boolean(dark))
  }
}

export const useThemeStore = create((set, get) => ({
  dark: false,
  privacyMode: false,

  syncFromProfile: (profile) => {
    if (!profile) return
    const dark = Boolean(profile.dark_mode)
    const privacyMode = Boolean(profile.privacy_mode)
    applyDarkClass(dark)
    set({ dark, privacyMode })
  },

  toggle: () => {
    const next = !get().dark
    applyDarkClass(next)
    set({ dark: next })
    if (persistProfilePrefs) {
      persistProfilePrefs({ dark_mode: next }).catch(() => {})
    }
  },

  togglePrivacy: () => {
    const next = !get().privacyMode
    set({ privacyMode: next })
    if (persistProfilePrefs) {
      persistProfilePrefs({ privacy_mode: next }).catch(() => {})
    }
  },

  resetPreferences: () => {
    applyDarkClass(false)
    set({ dark: false, privacyMode: false })
  },

  apply: () => {
    const { dark, privacyMode } = get()
    applyDarkClass(dark)
    return { dark, privacyMode }
  },
}))
