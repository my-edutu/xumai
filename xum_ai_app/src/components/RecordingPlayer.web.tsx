import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import type { RecordingPlayerProps, RecordingPlayerRef } from './RecordingPlayer';

export default forwardRef<RecordingPlayerRef, RecordingPlayerProps>(function RecordingPlayer(props, ref) {
    const player = useRef<HTMLVideoElement>(null);
    useImperativeHandle(ref, () => ({
        async pauseAt() {
            const video = player.current;
            if (!video || video.readyState < 1) throw new Error('Wait until the recording is ready.');
            video.pause();
            return video.currentTime;
        },
    }), []);
    function updateTime(event: React.SyntheticEvent<HTMLVideoElement>) {
        const video = event.currentTarget;
        props.onTime(video.currentTime, video.duration);
    }
    return <video ref={player} src={props.uri} playsInline controls={props.controls} preload="auto"
        style={{width:'100%', height:'100%', objectFit:'contain'}}
        onLoadedMetadata={e => {props.onSize(e.currentTarget.videoWidth, e.currentTarget.videoHeight); updateTime(e);}}
        onTimeUpdate={updateTime} onSeeked={updateTime} onDurationChange={updateTime} onError={props.onError}/>;
});
