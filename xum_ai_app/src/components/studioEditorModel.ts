import type { StudioSubmission } from '../services/studioExports';

export type Annotation = StudioSubmission['annotations'][number];
export type Point = [number,number];
export interface StudioEditorProps {
  config: Record<string,any>;
  draft: Record<string,unknown>;
  onChange(value: Record<string,unknown>):void;
  assetUrl:string|null;
}
export function mediaKind(config:Record<string,any>,url:string|null):'image'|'audio'|'video'|'unsupported' {
  const source=String(config.media_type??config.modality??config.kind??config.mime_type??'').toLowerCase();
  for(const kind of ['image','video','audio'] as const)if(source===kind || source.startsWith(kind+'/'))return kind;
  const name=String(config.file_name??config.asset_path??url??'').split(/[?#]/)[0].toLowerCase();
  if(/\.(mp4|webm|mov|m4v|ogv)$/.test(name))return 'video';
  if(/\.(mp3|wav|m4a|ogg|flac|aac)$/.test(name))return 'audio';
  if(/\.(pdf|pcd|ply|docx?|zip|bin)$/.test(name)||source && !['photo','still'].includes(source))return 'unsupported';
  return 'image';
}
/** Coordinates use the displayed asset's rectangle, including its zoom and scroll offset. */
export function originalPoint(x:number,y:number,rect:{left:number;top:number;width:number;height:number},w:number,h:number):Point {
  if(rect.width<=0||rect.height<=0||w<=0||h<=0)throw new Error('Source dimensions required.');
  return [Math.max(0,Math.min(w,Math.round((x-rect.left)*w/rect.width))),Math.max(0,Math.min(h,Math.round((y-rect.top)*h/rect.height)))];
}
export function boxCorners(a:Point,b:Point) {
  return {x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),width:Math.abs(b[0]-a[0]),height:Math.abs(b[1]-a[1])};
}
export function polygonArea(points:Point[]){
  return Math.abs(points.reduce((sum,[x,y],i)=>{const next=points[(i+1)%points.length];return sum+x*next[1]-y*next[0];},0)/2);
}
export function upsertObject(rows:Annotation[],next:Annotation) {
  const found=rows.findIndex(a=>a.object_id===next.object_id && a.frame===next.frame);
  return found<0?[...rows,next]:rows.map((a,i)=>i===found?next:a);
}
export function seekTime(frame:number,fps:number,duration:number){
  if(!Number.isFinite(fps)||fps<=0||!Number.isFinite(duration)||duration<=0)throw new Error('Frame rate and duration required.');
  const count=Math.max(1,Math.ceil(fps*duration));
  return Math.min(duration-0.000001,(Math.min(count-1,Math.max(0,Math.round(frame)))+0.5)/fps);
}
export interface History {past:Annotation[][];current:Annotation[];future:Annotation[][]}
export function stepHistory(history:History,op:'undo'|'redo'|'edit',next:Annotation[]=[]):History {
  const {past,current,future}=history;
  if(op==='undo')return past.length?{past:past.slice(0,-1),current:past[past.length-1],future:[current,...future]}:history;
  if(op==='redo')return future.length?{past:[...past,current],current:future[0],future:future.slice(1)}:history;
  return {past:[...past.slice(-39),current],current:next,future:[]};
}
export function makePayload(config:Record<string,any>,rows:Annotation[],width:number,height:number,duration:number){
  return {asset_id:config.asset_id,schema_version:'1.0',classes:config.classes,annotations:rows,
    ...(config.file_name?{file_name:config.file_name}:{}),...(width>0&&height>0?{image_width:width,image_height:height}:{}),
    ...(duration>0?{duration_seconds:duration}:{})};
}
