import test from 'node:test';
import assert from 'node:assert/strict';
import { modelAssistance, AssistanceError, type Dependencies } from './handler.ts';

const task = 'aec1a1d2-0000-4000-8000-001aaaaaaaaa';
function request(capability: string) {
  return new Request('http://localhost/model-assistance',{method:'POST',headers:{authorization:'Bearer test-session'},
    body:JSON.stringify({task_id:task,provider:'lab',capability,input:'caller-supplied data'})});
}
test('a campaign authorization failure makes zero provider or media requests', async () => {
  let calls = 0;
  const handler=modelAssistance({provider:()=>({kind:'http',model:'seg1',address:'https://lab.invalid',capabilities:['segmentation']}),
    async inputs(){throw new AssistanceError(403,'Campaign permission required')},
    async mediaUrl(){calls++;return ''},async request(){calls++;return new Response()}});
  assert.equal((await handler(request('segmentation'))).status,403);
  assert.equal(calls,0);
});
test('authorized vision request uses only scoped task input and short-lived media',async()=>{
  const deps:Dependencies={provider:()=>({kind:'http',model:'seg1',address:'https://lab.invalid',capabilities:['segmentation']}),
    async inputs(token,id,provider,cap){assert.deepEqual([token,id,provider,cap],['Bearer test-session',task,'lab','segmentation']);
      return {input:{classes:['book']},asset_path:'campaign/page.png'}},
    async mediaUrl(_token,path){assert.equal(path,'campaign/page.png');return 'https://storage.invalid/signed'},
    async request(_url,options){
      assert.deepEqual(JSON.parse(String(options?.body)),{model:'seg1',capability:'segmentation',input:{classes:['book']}, media_url:'https://storage.invalid/signed'});
      assert.equal(options?.redirect,'error');
      return Response.json({result:{masks:[]},status:'approved'});
    }};
  const response=await modelAssistance(deps)(request('segmentation'));
  assert.equal(response.status,200);assert.equal((await response.json()).status,'draft');
});
test('language provider returns a draft with configured model provenance',async()=>{
  const handler=modelAssistance({provider:()=>({kind:'gemini',model:'test-model',key:'fixture',capabilities:['question_draft']}),
    async inputs(){return {input:{instructions:'Write an arithmetic exercise'},asset_path:null}},
    async mediaUrl(){throw new Error('Unexpected media')},
    async request(url,options){assert.equal(new URL(String(url)).hostname,'generativelanguage.googleapis.com');
      assert.equal(new Headers(options?.headers).get('x-goog-api-key'),'fixture');
      return Response.json({candidates:[{content:{parts:[{text:'{"question":"How much is 2 + 2?"}'}]}}]});}});
  const response=await handler(request('question_draft'));
  assert.deepEqual(await response.json(),{status:'draft',provider:'lab',model:'test-model',capability:'question_draft',result:{question:'How much is 2 + 2?'}});
});
