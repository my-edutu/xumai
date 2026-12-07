import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {enterpriseHandler,HttpError} from './handler.ts';
import {deliveryFiles} from '../../../xum_ai_app/src/services/advancedDelivery.ts';
const key='xum_'+ 'a'.repeat(64), id='11111111-1111-4111-a111-111111111111';
const request=(path,method='GET',body,auth='Bearer '+key)=>new Request('http://localhost/functions/v1/v1/'+path,{
  method,headers:{authorization:auth,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
const setup=(overrides={})=>enterpriseHandler({rpc:async()=>({}),sign:async()=>new Map(),seal:async()=>'encrypted',deliver:deliveryFiles,...overrides});
test('documented routes map to authorized RPC action and route ID',async()=>{
  const cases=[['modules','GET','modules'],['projects','POST','project'],['tasks','POST','task'],
    ['tasks/'+id,'GET','get_task','task_id'],['projects/'+id+'/progress','GET','progress','project_id'],
    ['tasks/'+id+'/results','GET','results','task_id'],['datasets','POST','dataset'],['datasets/'+id,'GET','get_dataset','dataset_id'],
    ['exports','POST','export'],['exports/'+id,'GET','get_export','export_id'],['webhooks','POST','webhook']];
  for(const [path,method,action,field] of cases){
    const handler=setup({rpc:async(hash,op,data)=>{
      assert.equal(hash,createHash('sha256').update(key).digest('hex'));assert.equal(op,action);
      if(field)assert.equal(data[field],id);if(op==='webhook'){assert.equal(data.encrypted_secret,'encrypted');assert.equal(data.secret,undefined);}
      return {};
    },deliver:async()=>[]});
    const res=await handler(request(path,method,method==='POST'?(action==='webhook'?{secret:'x'.repeat(32)}:{}):undefined));
    assert.equal(res.status,method==='GET'?200:201,path);
  }
});
test('reject missing credentials, malformed request and caller-supplied tenant before SQL',async()=>{
  const handler=setup({rpc:async()=>{throw Error('unexpected')}});
  assert.equal((await handler(request('modules','GET',undefined,''))).status,401);
  assert.equal((await handler(request('projects','POST',[]))).status,400);
  assert.equal((await handler(request('projects','POST',{company_id:id}))).status,400);
  assert.equal((await handler(request('projects','POST',{title:'x'.repeat(262145)}))).status,413);
});
test('only trusted record.assets are signed and rate limits propagate',async()=>{
  const signCalls=[];
  const handler=setup({rpc:async()=>({records:[{payload:{assets:[{path:'untrusted'}]},assets:[{path:id+'/photo.png'}]}]}),
    sign:async(...args)=>{signCalls.push(args);return new Map(args[1].map(path=>[path,'temporary']))}});
  const res=await handler(request('tasks/'+id+'/results'));
  assert.equal(res.status,200);assert.deepEqual(signCalls,[['advanced-assets',[id+'/photo.png'],300]]);
  const limited=await setup({rpc:async()=>{throw new HttpError(429,'Rate limit reached')}})(request('modules'));
  assert.equal(limited.status,429);
});
test('approved export snapshot delivers valid COCO files and licensing manifest',async()=>{
  const record={module:'studio',record_id:id,license_version:'v1',assets:[],config:{classes:['person']},
    payload:{asset_id:'pic',file_name:'pic.png',image_width:20,image_height:20,annotations:[{object_id:'1',class:'person',type:'bounding_box',x:1,y:1,width:4,height:6}]}};
  const res=await setup({rpc:async()=>({id,dataset_id:id,format:'coco',records:[record]})})(request('exports/'+id));
  assert.equal(res.status,200);
  const {files}=await res.json();
  assert.equal(JSON.parse(files[0].content).records[0].license_version,'v1');
  assert.deepEqual(JSON.parse(files[1].content).annotations[0].bbox,[1,1,4,6]);
});
test('input links are limited to the authorized project prefix',async()=>{
  const calls=[];
  const invoke=setup({rpc:async()=>({project_id:id,config:{asset_path:id+'/source.png',inputs:[{path:'22222222-2222-4222-a222-222222222222/private.png'},{path:id+'/../secret'}]}}),
    sign:async(...args)=>{calls.push(args);return new Map(args[1].map(path=>[path,'signed']));}});
  const res=await invoke(request('tasks/'+id));
  assert.equal(res.status,200);assert.deepEqual(calls,[['advanced-inputs',[id+'/source.png'],300]]);
});

test('signs unique private inputs in bounded batches and fails a partial Storage response',async()=>{
  const rows=Array.from({length:201},(_,i)=>({project_id:id,config:{asset_path:id+'/'+i+'.png',inputs:[{path:id+'/0.png'}]}}));
  const calls=[];
  const handler=setup({rpc:async()=>({records:rows}),sign:async(bucket,paths)=>{
    calls.push(paths.length);return new Map(paths.map(path=>[path,'signed/'+path]));
  }});
  const response=await handler(request('datasets/'+id));
  assert.equal(response.status,200);
  assert.deepEqual(calls,[100,100,1]);
  const {records}=await response.json();
  assert.equal(records[200].input_assets[1].signed_url,'signed/'+id+'/0.png');
  const incomplete=setup({rpc:async()=>({records:rows}),sign:async()=>new Map()});
  assert.equal((await incomplete(request('datasets/'+id))).status,502);
});
