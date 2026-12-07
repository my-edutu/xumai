import { createClient, SupabaseClient } from '@supabase/supabase-js';
import 'react-native-url-polyfill/auto';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

// ============================================================================
// CREDENTIAL RETRIEVAL
// ============================================================================

const getSupabaseUrl = (): string => {
  // 1. Expo Metro inline (process.env.EXPO_PUBLIC_*)
  // 2. Fallback: app.json > extra (for EAS builds where .env is excluded)
  // 3. Vite env (web builds)
  return process.env.EXPO_PUBLIC_SUPABASE_URL ||
    Constants.expoConfig?.extra?.EXPO_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    'https://placeholder.supabase.co';
};

const getSupabaseAnonKey = (): string => {
  return process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
    Constants.expoConfig?.extra?.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    'placeholder-key';
};

// ============================================================================
// VALIDATION
// ============================================================================

const isValidUrl = (url: string): boolean => {
  if (!url || url.includes('placeholder')) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const isValidKey = (key: string): boolean => {
  return !!key && key.length > 20 && !key.includes('placeholder');
};

export const supabaseUrl = getSupabaseUrl();
export const supabaseAnonKey = getSupabaseAnonKey();

// Native Clerk/Supabase integration supplies Clerk's session token to data
// requests without disabling the GoTrue client used by legacy auth callers.
let clerkAccessTokenProvider: (() => Promise<string | null>) | null = null;

export function setSupabaseAccessTokenProvider(
  provider: (() => Promise<string | null>) | null
): void {
  clerkAccessTokenProvider = provider;
}

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
};

const supabaseOrigin = (() => {
  try {
    return new URL(supabaseUrl).origin;
  } catch {
    return null;
  }
})();

const SUPABASE_BEARER_PATHS = ['/rest/v1/', '/functions/v1/', '/storage/v1/'] as const;

const usesSupabaseBearer = (input: RequestInfo | URL): boolean => {
  try {
    const url = new URL(requestUrl(input), supabaseUrl);
    if (url.origin !== supabaseOrigin) return false;

    return SUPABASE_BEARER_PATHS.some(
      (path) => url.pathname === path.slice(0, -1) || url.pathname.startsWith(path),
    );
  } catch {
    return false;
  }
};

/**
 * Keep Supabase Auth enabled while attaching Clerk's bearer token to REST,
 * Storage, and Functions requests. Auth endpoints intentionally pass through
 * unchanged so sign-in, refresh, getSession, and signOut keep GoTrue behavior.
 */
const clerkAwareFetch: typeof fetch = async (input, init) => {
  const provider = clerkAccessTokenProvider;
  if (!provider || !usesSupabaseBearer(input)) {
    return fetch(input, init);
  }

  const token = await provider();
  if (!token) {
    return fetch(input, init);
  }

  const inputHeaders =
    typeof input === 'object' && input !== null && 'headers' in input
      ? (input as Request).headers
      : undefined;
  const headers = new Headers(init?.headers ?? inputHeaders);
  headers.set('Authorization', `Bearer ${token}`);

  return fetch(input, { ...init, headers });
};

const realtimeAccessToken = async (): Promise<string | null> => {
  const clerkToken = await clerkAccessTokenProvider?.() ?? null;
  if (clerkToken) return clerkToken;

  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
};

const hasValidCredentials = isValidUrl(supabaseUrl) && isValidKey(supabaseAnonKey);

if (!hasValidCredentials) {
  console.warn('[Supabase] ⚠️ Missing or invalid credentials. Check your .env file.');
}

// ============================================================================
// CLIENT INITIALIZATION
// ============================================================================

export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: clerkAwareFetch,
  },
  auth: {
    storage: Platform.OS !== 'web' ? AsyncStorage : undefined,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
  realtime: {
    accessToken: realtimeAccessToken,
  },
});

export const isSupabaseConfigured = hasValidCredentials;
