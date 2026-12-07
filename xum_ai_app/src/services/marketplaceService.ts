import { isSupabaseConfigured, supabase } from '../supabaseClient';
import { Task, TaskDifficulty, TaskType } from '../types';
import {
    FeaturedTask,
    AdminTask,
} from './types';
import { getUserTaskStats } from './taskService';
import { JudgeUnlockStats, normalizeJudgeUnlockStats } from './judgeUnlock';
import { getTaskScreen } from '../navigation/taskRouting';

export { normalizeJudgeUnlockStats } from './judgeUnlock';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function normalizeTaskType(value: unknown): TaskType | null {
    if (typeof value !== 'string') return null;
    switch (value.toLowerCase()) {
        case 'audio':
        case 'voice':
            return 'audio';
        case 'image':
        case 'video':
        case 'text':
        case 'validation':
        case 'linguasense':
        case 'rlhf':
            return value.toLowerCase() as TaskType;
        default:
            return null;
    }
}

function normalizeTaskDifficulty(value: unknown): TaskDifficulty {
    if (typeof value !== 'string') return 'Medium';
    switch (value.toLowerCase()) {
        case 'easy': return 'Easy';
        case 'hard': return 'Hard';
        default: return 'Medium';
    }
}

function numberValue(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function mapActiveTask(value: unknown): Task | null {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.title !== 'string') return null;

    const type = normalizeTaskType(value.task_type);
    const reward = numberValue(value.reward) ?? numberValue(value.reward_per_submission);
    if (!type || reward === null) return null;

    return {
        id: value.id,
        title: value.title,
        description: typeof value.description === 'string' ? value.description : '',
        reward,
        timeEstimate: typeof value.time_estimate === 'string' && value.time_estimate.trim() !== ''
            ? value.time_estimate
            : '2 min',
        difficulty: normalizeTaskDifficulty(value.difficulty),
        type,
        priority: typeof value.is_priority === 'boolean' ? value.is_priority : undefined,
        created_at: typeof value.created_at === 'string' ? value.created_at : undefined,
        expires_at: typeof value.deadline === 'string' ? value.deadline : undefined,
    };
}

// Helper to check Supabase config
const ensureSupabase = (context: string) => {
    if (!supabase) {
        console.warn(`[${context}] Supabase client not initialized`);
        return false;
    }
    return true;
};

/**
 * Get active featured promo cards
 */
export async function getFeaturedTasks(): Promise<FeaturedTask[]> {
    if (!ensureSupabase('Featured')) return [];
    try {
        const { data, error } = await supabase
            .from('featured_tasks')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true });

        if (error) {
            console.warn('[Featured] Query error:', error.message);
            return [];
        }

        return data || [];
    } catch (err: any) {
        console.warn('[Featured] Network error:', err.message);
        return [];
    }
}

/**
 * Get daily missions for the user
 */
export async function getDailyMissions(userId: string): Promise<AdminTask[]> {
    if (!ensureSupabase('Missions')) return [];
    try {
        const { data, error } = await supabase.rpc('get_daily_missions', {
            p_user_id: userId,
        });

        if (error) {
            console.warn('[Missions] RPC error:', error.message);
            return [];
        }

        return data || [];
    } catch (err: any) {
        console.warn('[Missions] Network error:', err.message);
        return [];
    }
}

/**
 * Get XUM Judge tasks with unlock status
 */
export async function getXumJudgeTasks(userId: string): Promise<AdminTask[]> {
    if (!ensureSupabase('Judge')) return [];
    try {
        const { data, error } = await supabase.rpc('get_xum_judge_tasks', {
            p_user_id: userId,
        });

        if (error) {
            console.warn('[Judge] RPC error:', error.message);
            return [];
        }

        // The RPC returns { task_data, is_unlocked }. We need to flatten it
        return (data || []).map((item: any) => ({
            ...item.task_data,
            is_unlocked: item.is_unlocked
        }));
    } catch (err: any) {
        console.warn('[Judge] Network error:', err.message);
        return [];
    }
}

/**
 * Get active tasks for the marketplace
 */
export async function getActiveTasks(): Promise<Task[]> {
    if (!ensureSupabase('ActiveTasks')) return [];
    try {
        const fetchPromise = supabase
            .from('tasks')
            .select('*')
            .eq('status', 'active');

        // 10s timeout
        const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Request timed out')), 10000)
        );

        const { data, error } = await Promise.race([fetchPromise, timeoutPromise]);

        if (error) {
            console.warn('[ActiveTasks] Query error:', error.message);
            return [];
        }

        return (Array.isArray(data) ? data : [])
            .map(mapActiveTask)
            .filter((task): task is Task => task !== null);
    } catch (err: any) {
        console.warn('[ActiveTasks] Network error:', err.message);
        return [];
    }
}

/**
 * Check if user has completed enough tasks to unlock XUM Judge
 */
