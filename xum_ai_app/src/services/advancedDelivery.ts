import { exportStudioDataset } from './studioExports.ts';
import type { StudioSubmission, StudioFormat, StudioFile } from './studioExports.ts';
type Row = Record<string,any>;
/** Builds a file set from one immutable, authorized export snapshot. */
export async function deliveryFiles(snapshot:Row):Promise<StudioFile[]> {
  const records:Row[]=snapshot.records;
  if(!Array.isArray(records)||!records.length)throw new Error('Export has no approved records');
  const format=snapshot.format as StudioFormat;
  const manifest={id:snapshot.id,dataset_id:snapshot.dataset_id,version:snapshot.version,format,
    records:records.map(({payload,...metadata})=>metadata)};
  const files:StudioFile[]=[{name:'manifest.json',content:JSON.stringify(manifest,null,2)}];
  if(format==='jsonl')return [...files,{name:'records.jsonl',content:records.map(r=>JSON.stringify(r)).join('\n')+'\n'}];
  if(format==='csv'){
    const keys=Array.from(new Set(records.flatMap(r=>Object.keys(r))));
    const csv=(v:unknown)=>'"'+String(typeof v==='object'?JSON.stringify(v):v??'').replace(/"/g,'""')+'"';
    return [...files,{name:'records.csv',content:[keys.map(csv).join(','),...records.map(r=>keys.map(k=>csv(r[k])).join(','))].join('\r\n')+'\r\n'}];
  }
  if(format==='parquet' && records.some(r=>r.module!=='studio')){
    const {parquetWriteBuffer}=await import('hyparquet-writer');
    const bytes=parquetWriteBuffer({columnData:[{name:'record_id',type:'STRING',data:records.map(r=>r.record_id)},{name:'record',type:'JSON',data:records}]});
    return [...files,{name:'records.parquet',content:new Uint8Array(bytes)}];
  }
  if(records.some(r=>r.module!=='studio'))throw new Error('Annotation format requires a Studio dataset');
  const classes=Array.from(new Set<string>(records.flatMap(r=>r.config.classes)));
  const assets: StudioSubmission[] = records.map(r => ({
    ...r.payload, asset_id: r.record_id,
    file_name: r.record_id + '-' + (r.payload.file_name ?? r.config.file_name ?? r.payload.asset_id),
    image_width: r.payload.image_width ?? r.config.image_width,
    image_height: r.payload.image_height ?? r.config.image_height,
    duration_seconds: r.payload.duration_seconds ?? r.config.duration_seconds,
    annotations: r.payload.annotations,
  }));
  return [...files,...await exportStudioDataset(assets,format,{classes,columns:records[0].config.export_columns})];
}
