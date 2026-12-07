import assert from 'node:assert/strict';
import test from 'node:test';
import {grade} from './sandbox.mjs';
const gradeJS = (source,tests) => grade({language:'javascript',entry_point:'solve',source,tests});
test('independent cases compare values and exceptions outside the guest', async()=>{
  const result=await gradeJS('function solve(a){if(!a.length) throw new RangeError(); return a.reduce((x,y)=>x+y)/a.length}',[{args:[[4,6]],expected:5},{args:[[]],expected_error:'RangeError'},{args:[[7]],expected:2}]);
  assert.equal(result.passed,2); assert.equal(result.failed,1);
});
test('no host globals or state between tests',async()=>{
  const result=await gradeJS('let count=0; function solve(){return [++count,typeof process,typeof fetch,typeof require]}',Array.from({length:2},()=>({args:[],expected:[1,'undefined','undefined','undefined']})));
  assert.equal(result.passed,2);
});
test('nonterminating code is bounded',async()=>{
  assert.equal((await gradeJS('function solve(){while(true){}}',[{args:[],expected:1}])).passed,0);
});
test('authored tests must agree with the reference and detect each divergent implementation',async()=>{
  const fixture={mode:'test_generation',language:'javascript',entry_point:'sum',reference_source:'function sum(a,b){return a+b}',
    alternatives:['function sum(a,b){return a-b}','function sum(a,b){return Math.abs(a)+Math.abs(b)}']};
  const run=cases=>grade({...fixture,source:JSON.stringify(cases)});
  assert.equal((await run([{args:[2,-3],expected:1}])).passed,0);
  assert.equal((await run([{args:[2,3],expected:5}])).passed,2);
  assert.equal((await run([{args:[2,-3],expected:-1}])).passed,3);
});

import {analyzeSource} from './static-analysis.mjs';
test('static checks identify unreachable source and empty handlers in both languages',async()=>{
  const python='def solve(x):\n    try:\n        return x\n        x = 4\n    except ValueError:\n        pass\n';
  const js='function solve(x){try{return x; x=4;} catch(error){}}';
  for(const [lang,source] of [['python',python],['javascript',js]]) {
    const result=await analyzeSource(lang,source);
    assert.equal(result.analysis.status,'parsed');
    assert.deepEqual(result.analysis.notes.map(n=>n.rule).sort(),['empty_error_handler','unreachable_statement']);
    assert.ok(result.fingerprints.length>0);
    assert.deepEqual((await analyzeSource(lang,source,source)).fingerprints,[]);
  }
});
