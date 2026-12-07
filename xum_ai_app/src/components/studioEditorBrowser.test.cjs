// Point PLAYWRIGHT_MODULE at an installed playwright-core package and run with Node.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild');
test('Studio draws, undoes and labels regions on a zoomed source', {skip:!process.env.PLAYWRIGHT_MODULE},async()=>{
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE);
  const contents=`import React,{useState} from 'react';import{createRoot}from'react-dom/client';import Editor from './AdvancedStudioEditor.web';
    function App(){const[draft,set]=useState({});return <div style={{width:600}}><Editor config={{asset_id:'source',classes:['car'],file_name:'photo.svg'}}
    assetUrl="/source.svg" draft={draft} onChange={v=>{window.result=v;set(v)}}/></div>}createRoot(document.getElementById('root')).render(<App/>);`;
  const app=await build({bundle:true,write:false,stdin:{resolveDir:__dirname,loader:'tsx',contents},define:{'process.env.NODE_ENV':'"production"'}});
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('content-type','application/javascript');res.end(app.outputFiles[0].contents);}
    else if(req.url==='/source.svg'){res.setHeader('content-type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="gray"/></svg>');}
    else{res.setHeader('content-type','text/html');res.end('<div id="root"></div><script src="/app.js"></script>');}
  });
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));const page=await browser.newPage();page.setDefaultTimeout(7000);
    await page.goto('http://127.0.0.1:'+server.address().port);const area=page.getByLabel('Annotation canvas');await area.waitFor();
    await page.getByLabel('Zoom').selectOption('2');const r=await area.boundingBox();const at=(x,y)=>[r.x+r.width*x/800,r.y+r.height*y/400];
    await page.mouse.move(...at(30,30));await page.mouse.down();await page.mouse.move(...at(160,100));await page.mouse.up();
    const a=await page.evaluate(()=>window.result.annotations[0]);assert.equal(a.class,'car');assert.ok(Math.abs(a.width-130)<=1);assert.ok(Math.abs(a.height-70)<=1);
    await page.getByRole('button',{name:'Undo',exact:true}).click();assert.equal(await page.evaluate(()=>window.result.annotations.length),0);
    await page.getByRole('button',{name:'Redo',exact:true}).click();await page.getByLabel('Annotation tool').selectOption('segmentation');
    for(const p of [[20,30],[80,30],[80,90]])await page.mouse.click(...at(...p));await page.getByRole('button',{name:'Finish region'}).click();
    assert.equal(await page.evaluate(()=>window.result.annotations[1].points.length),3);
  }finally{await browser.close();server.close();}
});
