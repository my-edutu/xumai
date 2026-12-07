import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import RecordingFrameOverlay from './RecordingFrameOverlay';
import RecordingPlayer, { type RecordingPlayerRef } from './RecordingPlayer';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { Button } from './primitives';
import type { RecordingInspection } from '../services/advancedContributorService';
import { useTheme } from '../context/ThemeContext';
import { boxCorners, originalPoint, type Point } from './studioEditorModel';

type Data = Record<string, unknown>;
type Segment = { action: string; start_seconds: number; end_seconds: number };
type FrameBox = { label: string; timestamp_seconds: number; x: number; y: number; width: number; height: number };
type HandPoint = { label: string; timestamp_seconds: number; x: number; y: number };
interface Props {
    config: Data;
    draft: Data;
    onChange: (value: Data) => void;
    upload: (uri: string, name: string, kind: string) => Promise<string | null>;
    resolveUrl: (path: string) => Promise<string | null>;
    inspect: (path: string) => Promise<RecordingInspection>;
}

export function RoboticsCapture({ config, draft, onChange, upload, resolveUrl, inspect }: Props) {
    const { theme } = useTheme();
    const player = useRef<RecordingPlayerRef>(null);
    const latest = useRef(draft);
    latest.current = draft;
    const path = String(draft.video_path || '');
    const duration = Number(draft.duration_seconds) || 0;
    const objects = (Array.isArray(draft.objects) ? draft.objects : []) as string[];
    const actions = (Array.isArray(draft.actions) ? draft.actions : []) as Segment[];
    const frames = (Array.isArray(draft.frames) ? draft.frames : []) as FrameBox[];
    const keypoints = (Array.isArray(draft.keypoints) ? draft.keypoints : []) as HandPoint[];
    const camera = (draft.camera || {}) as Data;
    const environment = (draft.environment || {}) as Data;
    const [preview, setPreview] = useState<{path: string; uri: string} | null>(null);
    const [signedUrl, setSignedUrl] = useState<string | null>(null);
    const [retry, setRetry] = useState(0);
    const [busy, setBusy] = useState(false);
    const [replacing, setReplacing] = useState(false);
    const [inspection, setInspection] = useState<RecordingInspection | null>(null);
    const [inspectionError, setInspectionError] = useState(false);
    const [inspectionAttempt, setInspectionAttempt] = useState(0);
    const [message, setMessage] = useState('');
    const [objectText, setObjectText] = useState('');
    const [actionText, setActionText] = useState('');
    const [start, setStart] = useState('');
    const [end, setEnd] = useState('');
    const [cursor, setCursor] = useState(0);
    const [frameTime, setFrameTime] = useState<number | null>(null);
    const [mode, setMode] = useState<'box' | 'hand'>('box');
    const [label, setLabel] = useState('');
    const [corner, setCorner] = useState<Point | null>(null);
    const [viewWidth, setViewWidth] = useState(0);
    const uri = preview?.path === path ? preview.uri : signedUrl;
    const w = Number(camera.width) || 0, h = Number(camera.height) || 0;
    const ratio = w > 0 && h > 0 ? w / h : 16 / 9;

    function update(fields: Data) {
        const next = { ...latest.current, ...fields };
        latest.current = next;
        onChange(next);
    }
    useEffect(() => {
        let live = true;
        setSignedUrl(null);
        if (path && path !== preview?.path) {
            resolveUrl(path).then(url => {
                if (!live) return;
                setSignedUrl(url);
                if (!url) setMessage('Could not load the recording. Open the preview again.');
            }).catch(() => { if (live) setMessage('Could not load the recording. Open the preview again.'); });
        }
        return () => { live = false; };
    }, [path, preview?.path, resolveUrl, retry]);

    useEffect(() => {
        let live = true;
        let timer: ReturnType<typeof setTimeout>;
        setInspection(null);
        setInspectionError(false);
        let delay = 2000;
        async function refresh() {
            try {
                const result = await inspect(path);
                if (!live) return;
                setInspection(result);
                if (result.status === 'pending') {
                    timer = setTimeout(refresh, delay);
                    delay = Math.min(30000, delay * 2);
                }
            } catch { if (live) setInspectionError(true); }
        }
        if (path) void refresh();
        return () => {live = false; clearTimeout(timer);};
    }, [path, inspect, inspectionAttempt]);

    async function chooseVideo(capture: boolean) {
        if (busy) return;
        setBusy(true);
        setMessage('');
        try {
            let uri: string, name: string, width = 0, height = 0, seconds = 0;
            if (capture) {
                if (Platform.OS !== 'web' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
                    throw new Error('Allow camera access to record a demonstration.');
                }
                const result = await ImagePicker.launchCameraAsync({
                    mediaTypes: ['videos'], videoMaxDuration: Number(config.maximum_duration_seconds) || 120, quality: 1,
                });
                if (result.canceled) return;
                const asset = result.assets[0];
                uri = asset.uri;
                name = asset.fileName || 'demonstration.' + (asset.mimeType?.includes('quicktime') ? 'mov' : 'mp4');
                width = asset.width; height = asset.height; seconds = (asset.duration || 0) / 1000;
            } else {
                const result = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: true, base64: false });
                if (result.canceled) return;
                uri = result.assets[0].uri; name = result.assets[0].name;
            }
            const registered = await upload(uri, name, 'video');
            if (!registered) throw new Error('Video upload failed. Choose the same recording to resume.');
            const replaced = !!path && registered !== path;
            update({ ...(replaced ? {frames:[], keypoints:[], objects:[], actions:[], duration_seconds:0, sensors:[], quality:{}} : {}),
                video_path: registered, ...(seconds > 0 ? { duration_seconds: seconds } : {}),
                camera: { ...(replaced ? {} : (latest.current.camera as Data)), source: capture ? 'camera' : 'file',
                    ...(width && height ? {width, height} : {}) } });
            setPreview({path: registered, uri});
            setReplacing(false); setFrameTime(null); setCorner(null); setStart(''); setEnd('');
        } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not open the video.'); }
        finally { setBusy(false); }
    }

    function addObject() {
        const value = objectText.trim();
        if (!value) return;
        if (!objects.includes(value)) update({ objects: [...objects, value] });
        setObjectText('');
    }
    function addAction() {
        const from = Number(start), to = Number(end);
        if (!actionText.trim() || !start.trim() || !end.trim() || !Number.isFinite(from) || !Number.isFinite(to) ||
            from < 0 || from >= to || to > duration) {
            setMessage('Choose an action and enter a start and end time within the recording.');
            return;
        }
        update({ actions: [...actions, {action: actionText.trim(), start_seconds: from, end_seconds: to}]
            .sort((a,b) => a.start_seconds - b.start_seconds) });
        setStart(end); setEnd(''); setActionText(''); setMessage('');
    }
    async function markFrame() {
        try {
            if (!player.current || !w || !h) throw new Error('Wait until the video is ready.');
            setFrameTime(await player.current.pauseAt());
            setCorner(null);
        } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not pause the video.'); }
    }
    function placePoint(x: number, y: number) {
        if (frameTime === null || !viewWidth || !w || !h || !label.trim()) {
            setMessage('Enter the object or hand landmark name before tapping the frame.');
            return;
        }
        const point = originalPoint(x, y, {left: 0, top: 0, width: viewWidth, height: viewWidth / ratio}, w, h);
        const entry = {label: label.trim(), timestamp_seconds: frameTime};
        if (mode === 'hand') {
            update({keypoints: [...keypoints, {...entry, x: point[0], y: point[1]}]});
        } else {
            if (!corner) { setCorner(point); return; }
            const box = boxCorners(corner, point);
            if (!box.width || !box.height) { setMessage('Tap the opposite corner of the object.'); return; }
            update({frames: [...frames, {...entry, ...box}], objects: [...new Set([...objects, entry.label])]});
            setCorner(null);
        }
        setMessage('');
    }

    const input = (title: string, value: string, change: (s: string) => void, numeric = false) => (
        <View style={styles.field}><Text style={{color: theme.textSecondary}}>{title}</Text>
            <TextInput accessibilityLabel={title} value={value} onChangeText={change} keyboardType={numeric ? 'decimal-pad' : 'default'}
                style={[styles.input, {borderColor: theme.border, color: theme.text}]} /></View>
    );
    const remove = (title: string, fn: () => void) => <Pressable accessibilityRole="button" accessibilityLabel={'Remove ' + title}
        onPress={fn} style={styles.item}><Text style={{color: theme.text}}>{title}</Text><Text style={{color: theme.primary}}>Remove</Text></Pressable>;

    return <View style={styles.form}>
        <Text style={{color: theme.textSecondary}}>{String(config.demonstration || 'Keep the whole workspace in frame and record the requested actions in good light.')}</Text>
        {!!path && !replacing && <Button variant="outline" onPress={() => setReplacing(true)}>Replace recording</Button>}
        {replacing && <View style={styles.field}><Text style={{color:theme.textSecondary}}>Replacing the clip clears its frame and action annotations after the new upload succeeds.</Text>
            <Button variant="ghost" disabled={busy} onPress={() => setReplacing(false)}>Keep recording</Button></View>}
        {(!path || replacing) && <View style={styles.row}><Button loading={busy} onPress={() => chooseVideo(true)}>Capture video</Button>
            <Button variant="outline" disabled={busy} onPress={() => chooseVideo(false)}>Attach video</Button></View>}
        {!!path && <View style={styles.field}>
            {inspectionError ? <Button variant="outline" onPress={() => setInspectionAttempt(n=>n+1)}>Retry video checks</Button> :
                !inspection?.result ? <Text style={{color:theme.textSecondary}}>Checking video quality…</Text> :
                !inspection.result.decodable ? <Text style={{color:theme.text}}>The video could not be decoded. Replace the recording to continue.</Text> :
                <>
                    <Text style={{color:theme.text}}>Video checked · {inspection.result.width} × {inspection.result.height} · {inspection.result.duration_seconds?.toFixed(2)} seconds</Text>
                    {inspection.result.review_lighting && <Text style={{color:theme.textSecondary}}>Check the lighting. The sampled frames are very dark or bright.</Text>}
                    {inspection.result.review_motion && <Text style={{color:theme.textSecondary}}>Very little motion was detected. Check that the demonstration is visible.</Text>}
                    {inspection.result.review_framing && <Text style={{color:theme.textSecondary}}>Check the framing. The picture has little detail or most movement is at its edges.</Text>}
                </>}
            {duration > 0 && (duration < Number(config.minimum_duration_seconds || 0) || duration > Number(config.maximum_duration_seconds || Infinity)) &&
                <Text style={{color:theme.text}}>The clip falls outside the duration required for this task.</Text>}
        </View>}
        {!!message && <Text accessibilityLiveRegion="polite" style={{color: theme.text}}>{message}</Text>}
        {!!path && !uri && <Button variant="outline" onPress={() => setRetry(n => n + 1)}>Open recording preview</Button>}
        {!!uri && <View style={styles.form}>
            <View style={{width:'100%',aspectRatio:ratio,backgroundColor:'#111'}} onLayout={e => setViewWidth(e.nativeEvent.layout.width)}>
                <RecordingPlayer ref={player} uri={uri} controls={frameTime === null}
                    onSize={(width, height) => {
                        const old = (latest.current.camera || {}) as Data;
                        if (width > 0 && height > 0 && (old.width !== width || old.height !== height))
                            update({camera: {...old, width, height}});
                    }}
                    onTime={(position, seconds) => {
                        setCursor(position);
                        if (Number.isFinite(seconds) && seconds > 0 && seconds !== latest.current.duration_seconds) update({duration_seconds:seconds});
                    }}
                    onError={() => {setMessage('Preview could not play. Reopen it to get a fresh link.'); setPreview(null); setSignedUrl(null);}} />
                {frameTime !== null && <RecordingFrameOverlay onPoint={placePoint}>
                    {frames.filter(b => b.timestamp_seconds === frameTime).map((b,i) => <View pointerEvents="none" key={i} style={{position:'absolute',
                        left:b.x/w*viewWidth, top:b.y/h*viewWidth/ratio, width:b.width/w*viewWidth, height:b.height/h*viewWidth/ratio, borderWidth:2,borderColor:'#34d399'}}/>)}
                    {[...keypoints.filter(p => p.timestamp_seconds === frameTime).map(p => [p.x,p.y]), ...(corner ? [corner] : [])].map(([x,y],i) =>
                        <View pointerEvents="none" key={i} style={[styles.point,{left:x/w*viewWidth-3,top:y/h*viewWidth/ratio-3}]} />)}
                </RecordingFrameOverlay>}
            </View>
            <Text style={{color:theme.textSecondary}}>{cursor.toFixed(2)} / {duration.toFixed(2)} seconds</Text>
            {frameTime === null ? <Button variant="outline" onPress={markFrame}>Annotate this frame</Button> :
                <><View style={styles.row}><Button variant={mode==='box'?'primary':'outline'} onPress={() => {setMode('box');setCorner(null);}}>Object box</Button>
                    <Button variant={mode==='hand'?'primary':'outline'} onPress={() => {setMode('hand');setCorner(null);}}>Hand keypoint</Button></View>
                    {input(mode==='box'?'Object label':'Hand landmark',label,setLabel)}
                    <Text style={{color:theme.textSecondary}}>{mode==='hand'?'Tap the landmark in the frame.':corner?'Tap the opposite corner.':'Tap the first corner of the object.'}</Text>
                    <Button variant="outline" onPress={() => {setFrameTime(null);setCorner(null);}}>Return to playback</Button></>}
        </View>}
        {frames.map((b,i) => <View key={'box'+i}>{remove(b.label+' box at '+b.timestamp_seconds+'s',() => update({frames:frames.filter((_,j)=>j!==i)}))}</View>)}
        {keypoints.map((p,i) => <View key={'keypoint'+i}>{remove(p.label+' at '+p.timestamp_seconds+'s',() => update({keypoints:keypoints.filter((_,j)=>j!==i)}))}</View>)}
        {input('Object in frame',objectText,setObjectText)}
        <Button variant="outline" onPress={addObject}>Add object</Button>
        {objects.map((obj,i) => <View key={i}>{remove(String(obj), () => update({objects:objects.filter((_,j)=>j!==i)}))}</View>)}
        {input('Action label',actionText,setActionText)}
        <View style={styles.row}>{['reach','grasp','move','rotate','place'].map(action => <Pressable key={action} onPress={() => setActionText(action)}>
            <Text style={{color:theme.primary,padding:4}}>{action}</Text></Pressable>)}</View>
        {input('Start in seconds',start,setStart,true)}{input('End in seconds',end,setEnd,true)}
        <View style={styles.row}><Button variant="outline" onPress={() => setStart(String(cursor))}>Use playhead for start</Button>
            <Button variant="outline" onPress={() => setEnd(String(cursor))}>Use playhead for end</Button></View>
        <Button variant="outline" onPress={addAction}>Add action segment</Button>
        {actions.map((a,i) => <View key={i}>{remove(a.action+' · '+a.start_seconds+'–'+a.end_seconds+'s',() => update({actions:actions.filter((_,j)=>j!==i)}))}</View>)}
        {input('Setting and lighting',String(environment.description || ''),s => update({environment:{...environment,description:s}}))}
        {input('Camera position',String(camera.position || ''),s => update({camera:{...camera,position:s}}))}
    </View>;
}

const styles = StyleSheet.create({
    form: {gap:12}, row: {flexDirection:'row', flexWrap:'wrap', gap:8}, field: {gap:5},
    input: {borderWidth:1,borderRadius:10,paddingHorizontal:12,paddingVertical:9},
    item: {flexDirection:'row',justifyContent:'space-between',gap:8,paddingVertical:5},
    point: {position:'absolute',backgroundColor:'#34d399',borderRadius:3,width:6,height:6},
});
