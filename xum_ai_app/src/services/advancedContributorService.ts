/**
 * XUM AI 2.0 contributor service.
 *
 * The eight advanced modules deliberately share one RPC and one assignment
 * lifecycle. Keeping the wire contract here means the workspaces can remain
 * focused on collecting high quality human input instead of duplicating
 * Supabase calls.
 */

import { File } from 'expo-file-system';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { encode } from 'base64-arraybuffer';

import { uploadAdvancedFile } from './advancedUpload';
import { isSupabaseConfigured, supabase, supabaseUrl, supabaseAnonKey } from '../supabaseClient';

export const ADVANCED_MODULES = [
    'reason',
    'agent',
    'robotics',
    'code',
    'verify',
    'shield',
    'synthetic',
    'studio',
] as const;

export type AdvancedModule = (typeof ADVANCED_MODULES)[number];
export type ContributorTokenGetter = (options?: { template?: string }) => Promise<string | null>;
export type AssignmentStatus = 'available' | 'accepted' | 'draft' | 'submitted' | 'approved' | 'rejected' | 'revision' | 'cancelled' | string;

export interface ContributorCatalogEntry {
    module: AdvancedModule;
    enabled: boolean;
    qualified: boolean;
    available: number;
    training: string;
}

export interface AdvancedTask {
    id: string;
    title: string;
    module: AdvancedModule;
    task_type?: string;
    instructions?: string;
    difficulty?: string;
    language?: string;
    reward_minor?: number;
    currency?: string;
    config?: Record<string, unknown>;
    consent_version?: string | null;
    license_version?: string | null;
    [key: string]: unknown;
}

export interface AdvancedAssignment {
    id: string;
    status: AssignmentStatus;
    task_id: string;
    task?: AdvancedTask;
    draft?: Record<string, unknown> | null;
    payload?: Record<string, unknown> | null;
    reason?: string | null;
    revision: number;
    [key: string]: unknown;
}

export interface ReviewerAssignment extends AdvancedAssignment {
    task: AdvancedTask;
    submitted_at?: string;
}

export interface TrainingQuestion {
    prompt: string;
    choices: string[];
}

export interface TrainingLesson {
    title?: string;
    body?: string;
    [key: string]: unknown;
}

export interface TrainingBundle {
    lesson: TrainingLesson | string;
    questions: TrainingQuestion[];
}

export interface AssetRegistration {
    assignment_id: string;
    path: string;
    kind: string;
}

export interface CodeStatus {
    id?: string;
    feedback?: string;
    status: 'queued' | 'running' | 'completed' | 'failed' | string;
    passed?: number;
    failed?: number;
    output?: string;
    error?: string;
    [key: string]: unknown;
}

export interface AdvancedUploadResult {
    success: boolean;
    path?: string;
    signedUrl?: string;
    error?: string;
}

export interface ContributorEarning {
    id: string;
    title: string;
    module?: AdvancedModule;
    amount_minor: number;
    currency: string;
    state: string;
    kind: string;
}

const STORAGE_BUCKET = 'advanced-assets';


function ensureSupabase(tag: string): boolean {
    if (!isSupabaseConfigured) {
        console.warn(`[${tag}] Supabase is not configured`);
        return false;
    }
    return true;
}

async function contributorToken(getToken?: ContributorTokenGetter): Promise<string> {
    if (getToken) {
        let token: string | null = null;
        try { token = await getToken({template:'supabase'}); } catch { /* Native Clerk integration uses the session token. */ }
        token ??= await getToken();
        if (token) return token;
    } else {
        const {data} = await supabase.auth.getSession();
        if (data.session) return data.session.access_token;
    }
    throw new Error('Sign in to continue this assignment.');
}

function contributorClient(getToken?: ContributorTokenGetter) {
    return createClient(supabaseUrl,supabaseAnonKey,{accessToken:()=>contributorToken(getToken)});
}

function arrayResult<T>(value: unknown): T[] {
    if (Array.isArray(value)) return value as T[];
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        for (const key of ['items', 'tasks', 'assignments', 'reviews', 'data']) {
            if (Array.isArray(record[key])) return record[key] as T[];
        }
    }
    return [];
}

async function contributorRpc<T>(
    action: string,
    data: Record<string, unknown> = {},
    getToken?: ContributorTokenGetter,
): Promise<T> {
    if (!ensureSupabase(`AdvancedContributor:${action}`)) {
        throw new Error('Supabase is not configured');
    }

    const { data: result, error } = await contributorClient(getToken).rpc('advanced_contributor_v1', {
        p_action: action,
        p_data: data,
    });

    if (error) throw new Error(error.message);
    return result as T;
}

