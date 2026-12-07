import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { ResizeMode, Video } from 'expo-av';

export interface RecordingPlayerRef { pauseAt(): Promise<number> }
export interface RecordingPlayerProps {
    uri: string;
    controls: boolean;
    onSize(width: number, height: number): void;
    onTime(seconds: number, duration: number): void;
    onError(): void;
}

export default forwardRef<RecordingPlayerRef, RecordingPlayerProps>(function RecordingPlayer(props, ref) {
    const player = useRef<Video>(null);
    useImperativeHandle(ref, () => ({
        async pauseAt() {
            const status = await player.current?.pauseAsync();
            if (!status?.isLoaded) throw new Error('Wait until the recording is ready.');
            return status.positionMillis / 1000;
        },
    }), []);
    return <Video ref={player} source={{uri: props.uri}} resizeMode={ResizeMode.CONTAIN} style={StyleSheet.absoluteFill}
        useNativeControls={props.controls} progressUpdateIntervalMillis={100}
        onReadyForDisplay={({naturalSize}) => props.onSize(naturalSize.width, naturalSize.height)}
        onPlaybackStatusUpdate={s => { if (s.isLoaded) props.onTime(s.positionMillis / 1000, (s.durationMillis || 0) / 1000); }}
        onError={props.onError}/>;
});
