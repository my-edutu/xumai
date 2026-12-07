import { createWriteStream } from 'node:fs';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline,Transform } from 'node:stream';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { inspectSource,inspectVideo } from './inspect.mjs';
const base=process.env.SUPABASE_URL, role=process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base||!role) throw new Error('Quality worker requires a configured storage gateway');
const headers={apikey:role,Authorization:'Bearer '+role};
async function rpc(action,data={}) {
  const response=await fetch(new URL('/rest/v1/rpc/advanced_quality_worker_v1',base),{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),
    body:JSON.stringify({p_action:action,p_data:data})});
  if(!response.ok)throw new Error('Quality gateway unavailable');return response.json();
}
async function video(path) {
  const folder=await mkdtemp(join(tmpdir(),'xum-media-'));
  try {
    const url=new URL('/storage/v1/object/authenticated/advanced-assets/'+path.split('/').map(encodeURIComponent).join('/'),base);
    const res=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(60000)});
    if(!res.ok)throw new Error('Media temporarily unavailable');
    const max=256*1024*1024;let size=0;
    if(Number(res.headers.get('content-length'))>max){await res.body.cancel();return {decodable:false,reason:'file_size_limit'};}
    const limiter=new Transform({transform(chunk,enc,cb){size+=chunk.length;cb(size>max?new Error('Media size limit'):null,chunk);}});
    const file=join(folder,'source');
    await promisify(pipeline)(res.body,limiter,createWriteStream(file,{mode:0o600}));
    return await inspectVideo(file);
  } finally {await rm(folder,{recursive:true,force:true});}
}
const once=process.argv.includes('--once');
do {
  try {
    const job=await rpc('claim');
    if(job) {
      const result=job.kind==='video'?await video(job.resource):await inspectSource(job.resource);
      await rpc('finish',{id:job.id,token:job.token,result});
    } else if(!once)await wait(2000);
  }catch{console.warn('Inspection unavailable. The leased job can be retried.');if(once)process.exitCode=1;else await wait(5000);}
}while(!once);
