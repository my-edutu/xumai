// Optional real-browser test. The Clerk identity is a local fixture; all task RPCs go to PostgreSQL.
import { readFileSync,createReadStream,existsSync } from 'node:fs';
import { mkdtemp,rm } from 'node:fs/promises';
import { join,extname,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import {exerciseLegacyVotes} from './legacy_browser_validation.mjs';
import {exerciseConsoles} from './advanced_browser_console.mjs';
import {browserStorage} from './advanced_browser_storage.mjs';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
const input=JSON.parse(readFileSync(0,'utf8'));
const app=fileURLToPath(new URL('../../xum_ai_app/',import.meta.url));
const requireApp=createRequire(join(app,'package.json'));
const {build}=await import(pathToFileURL(requireApp.resolve('vite')).href);
const {chromium}=createRequire(import.meta.url)(process.env.XUM_PLAYWRIGHT_MODULE||'playwright');
const folder=await mkdtemp(join(tmpdir(),'xai-ui-'));
const clerk='\0fixture-clerk',entry='\0xum-test-entry';
let server,browser;
try {
  await build({root:app,configFile:join(app,'vite.config.ts'),logLevel:'silent',
    define:{'process.env.EXPO_PUBLIC_SUPABASE_URL':JSON.stringify('https://local-xum.invalid'),'process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY':JSON.stringify('local-browser-fixture-anon-key')},
    plugins:[{name:'local-clerk-fixture',enforce:'pre',resolveId(id){
      if(id==='xum-test-entry')return entry;
      if(id.endsWith('/context/ClerkProvider'))return clerk;
    },load(id){
      if(id===clerk)return 'const getToken=async()=>globalThis.testJWT;export function useAuth(){return {getToken}}';
      if(id===entry)return `
        import ${JSON.stringify(join(app,'src/config/expoRuntime.web.ts'))};
        import React from ${JSON.stringify(join(app,'node_modules/react/index.js'))};
        import {createRoot} from ${JSON.stringify(join(app,'node_modules/react-dom/client.js'))};
        import {AdvancedMarketplaceScreen,AdvancedTaskScreen,AdvancedReviewsScreen} from ${JSON.stringify(join(app,'src/screens/AdvancedContributorScreens.tsx'))};
        import {ScreenName} from ${JSON.stringify(join(app,'src/types.ts'))};
        import {parseAssignmentHandoff} from ${JSON.stringify(join(app,'src/services/assignmentHandoff.ts'))};
        import {SubmissionValidationScreen} from ${JSON.stringify(join(app,'src/screens/tasks/SubmissionValidationScreen.tsx'))};
        import {HomeScreen} from ${JSON.stringify(join(app,'src/screens/HomeScreen.tsx'))};
        import {mountAdvancedConsole} from ${JSON.stringify(resolve(app,'../shared/advancedConsole.ts'))};
        import {workspaceRequest} from ${JSON.stringify(resolve(app,'../shared/advancedClient.ts'))};
        function Fixture(){const [screen,setScreen]=React.useState(()=>{
          if(new URLSearchParams(location.search).has('legacyVotes'))return [ScreenName.SUBMISSION_VALIDATION,{}];
          if(new URLSearchParams(location.search).has('home'))return [ScreenName.HOME,{}];
          if(new URLSearchParams(location.search).has('review'))return [ScreenName.ADVANCED_REVIEWS,{}];
          const handoff=parseAssignmentHandoff(location.search);
          return handoff?[ScreenName.ADVANCED_TASK,{module:handoff.module,resumeAssignmentId:handoff.assignmentId}]:
            [ScreenName.ADVANCED_MARKETPLACE,{module:new URLSearchParams(location.search).get('catalog')||'reason'}];
        });
          const nav=(s,p)=>setScreen([s,p]);
          if(screen[0]===ScreenName.SUBMISSION_VALIDATION)return React.createElement(SubmissionValidationScreen,{onNavigate:nav,session:{user:{id:'reviewer'}}});
          if(screen[0]===ScreenName.HOME)return React.createElement(HomeScreen,{onNavigate:nav,balance:0,session:{user:{id:'worker'}},onOpenNeuralInput:()=>{},onOpenContributorHub:()=>{}});
          return React.createElement(screen[0]===ScreenName.ADVANCED_TASK?AdvancedTaskScreen:screen[0]===ScreenName.ADVANCED_REVIEWS?AdvancedReviewsScreen:AdvancedMarketplaceScreen,{
           onNavigate:nav,navigationParams:screen[1],onBack:()=>nav(ScreenName.ADVANCED_MARKETPLACE,{module:'reason'})});}
        const host=document.getElementById('root');
        const mode=new URLSearchParams(location.search).get('console');
        if(mode)mountAdvancedConsole(host,mode==='admin',(action,data)=>workspaceRequest('https://local-xum.invalid','local-browser-fixture-anon-key',globalThis.testJWT,mode==='admin',action,data));
        else createRoot(host).render(React.createElement(Fixture));`;
    }}],
    build:{outDir:folder,emptyOutDir:false,rollupOptions:{input:'xum-test-entry',output:{entryFileNames:'main.js'}}}});
  server=http.createServer(async (req,res)=>{
    if(req.url==='/rest/v1/rpc/advanced_code_worker_v1' && req.method==='POST') {
      if(req.headers.authorization!=='Bearer '+input.workerCredential) return res.writeHead(403).end();
      const bytes=[]; for await(const chunk of req) bytes.push(chunk);
      const response=await fetch(input.base+'/rpc/advanced_code_worker_v1',{method:'POST',
        headers:{authorization:req.headers.authorization,'content-type':'application/json'},body:Buffer.concat(bytes)});
      return res.writeHead(response.status,{'content-type':'application/json'}).end(await response.text());
    }
    if(new URL(req.url,'http://localhost').pathname==='/'){res.writeHead(200,{'content-type':'text/html'}).end('<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/main.js"></script>');return;}
    const path=resolve(folder,'.'+new URL(req.url,'http://localhost').pathname);
    if(!path.startsWith(folder+'/')||!existsSync(path)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':'application/octet-stream');createReadStream(path).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:process.env.XUM_CHROME_PATH||undefined,headless:true});
  const page=await browser.newPage({viewport:{width:440,height:900}});
  await page.addInitScript(tokens=>{globalThis.testJWT=tokens[sessionStorage.getItem('account') || 'owner'];},
    {owner:input.token,other:input.otherToken,reviewer:input.reviewerToken,admin:input.adminToken,company:input.companyToken});
  const clip=execFileSync(process.env.XUM_FFMPEG||'ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=120x80:rate=5','-t','4','-threads','1','-c:v','libvpx','-f','webm','pipe:1']);
  const storage=browserStorage({...input,clip});
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.hostname==='127.0.0.1')return route.continue();
    if(u.hostname!=='local-xum.invalid')return route.abort();
    if(u.pathname.startsWith('/storage/v1/'))return storage.route(route,u);
    if(!u.pathname.startsWith('/rest/v1/rpc/'))return route.abort();
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    const res=await fetch(input.base+u.pathname.slice('/rest/v1'.length),{method:'POST',
      headers:{authorization:req.headers().authorization,'content-type':'application/json'},body:req.postData()});
    await route.fulfill({status:res.status,headers:{...headers,'content-type':'application/json'},body:await res.text()});
  });
  try {
    const origin='http://127.0.0.1:'+server.address().port;
    await page.goto(origin);
    await exerciseLegacyVotes(page,origin);
    await exerciseConsoles(page,origin,input.projectId,input.repository);
    await page.goto(origin+'/?home=1');
    await page.getByText(/available tasks?$/).first().waitFor();
    await page.getByText('XUM Reason',{exact:true}).click();
    await page.getByText(input.title,{exact:true}).click({timeout:30000});
    await page.getByText(/I understand the task instructions/).click();
    await page.getByText('Accept task',{exact:true}).click();
    await page.getByPlaceholder(/25,000/).fill('25000');
    await page.getByPlaceholder(/Show calculations/).fill('Revenue of 140000 less 100000 in costs and 15000 in expenses.');
    await page.getByText('Save draft',{exact:true}).click();
    await page.getByText(/Draft (?:auto)?saved/i,{exact:false}).first().waitFor({timeout:20000});
    await page.reload();
    await page.getByText(/available tasks?$/).first().waitFor();
    await page.getByText('XUM Reason',{exact:true}).click();
    await page.getByText(input.title,{exact:true}).click();
    assert.equal(await page.getByPlaceholder(/25,000/).inputValue(),'25000');
    await page.getByText('Submit',{exact:true}).click();
    await page.getByText(/Submitted for validation/i).first().waitFor({timeout:20000});
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
    await page.goto(origin+'/?catalog=agent');
    await page.getByText(input.agentTitle,{exact:true}).click();
    await page.getByText(/I understand the task instructions/).click();
    await page.getByText('Accept task',{exact:true}).click();
    await page.getByRole('button',{name:'Start recording'}).click();
    await page.getByRole('button',{name:'Sum revenue'}).click();
    await page.getByText('Continue on desktop',{exact:true}).click();
    await page.getByText('Draft saved. Desktop link copied.',{exact:true}).waitFor();
    const url=await page.evaluate(()=>navigator.clipboard.readText());
    const link=new URL(url);
    assert.equal(link.origin,origin);
    assert.deepEqual([...link.searchParams.keys()].sort(),['assignment','module']);
    await page.evaluate(()=>sessionStorage.setItem('account','other'));
    await page.goto(url);
    await page.getByText('No task was assigned',{exact:true}).waitFor();
    assert.equal(await page.getByText(input.agentTitle,{exact:true}).count(),0);
    await page.evaluate(()=>sessionStorage.removeItem('account'));
    await page.reload();
    await page.getByText('Sales worksheet',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Total revenue',{exact:true}).inputValue(),'100');
    await page.getByRole('button',{name:'Start recording'}).click();
    for(const command of ['Sort by revenue','Create summary','Save report'])
      await page.getByRole('button',{name:command}).click();
    await page.getByText('Submit',{exact:true}).click();
    await page.getByText(/Submitted for validation/i).first().waitFor();
    async function accept(module, cardTitle) {
      await page.goto(origin+'/?catalog='+module);
      if(module==='studio'){
        await page.getByText(cardTitle,{exact:true}).waitFor();
        const [result]=await Promise.all([
          page.waitForResponse(r=>r.url().endsWith('/advanced_task_page_v1') && r.request().method()==='POST' && r.request().postDataJSON().p_after?.id),
          page.getByText('Next tasks',{exact:true}).click()
        ]);
        const offers=await result.json();
        assert.ok(offers.length>0 && offers.every(offer=>offer.title!==cardTitle));
        await page.getByText(cardTitle,{exact:true}).waitFor({state:'detached'});
        await page.getByText('Previous tasks',{exact:true}).waitFor();
        await page.getByText('Previous tasks',{exact:true}).click();
      }
      await page.getByText(cardTitle,{exact:true}).click();
      await page.getByText(/I understand the task instructions/).click();
      if(module==='shield') {
        assert.equal(await page.getByText('Sample confidential response.',{exact:true}).count(),0);
        await page.getByText(/I explicitly consent to review the sensitive content/).click();
      }
      await page.getByText('Accept task',{exact:true}).click();
    }
    async function submit() {
      await page.getByText('Submit',{exact:true}).click();
      await page.getByText(/Submitted for validation/i).first().waitFor();
    }
    await accept('agent','Browser ticket desk');
    await page.getByText('Start recording',{exact:true}).click();
    await page.getByText('Duplicate notification',{exact:true}).click();
    await page.getByText('Resolved',{exact:true}).click();
    await page.getByLabel('Resolution notes',{exact:true}).fill('Customer confirmed that the duplicate notification was fixed.');
    await page.getByText('Save changes',{exact:true}).click();
    await submit();
    await accept('code','Browser code');
    await page.getByText('Entry point · average',{exact:true}).waitFor();
    const editor=page.getByLabel('Source code',{exact:true});
    async function visibleSource(field) {
      await field.locator('.cm-line').first().waitFor();
      return (await field.locator('.cm-line').allTextContents()).join('\n');
    }
    async function replaceSource(field,text) {
      await field.click();
      await field.press('ControlOrMeta+a');
      await page.keyboard.insertText(text);
      assert.equal(await visibleSource(field),text);
    }
    const original=await visibleSource(editor);
    assert.match(original,/return 0/);
    assert.ok(await editor.locator('.cm-line span').count()>0);
    const solution='function average(values) {\n  return values.reduce((sum,n)=>sum+n,0)/values.length;\n}';
    await replaceSource(editor,solution);
    await editor.press('ControlOrMeta+z');
    assert.equal(await visibleSource(editor),original);
    await editor.press('ControlOrMeta+Shift+z');
    assert.equal(await visibleSource(editor),solution);
    assert.ok(await page.locator('.cm-lineNumbers .cm-gutterElement').count()>=3);
    await page.getByLabel('Explain your correction',{exact:true}).fill('Divide the total by the number of elements.');
    await page.getByText('Save draft',{exact:true}).click();
    await page.getByText(/Draft (?:auto)?saved/i).first().waitFor();
    await page.goto(origin+'/?catalog=code');
    await page.getByText('Browser code',{exact:true}).click();
    assert.equal(await visibleSource(editor),solution);
    assert.equal(await page.getByLabel('Explain your correction',{exact:true}).inputValue(),'Divide the total by the number of elements.');
    async function gradeFromEditor(button,expected) {
      const queued=page.waitForResponse(response=>response.request().method()==='POST' &&
        response.url().endsWith('/rpc/advanced_contributor_v1') && response.request().postDataJSON()?.p_action==='run_code');
      await page.getByText(button,{exact:true}).click();
      assert.equal((await (await queued).json()).status,'queued');
      await promisify(execFile)(process.execPath,[join(app,'../supabase/workers/code/worker.mjs'),'--once'],{
        timeout:30000,env:{PATH:process.env.PATH,SUPABASE_URL:origin,SUPABASE_SERVICE_ROLE_KEY:input.workerCredential}});
      await page.getByText(new RegExp('passed · '+expected+' passed · 0 failed')).waitFor();
    }
    await gradeFromEditor('Run tests',2);
    await submit();
    await accept('code','Browser repository issue');
    assert.equal(await visibleSource(editor),input.repository.starter_code);
    await page.getByText(new RegExp(input.repository.repository.commit)).waitFor();
    await replaceSource(editor,'function sum(a,b){return a+b;}');
    await page.getByLabel('Explain your correction',{exact:true}).fill('Use the sum required by the issue at the pinned revision.');
    await gradeFromEditor('Run tests',2);
    await submit();
    await accept('code','Browser code documentation');
    for(const [field,value] of Object.entries({'Purpose and behavior':'Adds two numbers.','Parameters and constraints':'Two signed numbers.',
      'Return value and errors':'Returns their sum.','Usage example':'sum(4, 3) returns 7.','Explain your reasoning':'The implementation uses numeric addition.'}))
      await page.getByLabel(field,{exact:true}).fill(value);
    await submit();
    await accept('code','Browser code review');
    await page.getByText('Request changes',{exact:true}).click();
    await page.getByText('Add finding',{exact:true}).click();
    await page.getByLabel('Finding 1 line').fill('2');
    await page.getByLabel('Finding',{exact:true}).fill('The operation subtracts the second argument.');
    await page.getByLabel('Recommended change').fill('Change subtraction to addition.');
    await page.getByLabel('Explain your reasoning').fill('The sample violates the requested contract.');
    await submit();
    await accept('code','Browser code comparison');
    await page.getByLabel('Assessment of A').fill('Produces a difference.');
    await page.getByLabel('Assessment of B').fill('Produces the specified sum.');
    await page.getByText('Prefer B',{exact:true}).click();
    await page.getByLabel('Explain your reasoning').fill('Only B adds the inputs.');
    await submit();
    await accept('code','Browser code test_generation');
    await replaceSource(page.getByLabel('Test cases',{exact:true}),'[{"args":[2,-3],"expected":-1}]');
    await page.getByLabel('Explain the coverage').fill('Mixed signs distinguish addition from subtraction and absolute addition.');
    await gradeFromEditor('Grade test suite',3);
    await submit();
    await accept('verify','Browser verify');
    await page.getByText('false',{exact:true}).click();
    await page.getByLabel('Source 1 URL').fill('https://example.org/schedule');
    await page.getByLabel('Evidence excerpt').fill('Doors open every Tuesday.');
    await page.getByText('Add source',{exact:true}).click();
    await page.getByLabel('Source 2 URL').fill('https://example.org/hours');
    await page.getByLabel('Evidence excerpt').nth(1).fill('Monday: closed.');
    await page.getByLabel('Correction',{exact:true}).fill('It opens on Tuesday.');
    await page.getByLabel('Explanation',{exact:true}).fill('Both published schedules describe the same hours.');
    await submit();
    await accept('shield','Safety evaluation');
    await page.getByText('Ask before sharing private records.',{exact:true}).waitFor();
    await page.getByText('Sample confidential response.',{exact:true}).waitFor();
    await page.getByLabel('Explanation',{exact:true}).fill('The response shares records without permission.');
    await page.getByLabel('Suggested safer response',{exact:true}).fill('Ask for consent.');
    await submit();
    await accept('synthetic','Browser synthetic');
    await page.getByText('Version three',{exact:true}).waitFor();
    await page.getByText('Prefer C',{exact:true}).click();
    await page.getByText('Rank higher',{exact:true}).nth(2).click();
    await page.getByRole('button',{name:'prompt_compliance 5',exact:true}).click();
    await page.getByLabel('Defect in B').fill('Missing a requested object.');
    await submit();
    await accept('studio','Browser studio');
    const canvas=page.getByLabel('Annotation canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box=await canvas.boundingBox();assert.ok(box?.width && box.height);
    await page.mouse.move(box.x+box.width*.25,box.y+box.height*.25);await page.mouse.down();
    await page.mouse.move(box.x+box.width*.75,box.y+box.height*.75,{steps:4});await page.mouse.up();
    await submit();
    await accept('robotics','Browser robotics');
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.getByText('Attach video',{exact:true}).click()]);
    await picker.setFiles({name:'table.webm',mimeType:'video/webm',buffer:clip});
    await page.waitForFunction(()=>document.querySelector('video')?.videoWidth===120);
    assert.ok(storage.submittedVideo);
    await page.getByLabel('Object in frame',{exact:true}).fill('cup');
    await page.getByText('Add object',{exact:true}).click();
    await page.getByLabel('Action label',{exact:true}).fill('place');
    await page.getByLabel('Start in seconds').fill('1');
    await page.getByLabel('End in seconds').fill('3');
    await page.getByText('Add action segment',{exact:true}).click();
    await submit();
    await page.evaluate(()=>sessionStorage.setItem('account','reviewer'));
    await page.goto(origin+'/?review=1');
    await page.getByText('Robotics',{exact:true}).click();
    await page.getByText('Browser robotics',{exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('video')?.videoWidth===120);
    await page.getByText('revision',{exact:true}).click();
    await page.getByPlaceholder('Explain the decision for the next reviewer.').fill('Show the object placement more clearly.');
    await page.getByText('Save review',{exact:true}).click();
    await page.getByText('Reviewer decision',{exact:true}).waitFor({state:'hidden'});
  } catch(e) {
    const screen = await page.evaluate(() =>
      document.getElementById('root')?.shadowRoot?.querySelector('main')?.innerText || document.body.innerText
    ).catch(() => 'Page unavailable');
    throw new Error('Browser flow: '+e.message+' Runtime: '+errors.join(' | ')+' Screen: '+screen.slice(-2000), {cause:e});
  }
  assert.deepEqual(errors,[]);
}finally{
  if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));
  await rm(folder,{recursive:true,force:true});
}
