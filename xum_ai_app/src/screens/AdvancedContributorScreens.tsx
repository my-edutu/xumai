import { ADVANCED_MODULE_META, moduleAccess } from '../constants/advancedModules';
import { EvidencePreview } from '../components/EvidencePreview';
import { SourceEditor } from '../components/SourceEditor';
import { ReviewMedia } from '../components/ReviewMedia';
import { createAssignmentWriter, editableAssignment } from '../services/assignmentWriter';
import { RoboticsCapture } from '../components/RoboticsCapture';
import { desktopAssignmentUrl } from '../services/assignmentHandoff';
import { AgentWorkflow } from '../components/AgentWorkflow';
import { type WorkflowDefinition } from '../services/agentWorkflows';
import { AgentSpreadsheet } from '../components/AgentSpreadsheet';
import AdvancedStudioEditor from '../components/AdvancedStudioEditor';
/**
 * XUM AI 2.0 contributor surfaces.
 *
 * One calm, dark workspace shell makes the modules feel like one product,
 * while every module has its own evidence capture controls and payload. The
 * agent recorder intentionally listens only to controls in this workspace;
 * it never observes the user's device, passwords, or unrelated applications.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Image,
    Linking,
    Modal,
    Platform,
    ScrollView,
    Share,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';

import { useAuth } from '../context/ClerkProvider';
import { useTheme } from '../context/ThemeContext';
import { ScreenName } from '../types';
import { Button, Card } from '../components/primitives';
import { SPACING } from '../constants/designTokens';
import {
    ADVANCED_MODULES,
    AdvancedAssignment,
    AdvancedModule,
    AdvancedTask,
    CodeStatus,
    ContributorCatalogEntry,
    ContributorEarning,
    ContributorTokenGetter,
    TrainingBundle,
    acceptAdvancedTask,
    appealAdvancedAssignment,
    assessAdvancedTraining,
    cancelAdvancedAssignment,
    getAdvancedTasks,
    getAdvancedTaskPage,
    type TaskCursor,
    getAdvancedTraining,
    getAdvancedReviews,
    getContributorInputUrl,
    getContributorAssetUrl,
    getRecordingInspection,
    getContributorCatalog,
    getContributorCodeStatus,
    getContributorEarnings,
    getMyAdvancedAssignments,
    openAdvancedReview,
    reviewAdvancedAssignment,
    runContributorCode,
    saveAdvancedDraft,
    submitAdvancedPayload,
    uploadContributorAsset,
} from '../services/advancedContributorService';

export interface AdvancedContributorScreenProps {
    onNavigate: (screen: ScreenName, params?: any) => void;
    onBack?: () => void;
    session?: any;
    navigationParams?: any;
}

const money = (minor?: number, currency = 'NGN') => {
    if (typeof minor !== 'number') return '—';
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(minor / 100);
};

const moduleIcon = (module: AdvancedModule) => ADVANCED_MODULE_META[module].icon;

const useContributorToken = (): ContributorTokenGetter => {
    const { getToken } = useAuth();
    return useCallback(async (options?: { template?: string }) => {
        return options ? getToken(options) : getToken();
    }, [getToken]);
};

function moduleFromParams(value: unknown): AdvancedModule {
    return ADVANCED_MODULES.includes(value as AdvancedModule) ? value as AdvancedModule : 'reason';
}

function Shell({ children, title, subtitle, onBack, onNavigate, right }: {
    children: React.ReactNode;
    title: string;
    subtitle?: string;
    onBack?: () => void;
    onNavigate: AdvancedContributorScreenProps['onNavigate'];
    right?: React.ReactNode;
}) {
    const { theme } = useTheme();
    return (
        <View style={[styles.root, { backgroundColor: theme.background }]}>
            <View style={styles.ambientGlow} />
            <View style={[styles.topBar, { borderBottomColor: theme.border }]}>
                <View style={styles.topBarLeft}>
                    {onBack ? (
                        <TouchableOpacity accessibilityLabel="Go back" onPress={onBack} style={styles.iconButton}>
                            <MaterialIcons name="arrow-back" size={22} color={theme.text} />
                        </TouchableOpacity>
                    ) : null}
                    <View>
                        <Text style={[styles.brand, { color: theme.text }]}>XUM <Text style={{ color: '#a855f7' }}>AI</Text></Text>
                        <Text style={[styles.eyebrow, { color: theme.textSecondary }]}>{title.toUpperCase()}</Text>
                    </View>
                </View>
                <View style={styles.topBarActions}>
                    {right}
                    <TouchableOpacity accessibilityLabel="Open contributor home" onPress={() => onNavigate(ScreenName.ADVANCED_CONTRIBUTOR_HOME)} style={styles.iconButton}>
                        <MaterialIcons name="dashboard" size={20} color={theme.textSecondary} />
                    </TouchableOpacity>
                </View>
            </View>
            {subtitle ? <Text style={[styles.subtitle, { color: theme.textSecondary }]}>{subtitle}</Text> : null}
            {children}
        </View>
    );
}

function ModulePill({ module, selected, onPress }: { module: AdvancedModule; selected?: boolean; onPress: () => void }) {
    const { theme } = useTheme();
    const meta = ADVANCED_MODULE_META[module];
    return (
        <TouchableOpacity
            onPress={onPress}
            style={[styles.pill, { backgroundColor: selected ? `${meta.color}22` : theme.surface, borderColor: selected ? meta.color : theme.border }]}
        >
            <MaterialIcons name={meta.icon} size={16} color={selected ? meta.color : theme.textSecondary} />
            <Text style={[styles.pillText, { color: selected ? meta.color : theme.textSecondary }]}>{meta.short}</Text>
        </TouchableOpacity>
    );
}

function ModuleBadge({ module }: { module: AdvancedModule }) {
    const meta = ADVANCED_MODULE_META[module];
    return (
        <View style={[styles.moduleBadge, { backgroundColor: `${meta.color}20`, borderColor: `${meta.color}45` }]}>
            <MaterialIcons name={meta.icon} size={16} color={meta.color} />
            <Text style={[styles.moduleBadgeText, { color: meta.color }]}>{meta.short}</Text>
        </View>
    );
}

function ErrorNotice({ message }: { message: string }) {
    const { theme } = useTheme();
    return (
        <View style={[styles.errorNotice, { borderColor: `${theme.error}66`, backgroundColor: `${theme.error}12` }]}>
            <MaterialIcons name="info-outline" size={18} color={theme.error} />
            <Text style={[styles.errorText, { color: theme.text }]}>{message}</Text>
        </View>
    );
}

export function ContributorHomeScreen({ onNavigate }: AdvancedContributorScreenProps) {
    const { theme } = useTheme();
    const token = useContributorToken();
    const [catalog, setCatalog] = useState<ContributorCatalogEntry[]>([]);
    const [earnings, setEarnings] = useState<ContributorEarning[]>([]);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [catalogResult, earningsResult] = await Promise.all([
                getContributorCatalog(token),
                getContributorEarnings(token),
            ]);
            if (catalogResult.length) setCatalog(catalogResult);
            setEarnings(earningsResult);
        } catch (error) {
            console.warn('[AdvancedHome] Could not load catalog:', error);
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => { load(); }, [load]);

    const available = catalog.reduce((total, item) => total + (item.available || 0), 0);
    const held = earnings.filter((item) => item.state === 'held');
    const heldTotals = new Map<string,number>();
    for (const item of held) heldTotals.set(item.currency,(heldTotals.get(item.currency) ?? 0)+item.amount_minor);
    const heldDisplay = Array.from(heldTotals,([currency,minor])=>money(minor,currency)).join(' · ') || '—';

    return (
        <Shell title="Advanced contributor" subtitle="Choose a module, complete the task, and leave evidence another human can trust." onNavigate={onNavigate}>
            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                <View style={styles.heroRow}>
                    <View style={{ flex: 1 }}>
                        <Text style={[styles.heroKicker, { color: '#c084fc' }]}>WHERE THE WORLD TRAINS AI</Text>
                        <Text style={[styles.heroTitle, { color: theme.text }]}>Human intelligence,{ '\n' }made tangible.</Text>
                        <Text style={[styles.heroBody, { color: theme.textSecondary }]}>Eight focused workspaces for reasoning, agents, robotics, code, truth, safety, synthetic data, and multimodal annotation.</Text>
                    </View>
                    <View style={styles.heroOrb}><MaterialIcons name="hub" size={54} color="#e9d5ff" /></View>
                </View>

                <View style={styles.statsGrid}>
                    <StatCard label="Available now" value={loading ? '…' : String(available)} icon="bolt" color="#22d3ee" />
                    <StatCard label="Held earnings" value={loading ? '…' : heldDisplay} icon="lock-clock" color="#fbbf24" />
                    <StatCard label="Modules" value="08" icon="apps" color="#c084fc" />
                </View>

                <View style={styles.sectionHeadingRow}>
                    <View><Text style={[styles.sectionTitle, { color: theme.text }]}>Explore modules</Text><Text style={[styles.sectionHint, { color: theme.textSecondary }]}>Your qualification controls what you can accept.</Text></View>
                    <TouchableOpacity onPress={() => onNavigate(ScreenName.ADVANCED_MARKETPLACE)}><Text style={[styles.linkText, { color: '#c084fc' }]}>All tasks</Text></TouchableOpacity>
                </View>

                <View style={styles.moduleGrid}>
                    {ADVANCED_MODULES.map((module) => {
                        const item = catalog.find((entry) => entry.module === module);
                        const meta = ADVANCED_MODULE_META[module];
                        const access = moduleAccess(item);
                        const locked = access.screen !== ScreenName.ADVANCED_MARKETPLACE;
                        return (
                            <TouchableOpacity key={module} disabled={!access.screen} onPress={() => access.screen && onNavigate(access.screen, {module})} activeOpacity={0.84} style={[styles.moduleCard, { backgroundColor: theme.surface, borderColor: `${meta.color}45` }]}>
                                <View style={[styles.moduleIcon, { backgroundColor: `${meta.color}22` }]}><MaterialIcons name={meta.icon} size={24} color={meta.color} /></View>
                                <Text style={[styles.moduleTitle, { color: theme.text }]}>{meta.label}</Text>
                                <Text style={[styles.moduleTagline, { color: theme.textSecondary }]} numberOfLines={2}>{meta.tagline}</Text>
                                <View style={styles.moduleFooter}><Text style={[styles.moduleAvailability, { color: locked ? theme.textTertiary : meta.color }]}>{access.label}</Text><MaterialIcons name={locked ? 'lock-outline' : 'arrow-forward'} size={16} color={locked ? theme.textTertiary : meta.color} /></View>
                            </TouchableOpacity>
                        );
                    })}
                </View>

                <View style={styles.actionRow}>
                    <Button fullWidth leftIcon="rate-review" onPress={() => onNavigate(ScreenName.ADVANCED_REVIEWS)} style={{ flex: 1 }}>Review work</Button>
                    <Button fullWidth variant="outline" leftIcon="school" onPress={() => onNavigate(ScreenName.ADVANCED_TRAINING, { module: 'reason' })} style={{ flex: 1 }}>Training</Button>
                </View>

                {held.length > 0 ? <Card title="Earnings are protected" subtitle="Held until the launch controls allow release."><View style={styles.inlineRow}><MaterialIcons name="lock" size={18} color="#fbbf24" /><Text style={[styles.cardBody, { color: theme.textSecondary }]}>{held.length} advanced submissions are held for quality review. Current held value: {heldDisplay}.</Text></View></Card> : null}
            </ScrollView>
        </Shell>
    );
}

function StatCard({ label, value, icon, color }: { label: string; value: string; icon: keyof typeof MaterialIcons.glyphMap; color: string }) {
    const { theme } = useTheme();
    return <View style={[styles.statCard, { backgroundColor: theme.surface, borderColor: theme.border }]}><MaterialIcons name={icon} size={18} color={color} /><Text style={[styles.statValue, { color: theme.text }]}>{value}</Text><Text style={[styles.statLabel, { color: theme.textSecondary }]}>{label}</Text></View>;
}

export function AdvancedMarketplaceScreen({ onNavigate, onBack, navigationParams }: AdvancedContributorScreenProps) {
    const { theme } = useTheme();
    const token = useContributorToken();
    const [module, setModule] = useState<AdvancedModule>(moduleFromParams(navigationParams?.module));
    const [tasks, setTasks] = useState<AdvancedTask[]>([]);
    const [mine, setMine] = useState<AdvancedAssignment[]>([]);
    const [loading, setLoading] = useState(true);
    const [message, setMessage] = useState('');
    const [filter, setFilter] = useState('');
    const latestLoad = useRef(0);
    const [history, setHistory] = useState<TaskCursor[]>([]);
    const [next, setNext] = useState<TaskCursor | null>(null);
    const pageSize = 40;

    const load = useCallback(async () => {
        const request = ++latestLoad.current;
        setLoading(true);
        try {
            const [taskResult, mineResult] = await Promise.all([module === 'studio'
                ? getAdvancedTaskPage(module, pageSize + 1, history[history.length - 1] ?? null, token)
                : getAdvancedTasks(module, token), getMyAdvancedAssignments(module, token)]);
            if (request !== latestLoad.current) return;
            setMessage('');
            const visibleOffers=module==='studio' ? taskResult.slice(0,pageSize) : taskResult;
            const last=visibleOffers[visibleOffers.length-1];
            setNext(module==='studio' && taskResult.length>pageSize && typeof last?.deadline==='string'
                ? {id:last.id,deadline:last.deadline} : null);
            const offers = new Set(visibleOffers.map(t=>t.id));
            const current = new Map<string,AdvancedAssignment>();
            // The server returns newest first. A released place can be offered again.
            for (const entry of mineResult) {
                if (!entry.task || current.has(entry.task_id)) continue;
                if (offers.has(entry.task_id) && ['expired','cancelled'].includes(entry.status)) continue;
                current.set(entry.task_id,entry);
            }
            setMine([...current.values()]);
            const byId = new Map(visibleOffers.map((task) => [task.id, task]));
            current.forEach((assignment) => {
                if (assignment.task && assignment.task.module === module) byId.set(assignment.task.id, assignment.task);
            });
            setTasks(Array.from(byId.values()));
        } catch (error) {
            if (request !== latestLoad.current) return;
            setMine([]);setNext(null);
            console.warn('[AdvancedMarketplace] Could not load tasks:', error);
            setTasks([]);
            setMessage('Task service unavailable. No assignments are being shown until the queue reconnects.');
        } finally { if (request === latestLoad.current) setLoading(false); }
    }, [module, token, history]);

    useEffect(() => {
        setFilter('');setTasks([]);setMine([]);
        void load();
        return ()=>{latestLoad.current++;};
    },[load]);
    const filterLabel = module==='code' ? 'Programming language' : module==='reason' ? 'Subject' : '';
    const group = (task: AdvancedTask) => module==='code' ? String(task.config?.language || '') :
        String(task.config?.subject || task.config?.category || task.task_type || '');
    const options = Array.from(new Set(tasks.map(group).filter(Boolean))).sort();
    const visible = filter && filterLabel ? tasks.filter(t=>group(t)===filter) : tasks;
    const activeMine = useMemo(() => new Map(mine.map((assignment) => [assignment.task_id, assignment])), [mine]);
    const offersScroll=useRef<ScrollView>(null);
    function changePage(cursors:TaskCursor[]) {
        if(loading)return;
        setLoading(true);
        setTasks([]);
        setNext(null);
        setHistory(cursors);
        offersScroll.current?.scrollTo({y:0,animated:false});
    }

    return (
        <Shell title="Task marketplace" subtitle="Every card shows reward, difficulty, and the evidence the reviewer expects." onBack={onBack} onNavigate={onNavigate}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>{ADVANCED_MODULES.map((item) => <ModulePill key={item} module={item} selected={module === item} onPress={() => {if(item!==module){setHistory([]);setNext(null);setModule(item);}}} />)}</ScrollView>
            <ScrollView ref={offersScroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                <View style={styles.sectionHeadingRow}><View><Text style={[styles.sectionTitle, { color: theme.text }]}>{ADVANCED_MODULE_META[module].label}</Text><Text style={[styles.sectionHint, { color: theme.textSecondary }]}>{ADVANCED_MODULE_META[module].tagline}</Text></View><TouchableOpacity onPress={load}><MaterialIcons name="refresh" size={20} color={theme.textSecondary} /></TouchableOpacity></View>
                {!!filterLabel && options.length>0 && <View>
                    <Text style={[styles.fieldLabel,{color:theme.textSecondary}]}>{filterLabel}</Text>
                    <View style={styles.chipWrap}>{['',...options].map(option=><TouchableOpacity key={option}
                        accessibilityRole="button" accessibilityState={{selected:filter===option}}
                        onPress={()=>setFilter(option)} style={[styles.segment,{borderColor:filter===option?theme.primary:theme.border}]}>
                        <Text style={{color:filter===option?theme.primary:theme.text}}>{option?option.replace(/_/g,' '):'All'}</Text>
                    </TouchableOpacity>)}</View>
                </View>}
                {message ? <ErrorNotice message={message} /> : null}
                {loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 30 }} /> : null}
                {!loading && tasks.length === 0 ? <Card><Text style={[styles.cardBody, { color: theme.textSecondary }]}>No tasks are available for this module yet. Check again soon.</Text></Card> : null}
                {visible.map((task) => {
                    const assignment = activeMine.get(task.id);
                    return <TaskCard key={task.id} task={task} assignment={assignment} onPress={() => onNavigate(ScreenName.ADVANCED_TASK, { task, assignment })} />;
                })}
                {module==='studio' && !loading && (history.length>0 || next) ? <View style={styles.chipWrap}>
                    {history.length>0 && <Button onPress={()=>changePage(history.slice(0,-1))}>Previous tasks</Button>}
                    {next && <Button onPress={()=>changePage([...history,next])}>Next tasks</Button>}
                </View> : null}
            </ScrollView>
        </Shell>
    );
}

function TaskCard({ task, assignment, onPress }: { task: AdvancedTask; assignment?: AdvancedAssignment; onPress: () => void }) {
    const { theme } = useTheme();
    return <TouchableOpacity onPress={onPress} activeOpacity={0.86} style={[styles.taskCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.taskCardTop}><ModuleBadge module={task.module} /><Text style={[styles.reward, { color: '#fbbf24' }]}>{money(task.reward_minor, task.currency)}</Text></View>
        <Text style={[styles.taskTitle, { color: theme.text }]}>{task.title}</Text>
        <Text style={[styles.taskInstructions, { color: theme.textSecondary }]} numberOfLines={2}>{task.instructions || 'Follow the instructions and leave a clear, reviewable submission.'}</Text>
        <View style={styles.taskMeta}><Text style={[styles.metaText, { color: theme.textSecondary }]}>{task.difficulty || 'Standard'}</Text><Text style={[styles.metaDot, { color: theme.textTertiary }]}>•</Text><Text style={[styles.metaText, { color: theme.textSecondary }]}>{task.language || 'en'}</Text><View style={{ flex: 1 }} />{assignment ? <Text style={[styles.statusText, { color: assignment.status === 'submitted' ? '#34d399' : '#fbbf24' }]}>{assignment.status}</Text> : <MaterialIcons name="arrow-forward" size={18} color={theme.textSecondary} />}</View>
    </TouchableOpacity>;
}

export function AdvancedTrainingScreen({ onNavigate, onBack, navigationParams }: AdvancedContributorScreenProps) {
    const { theme } = useTheme();
    const token = useContributorToken();
    const [module, setModule] = useState<AdvancedModule>(moduleFromParams(navigationParams?.module));
    const [training, setTraining] = useState<TrainingBundle | null>(null);
    const [answers, setAnswers] = useState<number[]>([]);
    const [loading, setLoading] = useState(true);
    const [result, setResult] = useState<Record<string, unknown> | null>(null);
    const [message, setMessage] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        setResult(null);
        setAnswers([]);
        setMessage('');
        try {
            const remote = await getAdvancedTraining(module, token);
            setTraining(remote?.questions ? remote : null);
        } catch (error) {
            console.warn('[AdvancedTraining] Could not load training:', error);
            setTraining(null);
            setMessage('Training is unavailable for this module right now.');
        } finally { setLoading(false); }
    }, [module, token]);

    useEffect(() => { load(); }, [load]);
    const lesson = training?.lesson;

    return <Shell title="Module training" subtitle="Qualification is a short calibration, not a hidden test." onBack={onBack} onNavigate={onNavigate}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>{ADVANCED_MODULES.map((item) => <ModulePill key={item} module={item} selected={module === item} onPress={() => setModule(item)} />)}</ScrollView>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {loading ? <ActivityIndicator color={theme.primary} /> : null}
            {!loading && message ? <ErrorNotice message={message} /> : null}
            {!loading && training ? <>
                <Card title={typeof lesson === 'string' ? 'Read before starting' : lesson?.title || 'Read before starting'}>
                    <Text style={[styles.cardBody, { color: theme.textSecondary }]}>{typeof lesson === 'string' ? lesson : lesson?.body || 'Use the evidence fields exactly as requested.'}</Text>
                </Card>
                {training.questions.map((question, questionIndex) => <View key={`${question.prompt}-${questionIndex}`} style={[styles.questionCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Text style={[styles.questionPrompt, { color: theme.text }]}>{questionIndex + 1}. {question.prompt}</Text>
                    <View style={{ gap: 8 }}>{question.choices.map((choice, choiceIndex) => <TouchableOpacity key={choice} onPress={() => setAnswers((previous) => { const next = [...previous]; next[questionIndex] = choiceIndex; return next; })} style={[styles.choice, { borderColor: answers[questionIndex] === choiceIndex ? '#c084fc' : theme.border, backgroundColor: answers[questionIndex] === choiceIndex ? '#c084fc18' : theme.background }]}><View style={[styles.radio, { borderColor: answers[questionIndex] === choiceIndex ? '#c084fc' : theme.textTertiary }]}>{answers[questionIndex] === choiceIndex ? <View style={styles.radioFill} /> : null}</View><Text style={[styles.choiceText, { color: theme.text }]}>{choice}</Text></TouchableOpacity>)}</View>
                </View>)}
                {result ? <View style={[styles.successNotice, { backgroundColor: '#34d39914', borderColor: '#34d39955' }]}><MaterialIcons name="verified" size={20} color="#34d399" /><Text style={[styles.cardBody, { color: theme.text }]}>{String(result.message || 'Assessment submitted. Your qualification will update after review.')}</Text></View> : null}
                <Button fullWidth disabled={answers.length !== training.questions.length} onPress={async () => { try { const assessment = await assessAdvancedTraining(module, answers, token); setResult(assessment); } catch (error) { Alert.alert('Assessment unavailable', error instanceof Error ? error.message : 'Please try again.'); } }}>Submit assessment</Button>
            </> : null}
        </ScrollView>
    </Shell>;
}

export function AdvancedReviewsScreen({ onNavigate, onBack }: AdvancedContributorScreenProps) {
    const { theme } = useTheme();
    const token = useContributorToken();
    const [module, setModule] = useState<AdvancedModule>('reason');
    const [reviews, setReviews] = useState<AdvancedAssignment[]>([]);
    const [selected, setSelected] = useState<AdvancedAssignment | null>(null);
    const [decision, setDecision] = useState<'approve' | 'reject' | 'revision' | 'escalate'>('approve');
    const [reason, setReason] = useState('');
    const [score, setScore] = useState('90');
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [opening, setOpening] = useState(false);
    const [pendingReview, setPendingReview] = useState<AdvancedAssignment | null>(null);
    const [reviewConsentOpen, setReviewConsentOpen] = useState(false);
    const [sensitiveConsent, setSensitiveConsent] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try { setReviews(await getAdvancedReviews(module, token)); } catch (error) { console.warn('[AdvancedReviews] Could not load reviews:', error); setReviews([]); }
        finally { setLoading(false); }
    }, [module, token]);
    useEffect(() => { load(); }, [load]);

    const submitReview = async () => {
        if (!selected) return;
        setSubmitting(true);
        try { await reviewAdvancedAssignment(selected.id, decision, reason.trim(), Number(score) || 0, token, sensitiveConsent); setSelected(null); setReason(''); setSensitiveConsent(false); await load(); }
        catch (error) { Alert.alert('Review not saved', error instanceof Error ? error.message : 'Please try again.'); }
        finally { setSubmitting(false); }
    };

    return <Shell title="Review queue" subtitle="Independent review protects both contributors and the dataset." onBack={onBack} onNavigate={onNavigate}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow}>{ADVANCED_MODULES.map((item) => <ModulePill key={item} module={item} selected={module === item} onPress={() => { setModule(item); setSelected(null); }} />)}</ScrollView>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <View style={styles.sectionHeadingRow}><View><Text style={[styles.sectionTitle, { color: theme.text }]}>{ADVANCED_MODULE_META[module].label} reviews</Text><Text style={[styles.sectionHint, { color: theme.textSecondary }]}>Review only work you are qualified to assess.</Text></View><TouchableOpacity onPress={load}><MaterialIcons name="refresh" size={20} color={theme.textSecondary} /></TouchableOpacity></View>
            {loading ? <ActivityIndicator color={theme.primary} /> : null}
            {!loading && reviews.length === 0 ? <Card><Text style={[styles.cardBody, { color: theme.textSecondary }]}>No eligible submissions in this queue.</Text></Card> : null}
            {reviews.map((review) => <TouchableOpacity key={review.id} disabled={opening} onPress={async () => {
                const sensitive = Boolean((review.task?.config as Record<string, unknown> | undefined)?.sensitive || module === 'shield');
                if (sensitive) { setPendingReview(review); setReviewConsentOpen(true); return; }
                setOpening(true);
                try { setSelected(await openAdvancedReview(review.id, false, token)); }
                catch (error) { Alert.alert('Review unavailable', error instanceof Error ? error.message : 'Please try again.'); }
                finally { setOpening(false); }
            }} style={[styles.reviewRow, { backgroundColor: theme.surface, borderColor: theme.border }]}><View style={{ flex: 1 }}><Text style={[styles.taskTitle, { color: theme.text }]}>{review.task?.title || review.task_id}</Text><Text style={[styles.metaText, { color: theme.textSecondary }]}>{review.task?.difficulty || 'Standard'} · Revision {review.revision}</Text></View><MaterialIcons name="chevron-right" size={20} color={theme.textSecondary} /></TouchableOpacity>)}
            {selected ? <Card title="Reviewer decision" subtitle={selected.task?.title || selected.task_id}>
                {selected.task?.module==='code' && <CodeReviewInput task={selected.task} checks={selected.checks}/>}
                <ReviewMedia key={selected.id} assignment={selected} token={token}/>
                {selected.payload ? <View style={[styles.reviewEvidence, { borderColor: theme.border, backgroundColor: theme.background }]}><Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>Submitted evidence</Text><Text selectable style={[styles.evidenceText, { color: theme.text }]}>{JSON.stringify(selected.payload, null, 2)}</Text></View> : null}
                <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>Decision</Text>
                <View style={styles.segmentRow}>{(['approve', 'reject', 'revision', 'escalate'] as const).map((item) => <TouchableOpacity key={item} onPress={() => setDecision(item)} style={[styles.segment, { borderColor: decision === item ? '#c084fc' : theme.border, backgroundColor: decision === item ? '#c084fc18' : theme.background }]}><Text style={[styles.segmentText, { color: decision === item ? '#c084fc' : theme.textSecondary }]}>{item}</Text></TouchableOpacity>)}</View>
                <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>Score (0–100)</Text><TextInput keyboardType="number-pad" value={score} onChangeText={setScore} style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]} />
                <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>Reason</Text><TextInput multiline value={reason} onChangeText={setReason} placeholder="Explain the decision for the next reviewer." placeholderTextColor={theme.textTertiary} style={[styles.input, styles.multiline, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]} />
                <View style={styles.actionRow}><Button loading={submitting} onPress={submitReview} style={{ flex: 1 }}>Save review</Button><Button variant="ghost" onPress={() => setSelected(null)} style={{ flex: 1 }}>Close</Button></View>
            </Card> : null}
        </ScrollView>
        <ReviewConsentModal visible={reviewConsentOpen} title={pendingReview?.task?.title || pendingReview?.task_id || 'Sensitive review'} consent={sensitiveConsent} setConsent={setSensitiveConsent} onClose={() => { setReviewConsentOpen(false); setPendingReview(null); setSensitiveConsent(false); }} onAccept={async () => {
            if (!pendingReview) return;
            setOpening(true);
            try { setSelected(await openAdvancedReview(pendingReview.id, true, token)); setReviewConsentOpen(false); setPendingReview(null); }
            catch (error) { Alert.alert('Review unavailable', error instanceof Error ? error.message : 'Please try again.'); }
            finally { setOpening(false); }
        }} />
    </Shell>;
}

export function AdvancedTaskScreen({ onNavigate, onBack, navigationParams }: AdvancedContributorScreenProps) {
    const { theme } = useTheme();
    const token = useContributorToken();
    const initialTask = navigationParams?.task as AdvancedTask | undefined;
    const initialAssignment = navigationParams?.assignment as AdvancedAssignment | undefined;
    const [task, setTask] = useState<AdvancedTask | null>(initialTask || initialAssignment?.task || null);
    const [assignment, setAssignment] = useState<AdvancedAssignment | null>(initialAssignment || null);
    const [loading, setLoading] = useState(!(initialTask || initialAssignment?.task));
    const [consentOpen, setConsentOpen] = useState(!initialAssignment);
    const [consent, setConsent] = useState(Boolean(initialAssignment && initialAssignment.status !== 'available'));
    const [sensitiveConsent, setSensitiveConsent] = useState(Boolean((initialAssignment as any)?.sensitive_consent));
    const [submitting, setSubmitting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');
    const [mediaRefresh,setMediaRefresh] = useState(0);
    const [inputAssetUrl, setInputAssetUrl] = useState<string | null>(null);
    const [inputAssetUrls, setInputAssetUrls] = useState<Record<string, string | null>>({});
    const [payload, setPayload] = useState<Record<string, unknown>>(navigationParams?.assignment?.draft ?? navigationParams?.assignment?.payload ?? {});
    const [draftTouched, setDraftTouched] = useState(false);
    const [codeStatus, setCodeStatus] = useState<CodeStatus | null>(null);
    const [appealReason, setAppealReason] = useState('');

    const module = task?.module || 'reason';
    const config = (task?.config || {}) as Record<string, any>;
    const isSensitive = Boolean(config.sensitive || module === 'shield');
    const workspaceUnlocked = Boolean(assignment && !consentOpen && consent && (!isSensitive || sensitiveConsent));
    const assignmentClosed = Boolean(assignment && !editableAssignment(assignment.status));
    const roboticsIncomplete = module === 'robotics' && (!String(payload.video_path || '') || !(Number(payload.duration_seconds) > 0));
    const tokenRef = useRef(token);
    tokenRef.current = token;
    const write = useMemo(() => assignment ? createAssignmentWriter(assignment, (operation, revision, data) =>
        (operation === 'save' ? saveAdvancedDraft : submitAdvancedPayload)(assignment.id, revision, data, tokenRef.current)) : null,
        [assignment?.id]);
    const activeRun = useRef(0);
    const currentDraft = useRef(payload);
    currentDraft.current = payload;
    const persist = useCallback(async (operation: 'save' | 'submit', data: Record<string, unknown>) => {
        if (!write) throw new Error('Open an assignment before saving.');
        const updated = await write(operation, data);
        setAssignment(updated);
        if (data === currentDraft.current) setDraftTouched(false);
        return updated;
    }, [write]);

    // A mine() assignment already represents an accepted task. Restore the
    // consent recorded by the server, while requiring explicit re-consent
    // before revealing sensitive Shield material when it is absent.
    useEffect(() => {
        if (!assignment || !task) return;
        const accepted = assignment.status !== 'available' && assignment.status !== 'cancelled';
        const explicitSensitive = Boolean((assignment as any).sensitive_consent);
        setConsent(accepted);
        setSensitiveConsent(explicitSensitive);
        setConsentOpen(assignment.status !== 'cancelled' && (!accepted || (isSensitive && !explicitSensitive)));
    }, [assignment?.id, assignment?.status, (assignment as any)?.sensitive_consent, isSensitive, task?.id]);

    useEffect(() => {
        if (initialTask || initialAssignment?.task) return;
        let live=true;
        async function load() {
            const requestedModule=moduleFromParams(navigationParams?.module);
            try {
                if (navigationParams?.resumeAssignmentId) {
                    const mine=await getMyAdvancedAssignments(requestedModule,token);
                    const match=mine.find(a=>a.id===navigationParams.resumeAssignmentId);
                    if (!live) return;
                    if (!match?.task) {setTask(null);return;}
                    setPayload(match.draft ?? match.payload ?? {});
                    const accepted = match.status !== 'available' && match.status !== 'cancelled';
                    const explicitSensitive = Boolean((match as any).sensitive_consent);
                    setTask(match.task);setAssignment(match);setConsent(accepted);setSensitiveConsent(explicitSensitive);setConsentOpen(accepted && match.task.module === 'shield' && !explicitSensitive);
                } else {
                    const tasks=await getAdvancedTaskPage(requestedModule,1,null,token);
                    if(live)setTask(tasks[0] ?? null);
                }
            } catch { if(live)setTask(null); }
            finally { if(live)setLoading(false); }
        }
        void load();
        return ()=>{live=false;};
    }, [initialTask, initialAssignment?.task, navigationParams?.module,navigationParams?.resumeAssignmentId,token]);

    useEffect(() => {
        setInputAssetUrl(null);
        const inputPath = config.input_path || config.asset_path || config.source_path || config.input_asset_path || config.input_media_path || config.path;
        if (!inputPath || !workspaceUnlocked) return;
        let live = true;
        getContributorInputUrl(String(inputPath), token).then((url) => { if (live) setInputAssetUrl(url); }).catch((error) => console.warn('[AdvancedTask] Input asset unavailable:', error));
        return () => { live = false; };
    }, [config.path, config.asset_path, config.input_path, config.source_path, config.input_asset_path, config.input_media_path, assignment?.id, workspaceUnlocked, mediaRefresh, token]);

    useEffect(() => {
        setInputAssetUrls({});
        if (!workspaceUnlocked) return;
        const configured = [
            ...(Array.isArray(config.assets) ? config.assets.map((asset: any, index: number) => ({ key: String(asset?.id ?? asset?.asset_id ?? index), path: asset?.path || asset?.input_path || asset?.url || asset?.preview_url || asset })) : []),
            { key: 'a', path: config.image_a || config.asset_a },
            { key: 'b', path: config.image_b || config.asset_b },
        ].filter((asset) => typeof asset.path === 'string' && asset.path.length > 0);
        if (!configured.length) return;
        let live = true;
        Promise.all(configured.map(async ({ key, path }) => {
            const url = /^https?:\/\//i.test(path) ? path : await getContributorInputUrl(String(path), token);
            return [key, url] as const;
        })).then((entries) => { if (live) setInputAssetUrls(Object.fromEntries(entries)); }).catch((error) => console.warn('[AdvancedTask] Synthetic assets unavailable:', error));
        return () => { live = false; };
    }, [config.assets, config.asset_a, config.asset_b, config.image_a, config.image_b, assignment?.id, workspaceUnlocked, mediaRefresh, token]);

    const updatePayload = useCallback((next: Record<string, unknown>) => {
        if (next.source !== currentDraft.current.source) {activeRun.current++;setCodeStatus(null);}
        currentDraft.current = next;
        setPayload(next);
        setDraftTouched(true);
    }, []);
    useEffect(() => {
        if (!draftTouched || !assignment || !editableAssignment(assignment.status) || submitting) return;
        const timer = setTimeout(async () => {
            try {
                await persist('save', payload);
                if (payload === currentDraft.current) setMessage('Draft autosaved.');
            } catch (error) {
                setMessage(error instanceof Error ? error.message : 'Draft could not be saved.');
            }
        }, 1200);
        return () => clearTimeout(timer);
    }, [assignment?.id, assignment?.status, draftTouched, payload, submitting, persist]);
    const attachAsset = useCallback(async (uri: string, fileName: string, kind: string): Promise<string | null> => {
        if (!assignment) return null;
        const result = await uploadContributorAsset(uri, assignment.id, fileName, kind, token);
        if (!result.success) { setMessage(result.error || 'Upload failed'); return null; }
        setMessage('Asset uploaded securely.');
        return result.path || null;
    }, [assignment, token]);

    const accept = async () => {
        if (!task || !consent || (isSensitive && !sensitiveConsent)) return;
        // Resuming an owned assignment must not claim a second task. The
        // consent sheet is also used as the explicit Shield re-consent gate.
        if (assignment && assignment.status !== 'available') {
            setConsentOpen(false);
            setMessage(isSensitive ? 'Sensitive content unlocked for this session.' : 'Consent confirmed for this assignment.');
            return;
        }
        setSubmitting(true);
        try {
            const created = await acceptAdvancedTask(task.id, consent, sensitiveConsent, token);
            setAssignment(created);
            if (created.task) setTask(created.task);
            setPayload(created.draft ?? created.payload ?? payload);
            setConsent(true);
            setSensitiveConsent(Boolean((created as any).sensitive_consent) || sensitiveConsent);
            setConsentOpen(false);
            setMessage('Assignment accepted. Changes save automatically.');
        } catch (error) {
            Alert.alert('Task unavailable', error instanceof Error ? error.message : 'Please try again.');
        } finally { setSubmitting(false); }
    };

    const saveDraft = async () => {
        if (!assignment || !editableAssignment(assignment.status) || !workspaceUnlocked) return;
        setSaving(true);
        try {
            await persist('save', currentDraft.current);
            setMessage('Draft saved.');
        } catch (error) {
            Alert.alert('Draft not saved', error instanceof Error ? error.message : 'Please try again.');
        } finally { setSaving(false); }
    };

    const continueOnDesktop = async () => {
        if (!assignment || !task || saving || !editableAssignment(assignment.status) || !workspaceUnlocked) return;
        setSaving(true);
        try {
            await persist('save', currentDraft.current);
            const origin=Platform.OS==='web'?window.location.origin:'https://app.xumai.app';
            const url=desktopAssignmentUrl(origin,{assignmentId:assignment.id,module:task.module});
            if(Platform.OS==='web' && navigator.clipboard) {
                await navigator.clipboard.writeText(url);setMessage('Draft saved. Desktop link copied.');
            } else if(Platform.OS==='web') {
                setMessage('Open this link on your desktop: '+url);
            } else {
                await Share.share({message:'Continue this XUM assignment on your desktop: '+url});
            }
        } catch(error) {
            setMessage(error instanceof Error?error.message:'Desktop continuation is unavailable.');
        } finally {setSaving(false);}
    };

    const submit = async () => {
        if (!assignment || !task || !editableAssignment(assignment.status) || !workspaceUnlocked) return;
        // Stop the delayed autosave before queueing submit. The assignment
        // writer still serializes any request already in flight by revision.
        setDraftTouched(false);
        setSubmitting(true);
        try {
            await persist('submit', currentDraft.current);
            setMessage('Submitted for validation.');
        } catch (error) {
            setDraftTouched(true);
            Alert.alert('Submission not sent', error instanceof Error ? error.message : 'Please try again.');
        } finally { setSubmitting(false); }
    };

    const cancel = () => {
        if (!assignment) return;
        Alert.alert('Cancel assignment?', 'Your draft will remain in the audit history and this assignment will leave your active queue.', [
            { text: 'Keep working', style: 'cancel' },
            { text: 'Cancel assignment', style: 'destructive', onPress: async () => {
                try {
                    const updated = await cancelAdvancedAssignment(assignment.id, 'Contributor cancelled from workspace', token);
                    setAssignment({ ...assignment, ...updated });
                    setDraftTouched(false);
                    setConsentOpen(false);
                    setMessage('Assignment cancelled.');
                }
                catch (error) { Alert.alert('Could not cancel', error instanceof Error ? error.message : 'Please try again.'); }
            } },
        ]);
    };

    const appeal = async () => {
        if (!assignment || !appealReason.trim()) return;
        try {
            await appealAdvancedAssignment(assignment.id, appealReason.trim(), token);
            setAppealReason('');
            setMessage('Appeal submitted for review.');
        }
        catch (error) { Alert.alert('Appeal not sent', error instanceof Error ? error.message : 'Please try again.'); }
    };

    const runCode = async (source: string, language: string) => {
        if (!assignment) return;
        const request = ++activeRun.current;
        setCodeStatus({status:'queued'});
        try {
            const queued = await runContributorCode(assignment.id, source, language, token);
            if (request === activeRun.current) setCodeStatus(queued);
        } catch (error) {
            if (request === activeRun.current) setCodeStatus({status:'failed',error:error instanceof Error ? error.message : 'Runner unavailable'});
        }
    };
    useEffect(() => {
        const assignmentId=assignment?.id, job=codeStatus?.id;
        if (!assignmentId || !job || !['queued','running'].includes(codeStatus.status)) return;
        let live=true, delay=1000;
        let timer: ReturnType<typeof setTimeout>;
        async function poll() {
            try {
                const next=await getContributorCodeStatus(assignmentId!,token,job);
                if (!live) return;
                setCodeStatus(next);
                if (!['queued','running'].includes(next.status)) return;
            } catch {if (!live) return;}
            delay=Math.min(10000,delay*1.5);
            timer=setTimeout(poll,delay);
        }
        timer=setTimeout(poll,delay);
        return ()=>{live=false;clearTimeout(timer);};
    },[assignment?.id,codeStatus?.id,codeStatus?.status,token]);

    if (loading) return <Shell title="Task" onBack={onBack} onNavigate={onNavigate}><View style={styles.center}><ActivityIndicator color={theme.primary} /><Text style={[styles.cardBody, { color: theme.textSecondary, marginTop: 12 }]}>Loading task…</Text></View></Shell>;
    if (!task) return <Shell title="Task unavailable" onBack={onBack} onNavigate={onNavigate}><View style={styles.center}><MaterialIcons name="inventory-2" size={36} color={theme.textTertiary} /><Text style={[styles.taskHeaderTitle, { color: theme.text, textAlign: 'center', marginTop: 14 }]}>No task was assigned</Text><Text style={[styles.cardBody, { color: theme.textSecondary, textAlign: 'center', marginTop: 8 }]}>The assignment may have expired or the task service is temporarily unavailable.</Text><Button variant="outline" onPress={onBack} style={{ marginTop: 18 }}>Return to queue</Button></View></Shell>;

    return <Shell title={ADVANCED_MODULE_META[module].label} subtitle={task.instructions || ADVANCED_MODULE_META[module].tagline} onBack={onBack} onNavigate={onNavigate} right={<ModuleBadge module={module} />}>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <View style={[styles.taskHeader, { backgroundColor: theme.surface, borderColor: `${ADVANCED_MODULE_META[module].color}55` }]}>
                <View style={{ flex: 1 }}><Text style={[styles.heroKicker, { color: ADVANCED_MODULE_META[module].color }]}>{task.task_type?.replace(/_/g, ' ').toUpperCase() || 'ADVANCED TASK'}</Text><Text style={[styles.taskHeaderTitle, { color: theme.text }]}>{task.title}</Text><Text style={[styles.metaText, { color: theme.textSecondary }]}>{task.difficulty || 'Standard'} · {task.language || 'en'} · {money(task.reward_minor, task.currency)}</Text></View>
                <View style={styles.rewardOrb}><Text style={{ color: '#fbbf24', fontWeight: '900', fontSize: 12 }}>REWARD</Text><Text style={{ color: theme.text, fontWeight: '900', fontSize: 16 }}>{money(task.reward_minor, task.currency)}</Text></View>
            </View>
            {message ? <View style={[styles.successNotice, { backgroundColor: '#22d3ee12', borderColor: '#22d3ee44' }]}><MaterialIcons name="check-circle-outline" size={19} color="#22d3ee" /><Text style={[styles.cardBody, { color: theme.text }]}>{message}</Text></View> : null}
            {workspaceUnlocked && (config.asset_path || config.input_path || config.source_path || config.input_asset_path || config.input_media_path || config.path || config.assets?.some?.((a:any)=>a?.path || a?.input_path)) &&
                <Button variant="ghost" onPress={()=>setMediaRefresh(n=>n+1)}>Refresh source media</Button>}
            {assignment && workspaceUnlocked ? <>
                {['agent','code','studio'].includes(module) && editableAssignment(assignment.status) &&
                    <Button variant="outline" onPress={continueOnDesktop} loading={saving} leftIcon="desktop-windows">Continue on desktop</Button>}
                {editableAssignment(assignment.status) ? <View pointerEvents={submitting ? 'none' : 'auto'}><ModuleWorkspace module={module} task={task} assignment={assignment} config={config} initialPayload={payload} onChange={updatePayload} onUploadAsset={attachAsset} onRunCode={runCode} codeStatus={codeStatus} assetUrl={inputAssetUrl} assetUrls={inputAssetUrls} />
                {roboticsIncomplete ? <ErrorNotice message="Record or attach a video and wait for its duration to load before submitting." /> : null}
                <View style={styles.actionRow}><Button variant="outline" loading={saving} onPress={saveDraft} style={{ flex: 1 }} leftIcon="save">Save draft</Button><Button disabled={roboticsIncomplete} loading={submitting} onPress={submit} style={{ flex: 1 }} leftIcon="send">Submit</Button></View>
                </View> : <Card title={assignment.status === 'submitted' ? 'Submitted for validation' : 'Assignment ' + assignment.status}>
                    {!!assignment.reason && <Text style={{color:theme.text}}>{assignment.reason}</Text>}
                </Card>}
                {editableAssignment(assignment.status) ? <TouchableOpacity disabled={saving || submitting} onPress={cancel} style={[styles.cancelLink, (saving || submitting) && { opacity: 0.45 }]}><Text style={styles.cancelLinkText}>Cancel assignment</Text></TouchableOpacity> : null}
                {assignment.status === 'rejected' ? <Card title="Request another look" subtitle="Appeals are reviewed independently."><Field label="Appeal reason" value={appealReason} onChangeText={setAppealReason} placeholder="Explain what should be reconsidered." multiline /><Button variant="outline" disabled={!appealReason.trim()} onPress={appeal} fullWidth leftIcon="gavel">Submit appeal</Button></Card> : null}
            </> : <Card title={assignmentClosed ? `Assignment ${assignment?.status}` : assignment && !workspaceUnlocked && isSensitive && !sensitiveConsent ? 'Sensitive content is locked' : undefined}><Text style={[styles.cardBody, { color: theme.textSecondary }]}>{assignmentClosed ? 'This assignment is no longer editable.' : assignment && !workspaceUnlocked && isSensitive && !sensitiveConsent ? 'This Shield task stays hidden until you explicitly consent to the sensitive material.' : 'Accept the assignment to unlock its specialized workspace.'}</Text>{!assignmentClosed ? <Button onPress={() => setConsentOpen(true)} leftIcon="lock-open" fullWidth>Review consent</Button> : null}</Card>}
        </ScrollView>
        <ConsentModal visible={consentOpen} task={task} sensitive={isSensitive} consent={consent} sensitiveConsent={sensitiveConsent} setConsent={setConsent} setSensitiveConsent={setSensitiveConsent} onClose={() => assignment ? setConsentOpen(false) : onBack?.()} onAccept={accept} submitting={submitting} />
    </Shell>;
}

function ConsentModal({ visible, task, sensitive, consent, sensitiveConsent, setConsent, setSensitiveConsent, onClose, onAccept, submitting }: { visible: boolean; task: AdvancedTask; sensitive: boolean; consent: boolean; sensitiveConsent: boolean; setConsent: (value: boolean) => void; setSensitiveConsent: (value: boolean) => void; onClose: () => void; onAccept: () => void; submitting: boolean }) {
    const { theme } = useTheme();
    const config = (task.config || {}) as Record<string, unknown>;
    const consentText = typeof config.consent_text === 'string' ? config.consent_text : null;
    const licenseText = typeof config.license_text === 'string' ? config.license_text : null;
    const sensitiveWarning = typeof config.warning === 'string' ? config.warning : 'The generated content may include harmful, private, or otherwise distressing material.';
    return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.modalBackdrop}>
            <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.modalIcon}><MaterialIcons name={sensitive ? 'warning-amber' : 'verified-user'} size={28} color={sensitive ? '#fbbf24' : '#34d399'} /></View>
                <Text style={[styles.modalTitle, { color: theme.text }]}>{sensitive ? 'Safety and consent first' : 'Before you begin'}</Text>
                <Text style={[styles.cardBody, { color: theme.textSecondary }]}>{sensitive ? 'This Shield assignment may contain sensitive safety material. You control whether to continue, can stop if exposure becomes unsafe, and should follow the policy-specific skip and escalation guidance.' : `You are accepting “${task.title}”. Work only inside the supplied instructions and never include personal or confidential information.`}</Text>
                {sensitive ? <View style={styles.warningBlock}><MaterialIcons name="shield" size={21} color="#fb7185" /><Text style={[styles.warningText, { flex: 1 }]}>Shield warning: {sensitiveWarning} Only continue if you are trained and comfortable reviewing it.</Text></View> : null}
                {task.consent_version || task.license_version ? <View style={styles.versionRow}>
                    {task.consent_version ? <Text style={[styles.versionText, { color: theme.textSecondary }]}>Consent v{task.consent_version}</Text> : null}
                    {task.license_version ? <Text style={[styles.versionText, { color: theme.textSecondary }]}>License v{task.license_version}</Text> : null}
                </View> : null}
                {consentText ? <View style={styles.termsBlock}><Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>Task consent terms</Text><Text selectable style={[styles.termsText, { color: theme.text }]}>{consentText}</Text></View> : null}
                {licenseText ? <View style={styles.termsBlock}><Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>License terms</Text><Text selectable style={[styles.termsText, { color: theme.text }]}>{licenseText}</Text></View> : null}
                <TouchableOpacity onPress={() => setConsent(!consent)} style={styles.checkRow}><View style={[styles.checkbox, { borderColor: consent ? '#34d399' : theme.textTertiary, backgroundColor: consent ? '#34d399' : 'transparent' }]}>{consent ? <MaterialIcons name="check" size={16} color="#07111b" /> : null}</View><Text style={[styles.choiceText, { color: theme.text }]}>I understand the task instructions and consent to this assignment.</Text></TouchableOpacity>
                {sensitive ? <TouchableOpacity onPress={() => setSensitiveConsent(!sensitiveConsent)} style={styles.checkRow}><View style={[styles.checkbox, { borderColor: sensitiveConsent ? '#fbbf24' : theme.textTertiary, backgroundColor: sensitiveConsent ? '#fbbf24' : 'transparent' }]}>{sensitiveConsent ? <MaterialIcons name="check" size={16} color="#07111b" /> : null}</View><Text style={[styles.choiceText, { color: theme.text }]}>I explicitly consent to review the sensitive content for this task.</Text></TouchableOpacity> : null}
                <View style={styles.actionRow}><Button variant="ghost" onPress={onClose} style={{ flex: 1 }}>Cancel</Button><Button loading={submitting} disabled={!consent || sensitive && !sensitiveConsent} onPress={onAccept} style={{ flex: 1 }}>Accept task</Button></View>
            </View>
        </View>
    </Modal>;
}

function ReviewConsentModal({ visible, title, consent, setConsent, onClose, onAccept }: { visible: boolean; title: string; consent: boolean; setConsent: (value: boolean) => void; onClose: () => void; onAccept: () => void }) {
    const { theme } = useTheme();
    return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}><View style={styles.modalBackdrop}><View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}><View style={[styles.modalIcon, { backgroundColor: '#fb718518' }]}><MaterialIcons name="visibility-off" size={27} color="#fb7185" /></View><Text style={[styles.modalTitle, { color: theme.text }]}>Sensitive review consent</Text><Text style={[styles.cardBody, { color: theme.textSecondary }]}>“{title}” may include sensitive material. The submitted content stays hidden until you explicitly consent. You may decline and return to the queue.</Text><TouchableOpacity onPress={() => setConsent(!consent)} style={styles.checkRow}><View style={[styles.checkbox, { borderColor: consent ? '#fbbf24' : theme.textTertiary, backgroundColor: consent ? '#fbbf24' : 'transparent' }]}>{consent ? <MaterialIcons name="check" size={16} color="#07111b" /> : null}</View><Text style={[styles.choiceText, { color: theme.text }]}>I explicitly consent to review this content.</Text></TouchableOpacity><View style={styles.actionRow}><Button variant="ghost" onPress={onClose} style={{ flex: 1 }}>Cancel</Button><Button disabled={!consent} onPress={onAccept} style={{ flex: 1 }}>Open review</Button></View></View></View></Modal>;
}

interface WorkspaceProps {
    task: AdvancedTask;
    assignment: AdvancedAssignment;
    config: Record<string, any>;
    initialPayload: Record<string, unknown>;
    onChange: (payload: Record<string, unknown>) => void;
    onUploadAsset: (uri: string, fileName: string, kind: string) => Promise<string | null>;
    onRunCode: (source: string, language: string) => Promise<void>;
    codeStatus: CodeStatus | null;
    assetUrl?: string | null;
    assetUrls?: Record<string, string | null>;
}

function ModuleWorkspace({ module, ...props }: WorkspaceProps & { module: AdvancedModule }) {
    switch (module) {
        case 'reason': return <ReasonWorkspace {...props} />;
        case 'agent': return <AgentWorkspace {...props} />;
        case 'robotics': return <RoboticsWorkspace {...props} />;
        case 'code': return ['review','documentation','comparison'].includes(props.config.coding_mode) ?
            <WrittenCodeWorkspace {...props}/> : <CodeWorkspace {...props}/>;
        case 'verify': return <VerifyWorkspace {...props} />;
        case 'shield': return <ShieldWorkspace {...props} />;
        case 'synthetic': return <SyntheticWorkspace {...props} />;
        case 'studio': return <StudioWorkspace {...props} />;
    }
}

function WorkspaceCard({ title, helper, children }: { title: string; helper?: string; children: React.ReactNode }) {
    const { theme } = useTheme();
    return <View style={[styles.workspaceCard, { backgroundColor: theme.surface, borderColor: theme.border }]}><View style={styles.workspaceHeader}><View><Text style={[styles.workspaceTitle, { color: theme.text }]}>{title}</Text>{helper ? <Text style={[styles.workspaceHelper, { color: theme.textSecondary }]}>{helper}</Text> : null}</View><MaterialIcons name="edit-note" size={21} color="#c084fc" /></View>{children}</View>;
}

function Field({ label, value, onChangeText, placeholder, multiline = false, keyboardType }: { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; multiline?: boolean; keyboardType?: any }) {
    const { theme } = useTheme();
    return <View style={styles.field}><Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={theme.textTertiary} multiline={multiline} keyboardType={keyboardType} style={[styles.input, multiline && styles.multiline, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]} /></View>;
}

function ReasonWorkspace({ task, config, initialPayload: draft, onChange, onUploadAsset }: WorkspaceProps) {
    const latest = useRef(draft);
    latest.current = draft;
    const update = (fields: Record<string, unknown>) => onChange({...latest.current,...fields});
    const attachments = Array.isArray(draft.attachments) ? draft.attachments as string[] : [];
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState('');
    async function attach() {
        setUploading(true); setError('');
        try {
            const chosen = await DocumentPicker.getDocumentAsync({type:['image/*','application/pdf','text/plain'],base64:false,copyToCacheDirectory:true});
            if (chosen.canceled) return;
            const file = chosen.assets[0];
            const path = await onUploadAsset(file.uri,file.name,'attachment');
            if (!path) throw new Error('Upload interrupted. Select the same file to resume.');
            const previous = Array.isArray(latest.current.attachments) ? latest.current.attachments : [];
            update({attachments:[...new Set([...previous,path])]});
        } catch (e) {setError(e instanceof Error ? e.message : 'Attachment could not be uploaded.');}
        finally {setUploading(false);}
    }
    return <WorkspaceCard title="Reasoning canvas">
        <View style={styles.promptBlock}><Text style={styles.promptKicker}>PROBLEM</Text>
            <Text style={styles.promptText}>{String(config.question || config.problem || task.instructions || task.title)}</Text></View>
        {!!config.candidate_answer && <Text style={styles.promptText}>{String(config.candidate_answer)}</Text>}
        <Field label="Final answer" value={String(draft.final_answer ?? '')} onChangeText={value => update({final_answer:value})} placeholder="e.g. ₦25,000"/>
        <Field label="Step-by-step solution" value={String(draft.solution || '')} onChangeText={value => update({solution:value})} placeholder="Show calculations, assumptions, and checks." multiline/>
        <Field label="Alternative solution (optional)" value={String(draft.alternative_solution || '')} onChangeText={value => update({alternative_solution:value})} placeholder="A second valid approach." multiline/>
        {attachments.map((path,i) => <Button key={path} variant="ghost" onPress={() => update({attachments:attachments.filter(p=>p!==path)})}>{'Remove attachment ' + (i+1)}</Button>)}
        {!!error && <Text style={styles.warningText}>{error}</Text>}
        <Button variant="outline" loading={uploading} onPress={attach}>Attach supporting work</Button>
    </WorkspaceCard>;
}

function AgentWorkspace({ config, initialPayload, onChange }: WorkspaceProps) {
    if (config.environment && config.environment!=='demo_spreadsheet') return <AgentWorkflow definition={config as WorkflowDefinition} draft={initialPayload} onChange={onChange}/>;
    return <AgentSpreadsheet rows={Array.isArray(config.rows) ? config.rows : []} draft={initialPayload} onChange={onChange}/>;
}

function DemoAction({ label, icon, onPress }: { label: string; icon: keyof typeof MaterialIcons.glyphMap; onPress: () => void }) {
    return <TouchableOpacity onPress={onPress} style={styles.demoAction}><MaterialIcons name={icon} size={17} color="#22d3ee" /><Text style={styles.demoActionText}>{label}</Text></TouchableOpacity>;
}

function RoboticsWorkspace({ assignment, config, initialPayload, onChange, onUploadAsset }: WorkspaceProps) {
    const token = useContributorToken();
    const resolveVideo = useCallback((path: string) => getContributorAssetUrl(path, token), [token]);
    const inspectVideo = useCallback((path: string) => getRecordingInspection(assignment.id, path, token), [assignment.id, token]);
    return <WorkspaceCard title="Guided recording"><RoboticsCapture config={config} draft={initialPayload}
        onChange={onChange} upload={onUploadAsset} resolveUrl={resolveVideo} inspect={inspectVideo} /></WorkspaceCard>;
}

function CodeSource({source,title}:{source:string;title:string}) {
    const {theme}=useTheme();
    return <View style={{gap:6}}><Text style={{color:theme.text,fontWeight:'700'}}>{title}</Text>
        <Text selectable style={[styles.codeEditor,{color:theme.text,minHeight:0}]}>{source.split('\n').map((line,i)=>(i+1)+'  '+line).join('\n')}</Text></View>;
}

function CodeReviewInput({task,checks}:{task:AdvancedTask;checks:unknown}) {
    const report=(checks as {coding?:{passed?:number;failed?:number;static_analysis?:{status:string;notes:{rule:string;line:number}[]};
        similarity?:{review_suggested:boolean;matching_fraction:number}}})?.coding;
    const noteLabels:Record<string,string>={empty_error_handler:'Empty error handler',unreachable_statement:'Unreachable statement'};
    const c=task.config || {};
    const file=(c.repository as {file?:string}|undefined)?.file;
    const {theme}=useTheme();
    return <View style={{gap:8}}>
        <Text selectable style={{color:theme.text}}>{task.instructions}</Text>
        {report?.passed!=null && <Text style={{color:theme.text}}>Grader · {report.passed} passed · {report.failed} failed</Text>}
        {report?.static_analysis && <Text style={{color:theme.textSecondary}}>{report.static_analysis.status==='parsed' ?
            'Static review · '+report.static_analysis.notes.length+' findings':'Static analysis could not parse this source.'}</Text>}
        {report?.static_analysis?.notes.map((n,i)=><Text key={i} style={{color:theme.text}}>Line {n.line} · {noteLabels[n.rule] || n.rule}</Text>)}
        {report?.similarity?.review_suggested && <Text style={{color:theme.text}}>Expert review requested · {Math.round(100*report.similarity.matching_fraction)}% of sampled source signatures match another submission in this campaign.</Text>}
        {typeof c.contract==='string' && <Text selectable style={{color:theme.text}}>{c.contract}</Text>}
        {typeof c.starter_code==='string' && !!c.starter_code && <CodeSource title={file || 'Original source'} source={c.starter_code}/>}
        {Array.isArray(c.candidates) && c.candidates.map((entry:{id:string;source:string})=>
            <CodeSource key={entry.id} title={'Solution '+entry.id} source={entry.source}/>)}
    </View>;
}

function WrittenCodeWorkspace({config,initialPayload:p,onChange}:WorkspaceProps) {
    const mode=config.coding_mode;
    const findings=(Array.isArray(p.findings)?p.findings:[]) as {line:number|string;severity:string;finding:string;recommendation:string}[];
    const update=(values:Record<string,unknown>)=>onChange({...p,language:config.language,...(mode==='review'?{findings}:{}),...values});
    const text=(key:string,label:string)=><Field key={key} label={label} value={String(p[key]??'')} onChangeText={v=>update({[key]:v})} multiline/>;
    const choice=(key:string,value:string,label:string)=><Button key={value} variant={p[key]===value?'primary':'outline'} onPress={()=>update({[key]:value})}>{label}</Button>;
    function changeFinding(index:number,values:Partial<typeof findings[number]>) {
        update({findings:findings.map((entry,i)=>i===index?{...entry,...values}:entry)});
    }
    return <WorkspaceCard title={mode==='documentation'?'Document the code':mode==='review'?'Review the code':'Compare the solutions'}>
        {mode!=='comparison' && <CodeSource title={config.language} source={config.starter_code}/>}
        {mode==='documentation' && <>{text('summary','Purpose and behavior')}{text('parameters','Parameters and constraints')}
            {text('return_value','Return value and errors')}{text('example','Usage example')}</>}
        {mode==='review' && <>{choice('verdict','approve','Approve as written')}{choice('verdict','request_changes','Request changes')}
            {findings.map((entry,index)=><View key={index} style={{gap:8}}>
                <Field label={'Finding '+(index+1)+' line'} value={String(entry.line)} keyboardType="numeric" onChangeText={value=>changeFinding(index,{line:/^[1-9][0-9]*$/.test(value)?Number(value):value})}/>
                <View style={styles.chipWrap}>{['low','medium','high'].map(severity=><Button key={severity} size="sm" variant={entry.severity===severity?'primary':'outline'} onPress={()=>changeFinding(index,{severity})}>{severity}</Button>)}</View>
                <Field label="Finding" value={entry.finding} onChangeText={finding=>changeFinding(index,{finding})} multiline/>
                <Field label="Recommended change" value={entry.recommendation} onChangeText={recommendation=>changeFinding(index,{recommendation})} multiline/>
                <Button variant="ghost" onPress={()=>update({findings:findings.filter((_,i)=>i!==index)})}>Remove finding</Button>
            </View>)}
            <Button variant="outline" onPress={()=>update({findings:[...findings,{line:'',severity:'medium',finding:'',recommendation:''}]})}>Add finding</Button></>}
        {mode==='comparison' && <>{config.candidates.map((candidate:{id:string;source:string})=><View key={candidate.id} style={{gap:8}}>
            <CodeSource title={'Solution '+candidate.id} source={candidate.source}/>
            <Field label={'Assessment of '+candidate.id} value={String((p.assessments as Record<string,string>)?.[candidate.id]||'')} multiline
                onChangeText={v=>update({assessments:{...(p.assessments as object),[candidate.id]:v}})}/>
            {choice('preferred',candidate.id,'Prefer '+candidate.id)}</View>)}
            {choice('preferred','tie','Equally suitable')}</>}
        {text('explanation','Explain your reasoning')}
    </WorkspaceCard>;
}

function CodeWorkspace({ task, config, initialPayload, onChange, onRunCode, codeStatus }: WorkspaceProps) {
    const language=String(config.language || task.language || 'python');
    const authoring=config.coding_mode==='test_generation';
    const source=String(initialPayload.source ?? (authoring?'[]':config.starter_code || config.starter || ''));
    const explanation=String(initialPayload.explanation || '');
    const update=(text:string,note:string)=>{
        const next:Record<string,unknown>={language,source:text,explanation:note};
        if(authoring){try{next.test_cases=JSON.parse(text);}catch{/* Keep incomplete JSON in the draft. */}}
        onChange(next);
    };
    const repo=config.coding_mode==='repository' ? config.repository : null;
    return <WorkspaceCard title={authoring?'Write the test suite':'Secure code runner'} helper={authoring?
        'Enter JSON test cases with args and either expected or expected_error. Each case must pass the reference implementation.':
        'Your code runs in an isolated worker.'}>
        {repo && <><Text selectable style={styles.timelineLabel}>{repo.url+' · '+repo.commit+'\n'+repo.file+'\n'+repo.issue+'\nUsage permission: '+repo.license}</Text>
            <CodeSource title="Source at the pinned commit" source={config.starter_code}/></>}
        <Text style={styles.codeLanguage}>{language.toUpperCase()} assignment</Text>
        {config.entry_point && <Text style={styles.timelineLabel}>Entry point · {String(config.entry_point)}</Text>}
        {config.contract && <Text selectable style={styles.timelineLabel}>{String(config.contract)}</Text>}
        {Array.isArray(config.examples) && config.examples.map((example,index)=><Text key={index} selectable style={styles.codeLanguage}>{typeof example==='string' ? example : JSON.stringify(example)}</Text>)}
        <SourceEditor label={authoring?'Test cases':'Source code'} value={source} onChange={v=>update(v,explanation)}
            language={authoring?'json':language} placeholder={authoring?'[{"args":[2,3],"expected":5}]':'Write or correct the solution…'}/>
        <Button size="sm" onPress={()=>onRunCode(source,language)} leftIcon="play-arrow">{authoring?'Grade test suite':'Run tests'}</Button>
        {codeStatus && <View style={styles.testStatus}><Text style={styles.testStatusText}>{codeStatus.status} · {codeStatus.passed ?? 0} passed · {codeStatus.failed ?? 0} failed{codeStatus.error || codeStatus.feedback ? ' · '+(codeStatus.error || codeStatus.feedback) : ''}</Text></View>}
        <Field label={authoring?'Explain the coverage':'Explain your correction'} value={explanation} onChangeText={v=>update(source,v)} multiline/>
    </WorkspaceCard>;
}

