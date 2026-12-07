import { installExpoGlobalPolyfill } from 'expo-modules-core/src/polyfill/dangerous-internal';

// Expo modules read the global runtime during ESM evaluation in standalone web bundles.
installExpoGlobalPolyfill();
