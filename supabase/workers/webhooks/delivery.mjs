import { createDecipheriv, createHmac } from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIPv4 } from 'node:net';

// Deliver only to pinned public IPv4 addresses over TLS. No redirect following.
const excluded = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],
  ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4],
]) excluded.addSubnet(address,prefix,'ipv4');

export function signedBody(event, encodedKey) {
  const [version, nonce, encrypted] = event.encrypted_secret.split('.');
  const key=Buffer.from(encodedKey,'base64'), iv=Buffer.from(nonce,'base64'), bytes=Buffer.from(encrypted,'base64');
  if (version!=='v1' || key.length!==32 || iv.length!==12 || bytes.length<=16) throw new Error('Invalid signing key envelope');
  const decipher=createDecipheriv('aes-256-gcm',key,iv);
  decipher.setAuthTag(bytes.subarray(-16));
  const secret=Buffer.concat([decipher.update(bytes.subarray(0,-16)),decipher.final()]);
  const body=JSON.stringify(event.body);
  const signature='sha256='+createHmac('sha256',secret).update(body).digest('hex');
  secret.fill(0);
  return {body,signature};
}
export async function target(raw, resolve=dns.resolve4) {
  const url=new URL(raw);
  if (url.protocol!=='https:' || url.username || url.password || (url.port && url.port!=='443')) throw new Error('Public HTTPS endpoint required');
  const addresses=isIPv4(url.hostname) ? [url.hostname] : await resolve(url.hostname);
  if (!addresses.length || addresses.some(a=>!isIPv4(a)||excluded.check(a,'ipv4'))) throw new Error('Destination must resolve to a public host');
  return {url,address:addresses[0]};
}
export async function deliver(event,key) {
  const {url,address}=await target(event.url);
  const {body,signature}=signedBody(event,key);
  return new Promise((resolve,reject)=>{
    const req=https.request(url,{method:'POST',agent:false,autoSelectFamily:false,
      lookup:(_host,_opts,cb)=>cb(null,address,4),
      headers:{'content-type':'application/json','content-length':Buffer.byteLength(body),'x-xum-event':event.body.event,
        'x-xum-event-id':event.id,'x-xum-signature':signature},signal:AbortSignal.timeout(8000)},res=>{
      const ok=res.statusCode>=200 && res.statusCode<300;
      res.destroy(); resolve(ok);
    });
    req.on('error',reject); req.end(body);
  });
}
