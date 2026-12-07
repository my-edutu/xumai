import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssignmentWriter } from '../../src/services/assignmentWriter.ts';
import { desktopAssignmentUrl, parseAssignmentHandoff } from '../../src/services/assignmentHandoff.ts';

const initial = {id:'96470845-cc52-4c13-8be1-210b939f0a2a',task_id:'task',revision:2,status:'in_progress'};
test('serializes a slow autosave, handoff and submit using each acknowledged revision',async () => {
    const writes: string[]=[];
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release=resolve; });
    const write=createAssignmentWriter(initial,async (op,rev,payload)=>{
        writes.push([op,rev,payload.value].join('/'));
        if(rev===2) await waiting;
        return {...initial,revision:rev+1,status:op==='submit'?'submitted':'in_progress'};
    });
    const draft={value:2};
    const pending=[write('save',{value:1}),write('save',draft),write('save',draft),write('submit',draft)];
    await Promise.resolve();
    assert.deepEqual(writes,['save/2/1']);
    release();
    await Promise.all(pending);
    assert.deepEqual(writes,['save/2/1','save/3/2','submit/4/2']);
    await assert.rejects(write('save',{value:3}),/closed/);
});
test('preserves the known revision when a write fails',async () => {
    let attempts=0;
    const write=createAssignmentWriter(initial,async(_op,rev)=>{
        assert.equal(rev,2);
        if(!attempts++) throw new Error('conflict');
        return {...initial,revision:3};
    });
    await assert.rejects(write('save',{}),/conflict/);
    assert.equal((await write('save',{})).revision,3);
});
test('desktop links carry only a supported module and assignment',()=>{
    const target={assignmentId:initial.id,module:'studio' as const};
    const url=new URL(desktopAssignmentUrl('https://app.example/path?session=secret#private',target));
    assert.equal(url.pathname,'/');
    assert.equal(url.hash,'');
    assert.deepEqual([...url.searchParams.keys()].sort(),['assignment','module']);
    assert.deepEqual(parseAssignmentHandoff(url.search),target);
    assert.equal(parseAssignmentHandoff('?module=studio&assignment=customer'),null);
    assert.equal(parseAssignmentHandoff('?module=shield&assignment='+initial.id),null);
});
