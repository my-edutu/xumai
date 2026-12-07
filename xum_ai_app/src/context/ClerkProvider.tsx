/**
 * Clerk Authentication Provider
 * 
 * This wraps the app with Clerk authentication.
 * Following the official Clerk Expo documentation.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ClerkProvider as ClerkProviderBase, useUser, useAuth, useClerk, useSignIn, useSignUp, SignedIn, SignedOut } from '@clerk/clerk-expo';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';

const tokenCache = {
    async getToken(key: string) {
        try {
            return SecureStore.getItemAsync(key);
        } catch (err) {
            return null;
        }
    },
    async saveToken(key: string, value: string) {
        try {
            return SecureStore.setItemAsync(key, value);
        } catch (err) {
            return;
        }
    },
};
import { isSupabaseConfigured, setSupabaseAccessTokenProvider, supabase } from '../supabaseClient';

// Direct environment references are inlined by Metro and Vite.
const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    process.env.VITE_CLERK_PUBLISHABLE_KEY ||
    Constants.expoConfig?.extra?.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY || '';

/**
 * Connect Clerk's native session token to Supabase.
 * GoTrue's setSession requires a real refresh token, which Clerk does not
 * provide. The shared client attaches Clerk's access token to data requests
 * while retaining its legacy GoTrue auth client.
 */
const ClerkSupabaseSession: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { getToken, isLoaded: isAuthLoaded } = useAuth();
    const getTokenRef = useRef(getToken);
    const [isProviderReady, setProviderReady] = useState(!isSupabaseConfigured);
    getTokenRef.current = getToken;

    const accessTokenProvider = useMemo(
        () => async () => {
            try {
                const templateToken = await getTokenRef.current({ template: 'supabase' });
                return templateToken ?? getTokenRef.current();
            } catch {
                return getTokenRef.current();
            }
        },
        [],
    );

    useEffect(() => {
        if (!isSupabaseConfigured) {
            setProviderReady(true);
            return;
        }

        if (!isAuthLoaded) {
            setSupabaseAccessTokenProvider(null);
            setProviderReady(false);
            return;
        }

        setSupabaseAccessTokenProvider(accessTokenProvider);
        setProviderReady(true);
        return () => setSupabaseAccessTokenProvider(null);
    }, [accessTokenProvider, isAuthLoaded]);

    // Do not mount consumers until the provider is installed. This prevents a
    // child effect from issuing a request with the anon key during auth startup.
    if (isSupabaseConfigured && (!isAuthLoaded || !isProviderReady)) {
        return null;
    }

    return <>{children}</>;
};

/**
 * Sync the signed-in Clerk profile by its verified Clerk subject. The deployed
 * users table uses a text identity, so the subject is the only safe conflict
 * key; never replace a primary key by matching on a mutable email address.
 */
const ClerkSupabaseSync: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { user, isLoaded } = useUser();

    useEffect(() => {
        if (!isLoaded || !user) return;
        if (!isSupabaseConfigured) {
            console.warn('[ClerkSync] Supabase not configured – skipping user sync');
            return;
        }

        const syncUserToSupabase = async () => {
            try {
                const { error } = await supabase.from('users').upsert({
                    id: user.id,
                    email: user.primaryEmailAddress?.emailAddress || '',
                    full_name: user.fullName || user.firstName || 'Contributor',
                    avatar_url: user.imageUrl || null,
                    updated_at: new Date().toISOString(),
                }, { onConflict: 'id' });

                if (error) {
                    console.warn('[ClerkSync] Error syncing user to Supabase:', error.message);
                }
            } catch (error: unknown) {
                const message = error instanceof Error ? error.message : 'Unknown sync error';
                console.warn('[ClerkSync] Network error:', message);
            }
        };

        void syncUserToSupabase();
    }, [user, isLoaded]);

    return <>{children}</>;
};

/**
 * Error fallback when Clerk key is missing.
 * Shows a visible error instead of silently crashing from missing context.
 */
const ClerkMissingKeyFallback: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    console.error('[Clerk] Missing publishable key! Auth will not work. Check app.json extra or .env');
    return (
        <View style={missingKeyStyles.container}>
            <Text style={missingKeyStyles.emoji}>⚠️</Text>
            <Text style={missingKeyStyles.title}>Configuration Error</Text>
            <Text style={missingKeyStyles.message}>
                Authentication is not configured. Please check your environment variables and rebuild.
            </Text>
        </View>
    );
};

const missingKeyStyles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#0a0d1d', justifyContent: 'center', alignItems: 'center', padding: 32 },
    emoji: { fontSize: 48, marginBottom: 16 },
    title: { fontSize: 20, fontWeight: '700', color: '#ffffff', marginBottom: 8 },
    message: { fontSize: 14, color: 'rgba(255,255,255,0.6)', textAlign: 'center', lineHeight: 22 },
});

/**
 * Main Clerk Provider component
 * Uses the token cache from @clerk/clerk-expo/token-cache as recommended
 */
export const ClerkProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    if (!publishableKey) {
        // Render a visible error instead of bare children (which crashes useUser/useClerk hooks)
        return <ClerkMissingKeyFallback>{children}</ClerkMissingKeyFallback>;
    }

    return (
        <ClerkProviderBase publishableKey={publishableKey} tokenCache={tokenCache}>
            <ClerkSupabaseSession>
                <ClerkSupabaseSync>
                    {children}
                </ClerkSupabaseSync>
            </ClerkSupabaseSession>
        </ClerkProviderBase>
    );
};

// Re-export Clerk hooks and components for convenience
export { useUser, useAuth, useClerk, useSignIn, useSignUp, SignedIn, SignedOut };
