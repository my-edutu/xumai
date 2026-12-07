import React, { useEffect, useRef, useState } from 'react';
import { boxCorners, makePayload, mediaKind, originalPoint, polygonArea, seekTime, stepHistory, upsertObject } from './studioEditorModel';
import type { Annotation, History, Point, StudioEditorProps } from './studioEditorModel';

export default function AdvancedStudioEditor(props:StudioEditorProps) {
  return <Editor key={props.config.asset_id} {...props}/>;
}
function Editor({config,draft,onChange,assetUrl}:StudioEditorProps){
  const kind=mediaKind(config,assetUrl), classes:string[]=config.classes??[];
  const [label,setLabel]=useState(classes[0]??''),[mode,setMode]=useState('bounding_box');
  const [width,setWidth]=useState(0),[height,setHeight]=useState(0),[duration,setDuration]=useState(0);
  const [zoom,setZoom]=useState(1),[time,setTime]=useState(0),[start,setStart]=useState(0);
  const [text,setText]=useState(''),[track,setTrack]=useState('track-1'),[error,setError]=useState('');
  const [points,setPoints]=useState<Point[]>([]),[drag,setDrag]=useState<[Point,Point]|null>(null);
  const media=useRef<HTMLMediaElement|null>(null),fps=Number(config.fps??config.frame_rate);
  const frame=fps>0?Math.floor(time*fps):undefined;
  const [history,setHistory]=useState<History>(()=>({current:(draft.annotations??[]) as Annotation[],past:[],future:[]}));
  const last=useRef(draft.annotations);
  useEffect(()=>{if(draft.annotations!==last.current){
    last.current=draft.annotations;setHistory({past:[],future:[],current:(draft.annotations??[]) as Annotation[]});
  }},[draft.annotations]);
  function edit(op:'edit'|'undo'|'redo',next?:Annotation[]){
    const value=stepHistory(history,op,next);last.current=value.current;setHistory(value);
    onChange({...draft,...makePayload(config,value.current,width,height,duration)});
  }
  function add(shape:Partial<Annotation>,type=mode){
    if(!label){setError('Define an annotation class for this task.');return;}
    const tracking=type==='tracking_box';
    if(tracking && (!track.trim()||frame===undefined)){setError('A track ID and source frame rate are required.');return;}
    if(type==='ocr'&&!text.trim()){setError('Enter the text to transcribe before drawing its box.');return;}
    const item:Annotation={object_id:tracking?track.trim():crypto.randomUUID(),class:label,type,...shape};
    if(tracking)item.track_id=item.object_id;
    if(kind==='video' && frame!==undefined && shape.start_seconds===undefined)item.frame=frame;
    edit('edit',upsertObject(history.current,item));setError('');
  }
  const mismatch=width>0&&((config.image_width&&width!==config.image_width)||(config.image_height&&height!==config.image_height));
  const canDraw=width>0&&height>0&&!mismatch&&(kind!=='video'||Boolean(fps>0));
  function position(e:React.PointerEvent<SVGSVGElement>){return originalPoint(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect(),width,height);}
  const temporal=['diarization','transcription','temporal'].includes(mode);
  const choices=kind==='audio'?['diarization','transcription']:['bounding_box','polygon','segmentation','keypoint','ocr',...(kind==='video'?['tracking_box','temporal']:[])];
  const activeMode=choices.includes(mode)?mode:choices[0];
  useEffect(()=>{if(activeMode!==mode)setMode(activeMode);},[mode,activeMode]);
  function goFrame(n:number){if(media.current&&fps>0&&duration>0){media.current.pause();media.current.currentTime=seekTime(n,fps,duration);}}
  const toolbar:React.CSSProperties={display:'flex',flexWrap:'wrap',gap:10,alignItems:'center',margin:'10px 0'};
  const mediaStyle:React.CSSProperties={display:'block',width:'100%',height:'auto'};
  const onMediaError=()=>setError('The source could not be loaded. Refresh access or use a supported media encoding.');
  function metadata(m:HTMLMediaElement){
    setDuration(Number.isFinite(m.duration)?m.duration:0);
    if(m instanceof HTMLVideoElement){setWidth(m.videoWidth);setHeight(m.videoHeight);}
  }
  if(!assetUrl||kind==='unsupported')return <p role="status">{assetUrl?'This file type has no annotation viewer.':'A signed source asset is required to annotate.'}</p>;
  return <section aria-label="Studio annotation workspace" style={{background:'#111b2a',color:'#e8edf5',padding:16,borderRadius:12,font:'14px system-ui'}}>
    <style>{'.studio-tools :is(button,select,input){padding:6px 9px;background:#26364b;color:#f8fafc;border:1px solid #526071;border-radius:5px}.studio-tools button:disabled{opacity:.45}'}</style>
    <div className="studio-tools" style={toolbar}>
      <label>Class <select value={label} onChange={e=>setLabel(e.target.value)}>{classes.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Tool <select aria-label="Annotation tool" value={activeMode} onChange={e=>{setMode(e.target.value);setPoints([]);setDrag(null);}}>{choices.map(c=><option value={c} key={c}>{c.replace(/_/g,' ')}</option>)}</select></label>
      {kind!=='audio'&&<label>Zoom <select value={zoom} onChange={e=>setZoom(+e.target.value)}>{[1,1.5,2,3,4].map(z=><option key={z} value={z}>{z*100}%</option>)}</select></label>}
      <button type="button" disabled={!history.past.length} onClick={()=>edit('undo')}>Undo</button>
      <button type="button" disabled={!history.future.length} onClick={()=>edit('redo')}>Redo</button>
      {mode==='tracking_box'&&<label>Track ID <input value={track} onChange={e=>setTrack(e.target.value)}/></label>}
      {(mode==='ocr'||temporal)&&<label>{mode==='diarization'?'Speaker':'Text'} <input value={text} onChange={e=>setText(e.target.value)}/></label>}
    </div>
    <div style={{overflow:'auto',maxHeight:'65vh',background:'#070e18',borderRadius:8}}>
      <div style={{width:zoom*100+'%',position:'relative'}}>
        {kind==='image'?<img src={assetUrl} alt="Source for annotation" draggable={false} style={mediaStyle} onError={onMediaError} onLoad={e=>{setWidth(e.currentTarget.naturalWidth);setHeight(e.currentTarget.naturalHeight);}}/>:
          kind==='audio'?<audio aria-label="Source audio" controls ref={n=>{media.current=n;}} onError={onMediaError} onLoadedMetadata={e=>metadata(e.currentTarget)} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} src={assetUrl}/>:
          <video aria-label="Source video" playsInline ref={n=>{media.current=n;}} style={mediaStyle} src={assetUrl} onError={onMediaError} onLoadedMetadata={e=>metadata(e.currentTarget)} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} onSeeked={e=>setTime(e.currentTarget.currentTime)}/>}
        {canDraw&&<svg aria-label="Annotation canvas" viewBox={'0 0 '+width+' '+height} style={{position:'absolute',inset:0,width:'100%',height:'100%',touchAction:'none',cursor:'crosshair'}}
          onPointerDown={e=>{if(temporal||e.button!==0)return;media.current?.pause();const p=position(e);
            if(mode==='polygon'||mode==='segmentation'){setPoints([...points,p]);return;}
            if(mode==='keypoint'){add({points:[p]});return;}
            e.currentTarget.setPointerCapture(e.pointerId);setDrag([p,p]);}}
          onPointerMove={e=>{if(drag)setDrag([drag[0],position(e)]);}}
          onPointerCancel={()=>setDrag(null)}
          onPointerUp={e=>{if(!drag)return;const box=boxCorners(drag[0],position(e));setDrag(null);
            if(box.width&&box.height)add({...box,...(mode==='ocr'?{text:text.trim()}:{})});}}>
          <g stroke="#49e7c5" strokeWidth={Math.max(1,width/450)} fill="rgba(44,221,187,.18)">
            {history.current.filter(a=>a.frame===undefined||a.frame===frame).map(a=>{
              if(a.width!==undefined)return <rect key={a.object_id} x={a.x} y={a.y} width={a.width} height={a.height}/>;
              if(!a.points)return null;
              const pts=a.points.map(p=>Array.isArray(p)?p:[p.x,p.y]);
              if(a.type.startsWith('keypoint'))return <g key={a.object_id}>{pts.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={Math.max(2,width/180)}/>)}</g>;
              return <polygon key={a.object_id} points={pts.map(p=>p.join(',')).join(' ')}/>;
            })}
            {drag&&<rect {...boxCorners(...drag)} stroke="#ffcf66"/>}
            {points.length>0&&<polyline points={points.map(p=>p.join(',')).join(' ')} stroke="#ffcf66"/>}
          </g></svg>}
      </div>
    </div>
    {mismatch&&<p role="alert">The decoded source dimensions differ from the task configuration.</p>}
    {kind==='video'&&!(fps>0)&&<p>Frame annotation requires the source frame rate. Temporal labeling is available.</p>}
    {kind==='video'&&<div className="studio-tools" style={toolbar}>
      <button type="button" onClick={()=>{if(media.current?.paused)void media.current.play().catch(onMediaError);else media.current?.pause();}}>Play / pause</button>
      <input aria-label="Video time" type="range" min={0} max={duration||1} step="any" value={time} onChange={e=>{if(media.current)media.current.currentTime=+e.target.value;}}/>
      {frame!==undefined&&<><button type="button" onClick={()=>goFrame(frame-1)}>Previous frame</button><span>Frame {frame}</span><button type="button" onClick={()=>goFrame(frame+1)}>Next frame</button></>}
    </div>}
    <div className="studio-tools" style={toolbar}>
      {['polygon','segmentation'].includes(mode)&&<><button type="button" disabled={points.length<3||polygonArea(points)===0} onClick={()=>{add({points});setPoints([]);}}>Finish region</button><button type="button" disabled={!points.length} onClick={()=>setPoints([])}>Cancel region</button></>}
      {temporal&&<><button type="button" onClick={()=>setStart(media.current?.currentTime??0)}>Mark start</button><span>{start.toFixed(2)} – {time.toFixed(2)} s</span>
        <button type="button" disabled={time<=start||!text.trim()} onClick={()=>add({start_seconds:start,end_seconds:time,text:text.trim()})}>Add segment</button></>}
      {width>0&&<span>{width} × {height} source pixels</span>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <strong>Objects ({history.current.length})</strong>
    <ul className="studio-tools">{history.current.map((a,i)=><li key={a.object_id+'-'+a.frame} style={{margin:'6px 0'}}>
      {a.class} · {a.type.replace(/_/g,' ')} {a.track_id??''} {a.frame!==undefined?'· frame '+a.frame:''} {a.text??''}
      {a.start_seconds!==undefined?' '+a.start_seconds.toFixed(2)+'–'+a.end_seconds?.toFixed(2)+' s':''}
      <button type="button" aria-label={'Remove object '+(i+1)} onClick={()=>edit('edit',history.current.filter((_,j)=>i!==j))}>Remove</button>
    </li>)}</ul>
  </section>;
}
