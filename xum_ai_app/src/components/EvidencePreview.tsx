import React from 'react';
import { Image, Linking, Text, View } from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Button } from './primitives';
import { useTheme } from '../context/ThemeContext';
import RecordingPlayer from './RecordingPlayer';

function AudioCandidate({uri}:{uri:string}) {
    const player = useAudioPlayer(uri);
    const status = useAudioPlayerStatus(player);
    return <Button variant="outline" onPress={() => {
        if (status.playing) player.pause();
        else {if (status.didJustFinish) void player.seekTo(0); player.play();}
    }}>{status.playing ? 'Pause audio' : 'Play audio'}</Button>;
}

export function EvidencePreview({asset, modality, source}:{
    asset: Record<string,any>; modality: string; source?: string|null;
}) {
    const {theme} = useTheme();
    const kind = String(asset.modality || asset.media_type || asset.mime_type || modality || '').toLowerCase().split('/')[0];
    const uri = typeof source === 'string' && /^https?:\/\//i.test(source) ? source : null;
    const content = asset.text ?? asset.content ?? asset.messages ?? asset.conversation ?? asset.labels ?? asset.annotations;
    return <View style={{gap:8}}>
        {uri && kind==='image' && <Image source={{uri}} resizeMode="contain" style={{width:'100%',height:200}}/>}
        {uri && kind==='audio' && <AudioCandidate uri={uri}/>}
        {uri && kind==='video' && <View style={{position:'relative',width:'100%',height:210}}>
            <RecordingPlayer uri={uri} controls onSize={()=>{}} onTime={()=>{}} onError={()=>{}}/>
        </View>}
        {content!=null && <Text selectable style={{color:theme.text}}>{typeof content==='string' ? content : JSON.stringify(content,null,2)}</Text>}
        {uri && <Button variant="ghost" onPress={()=>Linking.openURL(uri)}>Open original file</Button>}
        {!uri && content==null && <Text style={{color:theme.textSecondary}}>No preview is available for this item.</Text>}
    </View>;
}
