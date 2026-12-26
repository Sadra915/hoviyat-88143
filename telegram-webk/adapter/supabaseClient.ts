import {createClient} from 'sb_publishable_K0vqjyCaDbzwBanNNrr8kg_LJ-L-coq';

// The Supabase publishable key is intentionally public. It is never a service-role key.
// RLS and server-side RPC authorization remain the security boundary.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://ejftgzrrjttntbsapjgz.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVqZnRnenJyanR0bnRic2Fwamd6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUyNjU5NjYsImV4cCI6MjEwMDg0MTk2Nn0.NA6WRZskB9cfSqNkAWCsAdqF-iofEHAEE-YsY3lYuUM';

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
