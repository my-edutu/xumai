import { signStoragePaths } from './media.ts';
import { enterpriseHandler, HttpError } from './handler.ts';
import { deliveryFiles } from '../../../xum_ai_app/src/services/advancedDelivery.ts';

const base = Deno.env.get('SUPABASE_URL')!;
const role = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const headers = {apikey:role, Authorization:'Bearer '+role, 'Content-Type':'application/json'};
const encode64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
Deno.serve(enterpriseHandler({
  async deliver(snapshot) {
    try {
      const files=await deliveryFiles(snapshot);
      return files.map(file=>{
        if(typeof file.content==='string')return {name:file.name,encoding:'utf8',content:file.content};
        let binary='';
        for(let i=0;i<file.content.length;i+=8192)binary+=String.fromCharCode(...file.content.subarray(i,i+8192));
        return {name:file.name,encoding:'base64',content:btoa(binary)};
      });
    }catch{throw new HttpError(422,'Requested export format is incompatible with these annotations');}
  },
  async rpc(hash,action,data) {
    const res = await fetch(base+'/rest/v1/rpc/advanced_enterprise_v1',{method:'POST',headers,
      body:JSON.stringify({p_key_hash:hash,p_action:action,p_data:data})});
    const result = await res.json();
    if (!res.ok) {
      const statuses: Record<string,number> = {PT401:401,PT403:403,PT404:404,PT409:409,PT422:422,PT429:429,'28000':401,'42501':403,P0002:404,'22023':400,'22P02':400,'23514':400,'23505':409,P0001:400};
      const status = statuses[result.code] ?? 500;
      throw new HttpError(status,({401:'Invalid enterprise key',403:'Insufficient access',404:'Resource not found',429:'Rate limit reached',400:'Invalid request',409:'Conflict',422:'Export format is incompatible with the dataset'} as Record<number,string>)[status] ?? 'Enterprise request failed');
    }
    return result;
  },
  sign: (bucket, paths, ttl) => signStoragePaths(base, headers, bucket, paths, ttl),
  async seal(secret) {
    const raw = Uint8Array.from(atob(Deno.env.get('ADVANCED_WEBHOOK_ENCRYPTION_KEY') ?? ''),c=>c.charCodeAt(0));
    if (raw.length !== 32) throw new HttpError(503,'Webhook registration unavailable');
    const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(secret));
    return ['v1',encode64(iv),encode64(new Uint8Array(cipher))].join('.');
  },
}));
