import { setTimeout as wait } from 'node:timers/promises';
import { deliver } from './delivery.mjs';

const base=process.env.SUPABASE_URL, role=process.env.SUPABASE_SERVICE_ROLE_KEY, key=process.env.ADVANCED_WEBHOOK_ENCRYPTION_KEY;
if (!base||!role||!key) throw new Error('Webhook worker configuration required');
async function rpc(action,data={}) {
  const response=await fetch(new URL('/rest/v1/rpc/advanced_webhook_worker_v1',base),{
    method:'POST',headers:{'content-type':'application/json',apikey:role,authorization:'Bearer '+role},
    body:JSON.stringify({p_action:action,p_data:data}),signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error('Webhook gateway failed');
  return response.json();
}
const once=process.argv.includes('--once');
do {
  try {
    const event=await rpc('claim');
    if (event) {
      let delivered=false;
      try { delivered=await deliver(event,key); } catch { /* durable retry with backoff */ }
      await rpc('finish',{id:event.id,token:event.token,delivered});
    } else if (!once) await wait(2000);
  } catch {
    console.warn('Webhook queue unavailable.');
    if (once) process.exitCode=1; else await wait(5000);
  }
} while (!once);
