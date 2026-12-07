import React from 'react';
import {StyleSheet,TextInput} from 'react-native';

export interface SourceEditorProps {
    label: string;
    language: string;
    value: string;
    placeholder: string;
    onChange(value: string): void;
}

export function SourceEditor({label,value,placeholder,onChange}:SourceEditorProps) {
    return <TextInput accessibilityLabel={label} value={value} onChangeText={onChange}
        multiline autoCapitalize="none" autoCorrect={false} spellCheck={false}
        style={styles.input} placeholder={placeholder} placeholderTextColor="#94a3b8"/>;
}

const styles=StyleSheet.create({
    input:{minHeight:230,borderRadius:14,borderWidth:1,borderColor:'#713f12',backgroundColor:'#0b1220',
        padding:14,color:'#fef3c7',fontSize:13,lineHeight:20,fontFamily:'monospace',textAlignVertical:'top'},
});
