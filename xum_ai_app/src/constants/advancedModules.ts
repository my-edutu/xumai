import type { MaterialIcons } from '@expo/vector-icons';
import type { AdvancedModule, ContributorCatalogEntry } from '../services/advancedContributorService';
import { ScreenName } from '../types';

interface ModuleMeta {
    label: string;
    tagline: string;
    icon: keyof typeof MaterialIcons.glyphMap;
    color: string;
    short: string;
}

export const ADVANCED_MODULE_META: Record<AdvancedModule, ModuleMeta> = {
    reason: { label: 'XUM Reason', short: 'Reason', tagline: 'Solve, explain, and verify complex problems.', icon: 'psychology', color: '#c084fc' },
    agent: { label: 'XUM Agent', short: 'Agent', tagline: 'Demonstrate safe digital workflows.', icon: 'smart-toy', color: '#22d3ee' },
    robotics: { label: 'XUM Robotics', short: 'Robotics', tagline: 'Capture physical action and object movement.', icon: 'precision-manufacturing', color: '#34d399' },
    code: { label: 'XUM Code', short: 'Code', tagline: 'Write, run, and explain production-quality code.', icon: 'code', color: '#fbbf24' },
    verify: { label: 'XUM Verify', short: 'Verify', tagline: 'Check claims with reliable evidence.', icon: 'fact-check', color: '#60a5fa' },
    shield: { label: 'XUM Shield', short: 'Shield', tagline: 'Evaluate AI safety with care and consent.', icon: 'shield', color: '#fb7185' },
    synthetic: { label: 'XUM Synthetic', short: 'Synthetic', tagline: 'Rank and correct generated content.', icon: 'auto-awesome', color: '#f472b6' },
    studio: { label: 'XUM Studio', short: 'Studio', tagline: 'Create precise multimodal annotations.', icon: 'draw', color: '#a78bfa' },
};

export function moduleAccess(entry?: ContributorCatalogEntry) {
    if (!entry) return {label:'Availability unavailable', screen:null};
    if (!entry.enabled) return {label:'Currently paused', screen:null};
    if (!entry.qualified) return {label:'Qualification required', screen:ScreenName.ADVANCED_TRAINING};
    return {label:entry.available+' available '+(entry.available===1?'task':'tasks'), screen:ScreenName.ADVANCED_MARKETPLACE};
}
