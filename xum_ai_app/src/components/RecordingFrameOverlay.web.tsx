import React from 'react';
import type { FrameOverlayProps } from './RecordingFrameOverlay';

export default function RecordingFrameOverlay({ onPoint, children }: FrameOverlayProps) {
    return <div aria-label="Mark position on paused video" style={{position:'absolute',inset:0,cursor:'crosshair'}}
        onClick={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            onPoint(e.clientX - rect.left, e.clientY - rect.top);
        }}>{children}</div>;
}
