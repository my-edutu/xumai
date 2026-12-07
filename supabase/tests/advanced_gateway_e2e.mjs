// The production Edge entry runs against local PostgREST. Only the Storage signer is a fixture.
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const signed = [];
const gateway = http.createServer(async (req, res) => {
  if (req.url.startsWith('/storage/v1/object/sign/')) {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const {paths,expiresIn}=JSON.parse(Buffer.concat(body));
    assert.equal(expiresIn,300);assert.ok(paths.length>=1 && paths.length<=100);
    assert.equal(req.headers.authorization, 'Bearer ' + input.role);
    signed.push(...paths);
    res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(paths.map(path=>({path,signedURL:'/object/sign/'+path+'?token=local'}))));
    return;
  }
  if (!req.url.startsWith('/rest/v1/')) { res.writeHead(404).end(); return; }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const upstream = await fetch(input.base + req.url.slice('/rest/v1'.length), {
    method:req.method, headers:{'content-type':'application/json', authorization:req.headers.authorization},
    body:req.method === 'POST' ? Buffer.concat(chunks) : undefined,
  });
  res.writeHead(upstream.status, {'content-type':'application/json'}).end(await upstream.text());
});
await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
try {
  let handler;
  const config = {
    SUPABASE_URL:'http://127.0.0.1:' + gateway.address().port, SUPABASE_SERVICE_ROLE_KEY:input.role,
    ADVANCED_WEBHOOK_ENCRYPTION_KEY:randomBytes(32).toString('base64'),
  };
  globalThis.Deno = {env:{get:key => config[key]}, serve:implementation => { handler = implementation; }};
  await import('../functions/v1/index.ts');
  const call = (path, key = input.key, data) => handler(new Request('http://local/v1/' + path, {
    method:data ? 'POST' : 'GET', headers:{authorization:'Bearer ' + key, 'content-type':'application/json'},
    body:data ? JSON.stringify(data) : undefined,
  }));
  async function ok(path, data) {
    const res = await call(path, input.key, data);
    assert.equal(res.status, data ? 201 : 200, path + ' ' + await res.clone().text());
    return res.json();
  }
  const resultPath = 'tasks/' + input.tid + '/results';
  assert.equal((await ok(resultPath)).records[0].payload.final_answer, 25000);
  assert.equal((await call(resultPath, input.other)).status, 404);
  assert.equal((await call(resultPath, 'unregistered-example-key')).status, 401);
  assert.equal((await ok('modules')).length, 8);
  assert.equal((await ok('tasks/' + input.tid)).module, 'reason');
  assert.equal((await ok('projects/' + input.project + '/progress')).tasks.length, 8);

  await ok('webhooks', {url:'https://events.example.invalid/xum', events:['dataset.ready'], secret:'local-webhook-fixture-no-external-delivery'});
  const snapshot = await ok('datasets', {project_id:input.project});
  const dataset = await ok('datasets/' + snapshot.id);
  assert.equal(dataset.records.length, 8);
  assert.equal(dataset.records.find(r => r.module === 'robotics').assets[0].expires_in, 300);
  assert.equal(dataset.records.find(r=>r.module==='studio').input_assets[0].path,input.project+'/studio-base.svg');
  assert.ok(signed.length);
  const signCount = signed.length;
  assert.equal((await call('datasets/' + snapshot.id, input.other)).status, 403);
  assert.equal(signed.length, signCount);
  assert.equal((await call('exports', input.key, {dataset_id:snapshot.id, format:'yolo'})).status, 422);
  const job = await ok('exports', {dataset_id:snapshot.id, format:'jsonl'});
  const exported = await ok('exports/' + job.id);
  assert.deepEqual(exported.files.map(f => f.name), ['manifest.json','records.jsonl']);
  const lines = exported.files[1].content.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(lines.length, 8);
  assert.ok(lines.every(r => r.validation_status === 'approved'));

  const studio = await ok('datasets', {project_id:input.project, module:'studio'});
  assert.equal(studio.count, 1);
  const yolo = await ok('exports', {dataset_id:studio.id, format:'yolo'});
  const detections = await ok('exports/' + yolo.id);
  assert.ok(detections.files.some(file => file.name.startsWith('labels/') && file.content.split(' ').length === 5));
  const brief = {module:'robotics',quantity:10000,requirements:{video_resolution:'1080p'},include_media:true,output_format:'jsonl'};
  const request = await ok('projects', {project_name:'Enterprise HTTP fixture',...brief});
  assert.deepEqual((await ok('projects/' + request.id + '/progress')).brief, brief);
  const draft = await ok('tasks', {project_id:request.id,module:'reason',title:'HTTP task',task_type:'exercise',
    instructions:'Solve the problem',deadline:'2099-01-01',consent_version:'v2',license_version:'v1',reward_minor:100});
  assert.equal(draft.status, 'draft');
  assert.equal((await ok('tasks/' + draft.id)).status, 'draft');
  const batch={project_id:input.project,batch_reference:'http-road',template:{
    module:'studio',title:'Road',task_type:'bounding_boxes',instructions:'Label each car.',reward_minor:10,deadline:'2099-01-01',
    consent_version:'v2',license_version:'v1',config:{classes:['car']}},
    assets:[{asset_id:'road',asset_path:input.project+'/gateway-road.png',image_width:120,image_height:80}]};
  const imported=await ok('tasks',batch), repeated=await ok('tasks',batch);
  assert.equal(imported.created,1);
  assert.equal((await ok('tasks/'+imported.tasks[0].task_id)).config.file_name,'gateway-road.png');
  assert.equal(repeated.existing,1);
  assert.deepEqual(repeated.tasks,imported.tasks);
  assert.equal((await call('tasks',input.key,{...batch,assets:[{...batch.assets[0],image_width:240}]})).status,409);
  assert.ok([403,404].includes((await call('tasks',input.other,batch)).status));
} finally {
  await new Promise(resolve => gateway.close(resolve));
}
