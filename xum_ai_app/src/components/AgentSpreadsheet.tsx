import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

interface SalesRow { product: string; revenue: number }
interface SheetState {
    total?: number;
    sorted?: boolean;
    order?: string[];
    summary?: string;
    saved?: boolean;
}
interface Action {
    application: 'demo_spreadsheet';
    action_type: string;
    target: string;
    timestamp_ms: number;
    result: 'success' | 'error';
    value?: string | number;
}
interface Props {
    rows: SalesRow[];
    draft: Record<string, unknown>;
    onChange: (data: Record<string, unknown>) => void;
}
function control(label: string, disabled: boolean, onPress: () => void) {
    return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled}
        onPress={onPress} style={[styles.control, disabled && styles.disabled]}>
        <Text style={styles.controlLabel}>{label}</Text>
    </Pressable>;
}

export function AgentSpreadsheet({rows, draft, onChange}: Props) {
    const [state,setState] = useState<SheetState>((draft.outcome as SheetState) || {});
    const [events,setEvents] = useState<Action[]>((draft.events as Action[]) || []);
    const [active,setActive] = useState(false);
    const [entry,setEntry] = useState(String(state.total ?? ''));
    const [feedback,setFeedback] = useState('');
    const started = useRef(0);
    const previous = useRef(0);
    const available = rows.length > 0 && rows.every(row => Number.isFinite(row.revenue));
    const shown = state.sorted ? [...rows].sort((a,b)=>b.revenue-a.revenue) : rows;

    function action(type: string,target: string,changes: Partial<SheetState>,value?: string | number,failed=false) {
        if (!active) return;
        const nextState = {...state,...changes};
        const nextEvent: Action = {application:'demo_spreadsheet',action_type:type,target,
            timestamp_ms:previous.current+Math.max(0,Date.now()-started.current),
            result:failed?'error':'success',value};
        const nextEvents = [...events,nextEvent];
        setState(nextState); setEvents(nextEvents);
        onChange({outcome:nextState,events:nextEvents});
    }
    function toggle() {
        if (!active) {
            started.current=Date.now();
            previous.current=events[events.length-1]?.timestamp_ms ?? 0;
        }
        setActive(!active);
    }
    function setTotal(formula: boolean) {
        const value=formula?Math.round(rows.reduce((n,r)=>n+r.revenue,0)*100)/100:Number(entry);
        if (!formula && (!entry.trim() || !Number.isFinite(value))) {
            action('validation_error','total',{},undefined,true);setFeedback('Enter a number for the total.');return;
        }
        setEntry(String(value));setFeedback('');
        action(formula?'formula':'enter_number','total',{total:value,saved:false,summary:undefined},
            formula?'=SUM(revenue)':value);
    }
    return <View style={styles.panel}>
        <Text style={styles.title}>Sales worksheet</Text>
        <Text style={styles.note}>{active?'Recording worksheet actions':'Recording paused'} · {events.length} events</Text>
        {control(active?'Pause recording':'Start recording',!available,toggle)}
        {!available && <Text style={styles.note}>The task needs sales rows from the campaign administrator.</Text>}
        <View accessibilityLabel="Demonstration worksheet">
            <View style={styles.row}><Text style={styles.heading}>Product</Text><Text style={styles.heading}>Revenue</Text></View>
            {shown.map((r,i)=><View key={i} style={styles.row}><Text style={styles.cell}>{r.product}</Text><Text style={styles.cell}>{r.revenue}</Text></View>)}
        </View>
        <View style={styles.actions}>
            {control('Sort by revenue',!active,()=>action('sort','revenue',{sorted:true,order:[...rows].sort((a,b)=>b.revenue-a.revenue).map(r=>r.product),saved:false}))}
            {control('Sum revenue',!active,()=>setTotal(true))}
        </View>
        <Text style={styles.heading}>Total revenue</Text>
        <TextInput editable={active} accessibilityLabel="Total revenue" value={entry} keyboardType="decimal-pad"
            onChangeText={setEntry} style={styles.input}/>
        <View style={styles.actions}>
            {control('Apply total',!active,()=>setTotal(false))}
            {control('Create summary',!active || state.total===undefined,()=>action('summarize','report',
                {summary:shown.length+' products. Total revenue: '+state.total+'.',saved:false}))}
            {control('Save report',!active || !state.summary,()=>action('save','report',{saved:true}))}
        </View>
        {!!feedback && <Text accessibilityRole="alert" style={styles.note}>{feedback}</Text>}
        {!!state.summary && <Text style={styles.cell}>{state.summary}{state.saved?' · Saved':''}</Text>}
        {!!events.length && <><Text style={styles.heading}>Action timeline</Text>
            {events.slice(-8).map((e,i)=><Text key={i} style={styles.note}>{(e.timestamp_ms/1000).toFixed(1)} s · {e.action_type} · {e.target} · {e.result}</Text>)}</>}
    </View>;
}

const styles=StyleSheet.create({
    panel:{backgroundColor:'#101529',borderColor:'#403768',borderWidth:1,borderRadius:16,padding:16,gap:12},
    title:{color:'#f6f2ff',fontWeight:'700',fontSize:20},heading:{color:'#ddd5f5',fontWeight:'700'},
    note:{color:'#baafcc',fontSize:13},cell:{color:'#f6f2ff'},
    row:{flexDirection:'row',justifyContent:'space-between',paddingVertical:7,borderBottomColor:'#383348',borderBottomWidth:1},
    actions:{flexDirection:'row',flexWrap:'wrap',gap:8},control:{backgroundColor:'#49317a',paddingHorizontal:12,paddingVertical:9,borderRadius:8},
    controlLabel:{color:'#fff',fontWeight:'600'},disabled:{opacity:0.45},
    input:{color:'#fff',backgroundColor:'#090e20',padding:10,borderWidth:1,borderColor:'#5e557c',borderRadius:8},
});
