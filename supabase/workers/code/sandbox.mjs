import { spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { analyzeSource } from './static-analysis.mjs';
import { getQuickJS } from 'quickjs-emscripten';

const LIMIT_MS = 500;
const MEMORY = 8 * 1024 * 1024;

// An interpreter instance has no host callbacks, imports, filesystem or network.
// Each test gets a fresh heap. The expected value stays in the outer worker.
async function javascript(source, entryPoint, args) {
  const engine = await getQuickJS();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(MEMORY);
  runtime.setMaxStackSize(128 * 1024);
  const deadline = Date.now() + LIMIT_MS;
  runtime.setInterruptHandler(() => Date.now() >= deadline);
  const vm = runtime.newContext();
  try {
    const loaded = vm.evalCode(source, 'submission.js', { type: 'global' });
    if (loaded.error) { loaded.error.dispose(); return { invalid: true }; }
    loaded.value.dispose();
    const run = vm.evalCode('JSON.stringify(' + entryPoint + '(...' + JSON.stringify(args) + '))');
    if (run.error) {
      const error = vm.dump(run.error);
      run.error.dispose();
      return Date.now() >= deadline ? { invalid: true } : { error: String(error?.name || 'Error') };
    }
    try {
      const json = vm.getString(run.value);
      if (!json || json.length > 65536) return { invalid: true };
      return { value: JSON.parse(json) };
    } catch { return { invalid: true }; } finally { run.value.dispose(); }
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

const PYTHON_MAIN = [
  'import json,sys,resource',
  'resource.setrlimit(resource.RLIMIT_CPU,(1,1))',
  'resource.setrlimit(resource.RLIMIT_NOFILE,(24,24))',
  'resource.setrlimit(resource.RLIMIT_FSIZE,(0,0))',
  'doc=json.load(sys.stdin)',
  'scope={}',
  'exec(compile(doc["source"],"<submission>","exec"),scope)',
  'fn=scope[doc["entry_point"]]',
  'try: result={"value":fn(*doc["args"])}',
  'except Exception as exc: result={"error":type(exc).__name__}',
  'print(json.dumps(result,allow_nan=False))',
].join('\n');

async function python(source, entryPoint, args, image) {
  if (!image || !/^[a-zA-Z0-9./:_-]+@sha256:[0-9a-f]{64}$/.test(image)) {
    throw new Error('Python requires a provisioned digest-pinned OCI image');
  }
  const id = 'xum-code-' + crypto.randomUUID();
  const options = ['run','--rm','--name',id,'--pull=never','--network=none','--read-only',
    '--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=16','--memory=96m',
    '--memory-swap=96m','--cpus=0.5','--ulimit','nofile=24:24','--user','65534:65534',
    '--log-driver=none','-i','--entrypoint','python3',image,'-I','-B','-S','-c',PYTHON_MAIN];
  const child = spawn('docker', options, { stdio: ['pipe','pipe','ignore'] });
  const output = [];
  let size = 0;
  const kill = () => { child.kill('SIGKILL'); };
  const timer = setTimeout(kill, 5500);
  child.stdout.on('data', data => { size += data.length; if (size <= 65536) output.push(data); else kill(); });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify({source, entry_point:entryPoint, args}));
  try {
    const code = await new Promise((resolve,reject) => { child.once('error',reject); child.once('close',resolve); });
    if (code === 125 || code === 126 || code === 127) throw new Error('Python execution environment is unavailable');
    if (code !== 0 || size > 65536) return { invalid: true };
    try { return JSON.parse(Buffer.concat(output).toString('utf8')); } catch { return { invalid: true }; }
  } finally {
    clearTimeout(timer);
    if (child.signalCode) {
      const cleanup = spawn('docker',['rm','-f',id],{stdio:'ignore'});
      cleanup.on('error', () => {});
    }
  }
}

function matches(outcome,test) {
  return Object.hasOwn(test,'expected_error')
    ? outcome.error === test.expected_error
    : Object.hasOwn(outcome,'value') && isDeepStrictEqual(outcome.value,test.expected);
}

async function gradeAuthoredTests(job, execute, deadline) {
  const cases=JSON.parse(job.source);
  if (!Array.isArray(cases) || !cases.length || cases.length>24 || !Array.isArray(job.alternatives) ||
      !job.alternatives.length || job.alternatives.length>8 || typeof job.reference_source!=='string' ||
      cases.some(c=>!c || !Array.isArray(c.args) || Object.hasOwn(c,'expected')===Object.hasOwn(c,'expected_error'))) {
    throw new Error('Invalid test generation job');
  }
  const total=1+job.alternatives.length;
  for (const example of cases) {
    if (Date.now()>=deadline || !matches(await execute(job.reference_source,example.args),example)) {
      return {passed:0,failed:total,feedback:'The reference implementation must satisfy every submitted test.'};
    }
  }
  let passed=1;
  for (const candidate of job.alternatives) {
    for (const example of cases) {
      if (Date.now()>=deadline) break;
      const outcome=await execute(candidate,example.args);
      if (!outcome.invalid && !matches(outcome,example)) {passed++;break;}
    }
  }
  return {passed,failed:total-passed,feedback:passed===total ? 'The tests accept the reference and distinguish every alternative.' :
    'The reference passed. Add cases that distinguish the remaining alternatives.'};
}

export async function grade(job, pythonImage) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(job.entry_point) ||
      typeof job.source !== 'string' || Buffer.byteLength(job.source) > 64000) throw new Error('Invalid coding job');
  const runtime = job.language === 'javascript' ? javascript : job.language === 'python' ? python : undefined;
  if (!runtime) throw new Error('Unsupported language');
  const execute=(source,args)=>runtime(source,job.entry_point,args,pythonImage);
  const stop = Date.now() + 30000;
  if (job.mode==='test_generation') return gradeAuthoredTests(job,execute,stop);
  if (!Array.isArray(job.tests) || !job.tests.length || job.tests.length>100) throw new Error('Invalid protected test suite');
  let passed = 0;
  for (const test of job.tests) {
    if (Date.now() > stop) break;
    if (matches(await execute(job.source,test.args),test)) passed++;
  }
  const staticReview=await analyzeSource(job.language,job.source,job.starter_code);
  return {...staticReview,passed,failed:job.tests.length-passed,feedback:passed===job.tests.length ? 'All required tests passed.' : 'One or more required tests failed.'};
}
