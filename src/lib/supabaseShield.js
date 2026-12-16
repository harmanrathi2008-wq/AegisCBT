/**
 * HRTA Shield — Dedicated Frontend Supabase Security Client
 * ========================================================
 * Strictly reads credentials from build environment variables (zero hardcoded keys).
 */

import { createClient } from '@supabase/supabase-js';
import { supabase as primarySupabase } from './supabase';

const rawShieldUrl = (import.meta.env.VITE_SUPABASE_SHIELD_URL || import.meta.env.VITE_SUPABASE_URL || '').trim();
const shieldAnonKey = (import.meta.env.VITE_SUPABASE_SHIELD_ANON_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseShieldConfigured = Boolean(rawShieldUrl && shieldAnonKey);

export const supabaseShield = isSupabaseShieldConfigured
  ? createClient(rawShieldUrl, shieldAnonKey, {
      auth: {
        storageKey: 'sb-shield-auth-token',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: {
        timeout: 5000,
      },
    })
  : primarySupabase;
