import React, { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { Button } from './primitives';
import { EvidencePreview } from './EvidencePreview';
import { useTheme } from '../context/ThemeContext';
import { getContributorAssetUrl, getContributorInputUrl, type AdvancedAssignment, type ContributorTokenGetter } from '../services/advancedContributorService';

interface ReviewFile { label: string; path?: string; url?: string; content?: unknown; kind: string; input: boolean }
function fileType(kind: unknown, name: unknown) {
    const type=String(kind || '').toLowerCase().split('/')[0];
    if (['audio','image','video'].includes(type)) return type;
    const ext=String(name || '').split(/[?#]/)[0].split('.').pop()?.toLowerCase();
    if (['jpg','jpeg','png','webp','gif','heic'].includes(ext || '')) return 'image';
    if (['wav','mp3','m4a','flac','ogg','aac'].includes(ext || '')) return 'audio';
    if (['mp4','mov','webm','m4v'].includes(ext || '')) return 'video';
    return type || 'document';
}
function filesFor(a: AdvancedAssignment): ReviewFile[] {
    const config=a.task?.config || {};
    const inputs = [...(Array.isArray(config.assets) ? config.assets : []), ...(Array.isArray(config.inputs) ? config.inputs : [])];
    const main=config.input_path || config.asset_path || config.source_path || config.input_asset_path || config.input_media_path || config.path;
    if (main) inputs.unshift({path:main,label:'Task input'});
    const files: ReviewFile[]=[];
    for (const input of inputs) {
        if (!input || typeof input!=='object') continue;
        const ref=String(input.path || input.input_path || input.url || input.preview_url || '');
        const content=input.text ?? input.content ?? input.messages ?? input.conversation ?? input.labels ?? input.annotations;
        if (!ref && content==null) continue;
        files.push({label:String(input.label || input.id || input.asset_id || 'Task input'),
            kind:fileType(input.modality || input.media_type || config.modality || config.media_type,ref),
            ...(/^https?:\/\//i.test(ref) ? {url:ref} : ref ? {path:ref} : {}),content,input:true});
    }
    for (const entry of Array.isArray(a.assets)?a.assets:[]) {
        if (!entry || typeof entry.path!=='string') continue;
        files.push({label:entry.path.split('/').pop() || 'Submitted file',kind:fileType(entry.kind,entry.path),path:entry.path,input:false});
    }
    return files;
}

export function ReviewMedia({assignment,token}:{assignment:AdvancedAssignment;token:ContributorTokenGetter}) {
    const {theme}=useTheme();
    const [files,setFiles]=useState<ReviewFile[]>([]);
    const [reload,setReload]=useState(0);
    useEffect(()=>{
        let live=true;
        const entries=filesFor(assignment);
        setFiles(entries);
        Promise.all(entries.map(async item=>{
            if (!item.path) return item;
            const sign=item.input?getContributorInputUrl:getContributorAssetUrl;
            try {return {...item,url:(await sign(item.path,token)) || undefined};}
            catch {return item;}
        })).then(next=>{if(live)setFiles(next);});
        return ()=>{live=false;};
    },[assignment,token,reload]);
    const config=assignment.task?.config || {};
    const sources=Array.isArray(assignment.payload?.sources) ? assignment.payload.sources : [];
    return <View style={{gap:10}}>
        {['question','claim','prompt','policy','response'].map(key=>typeof config[key]==='string' &&
            <Text selectable key={key} style={{color:theme.text}}>{key[0].toUpperCase()+key.slice(1)} · {String(config[key])}</Text>)}
        {files.map((f,i)=><View key={i} style={{gap:6}}>
            <Text style={{color:theme.textSecondary}}>{f.label}</Text>
            <EvidencePreview asset={{content:f.content}} modality={f.kind} source={f.url}/>
        </View>)}
        {files.some(f=>f.path) && <Button variant="outline" onPress={()=>setReload(n=>n+1)}>Refresh media links</Button>}
        {sources.map((s,i)=>typeof s?.url==='string' && /^https?:\/\//i.test(s.url) &&
            <Button key={i} variant="outline" onPress={()=>Linking.openURL(s.url)}>{'Open cited source ' + (i+1)}</Button>)}
        {Array.isArray(assignment.resource_checks) && assignment.resource_checks.map((c,i)=>
            <Text key={i} selectable style={{color:theme.textSecondary}}>{c.kind==='video'?'Video inspection':'Source check'} · {c.result?JSON.stringify(c.result):'Pending'}</Text>)}
    </View>;
}
