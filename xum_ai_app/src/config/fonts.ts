/**
 * Font Configuration
 *
 * Loads Inter font family for the XUM AI application.
 * Inter is optimized for UI with excellent readability at all sizes.
 */

import { useFonts } from 'expo-font';
import { Platform } from 'react-native';
import { getAppFontMap } from './fontSources';

const appFonts = getAppFontMap(Platform.OS === 'web' ? 'web' : 'native');

export function useAppFonts() {
    const [fontsLoaded] = useFonts(appFonts);
    return fontsLoaded;
}

export const FONT_FAMILIES = {
    regular: 'Inter',
    medium: 'InterMedium',
    semibold: 'InterSemiBold',
    bold: 'InterBold',
} as const;
