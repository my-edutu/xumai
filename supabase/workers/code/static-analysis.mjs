import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parse,tokenizer} from 'acorn';

function javascript(source) {
  const tokens=[],notes=[];
  let ast;
  try {
    for (const t of tokenizer(source,{ecmaVersion:'latest'})) {
      if(t.type.label!==';')tokens.push(t.type.label==='name'?'id':String(t.value??t.type.label));
    }
    ast=parse(source,{ecmaVersion:'latest',locations:true});
  } catch {return {tokens,notes,status:'parse_error'};}
  const pending=[ast];
  const stops=new Set(['ReturnStatement','ThrowStatement','BreakStatement','ContinueStatement']);
  while(pending.length && notes.length<24) {
    const node=pending.pop();
    if(node.type==='CatchClause' && !node.body.body.length)notes.push({rule:'empty_error_handler',line:node.loc.start.line});
    if(Array.isArray(node.body)) {
      const index=node.body.findIndex(child=>stops.has(child.type));
      if(index>=0 && node.body[index+1])notes.push({rule:'unreachable_statement',line:node.body[index+1].loc.start.line});
    }
    for(const value of Object.values(node)){
      if(value?.type)pending.push(value);
      else if(Array.isArray(value))for(const child of value)if(child?.type)pending.push(child);
    }
  }
  return {tokens,notes:notes.slice(0,24),status:'parsed'};
}

function python(source) {
  return new Promise((resolve,reject)=>{
    const child=spawn('python3',['-I','-S',fileURLToPath(new URL('./analyze_python.py',import.meta.url))],{
      stdio:['pipe','pipe','ignore'], env:{PATH:process.env.PATH},timeout:4000});
    const output=[];let bytes=0;
    child.stdout.on('data',chunk=>{ bytes+=chunk.length;if(bytes<=1024*1024)output.push(chunk);else child.kill('SIGKILL'); });
    child.stdin.on('error',()=>{});child.once('error',reject);
    child.once('close',(code)=>{
      if(code!==0)return reject(new Error('Python static parser unavailable'));
      try{resolve(JSON.parse(Buffer.concat(output).toString()));}catch(e){reject(e);}
    });
    child.stdin.end(source);
  });
}

// The comparison index contains only hashes of token windows. Remove windows
// in the supplied starter before sampling so shared scaffolding is excluded.
function shingles(tokens) {
  const hashes=new Set();
  for(let i=8;i<=tokens.length;i++)
    hashes.add(createHash('sha256').update(JSON.stringify(tokens.slice(i-8,i))).digest('hex').slice(0,24));
  return hashes;
}

export async function analyzeSource(language,source,starter='') {
  const parseSource=language==='python'?python:javascript;
  const doc=await parseSource(source);
  const hashes=shingles(doc.tokens);
  if(starter){for(const supplied of shingles((await parseSource(starter)).tokens))hashes.delete(supplied);}
  return {analysis:{status:doc.status,token_count:doc.tokens.length,notes:doc.notes},fingerprints:[...hashes].sort().slice(0,256)};
}
