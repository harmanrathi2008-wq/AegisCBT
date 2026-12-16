import { createClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

function createUnconfiguredClient() {
  const err = new Error('Supabase browser client is not configured via VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Use authenticated /api/* endpoints.');
  const createChain = () => {
    const chain: Record<string, unknown> = {
      then: (resolve: (val: unknown) => void) => resolve({ data: null, error: err }),
    };
    const methods = [
      'select', 'insert', 'update', 'upsert', 'delete',
      'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'is', 'or', 'ilike',
      'order', 'limit', 'range', 'single', 'maybeSingle'
    ];
    for (const m of methods) {
      chain[m] = () => chain;
    }
    return chain;
  };

  return {
    from: () => createChain(),
    rpc: async () => ({ data: null, error: err }),
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: err }),
        uploadToSignedUrl: async () => ({ data: null, error: err }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
      }),
    },
    channel: (name?: string) => ({
      on() { return this; },
      subscribe(cb?: (status: string, err?: Error) => void) {
        console.warn(`[Supabase Realtime] Channel "${name || 'unknown'}" unavailable: browser client is not configured.`);
        if (typeof cb === 'function') {
          try { cb('CHANNEL_ERROR', err); } catch (_) {}
        }
        return this;
      },
      unsubscribe: async () => 'ok',
    }),
    removeChannel: async () => 'ok',
  } as unknown as ReturnType<typeof createClient>;
}

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: {
        timeout: 5000,
      },
    })
  : createUnconfiguredClient();
