import { attachMediaLinks } from './media.ts';
type Data = Record<string, unknown>;
interface Dependencies {
  deliver(snapshot:Data):Promise<unknown>;
  rpc(hash: string, action: string, data: Data): Promise<Data>;
  sign: Parameters<typeof attachMediaLinks>[1];
  seal(secret: string): Promise<string>;
}
const routes: [string, RegExp, string, string?][] = [
  ['GET', /^modules$/, 'modules'], ['POST', /^projects$/, 'project'], ['POST', /^tasks$/, 'task'],
  ['GET', /^tasks\/([^/]+)$/, 'get_task', 'task_id'],
  ['GET', /^projects\/([^/]+)\/progress$/, 'progress', 'project_id'],
  ['GET', /^tasks\/([^/]+)\/results$/, 'results', 'task_id'],
  ['POST', /^datasets$/, 'dataset'], ['GET', /^datasets\/([^/]+)$/, 'get_dataset', 'dataset_id'],
  ['POST', /^exports$/, 'export'], ['GET', /^exports\/([^/]+)$/, 'get_export', 'export_id'],
  ['POST', /^webhooks$/, 'webhook'],
];
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function json(status: number, data: unknown) {
  return Response.json(data, {status, headers: {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
async function body(req: Request): Promise<Data> {
  if (!req.headers.get('content-type')?.includes('application/json')) throw new HttpError(415,'Expected application/json');
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError(400,'Expected a JSON object');
  const decoder = new TextDecoder();
  let length = 0, content = '';
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 262144) { await reader.cancel(); throw new HttpError(413,'Request too large'); }
    content += decoder.decode(value,{stream:true});
  }
  try {
    const value = JSON.parse(content + decoder.decode());
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* normalized below */ }
  throw new HttpError(400,'Expected a JSON object');
}
export function enterpriseHandler(deps: Dependencies) {
  return async (req: Request): Promise<Response> => {
    try {
      const secret = /^Bearer ([^\s,]{16,512})$/i.exec(req.headers.get('authorization') ?? '')?.[1];
      if (!secret) throw new HttpError(401,'A valid enterprise bearer key is required');
      const url = new URL(req.url);
      const path = url.pathname.replace(/^\/(?:functions\/v1\/)?v1\//,'');
      const route = routes.find(([method,re]) => method === req.method && re.test(path));
      if (!route) throw new HttpError(404,'Route not found');
      const [,pattern,action,idField] = route;
      const data = req.method === 'POST' ? await body(req) : {};
      if (idField) data[idField] = pattern.exec(path)![1];
      if (['company_id','status','encrypted_secret','p_key_hash'].some(k => Object.hasOwn(data,k))) throw new HttpError(400,'Server-managed field');
      if (action === 'webhook') {
        if (typeof data.secret !== 'string' || data.secret.length < 32 || data.secret.length > 512) throw new HttpError(400,'A 32–512 character signing secret is required');
        const encrypted = await deps.seal(data.secret);
        delete data.secret;
        data.encrypted_secret = encrypted;
      }
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret));
      const hash = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      const result = await deps.rpc(hash,action,data);
      try {
        if (action === 'get_task') await attachMediaLinks([result], deps.sign, false);
        if (['results','get_dataset','get_export'].includes(action) && Array.isArray(result.records)) {
          await attachMediaLinks(result.records, deps.sign, true);
        }
      } catch { throw new HttpError(502,'Private media unavailable'); }
      if(action==='get_export') {
        const {records,...metadata}=result;
        return json(200,{...metadata,files:await deps.deliver({...metadata,records})});
      }
      return json(req.method === 'POST' ? 201 : 200,result);
    } catch (e) {
      return e instanceof HttpError ? json(e.status,{error:e.message}) : json(500,{error:'Enterprise request failed'});
    }
  };
}
