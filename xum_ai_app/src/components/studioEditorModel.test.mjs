import {test} from 'node:test';
import assert from 'node:assert/strict';
import {originalPoint,boxCorners,polygonArea,seekTime,stepHistory,upsertObject,mediaKind,makePayload} from './studioEditorModel.ts';
test('zoom, scroll and reverse drag preserve source pixels',()=>{
  assert.deepEqual(originalPoint(300,250,{left:-100,top:50,width:800,height:400},1600,800),[800,400]);
  assert.deepEqual(boxCorners([800,400],[100,100]),{x:100,y:100,width:700,height:300});
  assert.equal(polygonArea([[0,0],[10,0],[0,10]]),50);
});
test('undo/redo restores original data and a new edit clears redo',()=>{
  const start={past:[],current:[],future:[]},edited=stepHistory(start,'edit',[{object_id:'one'}]);
  const back=stepHistory(edited,'undo');assert.deepEqual(back.current,[]);
  assert.deepEqual(stepHistory(back,'redo').current,edited.current);
  assert.deepEqual(stepHistory(back,'edit',[]).future,[]);
});
test('same-track edits replace only the selected frame; seek stays inside real media',()=>{
  const obj={object_id:'track',frame:2}, next={...obj,frame:3};
  assert.deepEqual(upsertObject([obj,next],{...obj,x:8}),[{...obj,x:8},next]);
  assert.equal(seekTime(3,25,2),0.14);assert.ok(seekTime(1000,25,2)<2);
  assert.equal(mediaKind({file_name:'recording.m4a'},null),'audio');
  assert.equal(mediaKind({file_name:'scan.ply'},null),'unsupported');
  assert.deepEqual(makePayload({asset_id:'i',classes:['tree']},[],80,50,0),{asset_id:'i',schema_version:'1.0',classes:['tree'],annotations:[],image_width:80,image_height:50});
});
