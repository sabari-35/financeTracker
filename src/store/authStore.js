import { create } from 'zustand'
import { supabase } from '../lib/supabase'
import { useFinanceStore, registerProfileSync, registerAuthGetters } from './financeStore'
import { useThemeStore, registerThemePersistence } from './themeStore'

const ALLOWED_PROFILE_FIELDS = [
  'name',
  'monthly_budget',
  'alert_threshold',
  'cash_balance',
  'upi_balance',
  'card_balance',
  'email_alerts_enabled',
  'daily_digest_enabled',
  'dark_mode',
  'privacy_mode',
]

let authSubscription = null
let initPromise = null

async function clearSensitiveCaches() {
  try {
    if (typeof caches !== 'undefined') {
      await caches.delete('supabase-cache')
    }
  } catch {
    // Ignore cache API errors in unsupported environments
  }
}

export const useAuthStore = create((set, get) => ({
  user: null,
  profile: null,
  loading: true,

  setProfile: (profile) => {
    set({ profile })
    if (profile) useThemeStore.getState().syncFromProfile(profile)
  },

  initialize: async () => {
    if (initPromise) return initPromise
    initPromise = (async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession()
        if (!error && session?.user) {
          set({ user: session.user })
          // Single-roundtrip bootstrap populates both profile and all workspace collections at once
          await useFinanceStore.getState().fetchAll(session.user.id)
          if (!get().profile) {
            await get().fetchProfile(session.user)
          }
        }
      } catch (err) {
        console.error('Auth initialization failed:', err)
      } finally {
        set({ loading: false })
      }

      if (!authSubscription) {
        const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
          if (session?.user) {
            const prevUserId = get().user?.id
            set({ user: session.user })
            if (prevUserId && prevUserId !== session.user.id) {
              useFinanceStore.getState().reset()
            }
            if ((event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') && get().profile?.id === session.user.id) {
              return
            }
            await useFinanceStore.getState().fetchAll(session.user.id)
            if (!get().profile) {
              await get().fetchProfile(session.user)
            }
          } else {
            useFinanceStore.getState().reset()
            useThemeStore.getState().resetPreferences()
            set({ user: null, profile: null })
            clearSensitiveCaches()
          }
        })
        authSubscription = data?.subscription || null
      }
    })()
    return initPromise
  },

  fetchProfile: async (userOrId) => {
    const userObj = typeof userOrId === 'object' ? userOrId : get().user
    const userId = typeof userOrId === 'string' ? userOrId : userOrId?.id
    if (!userId) return null

    const { data, error } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()

    if (error) {
      console.error('fetchProfile error:', error)
      return null
    }

    if (data) {
      set({ profile: data })
      useThemeStore.getState().syncFromProfile(data)
      return data
    }

    // Auto-recover if auth user exists but user_profiles row was missing (e.g. fresh DB migration)
    const fallbackName =
      userObj?.user_metadata?.full_name?.trim() ||
      userObj?.user_metadata?.name?.trim() ||
      userObj?.email?.split('@')[0] ||
      'User'

    const { data: created, error: insertErr } = await supabase
      .from('user_profiles')
      .upsert(
        {
          id: userId,
          email: userObj?.email || null,
          name: fallbackName,
        },
        { onConflict: 'id' }
      )
      .select()
      .single()

    if (insertErr) {
      console.error('Auto-create profile failed:', insertErr)
      return null
    }
    set({ profile: created })
    useThemeStore.getState().syncFromProfile(created)
    return created
  },

  updateProfile: async (updates) => {
    const { user } = get()
    if (!user) throw new Error('Not authenticated')

    // Whitelist & sanitize updatable columns so sensitive/immutable fields cannot be altered
    const cleanUpdates = {}
    for (const key of ALLOWED_PROFILE_FIELDS) {
      if (!(key in updates)) continue
      if (key === 'name') {
        const trimmed = String(updates.name ?? '').trim()
        if (!trimmed) throw new Error('Name cannot be empty')
        cleanUpdates.name = trimmed
      } else if (
        key === 'email_alerts_enabled' ||
        key === 'daily_digest_enabled' ||
        key === 'dark_mode' ||
        key === 'privacy_mode'
      ) {
        cleanUpdates[key] = Boolean(updates[key])
      } else if (key === 'alert_threshold') {
        const val = Math.round(Number(updates.alert_threshold))
        if (!Number.isFinite(val) || val < 50 || val > 95) {
          throw new Error('Alert threshold must be between 50% and 95%')
        }
        cleanUpdates.alert_threshold = val
      } else {
        const val = Number(updates[key])
        if (!Number.isFinite(val) || val < 0) {
          throw new Error(`${key.replace('_', ' ')} cannot be negative`)
        }
        cleanUpdates[key] = Math.round(val * 100) / 100
      }
    }

    if (Object.keys(cleanUpdates).length === 0) return get().profile

    const fallbackName =
      user?.user_metadata?.full_name?.trim() ||
      user?.user_metadata?.name?.trim() ||
      user?.email?.split('@')[0] ||
      'User'

    const prevProfile = get().profile
    if (prevProfile) {
      const optimisticProfile = { ...prevProfile, ...cleanUpdates }
      set({ profile: optimisticProfile })
      useThemeStore.getState().syncFromProfile(optimisticProfile)
    }

    // Use upsert so even if user_profiles row did not exist yet, saving works atomically
    const { data, error } = await supabase
      .from('user_profiles')
      .upsert(
        {
          id: user.id,
          email: user.email || null,
          name: prevProfile?.name || fallbackName,
          ...cleanUpdates,
        },
        { onConflict: 'id' }
      )
      .select()
      .single()

    if (error) {
      if (prevProfile) {
        set({ profile: prevProfile })
        useThemeStore.getState().syncFromProfile(prevProfile)
      }
      throw error
    }
    if (data) {
      set({ profile: data })
      useThemeStore.getState().syncFromProfile(data)
    }
    return data
  },

  signIn: async (email, password) => {
    const cleanEmail = email.trim().toLowerCase()
    const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password })
    if (error) throw error
    return data
  },

  signUp: async (email, password, name) => {
    const cleanEmail = email.trim().toLowerCase()
    const cleanName = (name || '').trim() || cleanEmail.split('@')[0]
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { full_name: cleanName } },
    })
    if (error) throw error
    return data
  },

  signInWithGoogle: async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (error) throw error
  },

  signOut: async () => {
    await supabase.auth.signOut()
    useFinanceStore.getState().reset()
    useThemeStore.getState().resetPreferences()
    set({ user: null, profile: null })
    await clearSensitiveCaches()
  },
}))

registerProfileSync((profile) => {
  if (profile) {
    useAuthStore.setState({ profile })
    useThemeStore.getState().syncFromProfile(profile)
  }
})

registerThemePersistence((patch) => useAuthStore.getState().updateProfile(patch))

registerAuthGetters({
  getUser: () => useAuthStore.getState().user,
  getProfile: () => useAuthStore.getState().profile,
})
