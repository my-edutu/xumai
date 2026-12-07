import { AssistanceError, modelAssistance, type Provider } from './handler.ts';

const base = Deno.env.get('SUPABASE_URL')!;
const key = Deno.env.get('SUPABASE_ANON_KEY')!;
const configured = JSON.parse(Deno.env.get('XUM_MODEL_PROVIDERS') ?? '{}') as
  Record<string, Omit<Provider, 'key'> & { key_env?: string }>;

Deno.serve(modelAssistance({
  provider(name) {
    if (!Object.hasOwn(configured,name)) return undefined;
    const p = configured[name];
    return { ...p, key: p.key_env ? Deno.env.get(p.key_env) : undefined };
  },
  async inputs(token,task,provider,capability) {
    const res = await fetch(base+'/rest/v1/rpc/advanced_model_input_v1',{method:'POST',
      headers:{apikey:key,Authorization:token,'Content-Type':'application/json'},
      body:JSON.stringify({p_task:task,p_provider:provider,p_capability:capability})});
    if (!res.ok) throw new AssistanceError(res.status===401?401:res.status===400?400:403,'Campaign authorization or task input unavailable');
    return res.json();
  },
  async mediaUrl(token,path) {
    const res = await fetch(base+'/storage/v1/object/sign/advanced-inputs/'+path.split('/').map(encodeURIComponent).join('/'),
      {method:'POST',headers:{apikey:key,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:120})});
    if (!res.ok) throw new AssistanceError(403,'Campaign media unavailable');
    const {signedURL} = await res.json();
    return base+'/storage/v1'+signedURL;
  },
  request: fetch,
}));
