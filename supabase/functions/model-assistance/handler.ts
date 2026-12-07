export const capabilities = [
  'question_draft', 'preliminary_review', 'vision', 'transcription', 'similarity',
  'pose', 'segmentation', 'ocr', 'moderation',
] as const;
type Capability = typeof capabilities[number];
export interface Provider {
  kind: 'gemini' | 'http';
  model: string;
  address?: string;
  key?: string;
  capabilities: Capability[];
}
interface Inputs { input: Record<string, unknown>; asset_path: string | null }
export interface Dependencies {
  provider(name: string): Provider | undefined;
  inputs(token: string, task: string, provider: string, capability: Capability): Promise<Inputs>;
  mediaUrl(token: string, path: string): Promise<string>;
  request: typeof fetch;
}
export class AssistanceError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const headers = { 'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info', 'Cache-Control': 'no-store' };
const reply = (status: number, data: unknown) => Response.json(data, { status, headers });
const textInstructions: Partial<Record<Capability, string>> = {
  question_draft: 'Draft one verifiable problem. Return JSON with question, solution and rubric for expert review.',
  preliminary_review: 'Evaluate the task instructions. Return JSON with clarity issues and checks a human should perform.',
  moderation: 'Classify the supplied material under its policy. Return JSON with categories and explanations for human review.',
};

export function modelAssistance(deps: Dependencies) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, {headers});
    if (req.method !== 'POST') return reply(405, {error: 'POST required'});
    const token = req.headers.get('authorization');
    if (!token?.startsWith('Bearer ')) return reply(401, {error: 'Sign in required'});
    try {
      const body = await req.json().catch(() => null);
      if (!body || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.task_id) ||
          typeof body.provider !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(body.provider) ||
          !capabilities.includes(body.capability)) return reply(400, {error: 'Invalid task, provider or capability'});
      const cap: Capability = body.capability;
      const provider = deps.provider(body.provider);
      if (!provider?.capabilities.includes(cap)) return reply(503, {error: 'Provider is unavailable for this use'});
      const context = await deps.inputs(token, body.task_id, body.provider, cap);
      const requestHeaders: Record<string,string> = {'Content-Type':'application/json'};
      let url: URL;
      let payload: unknown;
      if (provider.kind === 'gemini') {
        const instruction = textInstructions[cap];
        if (!instruction || !provider.key) return reply(503, {error:'Text provider is unavailable for this use'});
        url = new URL('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(provider.model) + ':generateContent');
        requestHeaders['x-goog-api-key'] = provider.key;
        payload = {systemInstruction:{parts:[{text:instruction}]}, contents:[{parts:[{text:JSON.stringify(context.input)}]}],
          generationConfig:{responseMimeType:'application/json'}};
      } else {
        url = new URL(provider.address ?? '');
        if (url.protocol !== 'https:' || url.username || url.password) return reply(503,{error:'Invalid provider configuration'});
        if (provider.key) requestHeaders.Authorization = 'Bearer ' + provider.key;
        const media = context.asset_path ? await deps.mediaUrl(token, context.asset_path) : undefined;
        payload = {capability:cap, model:provider.model, input:context.input, media_url:media};
      }
      const upstream = await deps.request(url,{method:'POST',headers:requestHeaders,body:JSON.stringify(payload),
        redirect:'error',signal:AbortSignal.timeout(45000)});
      if (!upstream.ok) return reply(502,{error:'The model provider could not complete this request'});
      const response = await upstream.json();
      const output = provider.kind === 'gemini'
        ? JSON.parse(response.candidates?.[0]?.content?.parts?.[0]?.text ?? 'null') : response.result;
      if (output === null || typeof output !== 'object') return reply(502,{error:'Invalid model response'});
      return reply(200,{status:'draft',provider:body.provider,model:provider.model,capability:cap,result:output});
    } catch (e) {
      return e instanceof AssistanceError ? reply(e.status,{error:e.message}) : reply(502,{error:'Model assistance failed'});
    }
  };
}
