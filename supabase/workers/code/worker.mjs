import { setTimeout as wait } from 'node:timers/promises';
import { grade } from './sandbox.mjs';

const base = process.env.SUPABASE_URL;
const credential = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !credential) throw new Error('The code worker requires a configured database gateway');
async function rpc(action,data={}) {
  const response = await fetch(new URL('/rest/v1/rpc/advanced_code_worker_v1',base),{
    method:'POST',headers:{'Content-Type':'application/json',apikey:credential,Authorization:'Bearer '+credential},
    body:JSON.stringify({p_action:action,p_data:data}),signal:AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Worker gateway returned '+response.status);
  return response.json();
}
do {
  try {
    const job=await rpc('claim');
    if (job) {
      const result=await grade(job,process.env.XUM_PYTHON_IMAGE);
      await rpc('finish',{id:job.id,token:job.token,...result});
    } else if (!process.argv.includes('--once')) await wait(2000);
  } catch (error) {
    // A missing runtime or crashed worker leaves a leased job available for retry.
    console.warn('Code worker could not complete a job.');
    if (process.argv.includes('--once')) { process.exitCode=1; break; }
    await wait(5000);
  }
} while (!process.argv.includes('--once'));
