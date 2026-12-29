import { createClient } from '@supabase/supabase-js'

let client

export function isSupabaseConfigured() {
  const runtimeConfig = window.__TAJIRI_RUNTIME_CONFIG__ ?? {}
  const url = (import.meta.env.VITE_SUPABASE_URL || runtimeConfig.VITE_SUPABASE_URL || '').trim()
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || runtimeConfig.VITE_SUPABASE_ANON_KEY || '').trim()
  return Boolean(url && key)
}

export function getSupabaseClient() {
  const runtimeConfig = window.__TAJIRI_RUNTIME_CONFIG__ ?? {}
  const url = (import.meta.env.VITE_SUPABASE_URL || runtimeConfig.VITE_SUPABASE_URL || '').trim()
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || runtimeConfig.VITE_SUPABASE_ANON_KEY || '').trim()
  if (!url || !key) {
    const missing = [
      !url && 'VITE_SUPABASE_URL',
      !key && 'VITE_SUPABASE_ANON_KEY',
    ].filter(Boolean)
    throw new Error(`Supabase is not configured. Add ${missing.join(' and ')} to .env.local and restart the app.`)
  }
  if (!client) {
    client = createClient(url, key, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
      },
    })
  }
  return client
}
