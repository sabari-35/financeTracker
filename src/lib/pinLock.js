import { supabase } from './supabase.js'
import { validatePinFormat } from './validators.js'

/**
 * Server-side 4-digit App PIN Lock.
 * PIN hashes (bcrypt via pgcrypto) and failed-attempt lockouts live exclusively
 * inside private PostgreSQL table `public.user_security` — zero client/localStorage secrets.
 */

export { validatePinFormat }

export function hasPinEnabled(profile) {
  return Boolean(profile?.pin_enabled)
}

export async function setUserPin(pin) {
  if (!validatePinFormat(pin)) {
    throw new Error('PIN must be exactly 4 digits')
  }
  const { data, error } = await supabase.rpc('set_app_pin', { p_pin: pin })
  if (error) throw error
  return data?.profile || null
}

export async function clearUserPin() {
  const { data, error } = await supabase.rpc('clear_app_pin')
  if (error) throw error
  return data?.profile || null
}

export async function verifyUserPin(pin) {
  if (!validatePinFormat(pin)) {
    return { unlocked: false, attempts_left: 5, locked_seconds: 0 }
  }
  const { data, error } = await supabase.rpc('verify_app_pin', { p_pin: pin })
  if (error) throw error
  return data || { unlocked: false, attempts_left: 0, locked_seconds: 0 }
}