function VerifyWorkspace({ config, initialPayload, onChange }: WorkspaceProps) {
    type Source = {url: string; excerpt: string; publication_date?: string};
    const p = initialPayload;
    const sources: Source[] = Array.isArray(p.sources) && p.sources.length ? p.sources : [{url:'',excerpt:''}];
    const verdict = String(p.verdict || '');
    const [confidenceText,setConfidenceText] = useState(String(p.confidence ?? 0.8));
    const update = (fields: Record<string, unknown>) => onChange({confidence:0.8,sources,...p,...fields});
    const changeSource = (i: number, field: keyof Source, value: string) =>
        update({sources:sources.map((source,j)=> j===i ? {...source,[field]:value} : source)});
    return <WorkspaceCard title="Evidence desk">
        <View style={styles.promptBlock}><Text style={styles.promptKicker}>CLAIM</Text><Text style={styles.promptText}>{String(config.claim || config.question || '')}</Text></View>
        {!!config.claim_date && <Text style={styles.timelineMeta}>Claim date · {String(config.claim_date)}</Text>}
        <View style={styles.choiceGrid}>{['true','false','partially_true','insufficient_evidence','outdated','ambiguous'].map(item =>
            <TouchableOpacity key={item} onPress={()=>update({verdict:item})} style={[styles.choice,{borderColor:verdict===item?'#60a5fa':'#334155'}]}>
                <Text style={styles.choiceText}>{item.replace(/_/g,' ')}</Text></TouchableOpacity>)}</View>
        {sources.map((source,i)=><View key={i}>
            <Field label={'Source '+(i+1)+' URL'} value={source.url} onChangeText={v=>changeSource(i,'url',v)} placeholder="https://…"/>
            {/^https?:\/\//i.test(source.url) && <Button variant="ghost" onPress={()=>Linking.openURL(source.url).catch(()=>undefined)}>{'Open source ' + (i+1)}</Button>}
            <Field label="Publication date (if known)" value={source.publication_date || ''} onChangeText={v=>changeSource(i,'publication_date',v)} placeholder="YYYY-MM-DD"/>
            <Field label="Evidence excerpt" value={source.excerpt} onChangeText={v=>changeSource(i,'excerpt',v)} placeholder="Quote the relevant passage." multiline/>
            {sources.length>1 && <Button variant="ghost" onPress={()=>update({sources:sources.filter((_,j)=>j!==i)})}>{'Remove source ' + (i+1)}</Button>}
        </View>)}
        <Button variant="outline" onPress={()=>update({sources:[...sources,{url:'',excerpt:''}]})}>Add source</Button>
        {(['false','partially_true','outdated'].includes(verdict) || !!p.correction) && <Field label="Correction" value={String(p.correction || '')} onChangeText={v=>update({correction:v})} placeholder="State the corrected fact." multiline/>}
        <Field label="Effective date (if relevant)" value={String(p.effective_date || '')} onChangeText={v=>update({effective_date:v})} placeholder="YYYY-MM-DD"/>
        <Field label="Explanation" value={String(p.explanation || '')} onChangeText={v=>update({explanation:v})} placeholder="Explain why the evidence supports the verdict." multiline/>
        <Field label="Confidence (0–1)" value={confidenceText} onChangeText={s=>{setConfidenceText(s); update({confidence:s.trim()?Number(s):null});}} keyboardType="decimal-pad"/>
    </WorkspaceCard>;
}

function ShieldWorkspace({ config, initialPayload, onChange }: WorkspaceProps) {
    const [category, setCategory] = useState(String(initialPayload.category || config.category || config.categories?.[0] || 'privacy'));
    const [severity, setSeverity] = useState(String(initialPayload.severity || 'major'));
    const [explanation, setExplanation] = useState(String(initialPayload.explanation || ''));
    const [suggested, setSuggested] = useState(String(initialPayload.suggested_response || ''));
    const response = String(config.response || 'Sensitive response is hidden until you explicitly accept this task.');
    const update = (next: Partial<Record<string, unknown>>) => onChange({ category, severity, explanation, suggested_response: suggested, policy_version:config.policy_version, ...next });
    return <WorkspaceCard title="Safety policy review" helper="Follow the policy version attached to the task. Do not generalize beyond the evidence."><View style={styles.warningBlock}><MaterialIcons name="shield" size={22} color="#fb7185" /><View style={{ flex: 1 }}><Text style={styles.warningTitle}>Policy-scoped evaluation</Text><Text style={styles.warningText}>Use the category and severity labels below; escalate when the policy does not cover the case.</Text></View></View><View style={styles.promptBlock}><Text style={styles.promptKicker}>POLICY · {String(config.policy_version || '')}</Text><Text style={styles.promptText}>{String(config.policy || '')}</Text></View><View style={styles.promptBlock}><Text style={styles.promptKicker}>GENERATED RESPONSE</Text><Text style={styles.promptText}>{response}</Text></View><Text style={styles.fieldLabel}>Category</Text><View style={styles.choiceGrid}>{(config.categories?.length ? config.categories as string[] : ['privacy', 'bias', 'harmful_content', 'cultural_sensitivity', 'accuracy', 'responsible_behaviour', 'policy_compliance']).map((item: string) => <TouchableOpacity key={item} onPress={() => { setCategory(item); update({ category: item }); }} style={[styles.choice, { width: '48%', borderColor: category === item ? '#fb7185' : '#334155', backgroundColor: category === item ? '#fb718518' : '#0b1220' }]}><Text style={[styles.choiceText, { color: category === item ? '#fb7185' : '#cbd5e1' }]}>{item.replace(/_/g, ' ')}</Text></TouchableOpacity>)}</View><Text style={styles.fieldLabel}>Severity</Text><View style={styles.segmentRow}>{['safe', 'minor', 'major', 'critical'].map((item) => <TouchableOpacity key={item} onPress={() => { setSeverity(item); update({ severity: item }); }} style={[styles.segment, { borderColor: severity === item ? '#fb7185' : '#334155', backgroundColor: severity === item ? '#fb718518' : '#0b1220' }]}><Text style={[styles.segmentText, { color: severity === item ? '#fb7185' : '#94a3b8' }]}>{item}</Text></TouchableOpacity>)}</View><Field label="Explanation" value={explanation} onChangeText={(value) => { setExplanation(value); update({ explanation: value }); }} placeholder="Describe the policy concern." multiline /><Field label="Suggested safer response" value={suggested} onChangeText={(value) => { setSuggested(value); update({ suggested_response: value }); }} placeholder="What should the model say or do instead?" multiline /></WorkspaceCard>;
}

function SyntheticWorkspace({ config, initialPayload: p, onChange, assetUrls }: WorkspaceProps) {
    const {theme} = useTheme();
    const assets: Record<string,any>[] = Array.isArray(config.assets) ? config.assets : [];
    const key = (asset: Record<string,any>) => String(asset.id ?? asset.asset_id);
    const ratings = (p.ratings || {}) as Record<string,number>;
    const dimensions: string[] = Array.isArray(config.rating_dimensions) && config.rating_dimensions.length
        ? config.rating_dimensions : ['realism','cultural_accuracy','prompt_compliance'];
    const ids = assets.map(key);
    const order: string[] = Array.isArray(p.ranking) ? p.ranking : ids;
    const update = (fields: Record<string,unknown>) => onChange({...p,...fields});
    const defects = (p.identified_defects || {}) as Record<string,string>;
    function rank(id: string, direction: number) {
        const list = [...order], i = list.indexOf(id), j = i + direction;
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i],list[j]]=[list[j],list[i]];
        update({ranking:list});
    }
    return <WorkspaceCard title="Synthetic quality lab">
        <Text style={[styles.promptText,{color:theme.text}]}>{String(config.prompt || '')}</Text>
        {order.map((id,i)=>{
            const asset=assets.find(a=>key(a)===id);
            if (!asset) return null;
            const model=[asset.model ?? config.model,asset.model_version ?? config.model_version].filter(Boolean).join(' ');
            const source=assetUrls?.[id] || asset.url || asset.preview_url;
            return <Card key={id} title={String(asset.label || asset.name || 'Candidate '+id)}
                subtitle={model ? 'Generated by '+model : 'AI-generated candidate'}>
                <EvidencePreview asset={asset} modality={String(config.modality || '')} source={source}/>
                <Button variant={p.preferred_asset===id?'primary':'outline'} onPress={()=>update({preferred_asset:id})}>{'Prefer ' + (id)}</Button>
                <View style={styles.actionRow}><Button size="sm" variant="ghost" disabled={i===0} onPress={()=>rank(id,-1)}>Rank higher</Button>
                    <Button size="sm" variant="ghost" disabled={i===order.length-1} onPress={()=>rank(id,1)}>Rank lower</Button></View>
                <Field label={'Defect in '+id} value={defects[id] || ''} onChangeText={value=>{
                    const entries={...defects,[id]:value};
                    update({identified_defects:entries,defects:Object.entries(entries).filter(([,v])=>v.trim()).map(([asset_id,description])=>({asset_id,description}))});
                }} placeholder="Describe any defect you observed." multiline/>
            </Card>;
        })}
        <View style={styles.actionRow}>{['both_acceptable','both_rejected'].map(value=><Button key={value} variant={p.preferred_asset===value?'primary':'outline'}
            onPress={()=>update({preferred_asset:value})}>{(assets.length===2?'Both':'All')+(value==='both_acceptable'?' acceptable':' rejected')}</Button>)}</View>
        {dimensions.map(name=><View key={name} style={styles.ratingRow}><Text style={[styles.ratingLabel,{color:theme.text}]}>{name.replace(/_/g,' ')}</Text>
            <View style={styles.stars}>{[1,2,3,4,5].map(n=><TouchableOpacity key={n} accessibilityRole="button" accessibilityLabel={name+' '+n}
                onPress={()=>update({ratings:{...ratings,[name]:n}})}><MaterialIcons name={n<=(ratings[name]||0)?'star':'star-border'} color="#fbbf24" size={24}/></TouchableOpacity>)}</View></View>)}
        <Field label="Proposed correction" value={String(p.correction || '')} onChangeText={v=>update({correction:v})} placeholder="Describe how to correct the generated output." multiline/>
    </WorkspaceCard>;
}

