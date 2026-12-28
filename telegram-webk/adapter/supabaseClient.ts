import {createClient} from '@supabase/supabase-js';

// The Supabase publishable key is intentionally public. It is never a service-role key.
// RLS and server-side RPC authorization remain the security boundary.
export const HOVIYAT_SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://ejftgzrrjttntbsapjgz.supabase.co';
const SUPABASE_URL = HOVIYAT_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_K0vqjyCaDbzwBanNNrr8kg_LJ-L-coq';

if(!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  throw new Error('HOVIYAT Supabase configuration is missing. Telegram transport is not a fallback.');
}

export const hoviyatSupabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce'
  }
});
