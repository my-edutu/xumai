// In-memory object bytes for the browser suite. Signing and object registration use the real database policies.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

export function browserStorage({base,studioFile,clip,projectId}) {
  const image=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#f0e0cd"/><rect x="30" y="20" width="60" height="40" fill="#16769a"/></svg>');
  const objects=new Map([['advanced-inputs/'+studioFile,{bytes:image,type:'image/svg+xml'}]]);
  objects.set('advanced-inputs/'+projectId+'/studio-base.svg',{bytes:image,type:'image/svg+xml'});
  const tickets=new Map(), uploads=new Map();
  let videoPath;
  async function rpc(name,data,authorization) {
    const response=await fetch(base+'/rpc/'+name,{method:'POST',headers:{authorization,'content-type':'application/json'},body:JSON.stringify(data)});
    if (!response.ok) throw new Error('Storage fixture RPC '+name+' failed ('+response.status+').');
    const result=await response.text();
    return result?JSON.parse(result):null;
  }
  return {
    get submittedVideo(){return videoPath;},
    async route(route,url) {
      const req=route.request(),method=req.method(),headers=req.headers(),auth=headers.authorization;
      const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Expose-Headers':'Location, Upload-Offset','Access-Control-Allow-Methods':'GET,POST,PATCH,HEAD,OPTIONS'};
      const respond=(status,extra={})=>route.fulfill({status,headers:cors,...extra});
      if(method==='OPTIONS')return respond(204);
      const tus='/storage/v1/upload/resumable';
      if(url.pathname===tus && method==='POST') {
        const attributes=Object.fromEntries(headers['upload-metadata'].split(',').map(entry=>{
          const [k,v]=entry.trim().split(' ');return [k,Buffer.from(v,'base64').toString()];
        }));
        if(!['advanced-assets','advanced-inputs'].includes(attributes.bucketName) || !(await rpc('advanced_media_allowed_v1',{bucket:attributes.bucketName,path:attributes.objectName,writing:true},auth)))return respond(403);
        const id=randomUUID();
        uploads.set(id,{bucket:attributes.bucketName,path:attributes.objectName,type:attributes.contentType,size:Number(headers['upload-length']),bytes:Buffer.alloc(0),auth});
        return respond(201,{headers:{...cors,location:url.origin+tus+'/'+id}});
      }
      if(url.pathname.startsWith(tus+'/')) {
        const transfer=uploads.get(url.pathname.slice(tus.length+1));
        if(!transfer || transfer.auth!==auth)return respond(404);
        if(method==='PATCH') {
          if(Number(headers['upload-offset'])!==transfer.bytes.length)return respond(409);
          transfer.bytes=Buffer.concat([transfer.bytes,req.postDataBuffer()]);
          if(transfer.bytes.length===transfer.size) {
            if(transfer.bucket==='advanced-assets'){
              assert.deepEqual(transfer.bytes,clip);
              videoPath=transfer.path;
            }
            await rpc('xum_test_store_object',{p_bucket:transfer.bucket,p_name:transfer.path,p_size:transfer.size},auth);
            objects.set(transfer.bucket+'/'+transfer.path,{bytes:transfer.bytes,type:transfer.type});
          }
        }
        return respond(method==='HEAD'?200:204,{headers:{...cors,'Upload-Offset':String(transfer.bytes.length)}});
      }
      const info='/storage/v1/object/info/authenticated/';
      if(method==='GET' && url.pathname.startsWith(info)){
        const key=decodeURIComponent(url.pathname.slice(info.length)),file=objects.get(key),cut=key.indexOf('/');
        if(!file)return respond(404);
        if(!await rpc('advanced_media_allowed_v1',{bucket:key.slice(0,cut),path:key.slice(cut+1),writing:false},auth))return respond(403);
        return respond(200,{contentType:'application/json',body:JSON.stringify({metadata:{size:file.bytes.length}})});
      }
      const prefix='/storage/v1/object/sign/';
      if(!url.pathname.startsWith(prefix))return respond(404);
      const relative=decodeURIComponent(url.pathname.slice(prefix.length));
      if(method==='POST' && ['advanced-inputs','advanced-assets'].includes(relative)){
        const {paths,expiresIn}=req.postDataJSON();
        assert.equal(expiresIn,300);
        const results=[];
        for(const path of paths) {
          const object=relative+'/'+path;
          if(!objects.has(object) || !await rpc('advanced_media_allowed_v1',{bucket:relative,path,writing:false},auth)){
            results.push({path,error:'Object unavailable',signedURL:null});continue;
          }
          const ticket=randomUUID();tickets.set(ticket,object);
          results.push({path,signedURL:'/object/sign/'+object+'?token='+ticket});
        }
        return respond(200,{contentType:'application/json',body:JSON.stringify(results)});
      }
      const object=relative, i=object.indexOf('/');
      const bucket=object.slice(0,i), path=object.slice(i+1), file=objects.get(object);
      if(!file)return respond(404);
      if(method==='POST'){
        if(!await rpc('advanced_media_allowed_v1',{bucket,path,writing:false},auth))return respond(403);
        const ticket=randomUUID();tickets.set(ticket,object);
        return respond(200,{contentType:'application/json',body:JSON.stringify({signedURL:'/object/sign/'+object+'?token='+ticket})});
      }
      if(method==='GET' && tickets.get(url.searchParams.get('token'))===object)return respond(200,{contentType:file.type,body:file.bytes});
      return respond(403);
    }
  };
}
