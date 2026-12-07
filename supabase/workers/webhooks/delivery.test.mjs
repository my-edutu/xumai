import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHmac,randomBytes} from 'node:crypto';
import {signedBody,target} from './delivery.mjs';
test('AEAD recovers the HMAC secret and rejects a different key',()=>{
  const key=randomBytes(32),iv=randomBytes(12),secret=randomBytes(32);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  const sealed=Buffer.concat([cipher.update(secret),cipher.final(),cipher.getAuthTag()]);
  const event={encrypted_secret:['v1',iv.toString('base64'),sealed.toString('base64')].join('.'),body:{event:'export.ready',id:'one'}};
  const signed=signedBody(event,key.toString('base64'));
  assert.equal(signed.signature,'sha256='+createHmac('sha256',secret).update(JSON.stringify(event.body)).digest('hex'));
  assert.throws(()=>signedBody(event,randomBytes(32).toString('base64')));
});
test('transport pins a public DNS answer and rejects a mixed/private result before dispatch',async()=>{
  const url='https://hooks.example.org/events';
  assert.equal((await target(url,async()=>['8.8.8.8'])).address,'8.8.8.8');
  await assert.rejects(target(url,async()=>['8.8.8.8','127.0.0.1']));
  await assert.rejects(target('http://hooks.example.org/events'));
});
