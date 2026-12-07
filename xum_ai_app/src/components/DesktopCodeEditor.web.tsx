import React, {useLayoutEffect, useRef} from 'react';
import {basicSetup} from 'codemirror';
import {javascript} from '@codemirror/lang-javascript';
import {json} from '@codemirror/lang-json';
import {python} from '@codemirror/lang-python';
import {Annotation, EditorState, Transaction} from '@codemirror/state';
import {oneDark} from '@codemirror/theme-one-dark';
import {EditorView, placeholder as placeholderText} from '@codemirror/view';

import type {SourceEditorProps} from './SourceEditor';

const fromDraft=Annotation.define<boolean>();
const appearance=EditorView.theme({
    '&':{backgroundColor:'#0b1220',border:'1px solid #713f12',borderRadius:'14px',overflow:'hidden'},
    '&.cm-focused':{outline:'2px solid #e9ac50',outlineOffset:'1px'},
    '.cm-scroller':{fontFamily:'ui-monospace, SFMono-Regular, Consolas, monospace',fontSize:'14px',lineHeight:'1.5',maxHeight:'32rem'},
    '.cm-content':{minHeight:'230px',padding:'12px 0'},
    '.cm-gutters':{backgroundColor:'#101a2c',color:'#98a6bc'},
});

export default function DesktopCodeEditor(props:SourceEditorProps) {
    const host=useRef<HTMLDivElement>(null);
    const editor=useRef<EditorView|null>(null);
    const current=useRef(props);
    const lineBreak=useRef(props.value.includes('\r\n')?'\r\n':'\n');
    current.current=props;
    const {label,language,placeholder,value}=props;

    useLayoutEffect(()=>{
        if(!host.current)return;
        const syntax=language==='python'?python():language==='json'?json():javascript();
        const view=new EditorView({
            parent:host.current,
            state:EditorState.create({doc:current.current.value,extensions:[
                basicSetup,syntax,oneDark,appearance,placeholderText(placeholder),
                EditorView.contentAttributes.of({'aria-label':label,'aria-multiline':'true',autocorrect:'off',autocapitalize:'off',spellcheck:'false'}),
                EditorView.updateListener.of(update=>{
                    if(update.docChanged && !update.transactions.some(tr=>tr.annotation(fromDraft))) {
                        current.current.onChange(update.state.doc.sliceString(0,update.state.doc.length,lineBreak.current));
                    }
                }),
            ]}),
        });
        editor.current=view;
        return ()=>{view.destroy();editor.current=null;};
    },[language,label,placeholder]);

    useLayoutEffect(()=>{
        const view=editor.current;
        if(view && view.state.doc.sliceString(0,view.state.doc.length,lineBreak.current)!==value) {
            lineBreak.current=value.includes('\r\n')?'\r\n':'\n';
            view.dispatch({changes:{from:0,to:view.state.doc.length,insert:value},
                annotations:[fromDraft.of(true),Transaction.addToHistory.of(false)]});
        }
    },[value]);

    return <div ref={host} style={{minWidth:0,width:'100%'}}/>;
}