export async function getContributorCatalog(getToken?: ContributorTokenGetter): Promise<ContributorCatalogEntry[]> {
    const result = await contributorRpc<unknown>('catalog', {}, getToken);
    return arrayResult<ContributorCatalogEntry>(result);
}

export async function getContributorEarnings(getToken?: ContributorTokenGetter): Promise<ContributorEarning[]> {
    const result = await contributorRpc<unknown>('earnings', {}, getToken);
    return arrayResult<ContributorEarning>(result);
}

export async function getAdvancedTasks(module: AdvancedModule, getToken?: ContributorTokenGetter): Promise<AdvancedTask[]> {
    const result = await contributorRpc<unknown>('tasks', { module }, getToken);
    return arrayResult<AdvancedTask>(result);
}

export interface TaskCursor { deadline:string; id:string }

export async function getAdvancedTaskPage(module: AdvancedModule, limit: number, after: TaskCursor | null, getToken?: ContributorTokenGetter): Promise<AdvancedTask[]> {
    const { data, error } = await contributorClient(getToken).rpc('advanced_task_page_v1', {
        p_module:module, p_limit:limit, p_after:after,
    });
    if (error) throw new Error(error.message);
    return arrayResult<AdvancedTask>(data);
}

export async function getMyAdvancedAssignments(module: AdvancedModule, getToken?: ContributorTokenGetter): Promise<AdvancedAssignment[]> {
    const result = await contributorRpc<unknown>('mine', { module }, getToken);
    return arrayResult<AdvancedAssignment>(result);
}

export async function acceptAdvancedTask(
    taskId: string,
    consent: boolean,
    sensitiveConsent = false,
    getToken?: ContributorTokenGetter,
): Promise<AdvancedAssignment> {
    return contributorRpc<AdvancedAssignment>('accept', {
        task_id: taskId,
        consent,
        sensitive_consent: sensitiveConsent,
    }, getToken);
}

export async function saveAdvancedDraft(
    assignmentId: string,
    revision: number,
    draft: Record<string, unknown>,
    getToken?: ContributorTokenGetter,
): Promise<AdvancedAssignment> {
    return contributorRpc<AdvancedAssignment>('save', {
        assignment_id: assignmentId,
        revision,
        draft,
    }, getToken);
}

export async function submitAdvancedPayload(
    assignmentId: string,
    revision: number,
    payload: Record<string, unknown>,
    getToken?: ContributorTokenGetter,
): Promise<AdvancedAssignment> {
    return contributorRpc<AdvancedAssignment>('submit', {
        assignment_id: assignmentId,
        revision,
        payload,
    }, getToken);
}

export async function cancelAdvancedAssignment(
    assignmentId: string,
    reason: string,
    getToken?: ContributorTokenGetter,
): Promise<AdvancedAssignment> {
    return contributorRpc<AdvancedAssignment>('cancel', { assignment_id: assignmentId, reason }, getToken);
}

export async function appealAdvancedAssignment(
    assignmentId: string,
    reason: string,
    getToken?: ContributorTokenGetter,
): Promise<AdvancedAssignment> {
    return contributorRpc<AdvancedAssignment>('appeal', { assignment_id: assignmentId, reason }, getToken);
}

export async function getAdvancedReviews(module: AdvancedModule, getToken?: ContributorTokenGetter): Promise<ReviewerAssignment[]> {
    const result = await contributorRpc<unknown>('reviews', { module }, getToken);
    return arrayResult<ReviewerAssignment>(result);
}

export async function reviewAdvancedAssignment(
    assignmentId: string,
    decision: 'approve' | 'reject' | 'revision' | 'escalate',
    reason: string,
    score: number,
    getToken?: ContributorTokenGetter,
    sensitiveConsent = false,
): Promise<AdvancedAssignment> {
    return contributorRpc<AdvancedAssignment>('review', {
        assignment_id: assignmentId,
        decision,
        sensitive_consent: sensitiveConsent,
        reason,
        score: Math.max(0, Math.min(100, Math.round(score))),
    }, getToken);
}

export async function getAdvancedTraining(module: AdvancedModule, getToken?: ContributorTokenGetter): Promise<TrainingBundle> {
    return contributorRpc<TrainingBundle>('training', { module }, getToken);
}

export async function assessAdvancedTraining(
    module: AdvancedModule,
    answers: number[],
    getToken?: ContributorTokenGetter,
): Promise<Record<string, unknown>> {
    return contributorRpc<Record<string, unknown>>('assess', { module, answers }, getToken);
}

export async function runContributorCode(
    assignmentId: string,
    source: string,
    language: string,
    getToken?: ContributorTokenGetter,
): Promise<CodeStatus> {
    return contributorRpc<CodeStatus>('run_code', { assignment_id: assignmentId, source, language }, getToken);
}

