import path from 'path';
import appConfig from './app.json';
import { defineConfig, loadEnv, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const key = env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY || env.VITE_CLERK_PUBLISHABLE_KEY ||
    appConfig.extra.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const encodedHost = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(key)?.[1];
  const decoded = encodedHost ? Buffer.from(encodedHost, 'base64').toString('utf8') : '';
  const clerkHost = /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)\$$/i.exec(decoded)?.[1];
  const clerkOrigin = clerkHost ? 'https://' + clerkHost : '';
  const policy = [
    "default-src 'self' https://*.supabase.co https://*.hetzner.com",
    `script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://*.tailwindcss.com ${clerkOrigin} https://challenges.cloudflare.com https://*.protect.clerk.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.tailwindcss.com https://*.tailwindcss.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https://*.supabase.co https://img.clerk.com",
    `connect-src 'self' https://*.supabase.co https://*.hetzner.com ${clerkOrigin} https://*.protect.clerk.com:*`,
    "worker-src 'self' blob:",
    "frame-src 'self' https://challenges.cloudflare.com https://*.protect.clerk.com",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: ['user.xum.local'],
      headers: {
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'Content-Security-Policy': policy,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'X-XSS-Protection': '1; mode=block',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      }
    },
    plugins: [{
      name: 'expo-package-jsx',
      enforce: 'pre',
      async transform(code, id) {
        if (/\/node_modules\/(?:@expo\/|expo-|react-native-).*\.js$/.test(id) && /<[A-Za-z][\w.]*/.test(code)) {
          return transformWithEsbuild(code,id,{loader:'jsx',jsx:'automatic'});
        }
      },
    }, react()],
    define: {
      '__DEV__': JSON.stringify(mode !== 'production'),
      'process.env.EXPO_OS': JSON.stringify('web'),
      'process.env.NODE_ENV': JSON.stringify(mode),
      // Inline publishable Supabase/Clerk credentials for web builds. Metro inlines
      // process.env.EXPO_PUBLIC_* automatically, but Vite does not — without
      // these the web bundle ships placeholder credentials, every DB call
      // fails, and screens silently fall back to mock data.
      'process.env.EXPO_PUBLIC_SUPABASE_URL': JSON.stringify(env.EXPO_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || ''),
      'process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(env.EXPO_PUBLIC_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || ''),
      'process.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL || env.EXPO_PUBLIC_SUPABASE_URL || ''),
      'process.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY || env.EXPO_PUBLIC_SUPABASE_ANON_KEY || ''),
      'process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY': JSON.stringify(env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY || env.VITE_CLERK_PUBLISHABLE_KEY || ''),
      'process.env.VITE_CLERK_PUBLISHABLE_KEY': JSON.stringify(env.VITE_CLERK_PUBLISHABLE_KEY || ''),
      'global': 'globalThis',
    },
    resolve: {
      extensions: ['.web.tsx','.web.ts','.web.jsx','.web.js','.mjs','.js','.ts','.jsx','.tsx','.json'],
      alias: [
        { find: '@', replacement: path.resolve(__dirname, 'src') },
        { find: '@api', replacement: path.resolve(__dirname, 'api') },
        { find: '@sentry/react-native', replacement: path.resolve(__dirname, './sentry-web-shim.ts') },
        { find: /^react-native$/, replacement: path.resolve(__dirname, './react-native-web-shim.js') },
      ]
    },
    optimizeDeps: {
      esbuildOptions: {
        loader: {
          '.js': 'jsx',
        },
      },
      include: ['expo-linear-gradient', 'expo-av', 'expo-camera', 'expo-media-library', 'expo-file-system']
    },
    build: {
      commonjsOptions: {
        // Expo ships TypeScript modules containing both ESM imports and CommonJS requires.
        extensions: ['.js', '.cjs', '.ts', '.tsx'],
        transformMixedEsModules: true,
      },
      rollupOptions: {
        onwarn(warning, warn) {
          // Suppress JSX warnings in node_modules
          if (warning.code === 'PLUGIN_WARNING') return;
          warn(warning);
        }
      }
    },
  };
});
