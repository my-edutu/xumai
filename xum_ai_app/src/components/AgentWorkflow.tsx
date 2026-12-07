import React, { useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Button, Card } from './primitives';
import { useTheme } from '../context/ThemeContext';
import { initialWorkflow, workflowTitles, type WorkflowDefinition, type WorkflowAction, type WorkflowOutcome } from '../services/agentWorkflows';

interface Props { definition:WorkflowDefinition; draft:Record<string,unknown>; onChange:(next:Record<string,unknown>)=>void }
export function AgentWorkflow({definition,draft,onChange}:Props) {
    const {theme}=useTheme();
    const items=definition.items, fields=definition.fields;
    const [active,setActive]=useState(false);
    const [query,setQuery]=useState('');
    const [selected,setSelected]=useState<string|null>(null);
    const latest=useRef(draft);
    latest.current=draft;
    const start=useRef(0), offset=useRef(0);
    const outcome=(draft.outcome as WorkflowOutcome) || initialWorkflow(definition);
    const events=(draft.events as WorkflowAction[]) || [];
    const item=items.find(row=>row.id===selected);
    function record(action: Omit<WorkflowAction,'application'|'timestamp_ms'|'result'>) {
        if (!active) return;
        const previous=(latest.current.events as WorkflowAction[]) || [];
        const before=(latest.current.outcome as WorkflowOutcome) || initialWorkflow(definition);
        const entry: WorkflowAction={...action,application:definition.environment,result:'success',timestamp_ms:Math.max(
            previous[previous.length-1]?.timestamp_ms||0,offset.current+Math.max(0,Date.now()-start.current))};
        const after={...before};
        if(action.action_type==='edit_field' && action.field) {
            after.records={...before.records,[action.target]:{...before.records[action.target],[action.field]:action.value ?? ''}};
            after.saved=false;
        }
        if(action.action_type==='save') after.saved=true;
        const last=previous[previous.length-1];
        // Coalesce typing into one field edit. Switching fields or returning later keeps the correction visible.
        const typing=last && (action.action_type==='edit_field'||action.action_type==='search') &&
            last.action_type===action.action_type && last.target===action.target && last.field===action.field &&
            entry.timestamp_ms-last.timestamp_ms<1000;
        const next={environment:definition.environment,events:[...(typing?previous.slice(0,-1):previous),entry],outcome:after};
        latest.current=next;onChange(next);
    }
    const inputStyle={borderWidth:1,borderColor:theme.border,color:theme.text,borderRadius:8,padding:10};
    return <Card title={workflowTitles[definition.environment] || 'Demonstration'}>
        <Text style={{color:theme.textSecondary}}>{active?'Recording demonstration':'Recording paused'} · {events.length} events</Text>
        <Button variant="outline" onPress={()=>{
            if(!active){start.current=Date.now();offset.current=events[events.length-1]?.timestamp_ms||0;}
            setActive(!active);
        }}>{active?'Pause recording':'Start recording'}</Button>
        <TextInput accessibilityLabel="Search demonstration items" editable={active} value={query} style={inputStyle} placeholder="Search items"
            placeholderTextColor={theme.textSecondary} onChangeText={value=>{setQuery(value);record({action_type:'search',target:'items',value});}}/>
        {items.filter(row=>(row.title+' '+row.description).toLowerCase().includes(query.trim().toLowerCase())).map(row=>
            <Button key={row.id} variant={row.id===selected?'primary':'outline'} disabled={!active}
                onPress={()=>{setSelected(row.id);record({action_type:'select_item',target:row.id});}}>{row.title}</Button>)}
        {item && <View style={{gap:12}}>
            <Text selectable style={{color:theme.text}}>{item.description}</Text>
            {fields.map(field=><View key={field.id} style={{gap:6}}>
                <Text style={{color:theme.text}}>{field.label}</Text>
                {field.options?.length ? <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
                    {field.options.map(value=><Button key={value} disabled={!active} size="sm" variant={outcome.records[item.id]?.[field.id]===value?'primary':'outline'}
                        onPress={()=>record({action_type:'edit_field',target:item.id,field:field.id,value})}>{value}</Button>)}</View> :
                    <TextInput accessibilityLabel={field.label} editable={active} multiline={field.multiline} maxLength={4096} style={inputStyle}
                        value={outcome.records[item.id]?.[field.id] || ''} onChangeText={value=>record({action_type:'edit_field',target:item.id,field:field.id,value})}/>}
            </View>)}
            <Button disabled={!active} onPress={()=>record({action_type:'save',target:'workspace'})}>Save changes</Button>
        </View>}
        {events.length>0 && <View style={{gap:4}}><Text style={{color:theme.text}}>Action timeline</Text>
            {events.slice(-20).map((event,i)=><Text key={i} style={{color:theme.textSecondary}}>
                {(event.timestamp_ms/1000).toFixed(1)}s · {event.action_type.replace(/_/g,' ')} · {event.field || event.target}
            </Text>)}</View>}
    </Card>;
}