export async function checkJudgeUnlock(userId: string): Promise<JudgeUnlockStats> {
    const lockedStats: JudgeUnlockStats = {
        isUnlocked: false,
        completedTasks: 0,
        requiredTasks: 0,
    };

    if (!isSupabaseConfigured || !userId) return lockedStats;

    try {
        const { data, error } = await supabase.rpc('check_judge_unlock', {
            p_user_id: userId,
        });

        if (error) {
            console.warn('[JudgeUnlock] RPC error:', error.message);
            return lockedStats;
        }

        return normalizeJudgeUnlockStats(data);
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        console.warn('[JudgeUnlock] RPC request failed:', message);
        return lockedStats;
    }
}

/**
 * Get feed tasks — merges regular tasks + active company campaigns.
 * Campaign items receive feedPriority=10 and float above regular tasks.
 */
export async function getFeedTasks(category: string = 'All'): Promise<any[]> {
    if (!ensureSupabase('Feed')) return [];

    const typeMap: Record<string, string> = {
        Voice: 'voice', Text: 'text', Image: 'image',
        Video: 'video', Validation: 'validation',
    };
    const dbType = category !== 'All' ? (typeMap[category] || category.toLowerCase()) : null;

    try {
        // ── 1. Regular tasks ──────────────────────────────────────────────
        let taskQuery = supabase
            .from('tasks')
            .select(`
                id, title, description, task_type, reward_per_submission,
                time_estimate, difficulty,
                companies:company_id ( name )
            `)
            .eq('status', 'active');

        if (dbType) taskQuery = taskQuery.eq('task_type', dbType);

        const [taskResult, campaignResult] = await Promise.allSettled([
            taskQuery.order('created_at', { ascending: false }).limit(20),
            (() => {
                let cq = supabase
                    .from('company_campaigns')
                    .select('*')
                    .eq('status', 'active')
                    .order('feed_priority', { ascending: false })
                    .order('created_at', { ascending: false })
                    .limit(10);
                if (dbType) cq = cq.eq('task_type', dbType);
                return cq;
            })(),
        ]);

        const regularTasks = taskResult.status === 'fulfilled' && !taskResult.value.error
            ? (taskResult.value.data || []).map((t: any) => ({
                id: t.id,
                type: t.task_type.charAt(0).toUpperCase() + t.task_type.slice(1),
                title: t.title,
                subtitle: t.description || t.companies?.name || 'New Task',
                reward: t.reward_per_submission,
                time: t.time_estimate || '2 min',
                difficulty: t.difficulty || 'Easy',
                icon: getTaskIcon(t.task_type),
                color: getTaskColor(t.task_type),
                screen: getTaskScreen(t.task_type),
                isCampaign: false,
                feedPriority: 0,
            }))
            : [];

        const now = new Date();
        const campaignTasks = campaignResult.status === 'fulfilled' && !campaignResult.value.error
            ? (campaignResult.value.data || []).map((c: any) => {
                const endsAt = c.ends_at ? new Date(c.ends_at) : null;
                const daysLeft = endsAt
                    ? Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / 86_400_000))
                    : (c.timeframe_days ?? 30);
                const progressPercent = c.target_count > 0
                    ? Math.round((c.completed_count / c.target_count) * 100)
                    : 0;
                const baseRate = c.base_rate_per_item ?? 0.10;
                return {
                    id: c.id,
                    type: c.task_type.charAt(0).toUpperCase() + c.task_type.slice(1),
                    title: c.title,
                    subtitle: c.description || 'Company Campaign',
                    reward: baseRate,
                    time: '2-5 min',
                    difficulty: c.quality_tier === 'premium' ? 'Hard' : c.quality_tier === 'standard' ? 'Medium' : 'Easy',
                    icon: getTaskIcon(c.task_type),
                    color: getTaskColor(c.task_type),
                    screen: getTaskScreen(c.task_type),
                    isCampaign: true,
                    feedPriority: c.feed_priority ?? 10,
                    daysLeft,
                    companyName: c.company_name || 'XUM Partner',
                    progressPercent,
                    campaignId: c.id,
                    targetCount: c.target_count,
                    completedCount: c.completed_count,
                    qualityTier: c.quality_tier,
                    regions: c.region_filter || [],
                    gradientStart: getTaskColor(c.task_type),
                    gradientEnd: getTaskColor(c.task_type),
                };
            })
            : [];

        // ── 2. Merge & sort: campaigns float first, then regular tasks ────
        const combined = [...campaignTasks, ...regularTasks];
        combined.sort((a, b) => (b.feedPriority ?? 0) - (a.feedPriority ?? 0));
        return combined;
    } catch (err: any) {
        console.warn('[Feed] Network error:', err.message);
        return [];
    }
}

// Helpers for mapping
function getTaskIcon(type: string): string {
    const map: Record<string, string> = { voice: 'mic', image: 'image', video: 'videocam', text: 'text-fields', validation: 'verified' };
    return map[type] || 'assignment';
}

function getTaskColor(type: string): string {
    const map: Record<string, string> = { voice: '#ec4899', image: '#8b5cf6', video: '#10b981', text: '#3b82f6', validation: '#f59e0b' };
    return map[type] || '#64748b';
}
