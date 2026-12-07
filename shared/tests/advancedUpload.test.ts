import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { uploadAdvancedFile } from '../../xum_ai_app/src/services/advancedUpload.ts';

test('a new page resumes a dropped upload from its acknowledged offset and reuses the finished object', async t => {
  const size = 6*1024*1024 + 64;
  const input = new Uint8Array(size).fill(37);
  input.fill(91,size-64);
  let received = 0, creates = 0, failPatch = true;
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  const resumable = '/storage/v1/upload/resumable/sample';
  const server = createServer(async (req,res) => {
    const answer=(status:number,headers:Record<string,string>={},body?:string)=>{res.writeHead(status,headers);res.end(body);};
    if(req.headers.authorization!=='Bearer fixture') return answer(403);
    if(req.url?.startsWith('/storage/v1/object/info/authenticated/')) {
      return received===size?answer(200,{'Content-Type':'application/json'},JSON.stringify({metadata:{size}})):answer(404);
    }
    if(req.url==='/storage/v1/upload/resumable' && req.method==='POST'){
      creates++;
      assert.equal(req.headers['upload-length'],String(size));
      assert.match(String(req.headers['upload-metadata']),/bucketName /);
      assert.equal(req.headers['x-upsert'],undefined);
      return answer(201,{Location:resumable});
    }
    if(req.url===resumable&&req.method==='HEAD') return answer(200,{'Upload-Offset':String(received)});
    if(req.url===resumable&&req.method==='PATCH'){
      assert.equal(Number(req.headers['upload-offset']),received); offsets.push(received);
      if(received&&failPatch){failPatch=false;return answer(503);}
      for await(const chunk of req){parts.push(chunk);received+=chunk.length;}
      return answer(204,{'Upload-Offset':String(received)});
    }
    answer(404);
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const address=server.address();
  assert.ok(address&&typeof address==='object');
  const storage=new Map<string,string>();
  const options={baseUrl:'http://127.0.0.1:'+address.port,bucket:'advanced-assets' as const,
    folder:'00000000-0000-0000-0000-000000000001',name:'demo.mp4',file:new Blob([input],{type:'video/mp4'}),
    headers:{Authorization:'Bearer fixture'},store:{getItem:(k:string)=>storage.get(k)??null,
      setItem:(k:string,v:string)=>{storage.set(k,v)},removeItem:(k:string)=>{storage.delete(k)}}};
  await assert.rejects(uploadAdvancedFile(options),/interrupted/);
  assert.equal(storage.size,1);
  const path=await uploadAdvancedFile({...options,file:options.file.slice(0,size,'video/mp4')});
  assert.equal(creates,1);assert.equal(storage.size,0);
  assert.deepEqual(Buffer.concat(parts),Buffer.from(input));
  assert.deepEqual(offsets,[0,size-64,size-64]);
  assert.equal(await uploadAdvancedFile(options),path);assert.equal(creates,1);
});
