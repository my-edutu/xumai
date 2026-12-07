// Run on the grading host with its provisioned, digest-pinned image.
import assert from 'node:assert/strict';
import test from 'node:test';
import {grade} from './sandbox.mjs';

const image=process.env.XUM_PYTHON_IMAGE;
const source='def average(values):\n    if not values:\n        raise ValueError("empty")\n    return sum(values)/len(values)\n';
const cases=[{args:[[2,4]],expected:3},{args:[[]],expected_error:'ValueError'}];

test('the pinned Python image grades ordinary values and exceptions',async()=>{
    const result=await grade({language:'python',source,entry_point:'average',tests:cases},image);
    assert.equal(result.passed,2);
    assert.equal(result.failed,0);
    assert.equal(result.analysis.status,'parsed');
});

test('Python test authors can distinguish an incorrect reference variant',async()=>{
    const result=await grade({language:'python',mode:'test_generation',source:JSON.stringify(cases),entry_point:'average',
        reference_source:source,alternatives:['def average(values):\n    return sum(values)\n']},image);
    assert.equal(result.passed,2);
    assert.equal(result.failed,0);
});