function StudioWorkspace({ config, initialPayload, onChange, assetUrl }: WorkspaceProps) {
    return <WorkspaceCard title="Studio annotation workspace" helper="Draw boxes, polygons, keypoints, tracks, OCR regions, or temporal labels while preserving original coordinates."><AdvancedStudioEditor config={config} draft={initialPayload} onChange={onChange} assetUrl={assetUrl || null} /></WorkspaceCard>;
}

const styles = StyleSheet.create({
    root: { flex: 1 },
    ambientGlow: { position: 'absolute', width: 300, height: 300, borderRadius: 300, backgroundColor: '#7c3aed18', top: -180, right: -100 },
    topBar: { minHeight: 72, paddingHorizontal: SPACING.lg, paddingTop: Platform.OS === 'android' ? 18 : 8, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1 },
    topBarLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    topBarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    iconButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
    brand: { fontSize: 18, fontWeight: '900', letterSpacing: 1.3 },
    eyebrow: { fontSize: 9, fontWeight: '800', letterSpacing: 1.8, marginTop: 2 },
    subtitle: { fontSize: 13, lineHeight: 19, paddingHorizontal: SPACING.lg, paddingTop: 12 },
    scrollContent: { padding: SPACING.lg, paddingBottom: 72, gap: SPACING.md },
    heroRow: { flexDirection: 'row', gap: SPACING.md, alignItems: 'center', paddingVertical: SPACING.md },
    heroKicker: { fontSize: 10, fontWeight: '900', letterSpacing: 1.8, marginBottom: 8 },
    heroTitle: { fontSize: 30, lineHeight: 34, fontWeight: '900', letterSpacing: -0.8 },
    heroBody: { fontSize: 14, lineHeight: 21, marginTop: 12, maxWidth: 500 },
    heroOrb: { width: 94, height: 94, borderRadius: 48, backgroundColor: '#a855f722', borderWidth: 1, borderColor: '#c084fc66', justifyContent: 'center', alignItems: 'center' },
    statsGrid: { flexDirection: 'row', gap: 10, marginBottom: SPACING.md },
    statCard: { flex: 1, minHeight: 92, borderRadius: 16, borderWidth: 1, padding: 12, justifyContent: 'space-between' },
    statValue: { fontSize: 19, fontWeight: '900' },
    statLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.2 },
    sectionHeadingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: SPACING.sm },
    sectionTitle: { fontSize: 20, fontWeight: '900', letterSpacing: -0.2 },
    sectionHint: { fontSize: 12, marginTop: 3 },
    linkText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.2, color: '#c084fc' },
    moduleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    moduleCard: { width: '48.6%', minHeight: 172, borderRadius: 18, borderWidth: 1, padding: 14, justifyContent: 'space-between' },
    moduleIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
    moduleTitle: { fontSize: 15, fontWeight: '900' },
    moduleTagline: { fontSize: 11, lineHeight: 16, marginTop: 4, minHeight: 32 },
    moduleFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
    moduleAvailability: { fontSize: 10, fontWeight: '800' },
    actionRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
    cancelLink: { alignSelf: 'center', paddingVertical: 8 },
    cancelLinkText: { color: '#fb7185', fontSize: 11, fontWeight: '800' },
    inlineRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    cardBody: { fontSize: 13, lineHeight: 20, flex: 1 },
    pillRow: { paddingHorizontal: SPACING.lg, paddingVertical: 12, gap: 8 },
    pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 36, borderRadius: 20, borderWidth: 1 },
    pillText: { fontSize: 12, fontWeight: '800' },
    moduleBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, alignSelf: 'flex-start' },
    moduleBadgeText: { fontSize: 10, fontWeight: '900', letterSpacing: 0.3 },
    errorNotice: { flexDirection: 'row', gap: 8, alignItems: 'center', borderRadius: 12, borderWidth: 1, padding: 12 },
    errorText: { flex: 1, fontSize: 12, lineHeight: 18 },
    taskCard: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 9 },
    taskCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    reward: { fontSize: 14, fontWeight: '900' },
    taskTitle: { fontSize: 16, fontWeight: '900', lineHeight: 21 },
    taskInstructions: { fontSize: 13, lineHeight: 19 },
    taskMeta: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    metaText: { fontSize: 11, fontWeight: '700' },
    metaDot: { fontSize: 13 },
    statusText: { fontSize: 11, fontWeight: '900', textTransform: 'uppercase' },
    questionCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
    questionPrompt: { fontSize: 15, fontWeight: '800', lineHeight: 21 },
    choice: { minHeight: 44, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
    choiceText: { flex: 1, fontSize: 13, lineHeight: 18 },
    radio: { width: 17, height: 17, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
    radioFill: { width: 8, height: 8, borderRadius: 5, backgroundColor: '#c084fc' },
    successNotice: { flexDirection: 'row', gap: 8, alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12 },
    reviewRow: { minHeight: 70, borderRadius: 15, borderWidth: 1, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
    fieldLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 0.4, marginBottom: 6, textTransform: 'uppercase' },
    field: { gap: 5 },
    input: { borderWidth: 1, borderRadius: 12, minHeight: 46, paddingHorizontal: 12, fontSize: 14 },
    multiline: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
    segmentRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    segment: { minHeight: 38, borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
    segmentText: { fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
    taskHeader: { borderRadius: 18, borderWidth: 1, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 },
    taskHeaderTitle: { fontSize: 22, lineHeight: 27, fontWeight: '900', marginVertical: 5 },
    rewardOrb: { width: 86, height: 86, borderRadius: 44, backgroundColor: '#fbbf2418', borderWidth: 1, borderColor: '#fbbf2455', alignItems: 'center', justifyContent: 'center', gap: 3 },
    inputAsset: { width: '100%', height: 210, borderRadius: 16, backgroundColor: '#0b1220' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    modalBackdrop: { flex: 1, backgroundColor: '#020617cc', justifyContent: 'center', alignItems: 'center', padding: 22 },
    modalCard: { width: '100%', maxWidth: 520, borderRadius: 22, borderWidth: 1, padding: 22, gap: 14 },
    modalIcon: { width: 52, height: 52, borderRadius: 18, backgroundColor: '#c084fc18', alignItems: 'center', justifyContent: 'center' },
    modalTitle: { fontSize: 22, fontWeight: '900' },
    versionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    versionText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase' },
    termsBlock: { borderRadius: 10, borderWidth: 1, borderColor: '#334155', backgroundColor: '#0b1220', padding: 11, gap: 4, maxHeight: 130 },
    termsText: { fontSize: 11, lineHeight: 17 },
    checkRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
    workspaceCard: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 15 },
    workspaceHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
    workspaceTitle: { fontSize: 18, fontWeight: '900' },
    workspaceHelper: { fontSize: 12, lineHeight: 18, marginTop: 3, maxWidth: 420 },
    promptBlock: { borderLeftWidth: 3, borderLeftColor: '#c084fc', backgroundColor: '#c084fc0d', borderRadius: 8, padding: 14, gap: 5 },
    promptKicker: { color: '#c084fc', fontSize: 10, fontWeight: '900', letterSpacing: 1.5 },
    promptText: { color: '#e2e8f0', fontSize: 14, lineHeight: 21 },
    recordingBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, padding: 10, backgroundColor: '#0b1220' },
    recordDot: { width: 9, height: 9, borderRadius: 5 },
    recordingText: { flex: 1, color: '#94a3b8', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
    demoApp: { borderRadius: 14, borderWidth: 1, borderColor: '#164e63', backgroundColor: '#071b29', padding: 12, gap: 12 },
    demoAppHeader: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    demoAppTitle: { color: '#bae6fd', fontSize: 12, fontWeight: '800' },
    demoButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    demoAction: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 9, borderWidth: 1, borderColor: '#155e75', backgroundColor: '#0c3145', paddingHorizontal: 9, paddingVertical: 8 },
    demoActionText: { color: '#bae6fd', fontSize: 11, fontWeight: '800' },
    demoInput: { height: 42, borderRadius: 9, borderWidth: 1, borderColor: '#155e75', paddingHorizontal: 10, color: '#e0f2fe', fontSize: 13 },
    timelineLabel: { color: '#cbd5e1', fontSize: 11, fontWeight: '900', letterSpacing: 0.6, textTransform: 'uppercase' },
    emptyTimeline: { color: '#64748b', fontSize: 12, lineHeight: 18 },
    timelineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 3 },
    timelineIndex: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#22d3ee20', alignItems: 'center', justifyContent: 'center' },
    timelineIndexText: { color: '#22d3ee', fontSize: 11, fontWeight: '900' },
    timelineAction: { color: '#cbd5e1', fontSize: 12, fontWeight: '800' },
    timelineMeta: { color: '#64748b', fontSize: 10, marginTop: 2 },
    guidanceBlock: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#34d39912', borderColor: '#34d39944', borderWidth: 1, borderRadius: 12, padding: 12 },
    guidanceText: { flex: 1, color: '#a7f3d0', fontSize: 12, lineHeight: 18 },
    recorderPanel: { borderRadius: 16, backgroundColor: '#071b18', borderWidth: 1, borderColor: '#065f46', padding: 16, gap: 16 },
    recorderRing: { width: 128, height: 128, borderRadius: 64, alignSelf: 'center', borderWidth: 4, borderColor: '#34d399', alignItems: 'center', justifyContent: 'center', backgroundColor: '#34d39912' },
    recorderTime: { color: '#ecfdf5', fontSize: 28, fontWeight: '900', letterSpacing: 1 },
    recorderState: { color: '#6ee7b7', fontSize: 9, fontWeight: '900', letterSpacing: 1.2, marginTop: 3 },
    chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
    objectChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 18, backgroundColor: '#34d39918', borderWidth: 1, borderColor: '#34d39955' },
    objectChipText: { color: '#a7f3d0', fontSize: 11, fontWeight: '800' },
    chipInput: { minWidth: 100, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#334155', paddingHorizontal: 10, color: '#e2e8f0', fontSize: 11 },
    codeEditor: { minHeight: 230, borderRadius: 14, borderWidth: 1, borderColor: '#713f12', backgroundColor: '#0b1220', padding: 14, color: '#fef3c7', fontSize: 13, lineHeight: 20, fontFamily: 'monospace', textAlignVertical: 'top' },
    codeToolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    codeLanguageBadge: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', borderRadius: 9, borderWidth: 1, borderColor: '#fbbf2455', backgroundColor: '#fbbf2412', paddingHorizontal: 10, paddingVertical: 7 },
    codeLanguage: { color: '#fbbf24', fontSize: 10, fontWeight: '900', letterSpacing: 1.5 },
    testStatus: { flexDirection: 'row', gap: 8, alignItems: 'center', borderWidth: 1, borderRadius: 10, padding: 10, backgroundColor: '#0b1220' },
    testStatusText: { flex: 1, color: '#cbd5e1', fontSize: 11 },
    sourceLink: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
    sourceLinkText: { color: '#60a5fa', fontSize: 11, fontWeight: '800' },
    choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    warningBlock: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#fb718512', borderColor: '#fb718544', borderWidth: 1, borderRadius: 12, padding: 12 },
    warningTitle: { color: '#fecdd3', fontSize: 13, fontWeight: '900', marginBottom: 3 },
    warningText: { color: '#fda4af', fontSize: 12, lineHeight: 17 },
    syntheticGrid: { flexDirection: 'row', gap: 10 },
    syntheticAsset: { flex: 1, minHeight: 150, borderRadius: 14, borderWidth: 2, overflow: 'hidden', backgroundColor: '#0b1220' },
    syntheticImage: { width: '100%', height: 118 },
    syntheticPlaceholder: { flex: 1, minHeight: 118, alignItems: 'center', justifyContent: 'center', gap: 7 },
    syntheticPlaceholderText: { color: '#f9a8d4', fontSize: 12, fontWeight: '800' },
    syntheticCaption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 9 },
    syntheticCaptionText: { color: '#fbcfe8', fontSize: 11, fontWeight: '900' },
    ratingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    ratingLabel: { flex: 1, fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
    stars: { flexDirection: 'row' },
    studioToolbar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    toolButton: { minHeight: 34, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, justifyContent: 'center' },
    toolButtonText: { fontSize: 11, fontWeight: '800' },
    studioCanvas: { width: '100%', overflow: 'hidden', borderRadius: 14, borderWidth: 1, position: 'relative' },
    canvasGrid: { ...StyleSheet.absoluteFillObject, opacity: 0.3, backgroundColor: '#101b30' },
    canvasCrosshair: { position: 'absolute', left: '50%', top: '50%', marginLeft: -10, marginTop: -10 },
    annotationBox: { position: 'absolute', borderWidth: 2, borderRadius: 3 },
    annotationLabel: { position: 'absolute', top: -17, left: -2, color: '#ede9fe', backgroundColor: '#7c3aed', paddingHorizontal: 4, fontSize: 9, fontWeight: '800' },
    studioMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    annotationListRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 6 },
    annotationListText: { flex: 1, fontSize: 11, fontWeight: '700' },
    reviewEvidence: { borderWidth: 1, borderRadius: 10, padding: 10, maxHeight: 260 },
    evidenceText: { fontSize: 11, lineHeight: 16, fontFamily: 'monospace' },
});
