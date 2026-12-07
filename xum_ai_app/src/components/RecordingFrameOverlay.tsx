import React from 'react';
import { Pressable, StyleSheet } from 'react-native';

export interface FrameOverlayProps {
    onPoint(x: number, y: number): void;
    children?: React.ReactNode;
}

export default function RecordingFrameOverlay({ onPoint, children }: FrameOverlayProps) {
    return <Pressable accessibilityLabel="Mark position on paused video" style={StyleSheet.absoluteFill}
        onPress={e => onPoint(e.nativeEvent.locationX, e.nativeEvent.locationY)}>{children}</Pressable>;
}
