import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface PublicSupabaseConfig {
  configured: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

let cachedConfig: PublicSupabaseConfig | null = null;
let clientInstance: SupabaseClient | null = null;
let initPromise: Promise<SupabaseClient | null> | null = null;

function readBuildTimeEnv(): PublicSupabaseConfig {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  return {
    configured: Boolean(url && key),
    supabaseUrl: url,
    supabaseAnonKey: key,
  };
}

export async function getSupabaseConfigStatus(): Promise<PublicSupabaseConfig> {
  if (cachedConfig) return cachedConfig;

  const buildEnv = readBuildTimeEnv();
  if (buildEnv.configured) {
    cachedConfig = buildEnv;
    return cachedConfig;
  }

  try {
    const res = await fetch('/api/config/public');
    if (res.ok) {
      const data = (await res.json()) as PublicSupabaseConfig;
      cachedConfig = {
        configured: Boolean(data.configured && data.supabaseUrl && data.supabaseAnonKey),
        supabaseUrl: data.supabaseUrl || '',
        supabaseAnonKey: data.supabaseAnonKey || '',
      };
      return cachedConfig;
    }
  } catch {
    // Fallback to unconfigured
  }

  cachedConfig = { configured: false, supabaseUrl: '', supabaseAnonKey: '' };
  return cachedConfig;
}

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (clientInstance) return clientInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const cfg = await getSupabaseConfigStatus();
    if (!cfg.configured) return null;
    clientInstance = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    return clientInstance;
  })();

  return initPromise;
}

export async function getAccessToken(): Promise<string | null> {
  const supabase = await getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || null;
}
