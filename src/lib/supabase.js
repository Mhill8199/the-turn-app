import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const browserStorage = typeof window !== 'undefined' ? window.localStorage : undefined;

/** Read before the client starts, so detectSessionInUrl cannot clear the hash first. */
export function locationHasPasswordRecovery() {
  if (typeof window === 'undefined') return false;
  try {
    const hash = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    const query = new URLSearchParams(window.location.search || '');
    return (hash.get('type') || query.get('type') || '').toLowerCase() === 'recovery';
  } catch {
    return false;
  }
}

export const passwordRecoveryOnLoad = locationHasPasswordRecovery();

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'the-turn-auth-token',
    ...(browserStorage ? { storage: browserStorage } : {}),
  },
});
