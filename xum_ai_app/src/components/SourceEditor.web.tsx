import React, {lazy, Suspense} from 'react';
import type {SourceEditorProps} from './SourceEditor';

const DesktopEditor=lazy(()=>import('./DesktopCodeEditor.web'));

export function SourceEditor(props:SourceEditorProps) {
    return <Suspense fallback={<div role="status">Loading editor…</div>}>
        <DesktopEditor {...props}/>
    </Suspense>;
}
