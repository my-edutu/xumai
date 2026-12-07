import React, { useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import { ResizeMode, Video } from 'expo-av';
import { boxCorners, makePayload, mediaKind, originalPoint } from './studioEditorModel';
import type { Annotation, Point, StudioEditorProps } from './studioEditorModel';

/** Mobile image workbench. Detailed regions, tracks and timed annotation use the desktop editor. */
export default function AdvancedStudioEditor(props:StudioEditorProps){
  return <MobileEditor key={props.config.asset_id} {...props}/>;
}
function MobileEditor({config,draft,onChange,assetUrl}:StudioEditorProps){
  const [label,setLabel]=useState<string>(config.classes?.[0]??''),[tool,setTool]=useState('bounding_box');
  const [dimensions,setDimensions]=useState([0,0]),[layout,setLayout]=useState(0),[first,setFirst]=useState<Point|null>(null);
  const [error,setError]=useState('');
  const [w,h]=dimensions,kind=mediaKind(config,assetUrl),rows=(draft.annotations??[]) as Annotation[];
  const status=(s:string)=><Text style={{color:'#d9e5f7',marginVertical:6}}>{s}</Text>;
  const button=(s:string,click:()=>void,selected=false)=><Pressable key={s} accessibilityRole="button" onPress={click} style={{padding:8,borderRadius:6,backgroundColor:selected?'#146b63':'#26384c'}}><Text style={{color:'white'}}>{s}</Text></Pressable>;
  if(!assetUrl)return status('A signed source asset is required to annotate.');
  if(kind==='unsupported')return status('This file type has no mobile annotation viewer.');
  if(kind!=='image')return <View><Video source={{uri:assetUrl}} useNativeControls resizeMode={ResizeMode.CONTAIN} style={{width:'100%',height:220}} onError={()=>setError('Source playback failed.')}/>{status(error||'Use Studio on desktop to annotate frames or timed segments.')}</View>;
  const update=(items:Annotation[])=>onChange({...draft,...makePayload(config,items,w,h,0)});
  const mismatch=w>0&&((config.image_width&&config.image_width!==w)||(config.image_height&&config.image_height!==h));
  return <View style={{padding:12,backgroundColor:'#111b2a',borderRadius:10,gap:8}}>
    <ScrollView horizontal contentContainerStyle={{gap:6}}>{(config.classes??[]).map((c:string)=>button(c,()=>setLabel(c),label===c))}</ScrollView>
    <View style={{flexDirection:'row',gap:6}}>{['bounding_box','keypoint'].map(t=>button(t.replace('_',' '),()=>{setTool(t);setFirst(null);},tool===t))}</View>
    {status(tool==='keypoint'?'Tap a point on the source image.':first?'Tap the opposite corner.':'Tap the first corner of a box.')}
    <View onLayout={e=>setLayout(e.nativeEvent.layout.width)} style={{width:'100%',aspectRatio:w&&h?w/h:1,position:'relative'}}>
      <Image source={{uri:assetUrl}} resizeMode="contain" style={{width:'100%',height:'100%'}} onLoad={e=>{setDimensions([e.nativeEvent.source.width,e.nativeEvent.source.height]);}} onError={()=>setError('Source image could not be loaded.')}/>
      {!!w&&!!h&&layout>0&&rows.map((a,i)=>{
        const p=a.points?.[0];const xy=p?(Array.isArray(p)?p:[p.x,p.y]):undefined;
        if(a.x===undefined&&!xy)return null;
        return <View key={i} pointerEvents="none" style={{position:'absolute',left:(a.x??xy![0])*layout/w,top:(a.y??xy![1])*layout/w,width:a.width?a.width*layout/w:6,height:a.height?a.height*layout/w:6,borderWidth:2,borderColor:'#49e7c5'}}/>;
      })}
      <Pressable accessibilityLabel="Annotation canvas" style={{position:'absolute',top:0,left:0,right:0,bottom:0}} onPress={e=>{
        if(!w||!h||!layout||!label||mismatch)return;
        const point=originalPoint(e.nativeEvent.locationX,e.nativeEvent.locationY,{left:0,top:0,width:layout,height:layout*h/w},w,h);
        const item={class:label,type:tool,object_id:'obj-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8)};
        if(tool==='keypoint'){update([...rows,{...item,points:[point]}]);return;}
        if(!first){setFirst(point);return;}
        const box=boxCorners(first,point);if(box.width&&box.height)update([...rows,{...item,...box}]);setFirst(null);
      }}/>
    </View>
    {first&&button('Cancel box',()=>setFirst(null))}
    {rows.map((a,i)=><View key={a.object_id+'-'+i} style={{flexDirection:'row',alignItems:'center',gap:8}}>{status(a.class+' · '+a.type)}{button('Remove',()=>update(rows.filter((_,j)=>j!==i)))}</View>)}
    {status(mismatch?'Source dimensions differ from the task.':error||'Polygons, OCR and segmentation are available in desktop Studio.')}
  </View>;
}
