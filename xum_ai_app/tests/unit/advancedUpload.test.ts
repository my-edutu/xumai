import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { uploadAdvancedFile, TUS_CHUNK_BYTES, transferAdvancedUpload } from '../../src/services/advancedUpload';

test('a lost response resumes the exact same private object from the server offset', async () => {
    const file = Buffer.alloc(TUS_CHUNK_BYTES + 11, 71);
    let created=0, interrupted=false, head=0, registered=false;
    const received:Buffer[]=[];
    const saved=new Map<string,string>();
    const server=createServer(async(req,res)=>{
        assert.equal(req.headers.authorization,'Bearer local-fixture');
        if(req.method==='POST'){
            created++;
            res.writeHead(201,{Location:'/storage/v1/upload/resumable/one'}).end();
        }else if(req.method==='HEAD'){
            head++;res.writeHead(200,{'Upload-Offset':String(Buffer.concat(received).length)}).end();
        }else{
            assert.equal(req.headers['upload-offset'],String(Buffer.concat(received).length));
            const chunks:Buffer[]=[];for await(const b of req)chunks.push(b);
            received.push(Buffer.concat(chunks));
            if(!interrupted){interrupted=true; req.socket.destroy();return;}
            res.writeHead(204,{'Upload-Offset':String(Buffer.concat(received).length)}).end();
        }
    });
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    const address=server.address() as {port:number};
    const options={
        file:new Blob([Uint8Array.from(file)]),name:'sample.mp4',baseUrl:'http://127.0.0.1:'+address.port,bucket:'advanced-assets',folder:'assignment',
        headers:async()=>({Authorization:'Bearer local-fixture'}),
        store:{getItem:async(k:string)=>saved.get(k)??null,setItem:async(k:string,v:string)=>{saved.set(k,v);},removeItem:async(k:string)=>{saved.delete(k);}},
        digest:async(b:ArrayBuffer)=>Uint8Array.from(createHash('sha256').update(new Uint8Array(b)).digest()).buffer,
        base64:(s:string)=>Buffer.from(s).toString('base64'),exists:async()=>registered,
        register:async()=>{registered=true;},
    };
    try {
        await assert.rejects(uploadAdvancedFile(options));
        assert.equal(saved.size,1);
        const path=await uploadAdvancedFile(options);
        assert.match(path,/^assignment\/[0-9a-f]{64}-sample\.mp4$/);
        assert.equal(await uploadAdvancedFile(options),path);
        assert.equal(created,1);assert.equal(head,1);assert.equal(saved.size,0);
        assert.deepEqual(Buffer.concat(received),file);
    }finally{ server.closeAllConnections();server.close(); }
});
test('a checkpoint cannot redirect a refreshed bearer token to another host',async()=>{
    let sent=false;
    await assert.rejects(transferAdvancedUpload({endpoint:'https://tenant.example/storage/v1/upload/resumable',
        size:1,metadata:'',checkpoint:'https://different.example/file',saveLocation:async()=>{},
        headers:async()=>({}),read:async()=>new ArrayBuffer(1),request:async()=>{sent=true;return new Response();}}));
    assert.equal(sent,false);
});