export async function getContributorCodeStatus(assignmentId: string, getToken?: ContributorTokenGetter, jobId?: string): Promise<CodeStatus> {
    return contributorRpc<CodeStatus>('code_status', {assignment_id:assignmentId, ...(jobId ? {job_id:jobId} : {})}, getToken);
}

/** Register an uploaded object after the storage transfer has completed. */
export async function registerContributorAsset(
    asset: AssetRegistration,
    getToken?: ContributorTokenGetter,
): Promise<Record<string, unknown>> {
    return contributorRpc<Record<string, unknown>>('asset', { ...asset }, getToken);
}

export async function uploadContributorAsset(
    localUri: string,
    assignmentId: string,
    fileName: string,
    kind: string,
    getToken?: ContributorTokenGetter,
): Promise<AdvancedUploadResult> {
    if (!ensureSupabase('AdvancedContributor:upload')) return { success: false, error: 'Supabase is not configured' };

    try {
        let file;
        if (/^(blob:|data:|https?:)/i.test(localUri)) {
            const response = await fetch(localUri);
            if (!response.ok) throw new Error('Unable to read the selected file.');
            file = await response.blob();
        } else {
            const local = new File(localUri);
            file = {size:local.size,type:local.type,async read(start:number,end:number) {
                const handle=local.open();
                try {
                    handle.offset=start;
                    return Uint8Array.from(handle.readBytes(end-start)).buffer;
                } finally { handle.close(); }
            }};
        }
        const path=await uploadAdvancedFile({baseUrl:supabaseUrl,bucket:STORAGE_BUCKET,folder:assignmentId,
            file,name:fileName,store:AsyncStorage,headers:async()=>({apikey:supabaseAnonKey,Authorization:'Bearer '+await contributorToken(getToken)}),
            exists:async(path)=>(await contributorRpc<{exists:boolean}>('asset_status',{assignment_id:assignmentId,path},getToken)).exists,
            register:async(path)=>{await registerContributorAsset({assignment_id:assignmentId,path,kind},getToken);},
            digest:bytes=>digest(CryptoDigestAlgorithm.SHA256,bytes),
            base64:text=>encode(Uint8Array.from(text,ch=>ch.charCodeAt(0)).buffer)});
        const signed = await getContributorAssetUrl(path, getToken);
        return { success: true, path, signedUrl: signed || undefined };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Asset upload failed' };
    }
}

export interface RecordingInspection {
    status: 'pending' | 'ready';
    result: {decodable: boolean; review_lighting?: boolean; review_motion?: boolean; review_framing?: boolean;
        width?: number; height?: number; duration_seconds?: number} | null;
}

export function getRecordingInspection(assignmentId: string, path: string, token?: ContributorTokenGetter) {
    return contributorRpc<RecordingInspection>('recording_quality', {assignment_id:assignmentId, path}, token);
}

export async function getContributorAssetUrl(path: string, getToken?: ContributorTokenGetter): Promise<string | null> {
    if (!ensureSupabase('AdvancedContributor:signed-url')) return null;
    try {
        const { data, error } = await contributorClient(getToken).storage.from(STORAGE_BUCKET).createSignedUrl(path, 300);
        if (error) throw new Error(error.message);
        return data?.signedUrl || null;
    } catch (error) {
        console.warn('[AdvancedContributor] Signed URL failed:', error);
        return null;
    }
}

export const getContributorInputUrl = async (path:string,getToken?:ContributorTokenGetter):Promise<string|null> => {
    if (!isSupabaseConfigured) return null;
    const {data,error}=await contributorClient(getToken).storage.from('advanced-inputs').createSignedUrl(path,300);
    return error ? null : data.signedUrl;
};
export const openAdvancedReview = (id:string,sensitiveConsent:boolean,getToken?:ContributorTokenGetter) =>
    contributorRpc<ReviewerAssignment>('open_review',{assignment_id:id,sensitive_consent:sensitiveConsent},getToken);

export const contributorPayloadKeys: Record<AdvancedModule, string[]> = {
    reason: ['final_answer', 'solution'],
    verify: ['verdict', 'sources', 'explanation', 'confidence'],
    synthetic: ['preferred_asset', 'ratings', 'defects'],
    code: ['language', 'source', 'explanation'],
    shield: ['category', 'severity', 'explanation', 'suggested_response'],
    agent: ['events', 'outcome'],
    robotics: ['video_path', 'duration_seconds', 'objects', 'actions'],
    studio: ['asset_id', 'image_width', 'image_height', 'annotations'],
};
